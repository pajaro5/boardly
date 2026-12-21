import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { openDatabase, resetDemoData } from './db.js';
import {
  CURRENT_USER_NAME,
  DEFAULT_BOARD_ICON,
  DEFAULT_PRIORITY,
  MAX_STRUCTURE_NAME_LENGTH,
  NEW_BOARD_DEFAULTS,
  PRIORITIES,
  PRIORITY_VALUES,
  STRUCTURE_COLORS,
} from './seed.js';
import { colorForPersonAt, initialsFor, normalizeRole } from './people.js';

// v1.3 structure helpers are part of the shared contract: export them from here
// as well as seed.js so tests/scripts can import them from either module.
export { MAX_STRUCTURE_NAME_LENGTH, STRUCTURE_COLORS };

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_DB_PATH = path.join(PROJECT_ROOT, 'data', 'boardly.db');
const DEFAULT_PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');

const MAX_TITLE_LENGTH = 140;
const MAX_NAME_LENGTH = 80;
const MAX_QUANTITY_LENGTH = 60;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_ROLE_LENGTH = 60;
const MAX_ICON_LENGTH = 8;

// Global request budget per IP and minute. Generous for a local single-user app
// (a page load is ~15-25 requests) while still bounding database/filesystem work
// and satisfying CodeQL's js/missing-rate-limiting check.
const DEFAULT_RATE_LIMIT_MAX = 1000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const ITEM_COLUMNS = `id, board_id, title, quantity, due_date, status_id, group_id, priority, description, position, created_at, updated_at`;
const BOARD_COLUMNS = `id, name, icon, kanban_column, divide_enabled, divide_by, created_at, updated_at`;
const PERSON_COLUMNS = `id, name, role, initials, color, avatar_url`;
const ASSIGNEE_SELECT = `
  SELECT ia.item_id AS itemId, p.id, p.name, p.role, p.initials, p.color, p.avatar_url
  FROM item_assignees ia
  JOIN people p ON p.id = ia.person_id`;

/** Error carrying an HTTP status; rendered as `{ error: message }` by the error handler. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

const badRequest = (message) => new HttpError(400, message);
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

function resolveDbPath(explicit) {
  const envPath = typeof process.env.DATABASE_PATH === 'string' ? process.env.DATABASE_PATH.trim() : '';
  let requested;
  if (typeof explicit === 'string' && explicit.trim() !== '') requested = explicit.trim();
  else if (envPath !== '') requested = envPath;
  else requested = DEFAULT_DB_PATH;
  if (requested === ':memory:') return ':memory:';
  return path.resolve(requested);
}

function resolvePublicDir(explicit) {
  if (typeof explicit === 'string' && explicit.trim() !== '') return path.resolve(explicit.trim());
  return DEFAULT_PUBLIC_DIR;
}

// ---------------------------------------------------------------------------
// Validation helpers (all throw HttpError(400, ...) with human readable messages)
// ---------------------------------------------------------------------------

function readBodyObject(req) {
  const body = req.body;
  if (body === undefined) return {};
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Request body must be a JSON object.');
  }
  return body;
}

function readTitle(value) {
  if (typeof value !== 'string') throw badRequest('Title is required.');
  const title = value.trim();
  if (title.length === 0) throw badRequest('Title is required.');
  if (title.length > MAX_TITLE_LENGTH) {
    throw badRequest(`Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);
  }
  return title;
}

function readName(value, label) {
  if (typeof value !== 'string') throw badRequest(`${label} is required.`);
  const name = value.trim();
  if (name.length === 0) throw badRequest(`${label} is required.`);
  if (name.length > MAX_NAME_LENGTH) {
    throw badRequest(`${label} must be ${MAX_NAME_LENGTH} characters or fewer.`);
  }
  return name;
}

function readText(value, label, max) {
  if (typeof value !== 'string') throw badRequest(`${label} must be a string.`);
  if (value.length > max) throw badRequest(`${label} must be ${max} characters or fewer.`);
  return value;
}

function readIcon(value) {
  if (typeof value !== 'string') throw badRequest('Icon must be a string.');
  const icon = value.trim();
  const length = Array.from(icon).length;
  if (length === 0) throw badRequest('Icon must be a non-empty string.');
  if (length > MAX_ICON_LENGTH) {
    throw badRequest(`Icon must be ${MAX_ICON_LENGTH} characters or fewer.`);
  }
  return icon;
}

function readPriority(value) {
  if (typeof value !== 'string' || !PRIORITY_VALUES.includes(value)) {
    throw badRequest('Priority must be one of: High, Medium, Low.');
  }
  return value;
}

function readKanbanColumn(value) {
  if (value !== 'status' && value !== 'priority') {
    throw badRequest('kanbanColumn must be either "status" or "priority".');
  }
  return value;
}

function readDivideBy(value) {
  if (value !== 'group' && value !== 'status' && value !== 'priority') {
    throw badRequest('divideBy must be one of: group, status, priority.');
  }
  return value;
}

function readBoolean(value, label) {
  if (typeof value !== 'boolean') throw badRequest(`${label} must be true or false.`);
  return value;
}

function readPosition(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw badRequest('Position must be a finite number greater than or equal to 0.');
  }
  return value;
}

// v1.4 relative card placement (PATCH /api/items/:id with beforeId / afterId).
const PLACEMENT_BOTH_ERROR = 'Specify either beforeId or afterId, not both.';
const PLACEMENT_WITH_POSITION_ERROR = 'Position cannot be combined with beforeId or afterId.';
const PLACEMENT_TARGET_ERROR = 'Placement target must be another item on the same board.';

// ---------------------------------------------------------------------------
// Structure validation helpers (v1.3): phases (groups) and columns (statuses)
// ---------------------------------------------------------------------------

/**
 * Per-kind metadata for the structure endpoints. Table and item-column names are
 * internal constants only; they are never built from request data.
 */
