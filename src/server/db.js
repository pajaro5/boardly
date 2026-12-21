import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { CURRENT_USER_NAME, SEED_BOARDS, SEED_PEOPLE } from './seed.js';
import { initialsFor } from './people.js';

/**
 * SQLite schema. Every child table cascades from its parent so deleting a board
 * removes its groups, statuses, items and item assignees; people are global.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Team member',
  initials TEXT NOT NULL,
  color TEXT NOT NULL,
  avatar_url TEXT,
  is_current_user INTEGER NOT NULL DEFAULT 0 CHECK (is_current_user IN (0, 1))
);

CREATE TABLE IF NOT EXISTS boards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '📋',
  kanban_column TEXT NOT NULL DEFAULT 'status' CHECK (kanban_column IN ('status', 'priority')),
  divide_enabled INTEGER NOT NULL DEFAULT 1 CHECK (divide_enabled IN (0, 1)),
  divide_by TEXT NOT NULL DEFAULT 'group' CHECK (divide_by IN ('group', 'status', 'priority')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "groups" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#579bfc',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_groups_board ON "groups"(board_id, position, id);

CREATE TABLE IF NOT EXISTS statuses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#c4c4c4',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_statuses_board ON statuses(board_id, position, id);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  status_id INTEGER NOT NULL REFERENCES statuses(id),
  group_id INTEGER NOT NULL REFERENCES "groups"(id),
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('High', 'Medium', 'Low')),
  description TEXT NOT NULL DEFAULT '',
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_board ON items(board_id, position, id);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status_id);
CREATE INDEX IF NOT EXISTS idx_items_group ON items(group_id);

CREATE TABLE IF NOT EXISTS item_assignees (
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, person_id)
);
CREATE INDEX IF NOT EXISTS idx_item_assignees_person ON item_assignees(person_id);
`;

/**
 * Open (creating if needed) the SQLite database, enable foreign keys, create the
 * schema and seed the demo data when the database has zero boards.
 * Pass ':memory:' for an ephemeral database. Parent directories are created.
 */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  migrateSchema(db);
  ensureSeeded(db);
  return db;
}

/**
 * Small, idempotent migrations for databases created by earlier versions.
 *
 * v1 identified the current user by the literal name "Alex Morgan", so renaming
 * that person would lose the "You" identity and deleting them would leave the
 * app without a current user. The flag column keeps the identity stable and lets
 * the API protect the current user from removal.
 */
function migrateSchema(db) {
  const columns = db.prepare('PRAGMA table_info(people)').all().map((row) => row.name);
  if (!columns.includes('is_current_user')) {
    db.exec('ALTER TABLE people ADD COLUMN is_current_user INTEGER NOT NULL DEFAULT 0');
    db.prepare('UPDATE people SET is_current_user = 1 WHERE name = ?').run(CURRENT_USER_NAME);
  }
}

/**
 * Seed only when there are no boards at all. A database with zero boards is
 * treated like a fresh one (the seed is deterministic), so this also repairs a
 * half-empty database; a database with boards is never re-seeded.
 */
export function ensureSeeded(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM boards').get();
  if (count === 0) resetDemoData(db);
}

/**
 * Wipe every row and re-insert the demo data. AUTOINCREMENT counters are reset
 * too, so ids start again at 1 (people 1-6, boards 1-2, ...).
 */
export function resetDemoData(db) {
  const run = db.transaction(() => {
    db.exec(`
      DELETE FROM item_assignees;
      DELETE FROM items;
      DELETE FROM statuses;
      DELETE FROM "groups";
      DELETE FROM boards;
      DELETE FROM people;
      DELETE FROM sqlite_sequence;
    `);
    insertDemoData(db);
  });
  run();
}

function insertDemoData(db) {
  const insertPerson = db.prepare(
    'INSERT INTO people (name, role, initials, color, avatar_url, is_current_user) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const personIds = new Map();
  for (const person of SEED_PEOPLE) {
    const info = insertPerson.run(
      person.name,
      person.role,
      initialsFor(person.name),
      person.color,
      person.avatarUrl ?? null,
      person.name === CURRENT_USER_NAME ? 1 : 0,
    );
    personIds.set(person.name, Number(info.lastInsertRowid));
  }

  const insertBoard = db.prepare(
    `INSERT INTO boards (name, icon, kanban_column, divide_enabled, divide_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertGroup = db.prepare(
    'INSERT INTO "groups" (board_id, name, color, position) VALUES (?, ?, ?, ?)',
  );
  const insertStatus = db.prepare(
    'INSERT INTO statuses (board_id, name, color, position) VALUES (?, ?, ?, ?)',
  );
  const insertItem = db.prepare(
    `INSERT INTO items (board_id, title, quantity, due_date, status_id, group_id, priority, description, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertAssignee = db.prepare(
    'INSERT INTO item_assignees (item_id, person_id, position) VALUES (?, ?, ?)',
  );

  for (const board of SEED_BOARDS) {
    const boardId = Number(
      insertBoard.run(
        board.name,
        board.icon,
        board.kanbanColumn,
        board.divideEnabled ? 1 : 0,
        board.divideBy,
        board.createdAt,
        board.updatedAt,
      ).lastInsertRowid,
    );

    const groupIds = new Map();
    board.groups.forEach((group, index) => {
      const id = Number(insertGroup.run(boardId, group.name, group.color, index).lastInsertRowid);
      groupIds.set(group.name, id);
    });

    const statusIds = new Map();
    board.statuses.forEach((status, index) => {
      const id = Number(insertStatus.run(boardId, status.name, status.color, index).lastInsertRowid);
      statusIds.set(status.name, id);
    });

    board.items.forEach((item, index) => {
      const statusId = statusIds.get(item.status);
      const groupId = groupIds.get(item.group);
      if (statusId === undefined || groupId === undefined) {
        throw new Error(`Seed item "${item.title}" references an unknown status or group.`);
      }
      const itemId = Number(
        insertItem.run(
          boardId,
          item.title,
          item.quantity ?? '',
          item.dueDate ?? null,
          statusId,
          groupId,
          item.priority,
          item.description ?? '',
          index,
          board.createdAt,
          board.updatedAt,
        ).lastInsertRowid,
      );
      item.assignees.forEach((assigneeName, assigneeIndex) => {
        const personId = personIds.get(assigneeName);
        if (personId === undefined) {
          throw new Error(`Seed item "${item.title}" references an unknown person "${assigneeName}".`);
        }
        insertAssignee.run(itemId, personId, assigneeIndex);
      });
    });
  }
}
