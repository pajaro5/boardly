/**
 * Boardly — Alpine.js application.
 *
 * Implements the client contract in docs/CONTRACT.md:
 *   state fields → getters (filteredItems, laneColumns, laneRows, tableGroups,
 *   dashboard, …) → methods (boards, items, settings, people, DnD, modals,
 *   toasts, CSV, helpers).
 *
 * Registered as `Alpine.data('app', createAppData)`; markup uses
 * `<div id="app" x-data="app">`. The API client lives in ./api.js.
 */
import Alpine from 'alpinejs';
import { api, toErrorMessage } from './api.js';

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const VIEW_IDS = ['main', 'dashboard', 'by-status', 'by-date', 'kanban'];
const DEFAULT_VIEW = 'kanban';

const STORAGE_SIDEBAR = 'boardly.sidebarOpen';
const STORAGE_BOARD = 'boardly.lastBoardId';

const TOAST_MS = 2600;
const MOBILE_BREAKPOINT = 1024;

const FALLBACK_STATUS_COLOR = '#c4c4c4';
const FALLBACK_GROUP_COLOR = '#579bfc';
const COMPLETED_STATUS_PATTERN = /delivered|done|complete/i;
const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 };
const PRIORITY_ORDER_FALLBACK = 99;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Board icon choices for the create/edit board modal (10 emoji, first three fixed by contract). */
const BOARD_ICONS = ['🧁', '🚀', '📋', '🎯', '🎨', '📈', '🛠️', '🌱', '💡', '🎉'];

/** Sort options exposed to the markup (`sortOptions`). */
const SORT_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'title-asc', label: 'Name A–Z' },
  { value: 'title-desc', label: 'Name Z–A' },
  { value: 'due-asc', label: 'Due date (earliest)' },
  { value: 'due-desc', label: 'Due date (latest)' },
  { value: 'priority-desc', label: 'Priority (high first)' },
];

/** Kanban column choices (`kanbanColumnOptions`). */
const KANBAN_COLUMN_OPTIONS = [
  { value: 'status', label: 'Status', color: '#00c875' },
  { value: 'priority', label: 'Priority', color: '#fdab3d' },
];

/** Divide-by choices (`divideOptions`); the one equal to `board.kanbanColumn` is disabled. */
const DIVIDE_OPTIONS = [
  { value: 'group', label: 'Group', color: '#ffcb00' },
  { value: 'status', label: 'Status', color: '#00c875' },
  { value: 'priority', label: 'Priority', color: '#fdab3d' },
];

/** Structure-management palette (v1.3) — same order as the API's STRUCTURE_COLORS. */
const STRUCTURE_COLORS = ['#579bfc', '#00c875', '#fdab3d', '#a25ddc', '#e2445c', '#c4c4c4', '#0086c0', '#ffcb00', '#9cd326', '#ff7575'];
/** Max length of a phase/column name (mirrors the API rule). */
const MAX_STRUCTURE_NAME_LENGTH = 60;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Loose id comparison that tolerates numeric strings (never treats null/undefined as equal). */
function sameId(a, b) {
  if (a == null || b == null) return false;
  return String(a) === String(b);
}

/** Coerce a form/API value into a finite numeric id, or `null` when it is not one. */
function toId(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Sort-safe numeric id. */
function numericId(entry) {
  const number = Number(entry && entry.id);
  return Number.isFinite(number) ? number : 0;
}

/** Position of a group/status/priority/item; missing positions sort first. */
function positionOf(entry) {
  const number = Number(entry && entry.position);
  return Number.isFinite(number) ? number : 0;
}

/**
 * Natural ordering used for groups, statuses, priorities and items:
 * `position` ascending, then id ascending (priority rank for priority options).
 * Returns a new array and never mutates the input.
 */
function sortByPosition(list) {
  const source = Array.isArray(list) ? list : [];
  return source
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const byPosition = positionOf(a.entry) - positionOf(b.entry);
      if (byPosition !== 0) return byPosition;
      const aRank = PRIORITY_RANK[a.entry && a.entry.value];
      const bRank = PRIORITY_RANK[b.entry && b.entry.value];
      if (aRank !== undefined && bRank !== undefined && aRank !== bRank) return aRank - bRank;
      const aId = Number(a.entry && a.entry.id);
      const bId = Number(b.entry && b.entry.id);
      if (Number.isFinite(aId) && Number.isFinite(bId) && aId !== bId) return aId - bId;
      if (a.entry && a.entry.value != null && b.entry && b.entry.value != null) {
        const byValue = String(a.entry.value).localeCompare(String(b.entry.value));
        if (byValue !== 0) return byValue;
      }
      return a.index - b.index;
    })
    .map((wrapped) => wrapped.entry);
}

/** Canonical item order: position asc, id asc. */
function compareItemsByPosition(a, b) {
  return positionOf(a) - positionOf(b) || numericId(a) - numericId(b);
}

/**
 * Default color for a new phase/column (v1.3): the first palette color not
 * already used by an entry of the same kind. When all ten are taken, fall
 * back to `palette[count % palette.length]` — mirroring the API's rule.
 * Colors are compared case-insensitively.
 */
function nextStructureColorValue(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const used = new Set(list.map((entry) => String((entry && entry.color) || '').toLowerCase()));
  for (const color of STRUCTURE_COLORS) {
    if (!used.has(color)) return color;
  }
  return STRUCTURE_COLORS[list.length % STRUCTURE_COLORS.length];
}

/** `YYYY-MM-DD` key for an item's valid due date, or `null` when it has none/invalid. */
function dueKey(item) {
  if (!item || !item.dueDate) return null;
  const date = parseIsoDate(item.dueDate);
  if (!date) return null;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Return the filtered/sorted item list according to `sortBy`.
 * Never mutates the input array; item objects are returned as-is.
 */
function sortItems(list, sortBy) {
  const items = Array.isArray(list) ? list.slice() : [];
  const byPosition = (a, b) => compareItemsByPosition(a, b);
  switch (sortBy) {
    case 'title-asc':
      return items.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')) || byPosition(a, b));
    case 'title-desc':
      return items.sort((a, b) => String(b.title || '').localeCompare(String(a.title || '')) || byPosition(a, b));
    case 'due-asc':
      return items.sort((a, b) => {
        const aKey = dueKey(a);
        const bKey = dueKey(b);
        if (aKey && bKey) return aKey.localeCompare(bKey) || byPosition(a, b);
        if (aKey) return -1; // dated items before undated
        if (bKey) return 1;
        return byPosition(a, b);
      });
    case 'due-desc':
      return items.sort((a, b) => {
        const aKey = dueKey(a);
        const bKey = dueKey(b);
        if (aKey && bKey) return bKey.localeCompare(aKey) || byPosition(a, b);
        if (aKey) return -1; // undated items still go last
        if (bKey) return 1;
        return byPosition(a, b);
      });
    case 'priority-desc':
      return items.sort((a, b) => {
        const aRank = PRIORITY_RANK[a.priority] === undefined ? PRIORITY_ORDER_FALLBACK : PRIORITY_RANK[a.priority];
        const bRank = PRIORITY_RANK[b.priority] === undefined ? PRIORITY_ORDER_FALLBACK : PRIORITY_RANK[b.priority];
        return aRank - bRank || byPosition(a, b);
      });
    case 'default':
    default:
      return items.sort(byPosition);
  }
}

/** Parse `YYYY-MM-DD` as a *local* calendar date (avoids UTC off-by-one bugs). */
function parseIsoDate(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const text = String(value).trim();
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/** `"Feb 3"` (or `''`). */
function formatDateValue(value) {
  const date = parseIsoDate(value);
  if (!date) return '';
  return `${MONTHS_SHORT[date.getMonth()]} ${date.getDate()}`;
}

/** `"Feb 3, 2027"` (or `''`). */
function formatDateLongValue(value) {
  const date = parseIsoDate(value);
  if (!date) return '';
  return `${MONTHS_SHORT[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** True when a status name counts as "completed" (`Delivered`, `Done`, `Complete`, …). */
function isCompletedName(name) {
  return COMPLETED_STATUS_PATTERN.test(String(name || ''));
}

/** Toggle membership, returning a new array (never mutates the input). */
function toggleInArray(list, value) {
  const current = Array.isArray(list) ? list : [];
  return current.some((entry) => entry === value)
    ? current.filter((entry) => entry !== value)
    : [...current, value];
}

/** Escape one CSV cell (RFC 4180 style quoting). */
function csvCell(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/* ------------------------------ Browser shims ----------------------------- */

function safeGetStorage(key) {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage.getItem(key);
  } catch {
    /* localStorage may be unavailable (private mode, sandboxed iframes) */
  }
  return null;
}

function safeSetStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) localStorage.setItem(key, value);
  } catch {
    /* ignore quota / availability errors */
  }
}

function safeRemoveStorage(key) {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Board id encoded in the URL hash (`#board-<id>`), used for shareable deep links. */
function boardIdFromLocation() {
  try {
    if (typeof window === 'undefined' || !window || !window.location) return null;
    let hash = typeof window.location.hash === 'string' ? window.location.hash : '';
    if (!hash && typeof window.location.href === 'string') {
      const index = window.location.href.indexOf('#');
      if (index !== -1) hash = window.location.href.slice(index);
    }
    const match = /^#board-(\d+)$/.exec(hash);
    return match ? toId(match[1]) : null;
  } catch {
    return null;
  }
}

/**
 * Reflect the active board in the URL (`#board-<id>`) with replaceState so
 * Share copies a link that reopens the same project, without adding history
 * entries or reloading. Safe no-op in tests/unsupported environments.
 */
function syncBoardHash(boardId) {
  try {
    if (typeof window === 'undefined' || !window || !window.location) return;
    const id = toId(boardId);
    const hash = id == null ? '' : `#board-${id}`;
    if (window.history && typeof window.history.replaceState === 'function') {
      const pathname = typeof window.location.pathname === 'string' ? window.location.pathname : '/';
      const search = typeof window.location.search === 'string' ? window.location.search : '';
      window.history.replaceState(null, '', `${pathname}${search}${hash}`);
    } else if (window.location && typeof window.location === 'object') {
      window.location.hash = hash;
    }
  } catch {
    /* URL sync is a convenience only; never break board loading */
  }
}

/** Desktop viewport check (true when there is no window, e.g. during tests). */
function isDesktopViewport() {
  if (typeof window === 'undefined' || window == null) return true;
  const width = Number(window.innerWidth);
  return Number.isFinite(width) ? width >= MOBILE_BREAKPOINT : true;
}

function setDocumentTitleValue(name) {
  try {
    if (typeof document !== 'undefined' && document) document.title = name ? `${name} · Boardly` : 'Boardly';
  } catch {
    /* ignore */
  }
}

/** Copy text to the clipboard; silently falls back to `execCommand('copy')`. */
async function copyTextToClipboard(text) {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    if (typeof document === 'undefined' || !document || !document.body) return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.left = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    if (typeof area.select === 'function') area.select();
    if (typeof area.setSelectionRange === 'function') area.setSelectionRange(0, text.length);
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    area.remove();
    return !!ok;
  } catch {
    return false;
  }
}

/** Trigger a client-side file download for text content. */
function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('This browser cannot create downloads.');
  }
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }, 1500);
  }
}

/* --------------------------- Modal state factories ------------------------ */

function blankItemModal() {
  return {
    open: false,
    mode: 'create',
    itemId: null,
    title: '',
    quantity: '',
    dueDate: '',
    statusId: null,
    groupId: null,
    priority: 'Medium',
    assigneeIds: [],
    description: '',
    error: '',
    saving: false,
  };
}