const STRUCTURE = {
  group: {
    table: '"groups"',
    itemColumn: 'group_id',
    idsField: 'groupIds',
    notFound: 'Phase not found.',
    duplicate: 'A phase with that name already exists.',
    orderError: 'groupIds must list every phase exactly once.',
    lastError: 'A board needs at least one phase.',
  },
  status: {
    table: 'statuses',
    itemColumn: 'status_id',
    idsField: 'statusIds',
    notFound: 'Column not found.',
    duplicate: 'A column with that name already exists.',
    orderError: 'statusIds must list every column exactly once.',
    lastError: 'A board needs at least one column.',
  },
};

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** Phase/column name: required trimmed string, 1-60 chars. */
function readStructureName(value) {
  if (value === undefined) throw badRequest('Name is required.');
  if (typeof value !== 'string') throw badRequest('Name must be a string.');
  const name = value.trim();
  if (name.length === 0) throw badRequest('Name is required.');
  if (name.length > MAX_STRUCTURE_NAME_LENGTH) {
    throw badRequest(`Name must be ${MAX_STRUCTURE_NAME_LENGTH} characters or fewer.`);
  }
  return name;
}

/** Phase/column colour: `#rrggbb` (any case), stored lowercase. */
function readStructureColor(value) {
  if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value)) {
    throw badRequest('Color must be a hex value like #579bfc.');
  }
  return value.toLowerCase();
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDate(value) {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
}

/** `null`, `""` and valid `YYYY-MM-DD` dates; the two empty forms are stored as null. */
function readDueDate(value) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') throw badRequest('Due date must be a YYYY-MM-DD string or null.');
  if (!isValidIsoDate(value)) throw badRequest('Due date must be a valid date in YYYY-MM-DD format.');
  return value;
}

/** Route ids must be plain positive integers; anything else is treated as "not found". */
function parseRouteId(raw) {
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// ---------------------------------------------------------------------------
// Database read helpers
// ---------------------------------------------------------------------------

function personShape(row) {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    initials: row.initials,
    color: row.color,
    avatarUrl: row.avatar_url ?? null,
  };
}

function listPeople(db) {
  return db
    .prepare(`SELECT ${PERSON_COLUMNS} FROM people ORDER BY id ASC`)
    .all()
    .map(personShape);
}

/**
 * The signed-in user. The flag column survives renames (v1 compared the literal
 * name "Alex Morgan"); fall back to the seed name and then the first person so an
 * upgraded/edited database always yields a usable current user.
 */
function getCurrentUserRow(db) {
  return (
    db.prepare(`SELECT ${PERSON_COLUMNS} FROM people WHERE is_current_user = 1 ORDER BY id ASC LIMIT 1`).get() ??
    db.prepare(`SELECT ${PERSON_COLUMNS} FROM people WHERE name = ? ORDER BY id ASC LIMIT 1`).get(CURRENT_USER_NAME) ??
    db.prepare(`SELECT ${PERSON_COLUMNS} FROM people ORDER BY id ASC LIMIT 1`).get() ??
    null
  );
}

function requirePersonRow(db, rawId) {
  const id = parseRouteId(rawId);
  const row = id == null ? null : db.prepare(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`).get(id);
  if (!row) throw new HttpError(404, 'Person not found.');
  return row;
}

function mapBoard(row) {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    kanbanColumn: row.kanban_column,
    divideEnabled: row.divide_enabled === 1,
    divideBy: row.divide_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapItem(row, assignees) {
  return {
    id: row.id,
    boardId: row.board_id,
    title: row.title,
    quantity: row.quantity,
    dueDate: row.due_date ?? null,
    statusId: row.status_id,
    groupId: row.group_id,
    priority: row.priority,
    description: row.description,
    position: row.position,
    assigneeIds: assignees.map((person) => person.id),
    assignees,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function findBoardRow(db, id) {
  if (id === null || id === undefined) return null;
  return db.prepare(`SELECT ${BOARD_COLUMNS} FROM boards WHERE id = ?`).get(id) ?? null;
}

function requireBoardRow(db, rawId) {
  const board = findBoardRow(db, parseRouteId(rawId));
  if (!board) throw new HttpError(404, 'Board not found.');
  return board;
}

function findItemRow(db, id) {
  if (id === null || id === undefined) return null;
  return db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ?`).get(id) ?? null;
}

function requireItemRow(db, rawId) {
  const item = findItemRow(db, parseRouteId(rawId));
  if (!item) throw new HttpError(404, 'Item not found.');
  return item;
}

/**
 * v1.4: the target of a relative placement (beforeId / afterId) must be a positive
 * integer id of another existing item on the patched item's own board. Strings,
 * null, floats, zero, unknown ids, other-board ids and self all fail with the same
 * 400 message; a missing target is never a 404.
 */
function readPlacementTarget(db, item, value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value === item.id) {
    throw badRequest(PLACEMENT_TARGET_ERROR);
  }
  const target = db.prepare('SELECT id, board_id FROM items WHERE id = ?').get(value);
  if (!target || target.board_id !== item.board_id) {
    throw badRequest(PLACEMENT_TARGET_ERROR);
  }
  return target.id;
}

function assigneesForItem(db, itemId) {
  return db
    .prepare(`${ASSIGNEE_SELECT} WHERE ia.item_id = ? ORDER BY ia.position ASC, ia.person_id ASC`)
    .all(itemId)
    .map(personShape);
}

/** Map of itemId -> assignees, preserving the order each item's assignee list was saved in. */
function assigneesForBoard(db, boardId) {
  const rows = db
    .prepare(
      `${ASSIGNEE_SELECT}
       JOIN items i ON i.id = ia.item_id
       WHERE i.board_id = ?
       ORDER BY ia.item_id ASC, ia.position ASC, ia.person_id ASC`,
    )
    .all(boardId);
  const byItem = new Map();
  for (const row of rows) {
    let list = byItem.get(row.itemId);
    if (!list) {
      list = [];
      byItem.set(row.itemId, list);
    }
    list.push(personShape(row));
  }
  return byItem;
}

function getItemPayload(db, itemId) {
  const row = findItemRow(db, itemId);
  if (!row) return null;
  return mapItem(row, assigneesForItem(db, itemId));
}