function blankBoardModal() {
  return { open: false, mode: 'create', name: '', icon: '📋', error: '', saving: false };
}

function blankInviteModal() {
  return {
    open: false,
    name: '',
    role: '',
    error: '',
    saving: false,
    editingId: null,
    editName: '',
    editRole: '',
    editError: '',
    editSaving: false,
  };
}

function blankStructureEdit() {
  return { kind: '', id: null, name: '', color: '#579bfc', error: '', saving: false };
}

function blankStructureEntry() {
  return { name: '', color: '#579bfc', error: '', saving: false };
}

function blankConfirmDialog() {
  return {
    open: false,
    type: '',
    personId: null,
    structureKind: null,
    structureId: null,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    tone: 'danger',
  };
}

/* ----------------------- Module-scoped runtime state ----------------------- */
/* One Boardly app instance per page; these are deliberately not reactive.     */

let toastTimer = null;
let confirmBusy = false;
let settingsSeq = 0;

/* -------------------------------------------------------------------------- */
/* Alpine data factory                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Build the reactive state, getters and methods for `Alpine.data('app', …)`.
 * Exported so the logic can be unit tested without a browser.
 */
export function createAppData() {
  return {
    /* ------------------------------ State ------------------------------- */
    loading: true,
    loadError: '',
    boards: [],
    board: null,
    groups: [],
    statuses: [],
    priorities: [],
    people: [],
    currentUser: null,
    items: [],
    view: DEFAULT_VIEW,
    search: '',
    selectedPersonIds: [],
    filterStatusIds: [],
    filterPriorityValues: [],
    filterGroupIds: [],
    sortBy: 'default',
    openMenu: '',
    sidebarOpen: true,
    settingsCardOpen: true,
    collapsedRows: [],
    dragItemId: null,
    dragOverKey: '',
    dragOverCard: null, // v1.4: null | { itemId: <target card id>, position: 'before' | 'after' }
    itemModal: blankItemModal(),
    boardModal: blankBoardModal(),
    inviteModal: blankInviteModal(),
    // v1.3 — phases (groups) & columns (statuses) management.
    structureModalOpen: false,
    structureBusy: false,
    structureEdit: blankStructureEdit(),
    newPhase: blankStructureEntry(),
    newColumn: blankStructureEntry(),
    confirmDialog: blankConfirmDialog(),
    toast: { show: false, message: '', tone: 'success' },
    // Constants exposed to the markup.
    boardIcons: BOARD_ICONS,
    sortOptions: SORT_OPTIONS,
    structureColors: STRUCTURE_COLORS,

    /* ----------------------------- Get · UI ----------------------------- */
    get hasActiveFilters() {
      return (
        String(this.search || '').trim() !== '' ||
        this.selectedPersonIds.length > 0 ||
        this.filterStatusIds.length > 0 ||
        this.filterPriorityValues.length > 0 ||
        this.filterGroupIds.length > 0
      );
    },

    get activeFilterCount() {
      let count = String(this.search || '').trim() !== '' ? 1 : 0;
      count += this.selectedPersonIds.length;
      count += this.filterStatusIds.length;
      count += this.filterPriorityValues.length;
      count += this.filterGroupIds.length;
      return count;
    },

    get sortActive() {
      return this.sortBy !== 'default';
    },

    /**
     * `items` narrowed by the search box and the four filters, then sorted.
     * Search matches title, quantity, description, status name, group name,
     * priority and assignee names (case-insensitive substring).
     */
    get filteredItems() {
      const items = Array.isArray(this.items) ? this.items : [];
      if (items.length === 0) return [];

      const query = String(this.search || '').trim().toLowerCase();
      const personIds = this.selectedPersonIds || [];
      const statusIds = this.filterStatusIds || [];
      const priorityValues = this.filterPriorityValues || [];
      const groupIds = this.filterGroupIds || [];

      // Small lookup maps so the filter is a single pass over the items.
      const statusNames = new Map();
      for (const status of this.statuses || []) statusNames.set(String(status.id), status.name || '');
      const groupNames = new Map();
      for (const group of this.groups || []) groupNames.set(String(group.id), group.name || '');
      const peopleById = new Map();
      for (const person of this.allPeople()) peopleById.set(String(person.id), person);

      const matches = (item) => {
        if (personIds.length > 0) {
          const ids = Array.isArray(item.assigneeIds) ? item.assigneeIds : [];
          if (!ids.some((id) => personIds.some((selected) => sameId(selected, id)))) return false;
        }
        if (statusIds.length > 0 && !statusIds.some((id) => sameId(id, item.statusId))) return false;
        if (priorityValues.length > 0 && !priorityValues.includes(item.priority)) return false;
        if (groupIds.length > 0 && !groupIds.some((id) => sameId(id, item.groupId))) return false;
        if (query) {
          const names = [];
          for (const person of Array.isArray(item.assignees) ? item.assignees : []) {
            if (person && person.name) names.push(person.name);
          }
          for (const id of Array.isArray(item.assigneeIds) ? item.assigneeIds : []) {
            const person = peopleById.get(String(id));
            if (person && person.name) names.push(person.name);
          }
          const haystack = [
            item.title,
            item.quantity,
            item.description,
            statusNames.get(String(item.statusId)) || '',
            groupNames.get(String(item.groupId)) || '',
            item.priority || '',
            names.join(' '),
          ]
            .map((part) => (part == null ? '' : String(part)))
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(query)) return false;
        }
        return true;
      };

      return sortItems(items.filter(matches), this.sortBy);
    },

    /** Kanban lane definitions for the current board's Kanban column. */
    get laneColumns() {
      const column = this.board && this.board.kanbanColumn === 'priority' ? 'priority' : 'status';
      if (column === 'priority') {
        return sortByPosition(this.priorities || []).map((priority) => ({
          key: `priority-${priority.value}`,
          kind: 'priority',
          value: priority.value,
          label: priority.label || priority.value || '',
          color: priority.color || '#fdab3d',
        }));
      }
      return sortByPosition(this.statuses || []).map((status) => ({
        key: `status-${status.id}`,
        kind: 'status',
        value: status.id,
        label: status.name || '',
        color: status.color || FALLBACK_STATUS_COLOR,
      }));
    },

    /**
     * Swimlane rows for the Kanban view, built from `filteredItems`.
     *
     * Every configured row (group/status/priority, natural position order) is
     * present even when it has no matching items, and every lane column is
     * present in every row, so the board always shows the full lane grid.
     * When divide is disabled there is exactly one row (`key: 'all'`, kind
     * `'none'`). `dropKey` is unique per row/lane (`<row.key>::<column.key>`).
     */
    get laneRows() {
      const columns = this.laneColumns;
      const items = this.filteredItems;

      const buildRow = (key, kind, value, label, color, rowItems) => {
        const total = rowItems.length;
        const lanes = columns.map((column) => {
          const laneItems = rowItems.filter((item) => laneMatchesColumn(item, column));
          const count = laneItems.length;
          return {
            key: column.key,
            dropKey: `${key}::${column.key}`,
            column,
            items: laneItems,
            count,
            pct: total > 0 ? (count / total) * 100 : 0,
          };
        });
        return { key, kind, value, label, color, count: total, items: rowItems, lanes };
      };

      if (!this.board || !this.board.divideEnabled) {
        return [buildRow('all', 'none', null, '', FALLBACK_GROUP_COLOR, items)];
      }

      const divideBy = this.board.divideBy;
      if (divideBy === 'status') {
        return sortByPosition(this.statuses || []).map((status) => {
          const rowItems = items.filter((item) => sameId(item.statusId, status.id));
          return buildRow(`status-${status.id}`, 'status', status.id, status.name || '', status.color || FALLBACK_GROUP_COLOR, rowItems);
        });
      }
      if (divideBy === 'priority') {
        return sortByPosition(this.priorities || []).map((priority) => {
          const rowItems = items.filter((item) => item.priority === priority.value);
          return buildRow(`priority-${priority.value}`, 'priority', priority.value, priority.label || priority.value || '', priority.color || '#fdab3d', rowItems);
        });
      }
      // Default / fallback: group swimlanes.
      return sortByPosition(this.groups || []).map((group) => {
        const rowItems = items.filter((item) => sameId(item.groupId, group.id));
        return buildRow(`group-${group.id}`, 'group', group.id, group.name || '', group.color || FALLBACK_GROUP_COLOR, rowItems);
      });
    },

    get showPriorityOnCards() {
      const board = this.board;
      if (!board) return false;
      return board.kanbanColumn === 'priority' || (!!board.divideEnabled && board.divideBy === 'priority');
    },

    /** Table grouping for the Main Table / Group By Status / Grouped by Date views. */
    get tableGroups() {
      const items = this.filteredItems;

      if (this.view === 'main') {
        return [{ key: 'all', kind: 'none', label: '', color: FALLBACK_GROUP_COLOR, count: items.length, items }];
      }

      if (this.view === 'by-status') {
        return sortByPosition(this.statuses || [])
          .map((status) => {
            const groupItems = items.filter((item) => sameId(item.statusId, status.id));
            return {
              key: `status-${status.id}`,
              kind: 'status',
              label: status.name || '',
              color: status.color || FALLBACK_GROUP_COLOR,
              count: groupItems.length,
              items: groupItems,
            };
          })
          .filter((group) => group.count > 0);
      }

      if (this.view === 'by-date') {
        const dated = new Map();
        const undated = [];
        for (const item of items) {
          const key = dueKey(item);
          if (!key) {
            undated.push(item);
            continue;
          }
          if (!dated.has(key)) dated.set(key, []);
          dated.get(key).push(item);
        }
        const groups = [...dated.keys()].sort().map((key) => {
          const groupItems = dated.get(key);
          return {
            key: `date-${key}`,
            kind: 'date',
            label: formatDateLongValue(key),
            color: FALLBACK_GROUP_COLOR,
            count: groupItems.length,
            items: groupItems,
          };
        });
        if (undated.length > 0) {
          groups.push({
            key: 'date-none',
            kind: 'date',
            label: 'No due date',
            color: FALLBACK_GROUP_COLOR,
            count: undated.length,
            items: undated,
          });
        }
        return groups;
      }

      return [];
    },

    get showTableGroupHeaders() {
      return this.view === 'by-status' || this.view === 'by-date';
    },

    /** Dashboard metrics, all derived from `filteredItems` (+ workspace people). */
    get dashboard() {
      const items = this.filteredItems;
      const total = items.length;
      const statuses = sortByPosition(this.statuses || []);
      const statusNames = new Map();
      for (const status of statuses) statusNames.set(String(status.id), status.name || '');

      const completed = items.filter((item) => isCompletedName(statusNames.get(String(item.statusId)) || '')).length;
      const highPriority = items.filter((item) => item.priority === 'High').length;
      const team = this.allPeople();
      const teamCount = team.length;
      const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

      const statusBreakdown = statuses.map((status) => {
        const count = items.filter((item) => sameId(item.statusId, status.id)).length;
        return {
          id: status.id,
          name: status.name || '',
          color: status.color || FALLBACK_STATUS_COLOR,
          count,
          pct: total > 0 ? Math.round((count / total) * 100) : 0,
        };
      });

      const workloadCounts = team
        .map((person) => ({
          person,
          count: items.filter((item) => Array.isArray(item.assigneeIds) && item.assigneeIds.some((id) => sameId(id, person.id))).length,
        }))
        .filter((entry) => entry.count > 0);
      const highestCount = workloadCounts.reduce((max, entry) => Math.max(max, entry.count), 0);
      const workload = workloadCounts
        .map((entry) => ({
          person: entry.person,
          count: entry.count,
          pct: highestCount > 0 ? Math.round((entry.count / highestCount) * 100) : 0,
        }))
        .sort((a, b) => b.count - a.count || String(a.person.name || '').localeCompare(String(b.person.name || '')));

      const upcoming = items
        .map((item, index) => ({ item, key: dueKey(item), index }))
        .filter((entry) => entry.key != null)
        .sort((a, b) => a.key.localeCompare(b.key) || a.index - b.index)
        .slice(0, 6)
        .map((entry) => entry.item);

      return {
        total,
        completed,
        open: total - completed,
        highPriority,
        teamCount,
        completionRate,
        statusBreakdown,
        workload,
        upcoming,
      };
    },

    get kanbanColumnOptions() {
      return KANBAN_COLUMN_OPTIONS;
    },

    get divideOptions() {
      const active = this.board ? this.board.kanbanColumn : null;
      return DIVIDE_OPTIONS.map((option) => ({ ...option, disabled: option.value === active }));
    },

    get kanbanColumnLabel() {
      const value = this.board ? this.board.kanbanColumn : 'status';
      const option = KANBAN_COLUMN_OPTIONS.find((entry) => entry.value === value);
      return option ? option.label : 'Status';
    },

    get divideLabel() {
      const value = this.board ? this.board.divideBy : 'group';
      const option = DIVIDE_OPTIONS.find((entry) => entry.value === value);
      return option ? option.label : 'Group';
    },

    /* --------------------------- Lifecycle / shell ---------------------- */

    /** Alpine calls this automatically when `x-data="app"` initialises. */
    async init() {
      const storedSidebar = safeGetStorage(STORAGE_SIDEBAR);
      if (storedSidebar === '0') this.sidebarOpen = false;
      else if (storedSidebar === '1') this.sidebarOpen = true;
      else this.sidebarOpen = isDesktopViewport(); // no preference yet: desktop open, phones closed
      await this.loadApp();
    },

    /** Fetch the board list and the last-used (or first) board. */
    async loadApp() {
      this.loading = true;
      this.loadError = '';
      try {
        const boardsRes = await api.get('/api/boards');
        const boards = boardsRes && Array.isArray(boardsRes.boards) ? boardsRes.boards : [];
        if (boards.length === 0) throw new Error('No boards were found. Try resetting the demo data.');
        const storedId = toId(safeGetStorage(STORAGE_BOARD));
        const linkedId = boardIdFromLocation();
        // A shared link (#board-2) wins over this browser's last-used board.
        const chosen =
          boards.find((entry) => sameId(entry.id, linkedId)) ||
          boards.find((entry) => sameId(entry.id, storedId)) ||
          boards[0];
        const payload = await api.get(`/api/boards/${chosen.id}`);
        if (!payload || !payload.board) throw new Error('The board came back in an unexpected format.');

        this.boards = boards;
        this.applyBoardPayload(payload);
        this.view = VIEW_IDS.includes(this.view) ? this.view : DEFAULT_VIEW;
        this.resetTransientUi();
        this.persistBoardId(payload.board.id != null ? payload.board.id : chosen.id);
        this.setDocumentTitle();
        this.loading = false;
        this.loadError = '';
        this.revealActiveTab();
      } catch (error) {
        this.loading = false;
        this.loadError = toErrorMessage(error, 'Could not load your boards. Please try again.');
      }
    },

    /** Refresh `boards` summaries without touching the current board. */
    async refreshBoards() {
      try {
        const res = await api.get('/api/boards');
        if (res && Array.isArray(res.boards)) {
          this.boards = res.boards;
          return true;
        }
      } catch {
        /* Keep the previous summaries; callers show their own errors/toasts. */
      }
      return false;
    },

    /**
     * Switch to another board. Resets search/filters/menus/collapsed rows/drag
     * state and closes modals; keeps `view` (validated) and `sidebarOpen`.
     * On failure the previous board state stays untouched and an error toast
     * is shown.
     */
    async loadBoard(id) {
      const boardId = toId(id);
      if (boardId == null) return false;
      try {
        const payload = await api.get(`/api/boards/${boardId}`);
        if (!payload || !payload.board) throw new Error('The board came back in an unexpected format.');

        this.applyBoardPayload(payload);
        this.view = VIEW_IDS.includes(this.view) ? this.view : DEFAULT_VIEW;

        // Board-scoped transient state is reset on every switch.
        this.search = '';
        this.selectedPersonIds = [];
        this.filterStatusIds = [];
        this.filterPriorityValues = [];
        this.filterGroupIds = [];
        this.resetTransientUi();

        this.persistBoardId(payload.board.id != null ? payload.board.id : boardId);
        this.setDocumentTitle();
        this.revealActiveTab();
        return true;
      } catch (error) {
        this.showToast(toErrorMessage(error, 'Could not load that board. Please try again.'), 'error');
        return false;
      }
    },

    /** Re-fetch the current board and apply its payload, keeping filters/view/menus. */
    async reloadBoardState() {
      const boardId = this.board ? toId(this.board.id) : null;
      if (boardId == null) return false;
      try {
        const payload = await api.get(`/api/boards/${boardId}`);
        if (!payload || !payload.board) return false;
        this.applyBoardPayload(payload);
        this.setDocumentTitle();
        return true;
      } catch {
        return false;
      }
    },

    /** Close every menu, popover, modal and drag state (used by full loads). */
    resetTransientUi() {
      this.openMenu = '';
      this.collapsedRows = [];
      this.dragItemId = null;
      this.dragOverKey = '';
      this.dragOverCard = null;
      this.itemModal = blankItemModal();
      this.boardModal = blankBoardModal();
      this.inviteModal = blankInviteModal();
      this.structureModalOpen = false;
      this.structureBusy = false;
      this.structureEdit = blankStructureEdit();
      this.newPhase = blankStructureEntry();
      this.newColumn = blankStructureEntry();
      this.confirmDialog = blankConfirmDialog();
    },

    /** Apply a board-state payload (GET/POST/PATCH board responses). */
    applyBoardPayload(payload) {
      const data = payload && typeof payload === 'object' ? payload : {};
      const board = data.board && typeof data.board === 'object' ? data.board : null;
      if (board) this.board = { ...board };
      this.groups = Array.isArray(data.groups) ? data.groups.map((group) => ({ ...group })) : [];
      this.statuses = Array.isArray(data.statuses) ? data.statuses.map((status) => ({ ...status })) : [];
      this.priorities = Array.isArray(data.priorities) ? data.priorities.map((priority) => ({ ...priority })) : [];
      if (Array.isArray(data.people)) this.people = data.people.map((person) => ({ ...person }));
      if (data.currentUser && typeof data.currentUser === 'object') this.currentUser = { ...data.currentUser };
      this.items = sortByPosition((Array.isArray(data.items) ? data.items : []).map((item) => this.hydrateItem(item)));
      this.syncBoardSummary(this.board, data.meta);
    },

    /** Keep the sidebar `boards` summaries in step with a fresh board payload. */
    syncBoardSummary(board, meta) {
      if (!board || !Array.isArray(this.boards) || this.boards.length === 0) return;
      const index = this.boards.findIndex((entry) => sameId(entry.id, board.id));
      if (index === -1) return;
      const summary = { ...this.boards[index] };
      if (board.name != null) summary.name = board.name;
      if (board.icon != null) summary.icon = board.icon;
      if (board.updatedAt) summary.updatedAt = board.updatedAt;
      if (meta && meta.itemCount != null && Number.isFinite(Number(meta.itemCount))) {
        summary.itemCount = Number(meta.itemCount);
      }
      const next = this.boards.slice();
      next.splice(index, 1, summary);
      this.boards = next;
    },

    /**
     * Fill in the derived fields the markup relies on (`assignees`/
     * `assigneeIds` arrays) so cards can never crash on a partial item, while
     * preserving every field the API returned.
     */
    hydrateItem(item) {
      if (!item || typeof item !== 'object') return item;
      const assignees = (Array.isArray(item.assignees) ? item.assignees : []).filter(Boolean);
      let assigneeIds = (Array.isArray(item.assigneeIds) ? item.assigneeIds : []).map(Number).filter(Number.isFinite);
      if (assignees.length > 0) {
        if (assigneeIds.length === 0) assigneeIds = assignees.map((person) => Number(person.id)).filter(Number.isFinite);
      } else if (assigneeIds.length > 0) {
        const byId = new Map(this.allPeople().map((person) => [String(person.id), person]));
        for (const id of assigneeIds) {
          const person = byId.get(String(id));
          if (person) assignees.push(person);
        }
      }
      return {
        ...item,
        quantity: item.quantity == null ? '' : item.quantity,
        description: item.description == null ? '' : item.description,
        dueDate: item.dueDate || null,
        priority: PRIORITY_RANK[item.priority] === undefined ? item.priority || 'Medium' : item.priority,
        assigneeIds,
        assignees,
      };
    },

    /** Replace an item in `items` (or insert it), keeping canonical order. */
    replaceItem(item) {
      if (!item || typeof item !== 'object') return;
      const normalized = this.hydrateItem(item);
      const current = Array.isArray(this.items) ? this.items.slice() : [];
      const index = current.findIndex((entry) => sameId(entry.id, normalized.id));
      if (index === -1) current.push(normalized);
      else current.splice(index, 1, normalized);
      this.items = sortByPosition(current);
    },

    persistBoardId(id) {
      const boardId = toId(id);
      if (boardId != null) {
        safeSetStorage(STORAGE_BOARD, String(boardId));
        syncBoardHash(boardId);
      }
    },

    setDocumentTitle() {
      setDocumentTitleValue(this.board ? this.board.name : '');
    },

    setView(id) {
      this.view = VIEW_IDS.includes(id) ? id : DEFAULT_VIEW;
      this.openMenu = '';
      this.revealActiveTab();
    },

    /**
     * Keep the active tab visible when the tabs row scrolls horizontally
     * (narrow/mobile screens). Scrolls only the `.view-tabs` scroller itself —
     * never the page — so revealing "Kanban" on load cannot jump the board
     * vertically. Runs after Alpine has flushed the active class/layout.
     */
    revealActiveTab() {
      const run = () => {
        try {
          if (typeof document === 'undefined' || !document) return;
          const tab = document.querySelector('.view-tab.is-active');
          if (!tab) return;
          const scroller = typeof tab.closest === 'function' ? tab.closest('.view-tabs') : null;
          if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 1) return; // nothing to scroll
          const tabRect = tab.getBoundingClientRect();
          const boxRect = scroller.getBoundingClientRect();
          if (!tabRect.width || !boxRect.width) return;
          const tabLeft = tabRect.left - boxRect.left + scroller.scrollLeft;
          const tabRight = tabLeft + tabRect.width;
          const margin = 12;
          const fullyVisible = tabLeft >= scroller.scrollLeft + margin && tabRight <= scroller.scrollLeft + scroller.clientWidth - margin;
          if (fullyVisible) return;
          const target = tabLeft - (scroller.clientWidth - tabRect.width) / 2;
          scroller.scrollLeft = Math.max(0, Math.min(target, scroller.scrollWidth - scroller.clientWidth));
        } catch {
          /* purely cosmetic: never let this break an interaction */
        }
      };
      try {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            run();
            requestAnimationFrame(run); // second pass catches late layout/transition changes
          });
        } else {
          setTimeout(run, 0);
        }
      } catch {
        run();
      }
    },

    toggleSidebar() {
      this.sidebarOpen = !this.sidebarOpen;
      safeSetStorage(STORAGE_SIDEBAR, this.sidebarOpen ? '1' : '0');
    },

    /** Collapse/expand the "Kanban" settings card inside the sidebar. */
    toggleSettingsCard() {
      this.settingsCardOpen = !this.settingsCardOpen;
    },

    closeSidebar() {
      this.sidebarOpen = false;
      safeSetStorage(STORAGE_SIDEBAR, '0');
    },

    toggleMenu(name) {
      this.openMenu = this.openMenu === name ? '' : name;
    },

    /**
     * Close the open popover. Markup may pass the click event from a
     * `@click.outside` wrapper: because every menu wrapper has its own
     * `click.outside`, a click on a trigger or inside a popover also reaches
     * the *other* wrappers' handlers — those calls must be ignored, otherwise
     * menus would close themselves the moment they open. Calls without an
     * event (buttons, "Done", methods) always close.
     */
    closeMenus(event) {
      if (event && event.target && typeof event.target.closest === 'function') {
        const insideMenuUi = event.target.closest('.popover, .select-menu, .board-switcher, .toolbar-menu-wrap, .select-wrap');
        if (insideMenuUi) return;
      }
      this.openMenu = '';
    },

    /**
     * Escape: close popover → confirm → item modal → board modal → structure
     * modal → invite → mobile sidebar. (A modal that is saving ignores the
     * close, so Escape is a no-op for it.)
     */
    onEscape() {
      if (this.openMenu) {
        this.openMenu = '';
        return;
      }
      if (this.confirmDialog && this.confirmDialog.open) {
        this.closeConfirm();
        return;
      }
      if (this.itemModal && this.itemModal.open) {
        this.closeItemModal();
        return;
      }
      if (this.boardModal && this.boardModal.open) {
        this.closeBoardModal();
        return;
      }
      if (this.structureModalOpen) {
        this.closeStructureModal();
        return;
      }
      if (this.inviteModal && this.inviteModal.open) {
        this.closeInviteModal();
        return;
      }
      if (!isDesktopViewport() && this.sidebarOpen) this.closeSidebar();
    },

    /* -------------------------------- Toasts ----------------------------- */

    showToast(message, tone = 'success') {
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      this.toast.show = true;
      this.toast.message = message == null ? '' : String(message);
      this.toast.tone = tone || 'success';
      toastTimer = setTimeout(() => {
        toastTimer = null;
        this.toast.show = false;
      }, TOAST_MS);
    },

    dismissToast() {
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      this.toast.show = false;
    },

    /* --------------------------- Share & export -------------------------- */

    /** Copy the current URL and confirm with a toast (clipboard failures are silent). */
    async shareBoard() {
      this.closeMenus();
      let url = '';
      try {
        if (typeof window !== 'undefined' && window && window.location) url = String(window.location.href || '');
      } catch {
        url = '';
      }
      await copyTextToClipboard(url);
      this.showToast('Board link copied');
    },

    /** Download the currently filtered/sorted items as a CSV file. */
    exportCsv() {
      this.closeMenus();
      const items = this.filteredItems;
      const header = ['Item', 'Quantity', 'Due date', 'Status', 'Priority', 'Group', 'Assignees'];
      const lines = [header.map(csvCell).join(',')];
      for (const item of items) {
        lines.push(
          [
            item.title || '',
            item.quantity || '',
            item.dueDate ? this.formatDateLong(item.dueDate) : '',
            this.statusName(item.statusId),
            item.priority || '',
            this.groupName(item.groupId),
            this.assigneesFor(item)
              .map((person) => person.name)
              .filter(Boolean)
              .join(', '),
          ]
            .map(csvCell)
            .join(','),
        );
      }
      const csv = `${lines.join('\r\n')}\r\n`;
      // Keep the board name readable in the download ("ABC February Catering.csv"),
      // only stripping characters that filesystems reject.
      const boardName = String((this.board && this.board.name) || 'Boardly').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim() || 'Boardly';
      try {
        downloadTextFile(`${boardName}.csv`, csv, 'text/csv;charset=utf-8;');
      } catch {
        this.showToast('Could not export the CSV. Please try again.', 'error');
        return;
      }
      this.showToast('CSV exported');
    },

    /* ---------------------------- Date & colour -------------------------- */

    formatDate(iso) {
      return formatDateValue(iso);
    },

    formatDateLong(iso) {
      return formatDateLongValue(iso);
    },

    /** Local date + time for the Activity section, e.g. "Dec 20, 2026, 6:42 PM". */
    formatDateTime(iso) {
      if (!iso) return '';
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '';
      try {
        return new Intl.DateTimeFormat('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        }).format(date);
      } catch {
        return date.toLocaleString();
      }
    },

    /** Due date before today's local midnight and not in a completed status. */
    isOverdue(item) {
      if (!item || !item.dueDate) return false;
      const date = parseIsoDate(item.dueDate);
      if (!date) return false;
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      if (date.getTime() >= today.getTime()) return false;
      return !isCompletedName(this.statusName(item.statusId));
    },

    statusColor(id) {
      const status = (this.statuses || []).find((entry) => sameId(entry.id, id));
      return status && status.color ? status.color : FALLBACK_STATUS_COLOR;
    },

    statusName(id) {
      const status = (this.statuses || []).find((entry) => sameId(entry.id, id));
      return status && status.name ? status.name : '';
    },

    groupColor(id) {
      const group = (this.groups || []).find((entry) => sameId(entry.id, id));
      return group && group.color ? group.color : FALLBACK_GROUP_COLOR;
    },

    groupName(id) {
      const group = (this.groups || []).find((entry) => sameId(entry.id, id));
      return group && group.name ? group.name : '';
    },

    priorityColor(value) {
      const priority = (this.priorities || []).find((entry) => entry.value === value);
      return priority && priority.color ? priority.color : FALLBACK_STATUS_COLOR;
    },

    /* --------------------------- Small lookups --------------------------- */

    /** All workspace people; guarantees `currentUser` is included exactly once. */
    allPeople() {
      const list = Array.isArray(this.people) ? this.people.filter(Boolean) : [];
      if (this.currentUser && !list.some((person) => sameId(person.id, this.currentUser.id))) {
        return [...list, this.currentUser];
      }
      return list;
    },

    personById(id) {
      return this.allPeople().find((person) => sameId(person.id, id)) || null;
    },

    itemById(id) {
      return (this.items || []).find((item) => sameId(item.id, id)) || null;
    },

    /** Assignee person objects for an item, falling back to `assigneeIds` lookups. */
    assigneesFor(item) {
      if (!item) return [];
      if (Array.isArray(item.assignees) && item.assignees.length > 0) return item.assignees.filter(Boolean);
      const ids = Array.isArray(item.assigneeIds) ? item.assigneeIds : [];
      return ids.map((id) => this.personById(id)).filter(Boolean);
    },

    onBoardId() {
      return this.board ? toId(this.board.id) : null;
    },

    /* --------------------------- Board switching ------------------------- */

    async switchBoard(id) {
      const boardId = toId(id);
      this.closeMenus();
      if (boardId == null) return false;
      if (this.board && sameId(this.board.id, boardId)) return true;
      return this.loadBoard(boardId);
    },

    toggleRow(rowKey) {
      if (rowKey == null) return;
      this.collapsedRows = this.collapsedRows.includes(rowKey)
        ? this.collapsedRows.filter((key) => key !== rowKey)
        : [...this.collapsedRows, rowKey];
    },

    /* ------------------------------- Settings ---------------------------- */

    /**
     * Persist a board-settings patch. The returned board-state payload is the
     * source of truth and is applied immediately (re-syncing board, lanes,
     * rows and items while preserving filters/view/collapsed rows). Only the
     * latest settings request applies its response; on failure the board
     * state is re-fetched and an error toast is shown.
     */
    async commitBoardSettings(payload, fallbackMessage) {
      const boardId = this.onBoardId();
      if (boardId == null) return false;
      const seq = ++settingsSeq;
      try {
        const res = await api.patch(`/api/boards/${boardId}`, payload);
        if (!res || !res.board) throw new Error('The server returned an unexpected response.');
        if (seq === settingsSeq) this.applyBoardPayload(res);
        return true;
      } catch (error) {
        if (seq === settingsSeq) {
          this.showToast(toErrorMessage(error, fallbackMessage), 'error');
          await this.reloadBoardState(); // revert/confirm against the server's state
          this.syncDivideCheckbox();
        }
        return false;
      }
    },

    /**
     * Keep the native "Divide by" checkbox in step with state. It is bound with
     * `:checked`, so when the browser has already flipped it (user click) and
     * the PATCH fails, the state value never changes and Alpine would not
     * re-apply the binding — this explicitly restores it.
     */
    syncDivideCheckbox() {
      try {
        if (typeof document === 'undefined' || !document) return;
        const input = document.querySelector('[data-testid="divide-checkbox"]');
        if (input) input.checked = !!(this.board && this.board.divideEnabled);
      } catch {
        /* ignore */
      }
    },

    async setKanbanColumn(value) {
      this.closeMenus();
      if (!this.board) return false;
      const next = value === 'priority' ? 'priority' : 'status';
      if (this.board.kanbanColumn === next) return true;
      const payload = { kanbanColumn: next };
      // Never leave divideEnabled + divideBy === kanbanColumn: send both in one PATCH.
      if (this.board.divideEnabled && this.board.divideBy === next) payload.divideBy = 'group';
      return this.commitBoardSettings(payload, 'Could not update the Kanban column. Please try again.');
    },

    async setDivideBy(value) {
      this.closeMenus();
      if (!this.board) return false;
      const next = DIVIDE_OPTIONS.some((option) => option.value === value) ? value : 'group';
      // The field used as the Kanban column cannot also divide the board.
      if (next === this.board.kanbanColumn) return false;
      if (this.board.divideBy === next) return true;
      return this.commitBoardSettings({ divideBy: next }, 'Could not update the Divide by field. Please try again.');
    },

    async toggleDivideBy() {
      this.closeMenus();
      if (!this.board) return false;
      const enable = !this.board.divideEnabled;
      const payload = { divideEnabled: enable };
      // Enabling divide while divideBy === kanbanColumn would be rejected by the API.
      if (enable && this.board.divideBy === this.board.kanbanColumn) payload.divideBy = 'group';
      return this.commitBoardSettings(payload, 'Could not update the Divide by setting. Please try again.');
    },

    /* ---------------------------- Filters & sort ------------------------- */

    togglePersonFilter(id) {
      const value = toId(id);
      if (value == null) return;
      this.selectedPersonIds = toggleInArray(this.selectedPersonIds, value);
    },

    toggleStatusFilter(id) {
      const value = toId(id);
      if (value == null) return;
      this.filterStatusIds = toggleInArray(this.filterStatusIds, value);
    },

    togglePriorityFilter(value) {
      if (value == null) return;
      this.filterPriorityValues = toggleInArray(this.filterPriorityValues, String(value));
    },

    toggleGroupFilter(id) {
      const value = toId(id);
      if (value == null) return;
      this.filterGroupIds = toggleInArray(this.filterGroupIds, value);
    },

    clearFilters() {
      this.search = '';
      this.selectedPersonIds = [];
      this.filterStatusIds = [];
      this.filterPriorityValues = [];
      this.filterGroupIds = [];
    },

    setSort(value) {
      this.sortBy = SORT_OPTIONS.some((option) => option.value === value) ? value : 'default';
      this.closeMenus();
    },

    /* ---------------------------- Board management ----------------------- */

    openCreateBoard() {
      this.closeMenus();
      this.boardModal = { ...blankBoardModal(), open: true, mode: 'create', name: '', icon: '📋' };
    },

    openEditBoard() {
      if (!this.board) return;
      this.closeMenus();
      this.boardModal = {
        ...blankBoardModal(),
        open: true,
        mode: 'edit',
        name: this.board.name || '',
        icon: this.board.icon || '📋',
      };
    },

    closeBoardModal() {
      if (this.boardModal.saving) return; // never dismiss while a save is in flight
      this.boardModal.open = false;
      this.boardModal.error = '';
    },

    async saveBoardModal() {
      const modal = this.boardModal;
      if (!modal || modal.saving) return;
      const isEdit = modal.mode === 'edit';
      const name = String(modal.name == null ? '' : modal.name).trim();
      const icon = String(modal.icon == null ? '' : modal.icon).trim() || '📋';
      if (!name) {
        modal.error = 'Board name is required.';
        return;
      }
      if (name.length > 80) {
        modal.error = 'Board name must be 80 characters or fewer.';
        return;
      }

      modal.saving = true;
      modal.error = '';
      try {
        if (isEdit) {
          const boardId = this.onBoardId();
          if (boardId == null) throw new Error('No board is selected.');
          const res = await api.patch(`/api/boards/${boardId}`, { name, icon });
          if (!res || !res.board) throw new Error('The server returned an unexpected response.');
          this.applyBoardPayload(res);
          this.setDocumentTitle();
          if (this.boardModal === modal) this.boardModal = blankBoardModal();
          this.showToast('Board updated');
        } else {
          const res = await api.post('/api/boards', { name, icon });
          const created = res && res.board;
          if (!created) throw new Error('The server returned an unexpected response.');
          const newId = toId(created.id);
          // Close the modal before switching boards so the board load cannot reopen it.
          if (this.boardModal === modal) {
            this.boardModal.open = false;
            this.boardModal.error = '';
          }
          this.view = 'kanban';
          const refreshed = await this.refreshBoards();
          if (!refreshed && !(this.boards || []).some((entry) => sameId(entry.id, newId))) {
            // The refresh failed: still make sure the new board shows up in the menu.
            this.boards = [
              ...(this.boards || []),
              {
                id: created.id,
                name: created.name || name,
                icon: created.icon || icon,
                itemCount: created.meta && created.meta.itemCount != null ? Number(created.meta.itemCount) : 0,
                updatedAt: created.updatedAt || new Date().toISOString(),
              },
            ];
          }
          const ok = newId == null ? false : await this.loadBoard(newId);
          if (ok) this.showToast('Board created');
        }
      } catch (error) {
        if (this.boardModal === modal) {
          modal.error = toErrorMessage(error, isEdit ? 'Could not save the board. Please try again.' : 'Could not create the board. Please try again.');
        }
      } finally {
        modal.saving = false;
      }
    },

    requestDeleteBoard() {
      if (!Array.isArray(this.boards) || this.boards.length <= 1) return; // the last board cannot be deleted
      const name = this.board && this.board.name ? this.board.name : 'this board';
      this.closeMenus();
      if (this.boardModal && this.boardModal.open) {
        this.boardModal.open = false;
        this.boardModal.error = '';
      }
      this.confirmDialog = {
        open: true,
        type: 'delete-board',
        title: 'Delete board?',
        message: `"${name}" and all of its items, groups and statuses will be permanently deleted. This action cannot be undone.`,
        confirmLabel: 'Delete board',
        tone: 'danger',
      };
    },

    askReset() {
      this.closeMenus();
      this.confirmDialog = {
        open: true,
        type: 'reset-data',
        title: 'Reset demo data?',
        message: 'This restores the two demo boards and removes every change you have made to boards, items and teammates.',
        confirmLabel: 'Reset data',
        tone: 'danger',
      };
    },

    /* -------------------------------- People ----------------------------- */

    openInviteModal() {
      this.closeMenus();
      this.inviteModal = { ...blankInviteModal(), open: true };
    },

    closeInviteModal() {
      if (!this.inviteModal || this.inviteModal.saving || this.inviteModal.editSaving) return;
      this.inviteModal.open = false;
      this.inviteModal.error = '';
      this.inviteModal.editingId = null;
      this.inviteModal.editError = '';
    },

    async submitInvite() {
      const modal = this.inviteModal;
      if (!modal || modal.saving) return;
      const name = String(modal.name == null ? '' : modal.name).trim();
      const role = String(modal.role == null ? '' : modal.role).trim();
      if (!name) {
        modal.error = 'Full name is required.';
        return;
      }
      if (name.length > 80) {
        modal.error = 'Name must be 80 characters or fewer.';
        return;
      }
      if (role.length > 60) {
        modal.error = 'Role must be 60 characters or fewer.';
        return;
      }

      modal.saving = true;
      modal.error = '';
      try {
        // Omit a blank role so the API applies its "Team member" default.
        const body = role ? { name, role } : { name };
        const res = await api.post('/api/people', body);
        const person = res && res.person;
        if (!person) throw new Error('The server returned an unexpected response.');
        if (!(this.people || []).some((entry) => sameId(entry.id, person.id))) {
          this.people = [...(this.people || []), person];
        }
        if (this.inviteModal === modal) this.inviteModal = blankInviteModal();
        this.showToast('Teammate invited');
      } catch (error) {
        if (this.inviteModal === modal) {
          modal.error = toErrorMessage(error, 'Could not invite that teammate. Please try again.');
        }
      } finally {
        modal.saving = false;
      }
    },

    /**
     * Apply an updated person to every local copy (team list, current user,
     * item assignee chips) so the UI reflects a rename immediately even if the
     * follow-up board refresh fails.
     */
    applyPersonUpdate(person) {
      if (!person || person.id == null) return;
      this.people = (this.people || []).map((entry) =>
        sameId(entry.id, person.id) ? { ...entry, ...person } : entry,
      );
      if (this.currentUser && sameId(this.currentUser.id, person.id)) {
        this.currentUser = { ...this.currentUser, ...person };
      }
      this.items = (this.items || []).map((item) => {
        const ids = Array.isArray(item.assigneeIds) ? item.assigneeIds : [];
        if (!ids.some((entry) => sameId(entry, person.id))) return item;
        const assignees = (Array.isArray(item.assignees) ? item.assignees : []).map((entry) =>
          entry && sameId(entry.id, person.id) ? { ...entry, ...person } : entry,
        );
        return { ...item, assignees };
      });
    },

    /** Inline-edit a teammate from the team list (name + role). */
    startEditPerson(person) {
      const source = person && typeof person === 'object' ? person : this.personById(person);
      if (!source) return;
      this.inviteModal.editingId = source.id;
      this.inviteModal.editName = source.name || '';
      this.inviteModal.editRole = source.role || '';
      this.inviteModal.editError = '';
      this.inviteModal.editSaving = false;
      this.inviteModal.error = '';
    },

    cancelEditPerson() {
      if (!this.inviteModal || this.inviteModal.editSaving) return;
      this.inviteModal.editingId = null;
      this.inviteModal.editName = '';
      this.inviteModal.editRole = '';
      this.inviteModal.editError = '';
    },

    async savePersonEdit() {
      const modal = this.inviteModal;
      if (!modal || modal.editSaving || modal.editingId == null) return;
      const personId = toId(modal.editingId);
      if (personId == null) return;
      const name = String(modal.editName == null ? '' : modal.editName).trim();
      const role = String(modal.editRole == null ? '' : modal.editRole).trim();
      if (!name) {
        modal.editError = 'Full name is required.';
        return;
      }
      if (name.length > 80) {
        modal.editError = 'Name must be 80 characters or fewer.';
        return;
      }
      if (role.length > 60) {
        modal.editError = 'Role must be 60 characters or fewer.';
        return;
      }

      modal.editSaving = true;
      modal.editError = '';
      try {
        // A blank role is normalised to "Team member" by the API.
        const res = await api.patch(`/api/people/${personId}`, { name, role });
        const person = res && res.person;
        if (!person) throw new Error('The server returned an unexpected response.');
        this.applyPersonUpdate(person);
        modal.editingId = null;
        modal.editName = '';
        modal.editRole = '';
        modal.editError = '';
        await this.reloadBoardState();
        this.showToast('Teammate updated');
      } catch (error) {
        if (this.inviteModal === modal) {
          modal.editError = toErrorMessage(error, 'Could not update that teammate. Please try again.');
        }
      } finally {
        if (this.inviteModal === modal) modal.editSaving = false;
      }
    },

    /** Ask for confirmation before removing a teammate (the current user is protected). */
    requestDeletePerson(person) {
      const source = person && typeof person === 'object' ? person : this.personById(person);
      if (!source || (this.currentUser && sameId(this.currentUser.id, source.id))) return;
      const assignedCount = (this.items || []).filter(
        (item) => Array.isArray(item.assigneeIds) && item.assigneeIds.some((id) => sameId(id, source.id)),
      ).length;
      const assignedCopy = assignedCount > 0
        ? ` and unassigned from ${assignedCount} ${assignedCount === 1 ? 'item' : 'items'}`
        : '';
      this.closeMenus();
      this.confirmDialog = {
        open: true,
        type: 'delete-person',
        personId: source.id,
        title: 'Remove teammate?',
        message: `"${source.name}" will be removed from the workspace${assignedCopy}. This action cannot be undone.`,
        confirmLabel: 'Remove teammate',
        tone: 'danger',
      };
    },

    async performDeletePerson(personId) {
      const id = toId(personId);
      if (id == null) return;
      if (this.currentUser && sameId(this.currentUser.id, id)) return;
      try {
        await api.delete(`/api/people/${id}`);
      } catch (error) {
        this.showToast(toErrorMessage(error, 'Could not remove that teammate. Please try again.'), 'error');
        return;
      }
      this.people = (this.people || []).filter((person) => !sameId(person.id, id));
      this.items = (this.items || []).map((item) => {
        const ids = Array.isArray(item.assigneeIds) ? item.assigneeIds : [];
        if (!ids.some((entry) => sameId(entry, id))) return item;
        return {
          ...item,
          assignees: (Array.isArray(item.assignees) ? item.assignees : []).filter((person) => !sameId(person.id, id)),
          assigneeIds: ids.filter((entry) => !sameId(entry, id)),
        };
      });
      this.selectedPersonIds = (this.selectedPersonIds || []).filter((entry) => !sameId(entry, id));
      if (this.inviteModal && sameId(this.inviteModal.editingId, id)) this.cancelEditPerson();
      await this.reloadBoardState();
      this.showToast('Teammate removed');
    },

    /* ----------------------- Structure management (v1.3) ----------------- */

    /** First unused palette color for a list of entries of one kind (v1.3). */
    nextStructureColor(entries) {
      return nextStructureColorValue(entries);
    },

    /** Number of current items in a phase (group). */
    groupItemCount(id) {
      return (this.items || []).filter((item) => sameId(item.groupId, id)).length;
    },

    /** Number of current items in a column (status). */
    statusItemCount(id) {
      return (this.items || []).filter((item) => sameId(item.statusId, id)).length;
    },

    /** Open the phases & columns dialog with fresh edit/add forms and default colors. */
    openStructureModal() {
      this.closeMenus();
      // On overlay layouts (phones/tablets) the widget sidebar is a drawer: close
      // it so it does not stay open over the board underneath the dialog. On
      // desktop the sidebar keeps whatever state the user chose.
      if (!isDesktopViewport()) this.closeSidebar();
      this.structureEdit = blankStructureEdit();
      this.newPhase = { ...blankStructureEntry(), color: this.nextStructureColor(this.groups) };
      this.newColumn = { ...blankStructureEntry(), color: this.nextStructureColor(this.statuses) };
      this.structureBusy = false;
      this.structureModalOpen = true;
    },

    /**
     * Close the dialog. Ignored while any inline form is saving so an in-flight
     * add/edit cannot lose its error slot; any other time the edit state and
     * inline errors are cleared.
     */
    closeStructureModal() {
      if (this.structureEdit.saving || this.newPhase.saving || this.newColumn.saving) return;
      this.structureModalOpen = false;
      this.structureEdit = blankStructureEdit();
      this.newPhase.error = '';
      this.newColumn.error = '';
    },

    /** Open the inline editor for one phase (`kind: 'group'`) or column (`kind: 'status'`). */
    startEditStructure(kind, entry) {
      if (kind !== 'group' && kind !== 'status') return;
      if (this.structureEdit && this.structureEdit.saving) return;
      const list = kind === 'group' ? this.groups || [] : this.statuses || [];
      let source = entry;
      if (source != null && typeof source !== 'object') source = list.find((item) => sameId(item.id, source)) || null;
      if (!source) return;
      // Only entries that exist on the current board can be edited; always seed
      // from the current board copy so a stale row object cannot show old data.
      const current = list.find((item) => sameId(item.id, source.id)) || null;
      if (!current) return;
      this.structureEdit = {
        kind,
        id: current.id,
        name: current.name || '',
        color: String(current.color || '#579bfc').toLowerCase(),
        error: '',
        saving: false,
      };
    },

    cancelEditStructure() {
      if (this.structureEdit && this.structureEdit.saving) return;
      this.structureEdit = blankStructureEdit();
    },

    /** Save the inline edit: PATCH the entry, apply the returned board payload. */
    async saveStructureEdit() {
      const edit = this.structureEdit;
      if (!edit || edit.saving) return;
      const kind = edit.kind === 'group' || edit.kind === 'status' ? edit.kind : '';
      if (!kind) return;
      const entryId = toId(edit.id);
      const boardId = this.onBoardId();
      if (entryId == null || boardId == null) return;

      const name = String(edit.name == null ? '' : edit.name).trim();
      if (!name) {
        edit.error = 'Name is required.';
        return;
      }
      if (name.length > MAX_STRUCTURE_NAME_LENGTH) {
        edit.error = 'Name must be 60 characters or fewer.';
        return;
      }
      const color = String(edit.color == null ? '' : edit.color).toLowerCase();
      const segment = kind === 'group' ? 'groups' : 'statuses';

      edit.saving = true;
      edit.error = '';
      this.structureBusy = true;
      try {
        const res = await api.patch(`/api/boards/${boardId}/${segment}/${entryId}`, { name, color });
        if (!res || !res.board) throw new Error('The server returned an unexpected response.');
        this.applyBoardPayload(res);
        if (this.structureEdit === edit) this.structureEdit = blankStructureEdit();
        this.showToast(kind === 'group' ? 'Phase updated' : 'Column updated');
      } catch (error) {
        if (this.structureEdit === edit) {
          edit.error = toErrorMessage(
            error,
            kind === 'group' ? 'Could not update that phase. Please try again.' : 'Could not update that column. Please try again.',
          );
        }
      } finally {
        edit.saving = false;
        this.structureBusy = false;
      }
    },

    /** Shared implementation for addPhase() / addColumn(). */
    async addStructureEntry(kind) {
      const isGroup = kind === 'group';
      if (!isGroup && kind !== 'status') return;
      const form = isGroup ? this.newPhase : this.newColumn;
      if (!form || form.saving) return;
      const boardId = this.onBoardId();
      if (boardId == null) return;

      const name = String(form.name == null ? '' : form.name).trim();
      if (!name) {
        form.error = 'Name is required.';
        return;
      }
      if (name.length > MAX_STRUCTURE_NAME_LENGTH) {
        form.error = 'Name must be 60 characters or fewer.';
        return;
      }
      const color = String(form.color == null ? '' : form.color).toLowerCase();
      const segment = isGroup ? 'groups' : 'statuses';

      form.saving = true;
      form.error = '';
      this.structureBusy = true;
      try {
        const res = await api.post(`/api/boards/${boardId}/${segment}`, { name, color });
        if (!res || !res.board) throw new Error('The server returned an unexpected response.');
        this.applyBoardPayload(res);
        if (isGroup) {
          // Reset the add form and pick the next default color from the new palette usage.
          this.newPhase = { name: '', color: this.nextStructureColor(this.groups), error: '', saving: false };
          this.showToast('Phase added');
        } else {
          this.newColumn = { name: '', color: this.nextStructureColor(this.statuses), error: '', saving: false };
          this.showToast('Column added');
        }
      } catch (error) {
        if (this[isGroup ? 'newPhase' : 'newColumn'] === form) {
          form.error = toErrorMessage(
            error,
            isGroup ? 'Could not add that phase. Please try again.' : 'Could not add that column. Please try again.',
          );
        }
      } finally {
        form.saving = false;
        this.structureBusy = false;
      }
    },

    async addPhase() {
      return this.addStructureEntry('group');
    },

    async addColumn() {
      return this.addStructureEntry('status');
    },

    /**
     * Move a phase/column one slot up/down by reordering the ordered list and
     * POSTing the complete id permutation. Out-of-bounds moves and calls while
     * another structure request is in flight are no-ops.
     */
    async moveStructure(kind, index, delta) {
      if (kind !== 'group' && kind !== 'status') return;
      if (this.structureBusy) return;
      const isGroup = kind === 'group';
      const list = isGroup ? this.groups || [] : this.statuses || [];
      const from = Number(index);
      const step = Number(delta);
      const to = from + step;
      if (!Number.isInteger(from) || !Number.isInteger(step) || step === 0) return;
      if (from < 0 || from >= list.length || to < 0 || to >= list.length) return;
      const boardId = this.onBoardId();
      if (boardId == null) return;

      const reordered = list.slice();
      const moved = reordered.splice(from, 1)[0];
      if (!moved) return;
      reordered.splice(to, 0, moved);
      const ids = reordered.map((entry) => Number(entry.id));
      const segment = isGroup ? 'groups' : 'statuses';
      const body = isGroup ? { groupIds: ids } : { statusIds: ids };

      this.structureBusy = true;
      try {
        const res = await api.post(`/api/boards/${boardId}/${segment}/order`, body);
        if (!res || !res.board) throw new Error('The server returned an unexpected response.');
        this.applyBoardPayload(res);
        this.showToast('Order updated');
      } catch (error) {
        this.showToast(
          toErrorMessage(error, isGroup ? 'Could not reorder the phases. Please try again.' : 'Could not reorder the columns. Please try again.'),
          'error',
        );
      } finally {
        this.structureBusy = false;
      }
    },

    /**
     * Ask for confirmation before deleting a phase/column. The message explains
     * how many items will move and where; the last remaining entry is protected.
     */
    requestDeleteStructure(kind, entry) {
      if (kind !== 'group' && kind !== 'status') return;
      const isGroup = kind === 'group';
      const list = isGroup ? this.groups || [] : this.statuses || [];
      let source = entry;
      if (source != null && typeof source !== 'object') source = list.find((item) => sameId(item.id, source)) || null;
      if (!source) return;
      const id = toId(source.id);
      if (id == null) return;
      const current = list.find((item) => sameId(item.id, id)) || null;
      if (!current) return; // stale entry: nothing to delete
      if (list.length <= 1) return; // a board needs at least one phase/column
      const name = String(current.name || '').trim();
      const destination = list.find((item) => !sameId(item.id, id)) || null;
      const itemCount = isGroup ? this.groupItemCount(id) : this.statusItemCount(id);

      let message = `"${name}" will be deleted.`;
      if (itemCount > 0 && destination) {
        message += ` ${itemCount} ${itemCount === 1 ? 'item' : 'items'} will move to "${String(destination.name || '')}".`;
      }
      message += ' This action cannot be undone.';

      this.closeMenus();
      this.confirmDialog = {
        open: true,
        type: 'delete-structure',
        structureKind: isGroup ? 'group' : 'status',
        structureId: id,
        title: isGroup ? 'Delete phase?' : 'Delete column?',
        confirmLabel: isGroup ? 'Delete phase' : 'Delete column',
        message,
        tone: 'danger',
      };
    },

    /**
     * Delete a phase/column after confirmation: apply the returned payload
     * (the API moves its items to the first remaining entry), clean the
     * matching active filter, refresh the add-form default color, cancel an
     * inline edit of the deleted entry, and keep the structure modal open.
     */
    async performDeleteStructure(kind, entryId) {
      if (kind !== 'group' && kind !== 'status') return;
      const isGroup = kind === 'group';
      const targetId = toId(entryId);
      const boardId = this.onBoardId();
      if (targetId == null || boardId == null) return;
      const segment = isGroup ? 'groups' : 'statuses';

      this.structureBusy = true;
      try {
        const res = await api.delete(`/api/boards/${boardId}/${segment}/${targetId}`);
        if (!res || !res.board) throw new Error('The server returned an unexpected response.');
        this.applyBoardPayload(res);

        // Drop the deleted entry from the matching active filter (other filters stay).
        if (isGroup) {
          this.filterGroupIds = (this.filterGroupIds || []).filter((entry) => !sameId(entry, targetId));
          this.newPhase.color = this.nextStructureColor(this.groups);
        } else {
          this.filterStatusIds = (this.filterStatusIds || []).filter((entry) => !sameId(entry, targetId));
          this.newColumn.color = this.nextStructureColor(this.statuses);
        }
        // A pending inline edit of the deleted entry is no longer valid.
        if (this.structureEdit && this.structureEdit.kind === kind && sameId(this.structureEdit.id, targetId)) {
          this.structureEdit = blankStructureEdit();
        }
        this.showToast(isGroup ? 'Phase deleted' : 'Column deleted');
      } catch (error) {
        this.showToast(
          toErrorMessage(error, isGroup ? 'Could not delete that phase. Please try again.' : 'Could not delete that column. Please try again.'),
          'error',
        );
      } finally {
        this.structureBusy = false;
      }
    },

    /* -------------------------------- Items ------------------------------ */

    /**
     * Open the item modal in create mode. Defaults: first group, first status,
     * Medium priority; `context` ({ groupId?, statusId?, priority? }) can
     * pre-fill a specific lane/row.
     */
    openNewItem(context = {}) {
      this.closeMenus();
      const groups = sortByPosition(this.groups || []);
      const statuses = sortByPosition(this.statuses || []);
      const modal = blankItemModal();
      modal.open = true;
      modal.mode = 'create';
      modal.groupId = groups.length > 0 ? groups[0].id : null;
      modal.statusId = statuses.length > 0 ? statuses[0].id : null;
      modal.priority = 'Medium';

      const ctx = context && typeof context === 'object' ? context : {};
      if (ctx.groupId != null && ctx.groupId !== '') {
        const groupId = toId(ctx.groupId);
        if (groupId != null && groups.some((group) => sameId(group.id, groupId))) modal.groupId = groupId;
      }
      if (ctx.statusId != null && ctx.statusId !== '') {
        const statusId = toId(ctx.statusId);
        if (statusId != null && statuses.some((status) => sameId(status.id, statusId))) modal.statusId = statusId;
      }
      if (ctx.priority != null && PRIORITY_RANK[String(ctx.priority)] !== undefined) modal.priority = String(ctx.priority);

      this.itemModal = modal;
    },

    /** "+" at the bottom of a lane: pre-fill group/status/priority from row + lane. */
    addItemToLane(row, lane) {
      const groups = sortByPosition(this.groups || []);
      const statuses = sortByPosition(this.statuses || []);
      const context = {};
      context.groupId = row && row.kind === 'group' ? row.value : groups.length > 0 ? groups[0].id : null;
      if (lane && lane.column && lane.column.kind === 'status') context.statusId = lane.column.value;
      else if (row && row.kind === 'status') context.statusId = row.value;
      else context.statusId = statuses.length > 0 ? statuses[0].id : null;
      if (lane && lane.column && lane.column.kind === 'priority') context.priority = lane.column.value;
      else if (row && row.kind === 'priority') context.priority = row.value;
      else context.priority = 'Medium';
      this.openNewItem(context);
    },

    openEditItem(item, focusSection = '') {
      this.closeMenus();
      let source = item;
      if (source != null && typeof source !== 'object') {
        const id = toId(source);
        source = (this.items || []).find((entry) => sameId(entry.id, id)) || null;
      }
      if (!source || typeof source !== 'object') return;

      const deriveIds = Array.isArray(source.assigneeIds)
        ? source.assigneeIds
        : Array.isArray(source.assignees)
          ? source.assignees.map((person) => person && person.id)
          : [];
      const assigneeIds = deriveIds.map(Number).filter(Number.isFinite);
      const statusId = toId(source.statusId);
      const groupId = toId(source.groupId);

      this.itemModal = {
        open: true,
        mode: 'edit',
        itemId: source.id != null ? source.id : null,
        title: source.title || '',
        quantity: source.quantity || '',
        dueDate: source.dueDate || '',
        statusId,
        groupId,
        priority: PRIORITY_RANK[source.priority] !== undefined ? source.priority : 'Medium',
        assigneeIds,
        description: source.description || '',
        error: '',
        saving: false,
      };
      // The card's notes/activity icons open the same editor scrolled to that
      // section; card/table clicks open it at the top.
      if (focusSection) this.scrollItemModalTo(focusSection);
    },

    /** Scroll the item modal body to the Notes or Activity section (cosmetic, safe). */
    scrollItemModalTo(section) {
      const targetId = section === 'activity' ? 'item-activity' : 'item-notes';
      const run = () => {
        try {
          if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return;
          const target = document.getElementById(targetId);
          if (target && typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        } catch {
          /* purely cosmetic */
        }
      };
      try {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            run();
            requestAnimationFrame(run);
          });
        } else {
          setTimeout(run, 40);
        }
      } catch {
        run();
      }
    },

    closeItemModal() {
      if (this.itemModal.saving) return;
      this.itemModal.open = false;
      this.itemModal.error = '';
    },

    toggleModalAssignee(personId) {
      const id = toId(personId);
      if (id == null) return;
      const current = Array.isArray(this.itemModal.assigneeIds) ? this.itemModal.assigneeIds : [];
      this.itemModal.assigneeIds = current.some((entry) => sameId(entry, id))
        ? current.filter((entry) => !sameId(entry, id))
        : [...current, id];
    },

    async saveItem() {
      const modal = this.itemModal;
      if (!modal || modal.saving) return;
      const isEdit = modal.mode === 'edit';

      // Local validation (mirrors the API rules so users get instant feedback).
      const title = String(modal.title == null ? '' : modal.title).trim();
      if (!title) {
        modal.error = 'Item name is required.';
        return;
      }
      if (title.length > 140) {
        modal.error = 'Item name must be 140 characters or fewer.';
        return;
      }
      const quantity = String(modal.quantity == null ? '' : modal.quantity).trim();
      if (quantity.length > 60) {
        modal.error = 'Quantity must be 60 characters or fewer.';
        return;
      }
      const description = String(modal.description == null ? '' : modal.description).trim();
      if (description.length > 2000) {
        modal.error = 'Notes must be 2,000 characters or fewer.';
        return;
      }
      const rawDueDate = modal.dueDate == null ? '' : String(modal.dueDate).trim();
      if (rawDueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(rawDueDate) || !parseIsoDate(rawDueDate))) {
        modal.error = 'Please enter a valid due date.';
        return;
      }
      const statusId = toId(modal.statusId);
      const groupId = toId(modal.groupId);
      if (isEdit) {
        if (statusId == null || !(this.statuses || []).some((status) => sameId(status.id, statusId))) {
          modal.error = 'Please choose a status.';
          return;
        }
        if (groupId == null || !(this.groups || []).some((group) => sameId(group.id, groupId))) {
          modal.error = 'Please choose a group.';
          return;
        }
      }
      const priority = PRIORITY_RANK[modal.priority] !== undefined ? modal.priority : 'Medium';
      const assigneeIds = [...new Set((Array.isArray(modal.assigneeIds) ? modal.assigneeIds : []).map(Number).filter(Number.isFinite))];

      // Build the payload; statusId/groupId are only sent when known so that
      // create falls back to the API defaults on an unusual empty board.
      const payload = {
        title,
        quantity,
        dueDate: rawDueDate || null,
        priority,
        assigneeIds,
        description,
      };
      if (statusId != null) payload.statusId = statusId;
      if (groupId != null) payload.groupId = groupId;

      modal.saving = true;
      modal.error = '';
      try {
        if (isEdit) {
          const itemId = toId(modal.itemId);
          if (itemId == null) throw new Error('This item is no longer available.');
          const res = await api.patch(`/api/items/${itemId}`, payload);
          if (!res || !res.item) throw new Error('The server returned an unexpected response.');
          this.replaceItem(res.item);
          if (this.itemModal === modal) this.itemModal = blankItemModal();
          this.showToast('Item updated');
        } else {
          const boardId = this.onBoardId();
          if (boardId == null) throw new Error('No board is selected.');
          const res = await api.post(`/api/boards/${boardId}/items`, payload);
          if (!res || !res.item) throw new Error('The server returned an unexpected response.');
          this.items = sortByPosition([...(this.items || []), this.hydrateItem(res.item)]);
          if (this.itemModal === modal) this.itemModal = blankItemModal();
          await this.refreshBoards();
          this.showToast('Item added');
        }
      } catch (error) {
        if (this.itemModal === modal) {
          modal.error = toErrorMessage(error, isEdit ? 'Could not save the item. Please try again.' : 'Could not add the item. Please try again.');
        }
      } finally {
        modal.saving = false;
      }
    },

    /** From the edit modal: ask for confirmation before deleting the item. */
    requestDeleteItem() {
      const modal = this.itemModal;
      if (!modal || !modal.open || modal.mode !== 'edit' || modal.saving) return;
      const itemId = toId(modal.itemId);
      if (itemId == null) return;
      const item = this.itemById(itemId);
      const title = String((item && item.title) || modal.title || '').trim() || 'This item';
      this.closeMenus();
      this.confirmDialog = {
        open: true,
        type: 'delete-item',
        title: 'Delete item?',
        message: `"${title}" will be permanently deleted. This action cannot be undone.`,
        confirmLabel: 'Delete item',
        tone: 'danger',
      };
    },

    /* ---------------------------- Confirm flows -------------------------- */

    closeConfirm() {
      if (!this.confirmDialog) return;
      // Clear the action type too, so a stray runConfirmedAction() after a
      // cancel (or after an action already ran) can never re-fire it.
      this.confirmDialog.open = false;
      this.confirmDialog.type = '';
    },

    /**
     * Run the action chosen in the confirm dialog. The dialog closes at once
     * and a module-level guard makes double clicks (or a second call while the
     * request is in flight) a no-op.
     */
    async runConfirmedAction() {
      if (confirmBusy) return;
      const type = this.confirmDialog ? this.confirmDialog.type : '';
      // Capture every target before closeConfirm() clears the pending action.
      const personId = this.confirmDialog ? this.confirmDialog.personId : null;
      const structureKind = this.confirmDialog ? this.confirmDialog.structureKind : null;
      const structureId = this.confirmDialog ? this.confirmDialog.structureId : null;
      if (!type) {
        this.closeConfirm();
        return;
      }
      confirmBusy = true;
      this.closeConfirm();
      try {
        if (type === 'delete-item') await this.performDeleteItem();
        else if (type === 'delete-board') await this.performDeleteBoard();
        else if (type === 'delete-person') await this.performDeletePerson(personId);
        else if (type === 'delete-structure') await this.performDeleteStructure(structureKind, structureId);
        else if (type === 'reset-data') await this.performReset();
      } finally {
        confirmBusy = false;
      }
    },

    async performDeleteItem() {
      const itemId = toId(this.itemModal && this.itemModal.itemId);
      if (itemId == null) return;
      try {
        await api.delete(`/api/items/${itemId}`);
      } catch (error) {
        this.showToast(toErrorMessage(error, 'Could not delete the item. Please try again.'), 'error');
        return;
      }
      this.items = (this.items || []).filter((entry) => !sameId(entry.id, itemId));
      this.itemModal = blankItemModal(); // closes the edit modal as well
      await this.refreshBoards();
      this.showToast('Item deleted');
    },

    async performDeleteBoard() {
      const boardId = this.onBoardId();
      if (boardId == null) return;
      let result;
      try {
        result = await api.delete(`/api/boards/${boardId}`);
      } catch (error) {
        this.showToast(toErrorMessage(error, 'Could not delete the board. Please try again.'), 'error');
        return;
      }
      await this.refreshBoards();
      let nextId = result && result.activeBoardId != null ? toId(result.activeBoardId) : null;
      if (nextId == null) {
        const first = (this.boards || [])[0];
        nextId = first ? toId(first.id) : null;
      }
      if (nextId == null) {
        // No active board id came back (and the list is empty): rebuild from scratch.
        await this.loadApp();
        if (!this.loadError) this.showToast('Board deleted');
        return;
      }
      const ok = await this.loadBoard(nextId);
      if (ok) this.showToast('Board deleted');
    },

    async performReset() {
      try {
        await api.post('/api/reset');
      } catch (error) {
        this.showToast(toErrorMessage(error, 'Could not reset the demo data. Please try again.'), 'error');
        return;
      }
      // Fresh demo state: Kanban view, no filters/sort, and land on the first board.
      this.view = 'kanban';
      this.search = '';
      this.selectedPersonIds = [];
      this.filterStatusIds = [];
      this.filterPriorityValues = [];
      this.filterGroupIds = [];
      this.sortBy = 'default';
      safeRemoveStorage(STORAGE_BOARD);
      syncBoardHash(null);
      this.resetTransientUi();
      await this.loadApp();
      if (this.loadError) this.showToast(this.loadError, 'error');
      else this.showToast('Demo data restored');
    },

    /* ----------------------------- Drag & drop --------------------------- */

    /**
     * All current items in a lane (v1.4). Matches the row (kind 'none' → any,
     * 'group' → groupId, 'status' → statusId, 'priority' → priority) and the
     * lane column (kind 'status' → statusId, 'priority' → priority). Uses every
     * current item (independent of search/filters/sort) and returns them in
     * canonical order (position asc, id asc). Used for end-of-lane drops.
     */
    itemsInLane(row, column) {
      const items = Array.isArray(this.items) ? this.items : [];
      const rowKind = row && row.kind ? row.kind : 'none';
      const rowValue = row ? row.value : null;
      const columnKind = column && column.kind ? column.kind : null;
      const columnValue = column ? column.value : null;
      const matchesRow = (item) => {
        if (rowKind === 'group') return sameId(item.groupId, rowValue);
        if (rowKind === 'status') return sameId(item.statusId, rowValue);
        if (rowKind === 'priority') return item.priority === rowValue;
        return true; // 'none' (divide disabled) matches every row
      };
      const matchesColumn = (item) => {
        if (columnKind === 'status') return sameId(item.statusId, columnValue);
        if (columnKind === 'priority') return item.priority === columnValue;
        return true; // missing/unknown column kind: row constraint only
      };
      return items.filter((item) => matchesRow(item) && matchesColumn(item)).sort(compareItemsByPosition);
    },

    /** Resolve the dragged item id from state, falling back to the drag payload. */
    resolveDraggedItemId(event) {
      let itemId = toId(this.dragItemId);
      if (itemId == null && event && event.dataTransfer) {
        try {
          itemId = toId(event.dataTransfer.getData('text/plain'));
        } catch {
          itemId = null;
        }
      }
      return itemId;
    },

    onDragStart(event, item) {
      if (!item) return;
      this.dragItemId = item.id;
      // A new drag never inherits a stale lane/card indicator (v1.4).
      this.dragOverCard = null;
      this.dragOverKey = '';
      if (event && event.dataTransfer) {
        try {
          event.dataTransfer.effectAllowed = 'move';
        } catch {
          /* some browsers restrict effectAllowed on synthetic events */
        }
        try {
          event.dataTransfer.setData('text/plain', String(item.id));
        } catch {
          /* ignore */
        }
      }
    },

    onDragEnd() {
      this.dragItemId = null;
      this.dragOverKey = '';
      this.dragOverCard = null;
    },

    onDragOverLane(event, row, lane) {
      if (!lane || !lane.dropKey) return;
      this.dragOverKey = lane.dropKey;
      // Hovering the lane background replaces any card insertion indicator (v1.4).
      if (this.dragOverCard) this.dragOverCard = null;
      if (event && event.dataTransfer) {
        try {
          event.dataTransfer.dropEffect = 'move';
        } catch {
          /* ignore */
        }
      }
    },

    onDragLeaveLane(event, row, lane) {
      if (!lane || !lane.dropKey) return;
      // A newer lane already claimed the highlight: leave it alone.
      if (this.dragOverKey && this.dragOverKey !== lane.dropKey && this.dragOverKey !== '') return;
      const related = event ? event.relatedTarget : null;
      const target = event ? event.currentTarget : null;
      // Moving onto a child of the lane is not leaving the lane.
      if (related && target && typeof target.contains === 'function' && target.contains(related)) return;
      this.dragOverKey = '';
    },

    /**
     * Hovering a card while dragging shows a before/after insertion indicator.
     * 'before' when the pointer is above the card's vertical midpoint, else
     * 'after'. Ignored without an active card drag, for the dragged card itself
     * and for unknown targets. The lane highlight is replaced by the card
     * indicator; state is only written when the target/side actually changes.
     */
    onCardDragOver(event, targetItem) {
      if (!targetItem) return;
      const draggedId = toId(this.dragItemId);
      if (draggedId == null) return; // not dragging a card
      const targetId = toId(targetItem.id);
      if (targetId == null) return;
      if (sameId(targetId, draggedId)) return; // hovering the dragged card itself
      const position = cardDropPosition(event, targetItem, 'before');
      if (this.dragOverKey) this.dragOverKey = ''; // no lane highlight while over a card
      const current = this.dragOverCard;
      if (current && sameId(current.itemId, targetId) && current.position === position) return; // unchanged
      this.dragOverCard = { itemId: targetId, position };
    },

    /** Leaving a card clears its indicator unless the pointer only moved onto a child of the card. */
    onCardDragLeave(event, targetItem) {
      if (!targetItem || !this.dragOverCard) return;
      if (!sameId(this.dragOverCard.itemId, targetItem.id)) return;
      const related = event ? event.relatedTarget : null;
      const target = event ? event.currentTarget : null;
      // Moving onto a child of the card is not leaving the card.
      if (related && target && typeof target.contains === 'function' && target.contains(related)) return;
      this.dragOverCard = null;
    },

    /**
     * Drop on a card: place the dragged card immediately before/after the target
     * card, moving it into the target's lane/row when the grouping differs.
     * Relative placement renumbers the whole board, so the board payload is
     * refreshed afterwards (keeping filters/view/collapsed/sidebar, while a
     * non-default sort switches to Default so the manual order is visible).
     */
    async onCardDrop(event, targetItem, row, lane) {
      const draggedId = this.resolveDraggedItemId(event);
      const targetId = targetItem ? toId(targetItem.id) : null;

      // Side: use the hover indicator when it matches this card, otherwise the
      // pointer position relative to the card's midpoint ('before' without geometry).
      const hover = this.dragOverCard;
      let side = 'before';
      if (hover && targetId != null && sameId(hover.itemId, targetId) && (hover.position === 'before' || hover.position === 'after')) {
        side = hover.position;
      } else if (targetItem) {
        side = cardDropPosition(event, targetItem, 'before');
      }

      // Clear drag visuals/state before awaiting the round-trip.
      this.dragItemId = null;
      this.dragOverKey = '';
      this.dragOverCard = null;

      if (draggedId == null || targetId == null || !targetItem) return; // nothing dragged / no target
      if (sameId(draggedId, targetId)) return; // dropped onto itself: no-op
      const item = this.itemById(draggedId);
      if (!item) return; // dragged item no longer exists

      // Only the grouping fields that actually change PLUS the relative placement.
      const patch = dropTargetGrouping(item, row, lane);
      if (side === 'before') patch.beforeId = targetId;
      else patch.afterId = targetId;

      try {
        const res = await api.patch(`/api/items/${draggedId}`, patch);
        if (!res || !res.item) throw new Error('The server returned an unexpected response.');
        // A manual reorder is only visible in Default sort.
        if (this.sortBy !== 'default') this.sortBy = 'default';
        await this.reloadBoardState(); // the API renumbered positions across the board
      } catch (error) {
        this.showToast(toErrorMessage(error, 'Could not reorder that item. Please try again.'), 'error');
        await this.reloadBoardState();
      } finally {
        this.dragItemId = null;
        this.dragOverKey = '';
        this.dragOverCard = null;
      }
    },

    /**
     * Drop on a lane background.
     *  - Grouping differs (another lane/row): append to the target lane, exactly
     *    as before (PATCH only the changed grouping fields, then replaceItem).
     *  - Same lane/row: reorder the card to the END of that lane using
     *    `{ afterId: <last other card in the lane> }`, switching to Default sort
     *    and refreshing the board payload. A lane with only that card, or a card
     *    that is already last, is a no-op (no request).
     */
    async onDropLane(event, row, lane) {
      // Resolve the dragged item before clearing drag state (dragend fires right after drop).
      const itemId = this.resolveDraggedItemId(event);
      this.dragItemId = null;
      this.dragOverKey = '';
      this.dragOverCard = null;
      if (itemId == null || !row || !lane || !lane.column) return;
      const item = this.itemById(itemId);
      if (!item) return;

      // Only the grouping fields that actually change are sent (same rules as before).
      const patch = dropTargetGrouping(item, row, lane);

      if (Object.keys(patch).length > 0) {
        // Moving between groups/lanes: no placement is sent, so the API appends
        // the item to the end of the board order (which is the end of the target lane).
        try {
          const res = await api.patch(`/api/items/${itemId}`, patch);
          if (!res || !res.item) throw new Error('The server returned an unexpected response.');
          this.replaceItem(res.item);
        } catch (error) {
          this.showToast(toErrorMessage(error, 'Could not move that item. Please try again.'), 'error');
          await this.reloadBoardState();
        } finally {
          this.dragItemId = null;
          this.dragOverKey = '';
          this.dragOverCard = null;
        }
        return;
      }

      // Same lane/row: dropping on the lane background moves the card to the end of the lane.
      const laneItems = this.itemsInLane(row, lane.column);
      if (laneItems.length <= 1) return; // the only card in this lane: nothing to reorder
      const lastItem = laneItems[laneItems.length - 1];
      if (!lastItem || sameId(lastItem.id, item.id)) return; // already at the end: no-op
      const targetId = toId(lastItem.id);
      if (targetId == null) return;
      try {
        const res = await api.patch(`/api/items/${itemId}`, { afterId: targetId });
        if (!res || !res.item) throw new Error('The server returned an unexpected response.');
        // A manual reorder is only visible in Default sort.
        if (this.sortBy !== 'default') this.sortBy = 'default';
        await this.reloadBoardState(); // the API renumbered positions across the board
      } catch (error) {
        this.showToast(toErrorMessage(error, 'Could not reorder that item. Please try again.'), 'error');
        await this.reloadBoardState();
      } finally {
        this.dragItemId = null;
        this.dragOverKey = '';
        this.dragOverCard = null;
      }
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Helpers used by the laneRows getter                                        */
/* -------------------------------------------------------------------------- */

/** True when an item belongs in a lane column (status lane or priority lane). */
function laneMatchesColumn(item, column) {
  if (!item || !column) return false;
  if (column.kind === 'priority') return item.priority === column.value;
  return sameId(item.statusId, column.value);
}

/**
 * Grouping fields that change when an item is dropped on a lane (row + column),
 * shared by the lane-background and card drop handlers (v1.4). Mirrors the
 * original drop rules: group comes from a group row, status from a status lane
 * (else a status row), priority from a priority lane (else a priority row).
 * A missing row/lane leaves that field unchanged, so only real changes are sent.
 */
function dropTargetGrouping(item, row, lane) {
  if (!item) return {};
  const rowKind = row && row.kind ? row.kind : 'none';
  const column = lane && lane.column ? lane.column : null;
  const targetGroupId = rowKind === 'group' ? toId(row.value) : toId(item.groupId);
  let targetStatusId;
  if (column && column.kind === 'status') targetStatusId = toId(column.value);
  else if (rowKind === 'status') targetStatusId = toId(row.value);
  else targetStatusId = toId(item.statusId);
  let targetPriority;
  if (column && column.kind === 'priority') targetPriority = column.value;
  else if (rowKind === 'priority') targetPriority = row.value;
  else targetPriority = item.priority;
  const patch = {};
  if (targetGroupId != null && !sameId(targetGroupId, item.groupId)) patch.groupId = targetGroupId;
  if (targetStatusId != null && !sameId(targetStatusId, item.statusId)) patch.statusId = targetStatusId;
  if (targetPriority != null && targetPriority !== item.priority) patch.priority = targetPriority;
  return patch;
}

/**
 * 'before' or 'after' for a card hover/drop: compares the pointer's clientY to
 * the vertical midpoint of the card element. Geometry comes from
 * `event.currentTarget` (the card the handler is bound to) or, for synthetic
 * events without a target element, the rendered card found by its data
 * attribute. Returns `fallback` when no geometry is available.
 */
function cardDropPosition(event, item, fallback = 'before') {
  if (!event) return fallback;
  const rawY = event.clientY;
  const clientY = rawY == null || rawY === '' ? NaN : Number(rawY);
  if (!Number.isFinite(clientY)) return fallback;
  let el = event.currentTarget && typeof event.currentTarget.getBoundingClientRect === 'function' ? event.currentTarget : null;
  if (!el && typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function' && item && item.id != null) {
    try {
      // Compare the data attribute instead of interpolating the id into a CSS
      // selector, so no escaping/encoding concerns (CodeQL js/incomplete-sanitization).
      const wanted = String(item.id);
      el = Array.from(document.querySelectorAll('[data-testid="item-card"]'))
        .find((node) => node && typeof node.getAttribute === 'function' && node.getAttribute('data-item-id') === wanted) || null;
    } catch {
      el = null;
    }
  }
  if (!el || typeof el.getBoundingClientRect !== 'function') return fallback;
  try {
    const rect = el.getBoundingClientRect();
    const top = Number(rect && rect.top);
    const bottom = Number(rect && rect.bottom);
    if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom <= top) return fallback;
    return clientY < (top + bottom) / 2 ? 'before' : 'after';
  } catch {
    return fallback;
  }
}

/* -------------------------------------------------------------------------- */
/* Alpine bootstrap                                                           */
/* -------------------------------------------------------------------------- */

Alpine.data('app', createAppData);

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.Alpine = Alpine;
  Alpine.start();
}