/** Full board-state payload returned by GET/POST/PATCH board endpoints. */
function buildBoardPayload(db, boardRow) {
  const boardId = boardRow.id;
  const groups = db
    .prepare('SELECT id, name, color, position FROM "groups" WHERE board_id = ? ORDER BY position ASC, id ASC')
    .all(boardId);
  const statuses = db
    .prepare('SELECT id, name, color, position FROM statuses WHERE board_id = ? ORDER BY position ASC, id ASC')
    .all(boardId);
  const itemRows = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE board_id = ? ORDER BY position ASC, id ASC`)
    .all(boardId);
  const assigneesByItem = assigneesForBoard(db, boardId);
  const items = itemRows.map((row) => mapItem(row, assigneesByItem.get(row.id) ?? []));
  const people = listPeople(db);
  const currentRow = getCurrentUserRow(db);
  const currentUser = currentRow ? personShape(currentRow) : null;

  return {
    board: mapBoard(boardRow),
    groups,
    statuses,
    priorities: PRIORITIES.map((priority) => ({ ...priority })),
    people,
    currentUser,
    items,
    meta: { itemCount: items.length, teamCount: people.length },
  };
}

function listBoardSummaries(db) {
  return db
    .prepare(
      `SELECT b.id, b.name, b.icon, b.updated_at,
              (SELECT COUNT(*) FROM items i WHERE i.board_id = b.id) AS item_count
       FROM boards b
       ORDER BY b.id ASC`,
    )
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      icon: row.icon,
      itemCount: row.item_count,
      updatedAt: row.updated_at,
    }));
}

function readStatusForBoard(db, boardId, value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw badRequest('statusId must be a positive integer.');
  }
  const row = db.prepare('SELECT id FROM statuses WHERE id = ? AND board_id = ?').get(value, boardId);
  if (!row) throw badRequest('Status does not belong to this board.');
  return row.id;
}

function readGroupForBoard(db, boardId, value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw badRequest('groupId must be a positive integer.');
  }
  const row = db.prepare('SELECT id FROM "groups" WHERE id = ? AND board_id = ?').get(value, boardId);
  if (!row) throw badRequest('Group does not belong to this board.');
  return row.id;
}

/** Existing people ids only, de-duplicated in first-occurrence order. */
function readAssigneeIds(db, value) {
  if (!Array.isArray(value)) throw badRequest('assigneeIds must be an array of person ids.');
  const ids = [];
  for (const raw of value) {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
      throw badRequest('assigneeIds must contain only positive integer person ids.');
    }
    if (!ids.includes(raw)) ids.push(raw);
  }
  if (ids.length > 0) {
    const existing = new Set(db.prepare('SELECT id FROM people').all().map((row) => row.id));
    const missing = ids.find((id) => !existing.has(id));
    if (missing !== undefined) throw badRequest(`Assignee ${missing} does not exist.`);
  }
  return ids;
}

function firstStatusId(db, boardId) {
  const row = db
    .prepare('SELECT id FROM statuses WHERE board_id = ? ORDER BY position ASC, id ASC LIMIT 1')
    .get(boardId);
  if (!row) throw badRequest('Board has no statuses.');
  return row.id;
}

function firstGroupId(db, boardId) {
  const row = db
    .prepare('SELECT id FROM "groups" WHERE board_id = ? ORDER BY position ASC, id ASC LIMIT 1')
    .get(boardId);
  if (!row) throw badRequest('Board has no groups.');
  return row.id;
}

// ---------------------------------------------------------------------------
// Structure read helpers (v1.3): phases (groups) and columns (statuses)
// ---------------------------------------------------------------------------

/** Entries of one kind for a board, always in payload order (position, then id). */
function listStructureRows(db, kind, boardId) {
  const { table } = STRUCTURE[kind];
  return db
    .prepare(`SELECT id, name, color, position FROM ${table} WHERE board_id = ? ORDER BY position ASC, id ASC`)
    .all(boardId);
}

/** Unknown, non-numeric or other-board ids are a 404 with the kind-specific message. */
function requireStructureRow(db, kind, boardId, rawId) {
  const { table, notFound } = STRUCTURE[kind];
  const id = parseRouteId(rawId);
  const row =
    id === null
      ? null
      : db
          .prepare(`SELECT id, board_id, name, color, position FROM ${table} WHERE id = ? AND board_id = ?`)
          .get(id, boardId);
  if (!row) throw new HttpError(404, notFound);
  return row;
}

/** Case-insensitive duplicate check within one board + kind (own row excluded on PATCH). */
function assertUniqueStructureName(rows, kind, name, excludeId = null) {
  const needle = name.toLowerCase();
  const clash = rows.some((row) => row.id !== excludeId && row.name.toLowerCase() === needle);
  if (clash) throw badRequest(STRUCTURE[kind].duplicate);
}

/**
 * Default colour for a new entry: first palette colour not already used by an
 * entry of that kind, else `palette[count % palette.length]`.
 */
function nextStructureColor(rows) {
  const used = new Set(rows.map((row) => String(row.color).toLowerCase()));
  const unused = STRUCTURE_COLORS.find((color) => !used.has(color));
  return unused ?? STRUCTURE_COLORS[rows.length % STRUCTURE_COLORS.length];
}

/**
 * Order payloads must be an exact permutation of the board's existing ids for
 * that kind: an array of numbers with every id exactly once. Length + membership
 * + uniqueness reject missing, extra, unknown, other-board and duplicate ids.
 */
function readStructureOrder(body, rows, kind) {
  const { idsField, orderError } = STRUCTURE[kind];
  const ids = body[idsField];
  if (!Array.isArray(ids) || ids.length !== rows.length) throw badRequest(orderError);
  const existing = new Set(rows.map((row) => row.id));
  const seen = new Set();
  for (const id of ids) {
    if (typeof id !== 'number' || !existing.has(id) || seen.has(id)) throw badRequest(orderError);
    seen.add(id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Database write helpers
// ---------------------------------------------------------------------------

function insertAssignees(db, itemId, assigneeIds) {
  const insert = db.prepare(
    'INSERT INTO item_assignees (item_id, person_id, position) VALUES (?, ?, ?)',
  );
  assigneeIds.forEach((personId, index) => insert.run(itemId, personId, index));
}

function createBoardWithDefaults(db, name, icon) {
  const now = new Date().toISOString();
  const run = db.transaction(() => {
    const boardId = Number(
      db
        .prepare(
          `INSERT INTO boards (name, icon, kanban_column, divide_enabled, divide_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          name,
          icon,
          NEW_BOARD_DEFAULTS.kanbanColumn,
          NEW_BOARD_DEFAULTS.divideEnabled ? 1 : 0,
          NEW_BOARD_DEFAULTS.divideBy,
          now,
          now,
        ).lastInsertRowid,
    );

    const insertGroup = db.prepare(
      'INSERT INTO "groups" (board_id, name, color, position) VALUES (?, ?, ?, ?)',
    );
    NEW_BOARD_DEFAULTS.groups.forEach((group, index) => {
      insertGroup.run(boardId, group.name, group.color, index);
    });

    const insertStatus = db.prepare(
      'INSERT INTO statuses (board_id, name, color, position) VALUES (?, ?, ?, ?)',
    );
    NEW_BOARD_DEFAULTS.statuses.forEach((status, index) => {
      insertStatus.run(boardId, status.name, status.color, index);
    });

    return boardId;
  });
  return run();
}

// ---------------------------------------------------------------------------
// Structure write helpers (v1.3): phases (groups) and columns (statuses)
// ---------------------------------------------------------------------------

function bumpBoardUpdatedAt(db, boardId, timestamp) {
  db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(timestamp, boardId);
}

/** Append a phase/column: unique name, explicit or default colour, position = max + 1. */
function createStructureEntry(db, board, kind, body) {
  const { table } = STRUCTURE[kind];
  const name = readStructureName(body.name);
  const explicitColor = hasOwn(body, 'color') ? readStructureColor(body.color) : null;
  const now = new Date().toISOString();

  const run = db.transaction(() => {
    const rows = listStructureRows(db, kind, board.id);
    assertUniqueStructureName(rows, kind, name);
    const color = explicitColor ?? nextStructureColor(rows);
    const position =
      rows.length === 0 ? 0 : rows.reduce((max, row) => Math.max(max, row.position), 0) + 1;

    db.prepare(`INSERT INTO ${table} (board_id, name, color, position) VALUES (?, ?, ?, ?)`).run(
      board.id,
      name,
      color,
      position,
    );
    bumpBoardUpdatedAt(db, board.id, now);
  });
  run();
}

/**
 * Rename and/or recolour a phase/column. `{}` (or only unknown fields) is a true
 * no-op: nothing is written and the board's updated_at is left untouched.
 */
function patchStructureEntry(db, board, kind, entry, body) {
  const { table } = STRUCTURE[kind];
  const hasName = hasOwn(body, 'name');
  const hasColor = hasOwn(body, 'color');
  if (!hasName && !hasColor) return;

  let name = entry.name;
  let color = entry.color;
  if (hasName) name = readStructureName(body.name);
  if (hasColor) color = readStructureColor(body.color);
  const now = new Date().toISOString();

  const run = db.transaction(() => {
    if (hasName) {
      // Exclude the row itself so renaming to the same name with a different case is allowed.
      assertUniqueStructureName(listStructureRows(db, kind, board.id), kind, name, entry.id);
    }
    db.prepare(`UPDATE ${table} SET name = ?, color = ? WHERE id = ? AND board_id = ?`).run(
      name,
      color,
      entry.id,
      board.id,
    );
    bumpBoardUpdatedAt(db, board.id, now);
  });
  run();
}

/**
 * Delete a phase/column. Items never cascade: in the same transaction they are
 * reassigned to the first remaining entry (position, id tiebreak) with only
 * their updated_at bumped, then the entry is removed.
 */
function deleteStructureEntry(db, board, kind, entry) {
  const { table, itemColumn, lastError } = STRUCTURE[kind];
  const now = new Date().toISOString();

  const run = db.transaction(() => {
    const rows = listStructureRows(db, kind, board.id);
    if (rows.length <= 1) throw badRequest(lastError);
    // rows are ordered by position, id; the first row that is not the deleted entry wins.
    const destination = rows.find((row) => row.id !== entry.id);

    // Move items before deleting: items.group_id / status_id reference the entry
    // without an ON DELETE action, and the items must survive with their position,
    // assignees and every other field intact.
    db.prepare(
      `UPDATE items SET ${itemColumn} = ?, updated_at = ? WHERE board_id = ? AND ${itemColumn} = ?`,
    ).run(destination.id, now, board.id, entry.id);
    db.prepare(`DELETE FROM ${table} WHERE id = ? AND board_id = ?`).run(entry.id, board.id);
    bumpBoardUpdatedAt(db, board.id, now);
  });
  run();
}

/** Apply a new order: position = index in the validated permutation. */
function reorderStructureEntries(db, board, kind, body) {
  const { table } = STRUCTURE[kind];
  const now = new Date().toISOString();

  const run = db.transaction(() => {
    const rows = listStructureRows(db, kind, board.id);
    const ids = readStructureOrder(body, rows, kind);
    const update = db.prepare(`UPDATE ${table} SET position = ? WHERE id = ? AND board_id = ?`);
    ids.forEach((id, index) => update.run(index, id, board.id));
    bumpBoardUpdatedAt(db, board.id, now);
  });
  run();
}

// ---------------------------------------------------------------------------
// App factory
// ---------------------------------------------------------------------------

/**
 * Build the Express app.
 *
 * @param {object} [options]
 * @param {string} [options.dbPath] SQLite file path or ':memory:'. Defaults to
 *   DATABASE_PATH or `<project>/data/boardly.db`.
 * @param {string} [options.publicDir] Static assets directory. Defaults to `<project>/public`.
 * @param {number} [options.rateLimitMax] Max requests per IP per minute. Defaults to 1000
 *   (tests pass a small value to exercise the 429 response).
 * @returns {import('express').Express} the app; `app.locals.db` is the open better-sqlite3 handle
 *   and `app.locals.dbPath` the resolved database path.
 */
export function createApp({ dbPath, publicDir, rateLimitMax } = {}) {
  const resolvedDbPath = resolveDbPath(dbPath);
  const resolvedPublicDir = resolvePublicDir(publicDir);
  const db = openDatabase(resolvedDbPath);
  const maxRequests = Number.isFinite(Number(rateLimitMax)) && Number(rateLimitMax) > 0
    ? Math.floor(Number(rateLimitMax))
    : DEFAULT_RATE_LIMIT_MAX;

  const app = express();
  app.disable('x-powered-by');
  app.locals.db = db;
  app.locals.dbPath = resolvedDbPath;

  // Rate-limit every route (API + static + SPA fallback). Requests that exceed the
  // budget get JSON 429 with Retry-After and RateLimit-* headers.
  app.use(
    rateLimit({
      windowMs: RATE_LIMIT_WINDOW_MS,
      limit: maxRequests,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests. Please slow down and try again shortly.' },
    }),
  );

  // ---- API router ---------------------------------------------------------
  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(express.json({ limit: '100kb' }));

  api.get('/health', (req, res) => {
    res.json({ ok: true });
  });

  // Boards ------------------------------------------------------------------
  api.get('/boards', (req, res) => {
    res.json({ boards: listBoardSummaries(db) });
  });

  api.get('/boards/:id', (req, res) => {
    const board = requireBoardRow(db, req.params.id);
    res.json(buildBoardPayload(db, board));
  });

  api.post('/boards', (req, res) => {
    const body = readBodyObject(req);
    const name = readName(body.name, 'Board name');
    const icon = hasOwn(body, 'icon') ? readIcon(body.icon) : DEFAULT_BOARD_ICON;
    const boardId = createBoardWithDefaults(db, name, icon);
    res.status(201).json(buildBoardPayload(db, findBoardRow(db, boardId)));
  });

  api.patch('/boards/:id', (req, res) => {
    const board = requireBoardRow(db, req.params.id);
    const body = readBodyObject(req);
    const next = {
      name: board.name,
      icon: board.icon,
      kanbanColumn: board.kanban_column,
      divideEnabled: board.divide_enabled === 1,
      divideBy: board.divide_by,
    };

    if (hasOwn(body, 'name')) next.name = readName(body.name, 'Board name');
    if (hasOwn(body, 'icon')) next.icon = readIcon(body.icon);
    if (hasOwn(body, 'kanbanColumn')) next.kanbanColumn = readKanbanColumn(body.kanbanColumn);
    if (hasOwn(body, 'divideEnabled')) {
      next.divideEnabled = readBoolean(body.divideEnabled, 'divideEnabled');
    }
    if (hasOwn(body, 'divideBy')) next.divideBy = readDivideBy(body.divideBy);

    // Validate the combined state, not just the supplied fields.
    if (next.divideEnabled && next.divideBy === next.kanbanColumn) {
      throw badRequest('Divide by and Kanban column cannot use the same field.');
    }

    db.prepare(
      `UPDATE boards
       SET name = ?, icon = ?, kanban_column = ?, divide_enabled = ?, divide_by = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      next.name,
      next.icon,
      next.kanbanColumn,
      next.divideEnabled ? 1 : 0,
      next.divideBy,
      new Date().toISOString(),
      board.id,
    );

    res.json(buildBoardPayload(db, findBoardRow(db, board.id)));
  });

  api.delete('/boards/:id', (req, res) => {
    const board = requireBoardRow(db, req.params.id);
    const remove = db.transaction(() => {
      const { count } = db.prepare('SELECT COUNT(*) AS count FROM boards').get();
      if (count <= 1) throw badRequest('Cannot delete the only board.');
      // Foreign keys cascade to groups, statuses, items and item_assignees.
      db.prepare('DELETE FROM boards WHERE id = ?').run(board.id);
      // No sessions on the server: the caller is pointed at the lowest remaining board id.
      const remaining = db.prepare('SELECT id FROM boards ORDER BY id ASC LIMIT 1').get();
      return remaining.id;
    });
    const activeBoardId = remove();
    res.json({ ok: true, activeBoardId });
  });

  // Structure: phases (groups) and columns (statuses) (v1.3) -----------------
  // Every mutation returns the full board-state payload so the client can apply
  // it with applyBoardPayload. Only the structure rows, the board's updated_at
  // and (on delete) the moved items' updated_at change; settings, names, item
  // fields and assignments are never touched here.
  for (const [kind, segment] of [
    ['group', 'groups'],
    ['status', 'statuses'],
  ]) {
    api.post(`/boards/:id/${segment}`, (req, res) => {
      const board = requireBoardRow(db, req.params.id);
      createStructureEntry(db, board, kind, readBodyObject(req));
      res.status(201).json(buildBoardPayload(db, findBoardRow(db, board.id)));
    });

    api.post(`/boards/:id/${segment}/order`, (req, res) => {
      const board = requireBoardRow(db, req.params.id);
      reorderStructureEntries(db, board, kind, readBodyObject(req));
      res.json(buildBoardPayload(db, findBoardRow(db, board.id)));
    });

    api.patch(`/boards/:id/${segment}/:entryId`, (req, res) => {
      const board = requireBoardRow(db, req.params.id);
      const entry = requireStructureRow(db, kind, board.id, req.params.entryId);
      patchStructureEntry(db, board, kind, entry, readBodyObject(req));
      res.json(buildBoardPayload(db, findBoardRow(db, board.id)));
    });

    api.delete(`/boards/:id/${segment}/:entryId`, (req, res) => {
      const board = requireBoardRow(db, req.params.id);
      const entry = requireStructureRow(db, kind, board.id, req.params.entryId);
      deleteStructureEntry(db, board, kind, entry);
      res.json(buildBoardPayload(db, findBoardRow(db, board.id)));
    });
  }

  // Items -------------------------------------------------------------------
  api.post('/boards/:id/items', (req, res) => {
    const board = requireBoardRow(db, req.params.id);
    const body = readBodyObject(req);
    const now = new Date().toISOString();

    const title = readTitle(body.title);
    const quantity = hasOwn(body, 'quantity') ? readText(body.quantity, 'Quantity', MAX_QUANTITY_LENGTH) : '';
    const description = hasOwn(body, 'description')
      ? readText(body.description, 'Description', MAX_DESCRIPTION_LENGTH)
      : '';
    const dueDate = hasOwn(body, 'dueDate') ? readDueDate(body.dueDate) : null;
    const priority = hasOwn(body, 'priority') ? readPriority(body.priority) : DEFAULT_PRIORITY;
    const statusId = hasOwn(body, 'statusId')
      ? readStatusForBoard(db, board.id, body.statusId)
      : firstStatusId(db, board.id);
    const groupId = hasOwn(body, 'groupId')
      ? readGroupForBoard(db, board.id, body.groupId)
      : firstGroupId(db, board.id);
    const assigneeIds = hasOwn(body, 'assigneeIds') ? readAssigneeIds(db, body.assigneeIds) : [];

    const create = db.transaction(() => {
      const { maxPosition } = db
        .prepare('SELECT MAX(position) AS maxPosition FROM items WHERE board_id = ?')
        .get(board.id);
      // Append: first item on an empty board sits at 0, everything else after the current max.
      const position = maxPosition === null ? 0 : maxPosition + 1;
      const itemId = Number(
        db
          .prepare(
            `INSERT INTO items (board_id, title, quantity, due_date, status_id, group_id, priority, description, position, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(board.id, title, quantity, dueDate, statusId, groupId, priority, description, position, now, now)
          .lastInsertRowid,
      );
      insertAssignees(db, itemId, assigneeIds);
      return itemId;
    });

    const itemId = create();
    res.status(201).json({ item: getItemPayload(db, itemId) });
  });

  api.patch('/items/:id', (req, res) => {
    const item = requireItemRow(db, req.params.id);
    const body = readBodyObject(req);

    const next = {
      title: item.title,
      quantity: item.quantity,
      description: item.description,
      dueDate: item.due_date ?? null,
      statusId: item.status_id,
      groupId: item.group_id,
      priority: item.priority,
    };

    if (hasOwn(body, 'title')) next.title = readTitle(body.title);
    if (hasOwn(body, 'quantity')) {
      next.quantity = readText(body.quantity, 'Quantity', MAX_QUANTITY_LENGTH);
    }
    if (hasOwn(body, 'description')) {
      next.description = readText(body.description, 'Description', MAX_DESCRIPTION_LENGTH);
    }
    if (hasOwn(body, 'dueDate')) next.dueDate = readDueDate(body.dueDate);
    if (hasOwn(body, 'statusId')) next.statusId = readStatusForBoard(db, item.board_id, body.statusId);
    if (hasOwn(body, 'groupId')) next.groupId = readGroupForBoard(db, item.board_id, body.groupId);
    if (hasOwn(body, 'priority')) next.priority = readPriority(body.priority);

    let assigneeIds = null;
    if (hasOwn(body, 'assigneeIds')) assigneeIds = readAssigneeIds(db, body.assigneeIds);

    // ---- v1.4: relative placement (beforeId / afterId) --------------------
    // Key presence decides "supplied": `beforeId: null` is an invalid target, not
    // "no placement". Placement conflicts are checked before the target and before
    // the position value; when both ids are present the mutual-exclusivity message
    // wins even if `position` is supplied too.
    const hasBeforeId = hasOwn(body, 'beforeId');
    const hasAfterId = hasOwn(body, 'afterId');
    const positionSupplied = hasOwn(body, 'position');

    if (hasBeforeId && hasAfterId) throw badRequest(PLACEMENT_BOTH_ERROR);
    if ((hasBeforeId || hasAfterId) && positionSupplied) {
      throw badRequest(PLACEMENT_WITH_POSITION_ERROR);
    }

    let placement = null; // { targetId, side: 'before' | 'after' }
    if (hasBeforeId || hasAfterId) {
      placement = {
        side: hasBeforeId ? 'before' : 'after',
        targetId: readPlacementTarget(db, item, hasBeforeId ? body.beforeId : body.afterId),
      };
    }

    // Explicit position (never combined with beforeId/afterId, rejected above).
    let nextPosition = positionSupplied ? readPosition(body.position) : item.position;

    // Without an explicit position or placement, moving between lanes appends to the
    // end of the board order; supplying the value an item already has is not a move.
    const laneChanged =
      next.statusId !== item.status_id ||
      next.groupId !== item.group_id ||
      next.priority !== item.priority;

    const now = new Date().toISOString();
    const update = db.transaction(() => {
      if (placement) {
        // Build the board's global order (position ASC, id ASC), take this item out,
        // insert it immediately before/after the target, then canonicalize every item
        // of the board to position 0..N-1. Other items only get a new position: their
        // updated_at and all other fields stay untouched. The patched item is written
        // just below with its updated fields and a bumped updated_at. A grouping change
        // never appends here because the placement is explicit.
        const order = db
          .prepare('SELECT id FROM items WHERE board_id = ? ORDER BY position ASC, id ASC')
          .all(item.board_id)
          .map((row) => row.id);
        const remaining = order.filter((id) => id !== item.id);
        const targetIndex = remaining.indexOf(placement.targetId);
        if (targetIndex === -1) throw badRequest(PLACEMENT_TARGET_ERROR);
        const insertIndex = placement.side === 'before' ? targetIndex : targetIndex + 1;
        const newOrder = [
          ...remaining.slice(0, insertIndex),
          item.id,
          ...remaining.slice(insertIndex),
        ];
        const setPosition = db.prepare('UPDATE items SET position = ? WHERE id = ?');
        newOrder.forEach((id, index) => setPosition.run(index, id));
        nextPosition = insertIndex;
      } else if (!positionSupplied && laneChanged) {
        const { maxPosition } = db
          .prepare('SELECT MAX(position) AS maxPosition FROM items WHERE board_id = ?')
          .get(item.board_id);
        nextPosition = maxPosition === null ? 0 : maxPosition + 1;
      }

      db.prepare(
        `UPDATE items
         SET title = ?, quantity = ?, due_date = ?, status_id = ?, group_id = ?, priority = ?, description = ?, position = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        next.title,
        next.quantity,
        next.dueDate,
        next.statusId,
        next.groupId,
        next.priority,
        next.description,
        nextPosition,
        now,
        item.id,
      );

      if (assigneeIds !== null) {
        db.prepare('DELETE FROM item_assignees WHERE item_id = ?').run(item.id);
        insertAssignees(db, item.id, assigneeIds);
      }
    });
    update();

    res.json({ item: getItemPayload(db, item.id) });
  });

  api.delete('/items/:id', (req, res) => {
    const item = requireItemRow(db, req.params.id);
    // Foreign keys cascade to item_assignees.
    db.prepare('DELETE FROM items WHERE id = ?').run(item.id);
    res.json({ ok: true });
  });

  // People ------------------------------------------------------------------
  api.get('/people', (req, res) => {
    res.json({ people: listPeople(db) });
  });

  api.post('/people', (req, res) => {
    const body = readBodyObject(req);
    const name = readName(body.name, 'Name');
    const role = normalizeRole(body.role);
    if (role === null) throw badRequest('Role must be a string.');
    if (role.length > MAX_ROLE_LENGTH) {
      throw badRequest(`Role must be ${MAX_ROLE_LENGTH} characters or fewer.`);
    }

    // Colour is picked by position in the people table so it is stable per invite order.
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM people').get();
    const color = colorForPersonAt(count);
    const info = db
      .prepare('INSERT INTO people (name, role, initials, color, avatar_url) VALUES (?, ?, ?, ?, NULL)')
      .run(name, role, initialsFor(name), color);
    const person = db
      .prepare(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`)
      .get(Number(info.lastInsertRowid));
    res.status(201).json({ person: personShape(person) });
  });

  api.patch('/people/:id', (req, res) => {
    const person = requirePersonRow(db, req.params.id);
    const body = readBodyObject(req);
    const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
    const hasRole = Object.prototype.hasOwnProperty.call(body, 'role');
    if (!hasName && !hasRole) {
      res.json({ person: personShape(person) });
      return;
    }

    let name = person.name;
    let role = person.role;
    if (hasName) name = readName(body.name, 'Name');
    if (hasRole) {
      const normalized = normalizeRole(body.role);
      if (normalized === null) throw badRequest('Role must be a string.');
      if (normalized.length > MAX_ROLE_LENGTH) {
        throw badRequest(`Role must be ${MAX_ROLE_LENGTH} characters or fewer.`);
      }
      role = normalized;
    }

    db.prepare('UPDATE people SET name = ?, role = ?, initials = ? WHERE id = ?')
      .run(name, role, initialsFor(name), person.id);
    const updated = db.prepare(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`).get(person.id);
    res.json({ person: personShape(updated) });
  });

  api.delete('/people/:id', (req, res) => {
    const person = requirePersonRow(db, req.params.id);
    const current = getCurrentUserRow(db);
    if (current && current.id === person.id) {
      throw badRequest('The current user cannot be removed.');
    }
    // item_assignees.person_id cascades, so the person disappears from every item.
    db.prepare('DELETE FROM people WHERE id = ?').run(person.id);
    res.json({ ok: true });
  });

  // Reset -------------------------------------------------------------------
  api.post('/reset', (req, res) => {
    resetDemoData(db);
    res.json({ ok: true });
  });

  // Unknown API route/method: always JSON, never the SPA fallback.
  api.use((req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use('/api', api);

  // ---- Static files + SPA fallback ---------------------------------------
  app.use(
    express.static(resolvedPublicDir, {
      index: 'index.html',
      etag: true,
      fallthrough: true,
      redirect: true,
    }),
  );

  const indexFile = path.join(resolvedPublicDir, 'index.html');
  app.get('*', (req, res, next) => {
    // Real files (anything with an extension) that static missed should 404,
    // not silently return index.html.
    if (path.extname(req.path) !== '') return next();
    if (!req.accepts('html')) return next();
    if (!fs.existsSync(indexFile)) return next();
    res.sendFile(indexFile);
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // ---- Error handling -----------------------------------------------------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body is too large.' });
    }
    if (err && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: 'Invalid request.' });
    }
    console.error('Boardly server error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
