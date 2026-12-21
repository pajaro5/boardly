/**
 * Client logic tests for Boardly's Alpine app (`src/client/app.js` + api.js).
 *
 * Runs with Node's built-in test runner and no browser: the app is bundled with
 * esbuild (already a dev dependency) while `alpinejs` is stubbed, then driven
 * against an in-memory fake API (`fetch` mock) and fake browser globals
 * (`localStorage`, `window`, and — for CSV/share tests — `document`/`Blob`/`URL`).
 *
 *   node --test src/client/__tests__/app.test.mjs
 *
 * These complement tests/e2e.mjs (which drives the real UI in Chrome): here we
 * pin down getters, edge-case validation, error paths, DnD target computation
 * and request payload shapes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const tempDir = mkdtempSync(path.join(tmpdir(), 'boardly-client-test-'));
process.on('exit', () => {
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

// Bundle app.js with a stub Alpine (the real one needs a DOM at import time).
const bundlePath = path.join(tempDir, 'app.bundle.mjs');
await build({
  entryPoints: [path.join(root, 'src', 'client', 'app.js')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: ['node20'],
  outfile: bundlePath,
  logLevel: 'silent',
  plugins: [
    {
      name: 'stub-alpine',
      setup(buildApi) {
        buildApi.onResolve({ filter: /^alpinejs$/ }, () => ({ path: 'alpine-stub', namespace: 'stub' }));
        buildApi.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: 'export default { data() {}, start() {} };',
          loader: 'js',
        }));
      },
    },
  ],
});
const { createAppData } = await import(pathToFileURL(bundlePath).href);

/* -------------------------------------------------------------------------- */
/* Fixtures (board 1 mirrors the reference board shape with 8 items)          */
/* -------------------------------------------------------------------------- */

const PEOPLE = [
  { id: 1, name: 'Ruby Lancaster', role: 'Lead baker', initials: 'RL', color: '#e8827c', avatarUrl: '/assets/avatars/ruby.jpg' },
  { id: 2, name: 'Miles Whitaker', role: 'Pastry chef', initials: 'MW', color: '#5b8def', avatarUrl: '/assets/avatars/miles.jpg' },
  { id: 3, name: 'Grace Holloway', role: 'Operations lead', initials: 'GH', color: '#a25ddc', avatarUrl: '/assets/avatars/grace.jpg' },
  { id: 4, name: 'Finn Wallace', role: 'Logistics', initials: 'FW', color: '#00a884', avatarUrl: '/assets/avatars/finn.jpg' },
  { id: 5, name: 'Nora Winslow', role: 'Packaging', initials: 'NW', color: '#fdab3d', avatarUrl: '/assets/avatars/nora.jpg' },
  { id: 6, name: 'Alex Morgan', role: 'Project manager', initials: 'AM', color: '#0073ea', avatarUrl: '/assets/avatars/alex.jpg' },
];
const person = (id) => PEOPLE.find((entry) => entry.id === id);

const PRIORITIES = [
  { value: 'High', label: 'High', color: '#e2445c', position: 0 },
  { value: 'Medium', label: 'Medium', color: '#fdab3d', position: 1 },
  { value: 'Low', label: 'Low', color: '#579bfc', position: 2 },
];

function makeItem(id, title, fields = {}) {
  const assignees = (fields.assignees || []).map((personId) => ({ ...person(personId) }));
  return {
    id,
    boardId: fields.boardId || 1,
    title,
    quantity: fields.quantity || '',
    dueDate: fields.dueDate === undefined ? null : fields.dueDate,
    statusId: fields.statusId,
    groupId: fields.groupId,
    priority: fields.priority || 'Medium',
    description: fields.description || '',
    position: fields.position || 0,
    assigneeIds: assignees.map((entry) => entry.id),
    assignees,
    createdAt: '2027-01-12T09:00:00.000Z',
    updatedAt: '2027-01-12T09:00:00.000Z',
  };
}

function board1Payload() {
  const items = [
    makeItem(1, 'Alpha Buns', { quantity: '2 dozen', dueDate: '2027-02-03', statusId: 1, groupId: 1, priority: 'High', assignees: [1], position: 0, description: 'maple glaze' }),
    makeItem(2, 'Beta Twists', { quantity: '2 dozen', dueDate: '2027-02-01', statusId: 2, groupId: 1, priority: 'High', assignees: [2, 3], position: 1, description: 'herbs' }),
    makeItem(3, 'Gamma Donuts', { quantity: '5 dozen', dueDate: null, statusId: 2, groupId: 1, priority: 'Medium', assignees: [2, 5], position: 2, description: 'cider' }),
    makeItem(4, 'Delta Danishes', { quantity: '3 dozen', dueDate: '2027-02-03', statusId: 3, groupId: 1, priority: 'Medium', assignees: [1], position: 3, description: 'pistachio' }),
    makeItem(5, 'Epsilon Scones', { quantity: '5 dozen', dueDate: '2027-02-05', statusId: 4, groupId: 1, priority: 'Low', assignees: [3, 4], position: 4, description: 'cheddar' }),
    makeItem(6, 'Zeta Loaves', { quantity: '4 dozen', dueDate: '2027-02-08', statusId: 1, groupId: 2, priority: 'Medium', assignees: [1], position: 5, description: 'sourdough' }),
    makeItem(7, 'Eta Muffins', { quantity: '3 dozen', dueDate: '2027-02-09', statusId: 2, groupId: 2, priority: 'Low', assignees: [3], position: 6, description: 'blueberry' }),
    makeItem(8, 'Theta Rye', { quantity: '12 mini', dueDate: '2027-02-09', statusId: 3, groupId: 2, priority: 'Medium', assignees: [5], position: 7, description: 'seeded' }),
  ];
  return {
    board: {
      id: 1,
      name: 'ABC February Catering',
      icon: '🧁',
      kanbanColumn: 'status',
      divideEnabled: true,
      divideBy: 'group',
      createdAt: '2027-01-12T09:00:00.000Z',
      updatedAt: '2027-01-12T09:00:00.000Z',
    },
    groups: [
      { id: 1, name: 'Feb Week 1', color: '#579bfc', position: 0 },
      { id: 2, name: 'Feb Week 2', color: '#00c875', position: 1 },
    ],
    statuses: [
      { id: 1, name: 'Gathering ingredients', color: '#0086c0', position: 0 },
      { id: 2, name: 'Baking', color: '#fdab3d', position: 1 },
      { id: 3, name: 'Packing', color: '#a25ddc', position: 2 },
      { id: 4, name: 'Delivered', color: '#00c875', position: 3 },
      { id: 5, name: 'Stuck', color: '#e2445c', position: 4 },
    ],
    priorities: PRIORITIES.map((entry) => ({ ...entry })),
    people: PEOPLE.map((entry) => ({ ...entry })),
    currentUser: { ...person(6) },
    items,
    meta: { itemCount: items.length, teamCount: PEOPLE.length },
  };
}

function board2Payload() {
  const items = [
    makeItem(12, 'Finalize launch messaging', { boardId: 2, quantity: '1 brief', dueDate: '2027-03-01', statusId: 6, groupId: 3, priority: 'High', assignees: [6, 3], position: 0, description: 'Messaging brief' }),
    makeItem(13, 'Design landing page hero', { boardId: 2, quantity: '3 concepts', dueDate: '2027-03-03', statusId: 7, groupId: 3, priority: 'High', assignees: [3], position: 1, description: 'Hero concepts' }),
  ];
  return {
    board: {
      id: 2,
      name: 'Spring Product Launch',
      icon: '🚀',
      kanbanColumn: 'status',
      divideEnabled: true,
      divideBy: 'group',
      createdAt: '2027-01-12T09:00:00.000Z',
      updatedAt: '2027-01-12T09:00:00.000Z',
    },
    groups: [
      { id: 3, name: 'Sprint 1', color: '#579bfc', position: 0 },
      { id: 4, name: 'Sprint 2', color: '#a25ddc', position: 1 },
    ],
    statuses: [
      { id: 6, name: 'Not started', color: '#c4c4c4', position: 0 },
      { id: 7, name: 'In progress', color: '#fdab3d', position: 1 },
      { id: 8, name: 'In review', color: '#a25ddc', position: 2 },
      { id: 9, name: 'Done', color: '#00c875', position: 3 },
      { id: 10, name: 'Stuck', color: '#e2445c', position: 4 },
    ],
    priorities: PRIORITIES.map((entry) => ({ ...entry })),
    people: PEOPLE.map((entry) => ({ ...entry })),
    currentUser: { ...person(6) },
    items,
    meta: { itemCount: items.length, teamCount: PEOPLE.length },
  };
}

/** A brand-new empty board, shaped like the API's POST /api/boards response. */
function newBoardPayload(id = 2, name = 'E2E Launch', icon = '🚀') {
  return {
    board: {
      id,
      name,
      icon,
      kanbanColumn: 'status',
      divideEnabled: true,
      divideBy: 'group',
      createdAt: '2027-01-13T09:00:00.000Z',
      updatedAt: '2027-01-13T09:00:00.000Z',
    },
    groups: [
      { id: 5, name: 'Phase 1', color: '#579bfc', position: 0 },
      { id: 6, name: 'Phase 2', color: '#a25ddc', position: 1 },
    ],
    statuses: [
      { id: 11, name: 'Not started', color: '#c4c4c4', position: 0 },
      { id: 12, name: 'In progress', color: '#fdab3d', position: 1 },
      { id: 13, name: 'In review', color: '#a25ddc', position: 2 },
      { id: 14, name: 'Done', color: '#00c875', position: 3 },
      { id: 15, name: 'Stuck', color: '#e2445c', position: 4 },
    ],
    priorities: PRIORITIES.map((entry) => ({ ...entry })),
    people: PEOPLE.map((entry) => ({ ...entry })),
    currentUser: { ...person(6) },
    items: [],
    meta: { itemCount: 0, teamCount: PEOPLE.length },
  };
}

/* -------------------------------------------------------------------------- */
/* Fake browser / network environment                                         */
/* -------------------------------------------------------------------------- */

const created = (body) => ({ __status: 201, __body: body });
const fail = (status, error) => ({ __status: status, __body: { error } });

function jsonResponse(data, status = 200, statusText = '') {
  return new Response(JSON.stringify(data), {
    status,
    statusText: statusText || (status === 201 ? 'Created' : status === 404 ? 'Not Found' : status >= 400 ? 'Error' : 'OK'),
    headers: { 'Content-Type': 'application/json' },
  });
}

function installMockFetch(routes) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    const pathUrl = String(url);
    let body;
    if (init.body !== undefined) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ method, url: pathUrl, body });
    const handler = routes[`${method} ${pathUrl}`];
    if (!handler) return jsonResponse({ error: `No fake route for ${method} ${pathUrl}` }, 404, 'Not Found');
    const result = await handler({ method, url: pathUrl, body, calls });
    if (result && result.__raw) return result.__raw;
    if (result && result.__status) return jsonResponse(result.__body, result.__status);
    return jsonResponse(result, 200);
  };
  let restored = false;
  return {
    calls,
    restore() {
      if (restored) return;
      restored = true;
      globalThis.fetch = previous;
    },
  };
}

function installStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const storage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: (key) => {
      data.delete(key);
    },
    clear: () => data.clear(),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  let restored = false;
  return {
    storage,
    restore() {
      if (restored) return;
      restored = true;
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
      else delete globalThis.localStorage;
    },
  };
}

function installWindow(innerWidth, href = 'http://127.0.0.1:3000/') {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: { innerWidth, location: { href } },
    configurable: true,
    writable: true,
  });
  let restored = false;
  return {
    restore() {
      if (restored) return;
      restored = true;
      if (previous) Object.defineProperty(globalThis, 'window', previous);
      else delete globalThis.window;
    },
  };
}

/** Install mock fetch/storage/window for one test; auto-restores via t.after. */
function boot(t, routes, options = {}) {
  const server = installMockFetch(routes);
  const store = installStorage(options.storage || {});
  const win = options.windowWidth == null ? null : installWindow(options.windowWidth, options.href);
  const app = createAppData();
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      app.dismissToast();
    } catch {
      /* ignore */
    }
    if (win) win.restore();
    store.restore();
    server.restore();
  };
  t.after(cleanup);
  return { app, server, store, win, cleanup };
}

/** A minimal in-memory "board server": GET /api/boards + GET /api/boards/:id. */
function boardServer(payloads, boards = null) {
  const state = { payloads };
  state.summaries = () =>
    (boards || Object.values(state.payloads)).map((payload) => ({
      id: payload.board.id,
      name: payload.board.name,
      icon: payload.board.icon,
      itemCount: payload.items.length,
      updatedAt: payload.board.updatedAt,
    }));
  const routes = {
    'GET /api/boards': () => ({ boards: state.summaries() }),
  };
  for (const id of Object.keys(payloads)) {
    routes[`GET /api/boards/${id}`] = () => structuredClone(state.payloads[id]);
  }
  return { state, routes };
}

function fakeDataTransfer() {
  const store = {};
  return {
    effectAllowed: '',
    dropEffect: '',
    setData(type, value) {
      store[type] = String(value);
    },
    getData(type) {
      return store[type] || '';
    },
  };
}

/**
 * Patch helper mirroring the backend's item PATCH semantics:
 *  - v1.3 append rule: a changed grouping field without `position` appends;
 *  - v1.4 relative placement (`beforeId`/`afterId`): apply the other fields,
 *    insert the item relative to the target in the global order and renumber
 *    every board item to 0..N-1 (only the patched item's updatedAt changes).
 */
function applyItemPatch(state, itemId, body, options = {}) {
  if (options.fail) return options.fail;
  const payload = state.payloads[options.boardId || 1];
  const item = payload && payload.items.find((entry) => entry.id === itemId);
  if (!item) return fail(404, 'Item not found.');
  const { beforeId, afterId, ...fields } = body || {};
  const wantsBefore = beforeId !== undefined;
  const wantsAfter = afterId !== undefined;
  const previousPosition = item.position;
  const applyOtherFields = () => {
    Object.assign(item, fields);
    // Like the real API: assigneeIds replaces the set and the assignees array follows it.
    if (Array.isArray(fields.assigneeIds)) {
      item.assigneeIds = fields.assigneeIds.slice();
      item.assignees = fields.assigneeIds.map((id) => PEOPLE.find((entry) => entry.id === id)).filter(Boolean).map((entry) => ({ ...entry }));
    }
  };

  if (wantsBefore || wantsAfter) {
    // --- v1.4 relative placement (mirrors the API validation + renumbering) ---
    if (wantsBefore && wantsAfter) return fail(400, 'Specify either beforeId or afterId, not both.');
    if (fields.position !== undefined) return fail(400, 'Position cannot be combined with beforeId or afterId.');
    const targetId = wantsBefore ? beforeId : afterId;
    const validTarget = Number.isInteger(targetId) && targetId > 0 && targetId !== itemId && payload.items.some((entry) => entry.id === targetId);
    if (!validTarget) return fail(400, 'Placement target must be another item on the same board.');
    applyOtherFields();
    const ordered = payload.items.slice().sort((a, b) => a.position - b.position || a.id - b.id);
    const without = ordered.filter((entry) => entry.id !== itemId);
    const targetIndex = without.findIndex((entry) => entry.id === targetId);
    without.splice(wantsBefore ? targetIndex : targetIndex + 1, 0, item);
    without.forEach((entry, index) => {
      entry.position = index;
    });
    item.updatedAt = '2027-01-13T09:00:00.000Z';
    return { item: structuredClone(item), previousPosition };
  }

  // --- existing grouping-append / plain-field semantics ---
  const groupingKeys = ['statusId', 'groupId', 'priority'];
  const changedGrouping = groupingKeys.some((key) => key in fields && fields[key] !== item[key]);
  applyOtherFields();
  if (changedGrouping && fields.position === undefined) {
    const max = Math.max(...payload.items.map((entry) => entry.position));
    item.position = max + 1;
  }
  item.updatedAt = '2027-01-13T09:00:00.000Z';
  return { item: structuredClone(item), previousPosition };
}

const titleList = (items) => items.map((item) => item.title);
const idList = (items) => items.map((item) => item.id);

/* -------------------------------------------------------------------------- */
/* loadApp / init                                                             */
/* -------------------------------------------------------------------------- */

test('init restores stored sidebar + last board, loadApp applies the payload', async (t) => {
  const b1 = board1Payload();
  const b2 = board2Payload();
  const { state, routes } = boardServer({ 1: b1, 2: b2 });
  const { app, store } = boot(t, routes, {
    storage: { 'boardly.sidebarOpen': '0', 'boardly.lastBoardId': '2' },
    windowWidth: 1600,
  });

  await app.init();

  assert.equal(app.loading, false);
  assert.equal(app.loadError, '');
  assert.equal(app.sidebarOpen, false, 'stored sidebar preference is restored');
  assert.equal(app.board.id, 2);
  assert.equal(app.board.name, 'Spring Product Launch');
  assert.equal(app.view, 'kanban');
  assert.equal(app.items.length, 2);
  assert.deepEqual(app.items[0].assignees.map((p) => p.name), ['Alex Morgan', 'Grace Holloway']);
  assert.ok(Array.isArray(app.items[0].assigneeIds));
  assert.equal(app.people.length, 6);
  assert.equal(app.currentUser.name, 'Alex Morgan');
  assert.equal(app.boards.length, 2);
  assert.equal(app.boards[0].itemCount, 8);
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '2');
  assert.equal(state.summaries().length, 2);
});

test('sidebar default: open on desktop, closed on phones; stored values win', async (t) => {
  const b1 = board1Payload();
  const { routes } = boardServer({ 1: b1 });

  // Phone with no stored preference → drawer starts closed.
  const phone = boot(t, routes, { windowWidth: 390 });
  await phone.app.init();
  assert.equal(phone.app.sidebarOpen, false);
  phone.cleanup();

  // Desktop default (no window defined at all → treated as desktop).
  const desktop = boot(t, routes, { storage: {} });
  await desktop.app.init();
  assert.equal(desktop.app.sidebarOpen, true);
  desktop.cleanup();

  // Stored '1' wins even on a phone.
  const stored = boot(t, routes, { storage: { 'boardly.sidebarOpen': '1' }, windowWidth: 390 });
  await stored.app.init();
  assert.equal(stored.app.sidebarOpen, true);
  stored.cleanup();
});

test('loadApp falls back to the first board and surfaces errors / recovers on retry', async (t) => {
  const b1 = board1Payload();
  const { state, routes } = boardServer({ 1: b1 });
  const flags = { listError: null, network: false, empty: false };
  routes['GET /api/boards'] = () => {
    if (flags.network) throw new TypeError('fetch failed');
    if (flags.listError) return fail(500, flags.listError);
    if (flags.empty) return { boards: [] };
    return { boards: state.summaries() };
  };
  const { app, store } = boot(t, routes, { storage: { 'boardly.lastBoardId': '99' } });

  await app.loadApp();
  assert.equal(app.board.id, 1, 'stale stored id falls back to the first board');
  assert.equal(app.loading, false);
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '1');

  flags.listError = 'Database unavailable';
  await app.loadApp();
  assert.equal(app.loading, false);
  assert.equal(app.loadError, 'Database unavailable');
  assert.equal(app.board.id, 1, 'previous board state is kept when a reload fails');

  flags.listError = null;
  flags.network = true;
  await app.loadApp();
  assert.equal(app.loading, false);
  assert.match(app.loadError, /Unable to reach the Boardly server/);

  flags.network = false;
  flags.empty = true;
  await app.loadApp();
  assert.match(app.loadError, /No boards were found/);

  flags.empty = false;
  await app.loadApp();
  assert.equal(app.loading, false);
  assert.equal(app.loadError, '');
  assert.equal(app.board.id, 1);
  assert.equal(app.items.length, 8);
});

/* -------------------------------------------------------------------------- */
/* loadBoard / switchBoard                                                    */
/* -------------------------------------------------------------------------- */

test('loadBoard resets board-scoped state, keeps view/sort, persists the board id', async (t) => {
  const b1 = board1Payload();
  const b2 = board2Payload();
  const { state, routes } = boardServer({ 1: b1, 2: b2 });
  const { app, server, store } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();
  assert.equal(app.board.id, 1);

  app.search = 'beta';
  app.selectedPersonIds = [1];
  app.filterStatusIds = [2];
  app.filterPriorityValues = ['High'];
  app.filterGroupIds = [1];
  app.sortBy = 'title-asc';
  app.view = 'by-date';
  app.collapsedRows = ['group-1'];
  app.openMenu = 'board';
  app.itemModal.open = true;
  app.boardModal.open = true;
  app.dragItemId = 2;
  app.dragOverKey = 'group-1::status-2';
  app.sidebarOpen = false;

  const ok = await app.switchBoard(2);
  assert.equal(ok, true);
  assert.equal(app.board.id, 2);
  assert.equal(app.items.length, 2);
  assert.equal(app.search, '');
  assert.deepEqual(app.selectedPersonIds, []);
  assert.deepEqual(app.filterStatusIds, []);
  assert.deepEqual(app.filterPriorityValues, []);
  assert.deepEqual(app.filterGroupIds, []);
  assert.deepEqual(app.collapsedRows, []);
  assert.equal(app.openMenu, '');
  assert.equal(app.itemModal.open, false);
  assert.equal(app.boardModal.open, false);
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.view, 'by-date', 'view is kept across boards');
  assert.equal(app.sortBy, 'title-asc', 'sort is kept across boards');
  assert.equal(app.sidebarOpen, false, 'sidebar state is kept across boards');
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '2');
  assert.equal(app.currentUser.id, 6, 'currentUser comes from the board payload');

  // Switching to the board we are already on does nothing (no extra request).
  const callsBefore = server.calls.length;
  await app.switchBoard(2);
  assert.equal(server.calls.length, callsBefore);

  // Unknown views fall back to 'kanban' when a board loads.
  app.view = 'nonsense';
  await app.loadBoard(1);
  assert.equal(app.view, 'kanban');
});

test('loadBoard failure keeps the previous state and toasts the API error', async (t) => {
  const b1 = board1Payload();
  const b2 = board2Payload();
  const { state, routes } = boardServer({ 1: b1, 2: b2 });
  let failBoard2 = false;
  routes['GET /api/boards/2'] = () => (failBoard2 ? fail(500, 'Board store is offline') : structuredClone(state.payloads[2]));
  const { app, store } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();
  app.search = 'alpha';
  app.selectedPersonIds = [1];
  app.view = 'main';

  failBoard2 = true;
  const ok = await app.switchBoard(2);
  assert.equal(ok, false);
  assert.equal(app.board.id, 1, 'current board is untouched');
  assert.equal(app.items.length, 8);
  assert.equal(app.search, 'alpha', 'filters survive a failed switch');
  assert.deepEqual(app.selectedPersonIds, [1]);
  assert.equal(app.view, 'main');
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Board store is offline');
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '1', 'failed switch does not change the stored board');
});

/* -------------------------------------------------------------------------- */
/* Filters + sort                                                             */
/* -------------------------------------------------------------------------- */

test('filteredItems: search covers every contract field, filters combine with AND', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  assert.deepEqual(idList(app.filteredItems), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(app.hasActiveFilters, false);
  assert.equal(app.activeFilterCount, 0);
  assert.equal(app.sortActive, false);

  // Search: title, quantity, description, status name, group name, priority, assignee name.
  app.search = 'scones';
  assert.deepEqual(idList(app.filteredItems), [5], 'title');
  app.search = '5 dozen';
  assert.deepEqual(idList(app.filteredItems), [3, 5], 'quantity');
  app.search = 'MAPLE';
  assert.deepEqual(idList(app.filteredItems), [1], 'description, case-insensitive');
  app.search = 'baking';
  assert.deepEqual(idList(app.filteredItems), [2, 3, 7], 'status name');
  app.search = 'feb week 2';
  assert.deepEqual(idList(app.filteredItems), [6, 7, 8], 'group name');
  app.search = 'high';
  assert.deepEqual(idList(app.filteredItems), [1, 2], 'priority');
  app.search = 'grace';
  assert.deepEqual(idList(app.filteredItems), [2, 5, 7], 'assignee name');
  app.search = '   ';
  assert.deepEqual(idList(app.filteredItems), [1, 2, 3, 4, 5, 6, 7, 8], 'whitespace-only search is ignored');
  assert.equal(app.hasActiveFilters, false);
  assert.equal(app.activeFilterCount, 0);
  app.search = 'sourdough';
  assert.equal(app.hasActiveFilters, true);
  assert.equal(app.activeFilterCount, 1);

  // Person filter: at least one selected assignee.
  app.search = '';
  app.togglePersonFilter(3);
  assert.deepEqual(idList(app.filteredItems), [2, 5, 7]);
  app.togglePersonFilter(1);
  assert.deepEqual(idList(app.filteredItems), [1, 2, 4, 5, 6, 7], 'people are OR-ed');
  assert.equal(app.activeFilterCount, 2);

  // Status filter is AND-ed with the person filter.
  app.togglePersonFilter(1); // back to just Grace
  app.toggleStatusFilter(2);
  assert.deepEqual(idList(app.filteredItems), [2, 7]);
  app.toggleStatusFilter(4);
  assert.deepEqual(idList(app.filteredItems), [2, 5, 7], 'statuses are OR-ed within the filter');
  app.togglePersonFilter(3); // remove Grace
  app.togglePriorityFilter('High');
  assert.deepEqual(idList(app.filteredItems), [2], 'priority AND status; no person filter');
  app.clearFilters();

  // Group filter: OR within the filter, AND across filters.
  app.toggleGroupFilter(2);
  assert.deepEqual(idList(app.filteredItems), [6, 7, 8]);
  app.toggleGroupFilter(1);
  assert.deepEqual(idList(app.filteredItems), [1, 2, 3, 4, 5, 6, 7, 8]);
  app.toggleStatusFilter(4);
  assert.deepEqual(idList(app.filteredItems), [5], 'group OR group, AND status');
  app.clearFilters();

  // Active-filter count = search (1) + selected values across the four filters.
  app.clearFilters();
  app.search = 'alpha';
  app.togglePersonFilter(1);
  app.togglePersonFilter(3);
  app.toggleStatusFilter(1);
  app.toggleStatusFilter(2);
  app.togglePriorityFilter('High');
  app.toggleGroupFilter(1);
  assert.equal(app.activeFilterCount, 7);
  assert.equal(app.hasActiveFilters, true);

  // clearFilters clears search + filters but leaves sort alone.
  app.sortBy = 'title-desc';
  app.clearFilters();
  assert.equal(app.search, '');
  assert.deepEqual(app.selectedPersonIds, []);
  assert.deepEqual(app.filterStatusIds, []);
  assert.deepEqual(app.filterPriorityValues, []);
  assert.deepEqual(app.filterGroupIds, []);
  assert.equal(app.sortBy, 'title-desc');
  assert.equal(app.hasActiveFilters, false);
  assert.equal(app.sortActive, true);
});

test('filteredItems: sorting rules (default, title, due dates with undated last, priority)', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  const sorted = () => titleList(app.filteredItems);
  assert.deepEqual(sorted(), ['Alpha Buns', 'Beta Twists', 'Gamma Donuts', 'Delta Danishes', 'Epsilon Scones', 'Zeta Loaves', 'Eta Muffins', 'Theta Rye']);

  app.setSort('title-asc');
  assert.equal(app.sortBy, 'title-asc');
  assert.deepEqual(sorted(), ['Alpha Buns', 'Beta Twists', 'Delta Danishes', 'Epsilon Scones', 'Eta Muffins', 'Gamma Donuts', 'Theta Rye', 'Zeta Loaves']);

  app.setSort('title-desc');
  assert.deepEqual(sorted(), ['Zeta Loaves', 'Theta Rye', 'Gamma Donuts', 'Eta Muffins', 'Epsilon Scones', 'Delta Danishes', 'Beta Twists', 'Alpha Buns']);

  app.setSort('due-asc');
  assert.deepEqual(sorted(), ['Beta Twists', 'Alpha Buns', 'Delta Danishes', 'Epsilon Scones', 'Zeta Loaves', 'Eta Muffins', 'Theta Rye', 'Gamma Donuts']);

  app.setSort('due-desc');
  assert.deepEqual(sorted(), ['Eta Muffins', 'Theta Rye', 'Zeta Loaves', 'Epsilon Scones', 'Alpha Buns', 'Delta Danishes', 'Beta Twists', 'Gamma Donuts']);

  app.setSort('priority-desc');
  assert.deepEqual(sorted(), ['Alpha Buns', 'Beta Twists', 'Gamma Donuts', 'Delta Danishes', 'Zeta Loaves', 'Theta Rye', 'Epsilon Scones', 'Eta Muffins']);

  // Sorting also affects lane items and dashboard upcoming / table groups.
  app.setSort('due-asc');
  const rows = app.laneRows;
  const week2 = rows.find((row) => row.key === 'group-2');
  assert.deepEqual(idList(week2.lanes[1].items), [7], 'lane items keep the filtered/sorted order');
  assert.deepEqual(idList(app.dashboard.upcoming), [2, 1, 4, 5, 6, 7]);

  // Invalid sort values fall back to default.
  app.setSort('bogus');
  assert.equal(app.sortBy, 'default');

  // setSort closes an open menu.
  app.openMenu = 'sort';
  app.setSort('title-asc');
  assert.equal(app.openMenu, '');
});

/* -------------------------------------------------------------------------- */
/* laneColumns / laneRows                                                     */
/* -------------------------------------------------------------------------- */

test('laneColumns + laneRows: group swimlanes, status lanes, counts and pcts', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  assert.deepEqual(app.laneColumns, [
    { key: 'status-1', kind: 'status', value: 1, label: 'Gathering ingredients', color: '#0086c0' },
    { key: 'status-2', kind: 'status', value: 2, label: 'Baking', color: '#fdab3d' },
    { key: 'status-3', kind: 'status', value: 3, label: 'Packing', color: '#a25ddc' },
    { key: 'status-4', kind: 'status', value: 4, label: 'Delivered', color: '#00c875' },
    { key: 'status-5', kind: 'status', value: 5, label: 'Stuck', color: '#e2445c' },
  ]);

  const rows = app.laneRows;
  assert.deepEqual(rows.map((row) => row.key), ['group-1', 'group-2']);
  assert.deepEqual(rows.map((row) => row.kind), ['group', 'group']);
  assert.deepEqual(rows.map((row) => row.value), [1, 2]);
  assert.deepEqual(rows.map((row) => row.label), ['Feb Week 1', 'Feb Week 2']);
  assert.deepEqual(rows.map((row) => row.color), ['#579bfc', '#00c875']);
  assert.deepEqual(rows.map((row) => row.count), [5, 3]);
  assert.deepEqual(idList(rows[0].items), [1, 2, 3, 4, 5]);
  assert.deepEqual(idList(rows[1].items), [6, 7, 8]);

  // Every lane column is present in every row, in laneColumns order, even when empty.
  for (const row of rows) {
    assert.deepEqual(row.lanes.map((lane) => lane.key), ['status-1', 'status-2', 'status-3', 'status-4', 'status-5']);
    assert.deepEqual(row.lanes.map((lane) => lane.column.label), ['Gathering ingredients', 'Baking', 'Packing', 'Delivered', 'Stuck']);
  }
  assert.deepEqual(rows[0].lanes.map((lane) => lane.dropKey), [
    'group-1::status-1', 'group-1::status-2', 'group-1::status-3', 'group-1::status-4', 'group-1::status-5',
  ]);
  assert.deepEqual(rows[0].lanes.map((lane) => lane.count), [1, 2, 1, 1, 0]);
  assert.deepEqual(rows[0].lanes.map((lane) => lane.pct), [20, 40, 20, 20, 0]);
  assert.deepEqual(rows[1].lanes.map((lane) => lane.count), [1, 1, 1, 0, 0]);
  assert.deepEqual(rows[1].lanes.map((lane) => lane.pct), [33.33333333333333, 33.33333333333333, 33.33333333333333, 0, 0]);
  assert.deepEqual(idList(rows[0].lanes[1].items), [2, 3]);
  assert.equal(rows[0].lanes[4].count, 0, 'empty lanes are kept');
  assert.equal(rows[0].lanes[4].dropKey, 'group-1::status-5');
  assert.deepEqual(rows[0].lanes[0].column, app.laneColumns[0]);

  assert.equal(app.showPriorityOnCards, false);
});

test('laneRows: priority swimlanes, status swimlanes + priority lanes, divide off, empty rows', async (t) => {
  const state = { payload: board1Payload() };
  const routes = {
    'GET /api/boards': () => ({ boards: [{ id: 1, name: state.payload.board.name, icon: state.payload.board.icon, itemCount: state.payload.items.length, updatedAt: state.payload.board.updatedAt }] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
  };
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  const reload = async (mutate) => {
    mutate(state.payload);
    await app.loadBoard(1);
  };

  await reload(() => {});
  assert.equal(app.board.id, 1);

  // Divide by priority (Kanban column stays Status).
  await reload((payload) => {
    payload.board.divideBy = 'priority';
  });
  assert.deepEqual(app.laneRows.map((row) => row.key), ['priority-High', 'priority-Medium', 'priority-Low']);
  assert.deepEqual(app.laneRows.map((row) => row.kind), ['priority', 'priority', 'priority']);
  assert.deepEqual(app.laneRows.map((row) => row.value), ['High', 'Medium', 'Low']);
  assert.deepEqual(app.laneRows.map((row) => row.label), ['High', 'Medium', 'Low']);
  assert.deepEqual(app.laneRows.map((row) => row.color), ['#e2445c', '#fdab3d', '#579bfc']);
  assert.deepEqual(app.laneRows.map((row) => row.count), [2, 4, 2]);
  assert.deepEqual(idList(app.laneRows[0].items), [1, 2]);
  assert.deepEqual(idList(app.laneRows[1].items), [3, 4, 6, 8]);
  assert.deepEqual(idList(app.laneRows[2].items), [5, 7]);
  assert.deepEqual(app.laneRows[0].lanes.map((lane) => lane.count), [1, 1, 0, 0, 0]);
  assert.deepEqual(app.laneRows[0].lanes.map((lane) => lane.pct), [50, 50, 0, 0, 0]);
  assert.equal(app.laneRows[0].lanes[0].dropKey, 'priority-High::status-1');
  // Low priority: Eta Muffins (Baking) + Epsilon Scones (Delivered).
  assert.deepEqual(app.laneRows[2].lanes.map((lane) => lane.count), [0, 1, 0, 1, 0]);
  assert.deepEqual(app.laneRows[2].lanes.map((lane) => lane.pct), [0, 50, 0, 50, 0]);
  // Medium: Gamma (Baking), Delta (Packing), Zeta (Gathering), Theta (Packing).
  assert.deepEqual(app.laneRows[1].lanes.map((lane) => lane.count), [1, 1, 2, 0, 0]);
  assert.equal(app.showPriorityOnCards, true, 'priority appears on cards when dividing by priority');

  // Divide by status, Kanban column Priority → status rows, priority lanes, empty Stuck row kept.
  await reload((payload) => {
    payload.board.divideBy = 'status';
    payload.board.kanbanColumn = 'priority';
  });
  assert.deepEqual(app.laneColumns.map((column) => column.key), ['priority-High', 'priority-Medium', 'priority-Low']);
  assert.deepEqual(app.laneColumns.map((column) => column.label), ['High', 'Medium', 'Low']);
  assert.deepEqual(app.laneColumns.map((column) => column.kind), ['priority', 'priority', 'priority']);
  assert.deepEqual(app.laneColumns.map((column) => column.value), ['High', 'Medium', 'Low']);
  assert.deepEqual(app.laneColumns.map((column) => column.color), ['#e2445c', '#fdab3d', '#579bfc']);
  assert.deepEqual(app.laneRows.map((row) => row.key), ['status-1', 'status-2', 'status-3', 'status-4', 'status-5']);
  assert.deepEqual(app.laneRows.map((row) => row.kind), ['status', 'status', 'status', 'status', 'status']);
  assert.deepEqual(app.laneRows.map((row) => row.value), [1, 2, 3, 4, 5]);
  assert.deepEqual(app.laneRows.map((row) => row.label), ['Gathering ingredients', 'Baking', 'Packing', 'Delivered', 'Stuck']);
  assert.deepEqual(app.laneRows.map((row) => row.color), ['#0086c0', '#fdab3d', '#a25ddc', '#00c875', '#e2445c']);
  assert.deepEqual(app.laneRows.map((row) => row.count), [2, 3, 2, 1, 0]);
  assert.deepEqual(app.laneRows[0].lanes.map((lane) => lane.key), ['priority-High', 'priority-Medium', 'priority-Low']);
  assert.deepEqual(app.laneRows[0].lanes.map((lane) => lane.count), [1, 1, 0]);
  assert.deepEqual(app.laneRows[0].lanes.map((lane) => lane.pct), [50, 50, 0]);
  assert.equal(app.laneRows[0].lanes[0].dropKey, 'status-1::priority-High');
  assert.deepEqual(app.laneRows[1].lanes.map((lane) => lane.count), [1, 1, 1]);
  // Packing: Delta Danishes + Theta Rye, both Medium priority.
  assert.deepEqual(app.laneRows[2].lanes.map((lane) => lane.count), [0, 2, 0]);
  // Stuck has no items, yet its row and all three lanes exist.
  assert.deepEqual(app.laneRows[4].lanes.map((lane) => lane.count), [0, 0, 0]);
  assert.deepEqual(app.laneRows[4].lanes.map((lane) => lane.pct), [0, 0, 0]);
  assert.equal(app.laneRows[4].lanes.length, 3);
  assert.deepEqual(app.laneRows[4].items, []);
  assert.equal(app.showPriorityOnCards, true, 'priority appears on cards when priority is the Kanban column');

  // Divide off → exactly one 'none' row, every lane present, pcts sum to 100.
  await reload((payload) => {
    payload.board.divideEnabled = false;
    payload.board.divideBy = 'group';
    payload.board.kanbanColumn = 'status';
  });
  assert.equal(app.laneRows.length, 1);
  const all = app.laneRows[0];
  assert.equal(all.key, 'all');
  assert.equal(all.kind, 'none');
  assert.equal(all.value, null);
  assert.equal(all.label, '');
  assert.equal(all.color, '#579bfc');
  assert.equal(all.count, 8);
  assert.equal(all.items.length, 8);
  assert.deepEqual(all.lanes.map((lane) => lane.dropKey), [
    'all::status-1', 'all::status-2', 'all::status-3', 'all::status-4', 'all::status-5',
  ]);
  assert.deepEqual(all.lanes.map((lane) => lane.count), [2, 3, 2, 1, 0]);
  assert.deepEqual(all.lanes.map((lane) => lane.pct), [25, 37.5, 25, 12.5, 0]);
  assert.equal(app.showPriorityOnCards, false);

  // Divide disabled with divideBy priority → cards do NOT show priority (contract formula).
  await reload((payload) => {
    payload.board.divideEnabled = false;
    payload.board.divideBy = 'priority';
  });
  assert.equal(app.showPriorityOnCards, false);

  // Filtered to zero matches: rows and lanes stay (configured dimensions), counts are 0.
  await reload((payload) => {
    payload.board.divideEnabled = true;
    payload.board.divideBy = 'group';
  });
  app.search = 'nothing-matches-this';
  assert.equal(app.filteredItems.length, 0);
  assert.deepEqual(app.laneRows.map((row) => row.key), ['group-1', 'group-2']);
  assert.deepEqual(app.laneRows.map((row) => row.count), [0, 0]);
  for (const row of app.laneRows) {
    assert.equal(row.lanes.length, 5);
    assert.deepEqual(row.lanes.map((lane) => lane.count), [0, 0, 0, 0, 0]);
    assert.deepEqual(row.lanes.map((lane) => lane.pct), [0, 0, 0, 0, 0]);
  }
  app.clearFilters();

  // A brand-new empty board still renders its two swimlanes and all ten lanes.
  await reload((payload) => {
    payload.items = [];
    payload.meta.itemCount = 0;
  });
  assert.deepEqual(app.laneRows.map((row) => row.key), ['group-1', 'group-2']);
  assert.equal(app.laneRows.reduce((sum, row) => sum + row.lanes.length, 0), 10);
  assert.equal(app.laneRows.every((row) => row.count === 0 && row.items.length === 0), true);
});

test('toggleRow collapses/expands swimlanes and showPriorityOnCards follows the board settings', async (t) => {
  const state = { payload: board1Payload() };
  const routes = {
    'GET /api/boards': () => ({ boards: [] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
  };
  const { app } = boot(t, routes);
  await app.loadBoard(1);

  app.toggleRow('group-1');
  assert.deepEqual(app.collapsedRows, ['group-1']);
  app.toggleRow('group-2');
  assert.deepEqual(app.collapsedRows, ['group-1', 'group-2']);
  app.toggleRow('group-1');
  assert.deepEqual(app.collapsedRows, ['group-2']);
  app.toggleRow('group-2');
  assert.deepEqual(app.collapsedRows, []);

  state.payload.board.kanbanColumn = 'priority';
  await app.loadBoard(1);
  assert.equal(app.showPriorityOnCards, true);

  state.payload.board.kanbanColumn = 'status';
  state.payload.board.divideBy = 'priority';
  await app.loadBoard(1);
  assert.equal(app.showPriorityOnCards, true);
});

/* -------------------------------------------------------------------------- */
/* tableGroups                                                                */
/* -------------------------------------------------------------------------- */

test('tableGroups: main, by-status and by-date groupings', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  // Non-table views have no table groups.
  assert.deepEqual(app.tableGroups, []);
  app.view = 'dashboard';
  assert.deepEqual(app.tableGroups, []);
  assert.equal(app.showTableGroupHeaders, false);

  // Main Table: one group with every filtered item.
  app.view = 'main';
  assert.equal(app.showTableGroupHeaders, false);
  const main = app.tableGroups;
  assert.equal(main.length, 1);
  assert.equal(main[0].key, 'all');
  assert.equal(main[0].kind, 'none');
  assert.equal(main[0].label, '');
  assert.equal(main[0].color, '#579bfc');
  assert.equal(main[0].count, 8);
  assert.deepEqual(idList(main[0].items), idList(app.filteredItems));
  assert.deepEqual(main[0].items, app.filteredItems);

  // Group By Status: only statuses that have filtered items, in status order.
  app.view = 'by-status';
  assert.equal(app.showTableGroupHeaders, true);
  let groups = app.tableGroups;
  assert.deepEqual(groups.map((group) => group.key), ['status-1', 'status-2', 'status-3', 'status-4']);
  assert.deepEqual(groups.map((group) => group.kind), ['status', 'status', 'status', 'status']);
  assert.deepEqual(groups.map((group) => group.label), ['Gathering ingredients', 'Baking', 'Packing', 'Delivered']);
  assert.deepEqual(groups.map((group) => group.color), ['#0086c0', '#fdab3d', '#a25ddc', '#00c875']);
  assert.deepEqual(groups.map((group) => group.count), [2, 3, 2, 1]);
  assert.deepEqual(groups.map((group) => idList(group.items)), [[1, 6], [2, 3, 7], [4, 8], [5]]);
  assert.equal(groups.some((group) => group.key === 'status-5'), false, 'empty statuses are omitted');

  app.search = 'theta';
  groups = app.tableGroups;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, 'status-3');
  assert.deepEqual(groups[0].items.map((item) => item.title), ['Theta Rye']);
  app.search = 'no-such-item';
  assert.deepEqual(app.tableGroups, [], 'no matching items → no groups');
  app.search = '';

  // Grouped by Date: ascending dates, undated last as "No due date".
  app.view = 'by-date';
  assert.equal(app.showTableGroupHeaders, true);
  groups = app.tableGroups;
  assert.deepEqual(groups.map((group) => group.key), [
    'date-2027-02-01', 'date-2027-02-03', 'date-2027-02-05', 'date-2027-02-08', 'date-2027-02-09', 'date-none',
  ]);
  assert.deepEqual(groups.map((group) => group.label), [
    'Feb 1, 2027', 'Feb 3, 2027', 'Feb 5, 2027', 'Feb 8, 2027', 'Feb 9, 2027', 'No due date',
  ]);
  assert.deepEqual(groups.map((group) => group.count), [1, 2, 1, 1, 2, 1]);
  assert.deepEqual(groups.map((group) => group.kind), ['date', 'date', 'date', 'date', 'date', 'date']);
  assert.deepEqual(groups.map((group) => group.color), Array(6).fill('#579bfc'));
  assert.deepEqual(groups.map((group) => idList(group.items)), [[2], [1, 4], [5], [6], [7, 8], [3]]);

  // Status filter + date view composes.
  app.toggleStatusFilter(2);
  assert.deepEqual(app.tableGroups.map((group) => group.key), ['date-2027-02-01', 'date-2027-02-09', 'date-none']);
  assert.deepEqual(app.tableGroups.map((group) => group.count), [1, 1, 1]);
  app.clearFilters();
  app.view = 'kanban';
});

/* -------------------------------------------------------------------------- */
/* dashboard                                                                  */
/* -------------------------------------------------------------------------- */

test('dashboard: totals, completion rate, status breakdown, workload and upcoming', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  let dash = app.dashboard;
  assert.equal(dash.total, 8);
  assert.equal(dash.completed, 1, 'only "Delivered" counts as completed');
  assert.equal(dash.open, 7);
  assert.equal(dash.highPriority, 2);
  assert.equal(dash.teamCount, 6, 'teamCount is the workspace people count');
  assert.equal(dash.completionRate, 13, '1/8 rounds to 13');
  assert.deepEqual(dash.statusBreakdown, [
    { id: 1, name: 'Gathering ingredients', color: '#0086c0', count: 2, pct: 25 },
    { id: 2, name: 'Baking', color: '#fdab3d', count: 3, pct: 38 },
    { id: 3, name: 'Packing', color: '#a25ddc', count: 2, pct: 25 },
    { id: 4, name: 'Delivered', color: '#00c875', count: 1, pct: 13 },
    { id: 5, name: 'Stuck', color: '#e2445c', count: 0, pct: 0 },
  ]);
  assert.deepEqual(dash.workload.map((entry) => [entry.person.name, entry.count, entry.pct]), [
    ['Grace Holloway', 3, 100],
    ['Ruby Lancaster', 3, 100],
    ['Miles Whitaker', 2, 67],
    ['Nora Winslow', 2, 67],
    ['Finn Wallace', 1, 33],
  ]);
  assert.deepEqual(idList(dash.upcoming), [2, 1, 4, 5, 6, 7], 'earliest six dated items, undated excluded');

  // Filter by High priority → every metric recomputes from filteredItems.
  app.togglePriorityFilter('High');
  dash = app.dashboard;
  assert.equal(dash.total, 2);
  assert.equal(dash.completed, 0);
  assert.equal(dash.open, 2);
  assert.equal(dash.highPriority, 2);
  assert.equal(dash.completionRate, 0);
  assert.deepEqual(dash.statusBreakdown.map((entry) => [entry.count, entry.pct]), [[1, 50], [1, 50], [0, 0], [0, 0], [0, 0]]);
  assert.deepEqual(dash.workload.map((entry) => [entry.person.name, entry.count, entry.pct]), [
    ['Grace Holloway', 1, 100],
    ['Miles Whitaker', 1, 100],
    ['Ruby Lancaster', 1, 100],
  ]);
  assert.deepEqual(idList(dash.upcoming), [2, 1]);
  app.clearFilters();

  // Filter to Grace: 3 items, one Delivered → 33%.
  app.togglePersonFilter(3);
  dash = app.dashboard;
  assert.equal(dash.total, 3);
  assert.equal(dash.completed, 1);
  assert.equal(dash.open, 2);
  assert.equal(dash.highPriority, 1);
  assert.equal(dash.completionRate, 33);
  assert.deepEqual(dash.statusBreakdown.map((entry) => [entry.count, entry.pct]), [[0, 0], [2, 67], [0, 0], [1, 33], [0, 0]]);
  assert.deepEqual(dash.workload.map((entry) => [entry.person.name, entry.count, entry.pct]), [
    ['Grace Holloway', 3, 100],
    ['Finn Wallace', 1, 33],
    ['Miles Whitaker', 1, 33],
  ]);
  assert.deepEqual(idList(dash.upcoming), [2, 5, 7]);
  app.clearFilters();

  // No matches: zeroed dashboard, still all five statuses in the breakdown.
  app.search = 'zzz-no-match';
  dash = app.dashboard;
  assert.equal(dash.total, 0);
  assert.equal(dash.completed, 0);
  assert.equal(dash.open, 0);
  assert.equal(dash.highPriority, 0);
  assert.equal(dash.completionRate, 0);
  assert.equal(dash.teamCount, 6);
  assert.equal(dash.statusBreakdown.length, 5);
  assert.equal(dash.statusBreakdown.every((entry) => entry.count === 0 && entry.pct === 0), true);
  assert.deepEqual(dash.workload, []);
  assert.deepEqual(dash.upcoming, []);
  app.clearFilters();
});

test('dashboard "completed" matches Delivered/Done/Complete status names', async (t) => {
  const state = { payload: board2Payload() };
  const routes = {
    'GET /api/boards': () => ({ boards: [] }),
    'GET /api/boards/2': () => structuredClone(state.payload),
  };
  const { app } = boot(t, routes);
  await app.loadBoard(2);

  // Add a "Done" item and a "Stuck" item.
  state.payload.items.push(
    makeItem(14, 'Publish press kit', { boardId: 2, statusId: 9, groupId: 3, priority: 'Low', assignees: [1], position: 2 }),
    makeItem(15, 'QA checkout flow', { boardId: 2, statusId: 10, groupId: 4, priority: 'High', assignees: [4], position: 3 }),
  );
  state.payload.meta.itemCount = 4;
  await app.loadBoard(2);

  const dash = app.dashboard;
  assert.equal(dash.total, 4);
  assert.equal(dash.completed, 1, '"Done" counts as completed');
  assert.equal(dash.completionRate, 25);
  assert.equal(dash.highPriority, 3);
  assert.deepEqual(dash.workload.map((entry) => entry.person.name), ['Grace Holloway', 'Alex Morgan', 'Finn Wallace', 'Ruby Lancaster']);
});

/* -------------------------------------------------------------------------- */
/* Helpers: dates, colours, overdue, assignees                                */
/* -------------------------------------------------------------------------- */

test('date/colour/label helpers and isOverdue', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  assert.equal(app.formatDate('2027-02-03'), 'Feb 3');
  assert.equal(app.formatDate('2027-12-31'), 'Dec 31');
  assert.equal(app.formatDate(''), '');
  assert.equal(app.formatDate(null), '');
  assert.equal(app.formatDate(undefined), '');
  assert.equal(app.formatDate('not-a-date'), '');
  assert.equal(app.formatDateLong('2027-02-03'), 'Feb 3, 2027');
  assert.equal(app.formatDateLong(''), '');
  assert.equal(app.formatDateLong(null), '');
  assert.equal(app.formatDateLong('2027-13-40'), '');

  assert.equal(app.statusColor(1), '#0086c0');
  assert.equal(app.statusColor(4), '#00c875');
  assert.equal(app.statusColor(999), '#c4c4c4');
  assert.equal(app.statusColor(null), '#c4c4c4');
  assert.equal(app.statusName(2), 'Baking');
  assert.equal(app.statusName(999), '');
  assert.equal(app.statusName(null), '');
  assert.equal(app.groupColor(2), '#00c875');
  assert.equal(app.groupColor(999), '#579bfc');
  assert.equal(app.groupName(1), 'Feb Week 1');
  assert.equal(app.groupName(999), '');
  assert.equal(app.priorityColor('High'), '#e2445c');
  assert.equal(app.priorityColor('Medium'), '#fdab3d');
  assert.equal(app.priorityColor('Low'), '#579bfc');
  assert.equal(app.priorityColor('Urgent'), '#c4c4c4');
  assert.equal(app.priorityColor(null), '#c4c4c4');

  // isOverdue: before today's local midnight and not completed.
  const isoDaysFromToday = (offset) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  };
  assert.equal(app.isOverdue({ dueDate: isoDaysFromToday(-1), statusId: 1 }), true, 'yesterday + open status');
  assert.equal(app.isOverdue({ dueDate: isoDaysFromToday(-5), statusId: 2 }), true);
  assert.equal(app.isOverdue({ dueDate: isoDaysFromToday(-1), statusId: 4 }), false, 'completed status is never overdue');
  assert.equal(app.isOverdue({ dueDate: isoDaysFromToday(0), statusId: 1 }), false, 'due today is not overdue');
  assert.equal(app.isOverdue({ dueDate: isoDaysFromToday(1), statusId: 1 }), false);
  assert.equal(app.isOverdue({ dueDate: null, statusId: 1 }), false);
  assert.equal(app.isOverdue({ dueDate: 'garbage', statusId: 1 }), false);
  assert.equal(app.isOverdue(null), false);

  // Assignee helpers.
  assert.deepEqual(app.assigneesFor(app.items[1]).map((entry) => entry.name), ['Miles Whitaker', 'Grace Holloway']);
  assert.deepEqual(app.assigneesFor({ assigneeIds: [3, 1] }).map((entry) => entry.name), ['Grace Holloway', 'Ruby Lancaster']);
  assert.deepEqual(app.assigneesFor({ assigneeIds: [] }), []);
  assert.equal(app.personById(4).name, 'Finn Wallace');
  assert.equal(app.personById(999), null);
  assert.equal(app.itemById(5).title, 'Epsilon Scones');
  assert.equal(app.itemById(999), null);
});

test('applyBoardPayload hydrates partial items, sorts by position and syncs board summaries', async (t) => {
  const b1 = board1Payload();
  const { state, routes } = boardServer({ 1: b1 });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  const payload = board1Payload();
  payload.board.name = 'Renamed Board';
  payload.board.icon = '🎯';
  payload.meta.itemCount = 42;
  // Unordered items; remove derived arrays from the first one to test hydration.
  payload.items = [payload.items[7], { ...payload.items[0], assignees: undefined, assigneeIds: [3, 1] }, payload.items[2]];
  payload.items[0].position = 7;
  payload.items[1].position = 0;
  payload.items[2].position = 2;
  state.payloads[1] = payload;

  app.applyBoardPayload(await (await fetch('/api/boards/1')).json());

  assert.deepEqual(idList(app.items), [1, 3, 8], 'items sorted by position asc');
  assert.deepEqual(app.items[0].assigneeIds, [3, 1], 'assigneeIds order preserved');
  assert.deepEqual(app.items[0].assignees.map((entry) => entry.name), ['Grace Holloway', 'Ruby Lancaster'], 'assignees derived from assigneeIds');
  assert.equal(app.items[0].priority, 'High');
  assert.equal(app.items[1].quantity, '5 dozen');
  assert.equal(app.boards[0].name, 'Renamed Board', 'summary name synced');
  assert.equal(app.boards[0].icon, '🎯', 'summary icon synced');
  assert.equal(app.boards[0].itemCount, 42, 'summary itemCount synced from meta');
  assert.equal(app.board.name, 'Renamed Board');

  // replaceItem: existing item replaced in canonical order; unknown item inserted.
  app.replaceItem({ ...app.items[0], position: 99, title: 'Moved to the end' });
  assert.equal(app.items[app.items.length - 1].title, 'Moved to the end');
  app.replaceItem({ ...payload.items[2], id: 50, position: 1, title: 'Inserted mid-list' });
  assert.deepEqual(idList(app.items), [50, 3, 8, 1]);
  assert.equal(app.items.find((entry) => entry.id === 50).title, 'Inserted mid-list');
});

/* -------------------------------------------------------------------------- */
/* Item modal: open / prefill / validation                                    */
/* -------------------------------------------------------------------------- */

test('item modal: open new/edit, prefill from lane context, assignee toggling, local validation', async (t) => {
  const state = { payload: board1Payload() };
  const routes = {
    'GET /api/boards': () => ({ boards: [] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
  };
  const { app, server } = boot(t, routes);
  await app.loadBoard(1);

  // openNewItem defaults.
  app.openMenu = 'filter';
  app.openNewItem();
  assert.equal(app.openMenu, '');
  assert.equal(app.itemModal.open, true);
  assert.equal(app.itemModal.mode, 'create');
  assert.equal(app.itemModal.itemId, null);
  assert.equal(app.itemModal.title, '');
  assert.equal(app.itemModal.quantity, '');
  assert.equal(app.itemModal.dueDate, '');
  assert.equal(app.itemModal.statusId, 1, 'first status by position');
  assert.equal(app.itemModal.groupId, 1, 'first group by position');
  assert.equal(app.itemModal.priority, 'Medium');
  assert.deepEqual(app.itemModal.assigneeIds, []);
  assert.equal(app.itemModal.description, '');
  assert.equal(app.itemModal.error, '');
  assert.equal(app.itemModal.saving, false);

  // Context is applied when valid, ignored when not part of this board.
  app.openNewItem({ groupId: 2, statusId: 4, priority: 'High' });
  assert.equal(app.itemModal.groupId, 2);
  assert.equal(app.itemModal.statusId, 4);
  assert.equal(app.itemModal.priority, 'High');
  app.openNewItem({ groupId: 999, statusId: 'nope', priority: 'Urgent' });
  assert.equal(app.itemModal.groupId, 1);
  assert.equal(app.itemModal.statusId, 1);
  assert.equal(app.itemModal.priority, 'Medium');

  // addItemToLane: group row + status lane.
  const rows = app.laneRows;
  app.addItemToLane(rows[1], rows[1].lanes[3]);
  assert.equal(app.itemModal.groupId, 2);
  assert.equal(app.itemModal.statusId, 4);
  assert.equal(app.itemModal.priority, 'Medium');

  // Divide disabled row ('none') + lane → first group, lane status, Medium.
  state.payload.board.divideEnabled = false;
  await app.loadBoard(1);
  const allRow = app.laneRows[0];
  app.addItemToLane(allRow, allRow.lanes[2]);
  assert.equal(app.itemModal.groupId, 1);
  assert.equal(app.itemModal.statusId, 3);
  assert.equal(app.itemModal.priority, 'Medium');

  // Divide by status + Kanban priority → row gives status, lane gives priority.
  state.payload.board.divideEnabled = true;
  state.payload.board.divideBy = 'status';
  state.payload.board.kanbanColumn = 'priority';
  await app.loadBoard(1);
  const statusRow = app.laneRows[1]; // Baking
  app.addItemToLane(statusRow, statusRow.lanes[0]); // High priority lane
  assert.equal(app.itemModal.groupId, 1, 'first group when the row is not a group');
  assert.equal(app.itemModal.statusId, 2, 'status from the row');
  assert.equal(app.itemModal.priority, 'High', 'priority from the lane');
  app.addItemToLane(statusRow, statusRow.lanes[1]); // Medium
  assert.equal(app.itemModal.statusId, 2);
  assert.equal(app.itemModal.priority, 'Medium');

  // Divide by priority + Kanban status → row gives priority, lane gives status.
  state.payload.board.divideBy = 'priority';
  state.payload.board.kanbanColumn = 'status';
  await app.loadBoard(1);
  const lowRow = app.laneRows[2]; // Low
  app.addItemToLane(lowRow, lowRow.lanes[3]); // Delivered
  assert.equal(app.itemModal.groupId, 1);
  assert.equal(app.itemModal.statusId, 4, 'status from the lane');
  assert.equal(app.itemModal.priority, 'Low', 'priority from the row');

  // openEditItem populates fields and copies assigneeIds.
  state.payload.board.divideBy = 'group';
  state.payload.board.kanbanColumn = 'status';
  await app.loadBoard(1);
  const original = app.items[1]; // Beta Twists, Miles + Grace
  app.openEditItem(original);
  assert.equal(app.itemModal.open, true);
  assert.equal(app.itemModal.mode, 'edit');
  assert.equal(app.itemModal.itemId, 2);
  assert.equal(app.itemModal.title, 'Beta Twists');
  assert.equal(app.itemModal.quantity, '2 dozen');
  assert.equal(app.itemModal.dueDate, '2027-02-01');
  assert.equal(app.itemModal.statusId, 2);
  assert.equal(app.itemModal.groupId, 1);
  assert.equal(app.itemModal.priority, 'High');
  assert.deepEqual(app.itemModal.assigneeIds, [2, 3]);
  assert.notEqual(app.itemModal.assigneeIds, original.assigneeIds, 'assigneeIds are copied');
  assert.equal(app.itemModal.description, 'herbs');
  assert.equal(app.itemModal.error, '');
  assert.equal(app.itemModal.saving, false);

  // openEditItem also accepts an item id (helper robustness).
  app.openEditItem(5);
  assert.equal(app.itemModal.itemId, 5);
  assert.equal(app.itemModal.title, 'Epsilon Scones');
  app.openEditItem(9999);
  assert.equal(app.itemModal.itemId, 5, 'unknown ids leave the modal untouched');

  // toggleModalAssignee adds/removes preserving order and never duplicates.
  app.openEditItem(original);
  app.toggleModalAssignee(1);
  assert.deepEqual(app.itemModal.assigneeIds, [2, 3, 1]);
  app.toggleModalAssignee(2);
  assert.deepEqual(app.itemModal.assigneeIds, [3, 1]);
  app.toggleModalAssignee(3);
  assert.deepEqual(app.itemModal.assigneeIds, [1]);
  app.toggleModalAssignee(1);
  assert.deepEqual(app.itemModal.assigneeIds, []);

  // closeItemModal clears errors and closes.
  app.itemModal.error = 'oops';
  app.closeItemModal();
  assert.equal(app.itemModal.open, false);
  assert.equal(app.itemModal.error, '');

  // Local validation: nothing is sent to the API.
  const callsBefore = server.calls.length;
  const rejects = async (setup, expectedPattern) => {
    app.openNewItem();
    setup(app.itemModal);
    await app.saveItem();
    assert.match(app.itemModal.error, expectedPattern);
    assert.equal(app.itemModal.open, true, 'modal stays open on validation failure');
    assert.equal(app.itemModal.saving, false);
  };
  await rejects((modal) => { modal.title = '   '; }, /Item name is required/);
  await rejects((modal) => { modal.title = 'x'.repeat(141); }, /140 characters/);
  await rejects((modal) => { modal.title = 'Ok'; modal.quantity = 'q'.repeat(61); }, /60 characters/);
  await rejects((modal) => { modal.title = 'Ok'; modal.description = 'd'.repeat(2001); }, /2,000 characters/);
  await rejects((modal) => { modal.title = 'Ok'; modal.dueDate = '2027-13-40'; }, /valid due date/);
  await rejects((modal) => { modal.title = 'Ok'; modal.dueDate = '02/03/2027'; }, /valid due date/);
  assert.equal(server.calls.length, callsBefore, 'validation failures never hit the API');

  // Edit mode additionally requires a valid status and group.
  app.openEditItem(app.items[0]);
  app.itemModal.statusId = null;
  await app.saveItem();
  assert.match(app.itemModal.error, /choose a status/);
  app.openEditItem(app.items[0]);
  app.itemModal.groupId = null;
  await app.saveItem();
  assert.match(app.itemModal.error, /choose a group/);
  assert.equal(server.calls.length, callsBefore);

  // A modal that is saving cannot be dismissed or submitted again.
  app.openEditItem(app.items[0]);
  app.itemModal.saving = true;
  app.closeItemModal();
  assert.equal(app.itemModal.open, true, 'close is ignored while saving');
  app.onEscape();
  assert.equal(app.itemModal.open, true, 'Escape is ignored while saving');
  const savingCalls = server.calls.length;
  await app.saveItem();
  assert.equal(server.calls.length, savingCalls, 'saveItem is a no-op while saving');
  app.itemModal.saving = false;
  app.closeItemModal();
  assert.equal(app.itemModal.open, false);
});

/* -------------------------------------------------------------------------- */
/* Item create / edit flows                                                   */
/* -------------------------------------------------------------------------- */

test('saveItem: create appends + persists payload, edit replaces + appends when regrouped, errors set modal.error', async (t) => {
  const state = { payload: board1Payload(), failCreate: null, failEdit: null, failBoards: false };
  state.payloads = { 1: state.payload }; // alias so applyItemPatch (which edits state.payloads[1]) works
  const routes = {
    'GET /api/boards': () => {
      if (state.failBoards) return fail(500, 'Board list unavailable');
      return { boards: [{ id: 1, name: state.payload.board.name, icon: state.payload.board.icon, itemCount: state.payload.items.length, updatedAt: state.payload.board.updatedAt }] };
    },
    'GET /api/boards/1': () => structuredClone(state.payload),
    'POST /api/boards/1/items': ({ body }) => {
      if (state.failCreate) return fail(500, state.failCreate);
      const people = (body.assigneeIds || []).map((id) => ({ ...person(id) }));
      const max = Math.max(-1, ...state.payload.items.map((entry) => entry.position));
      const item = makeItem(9, body.title, {
        quantity: body.quantity,
        dueDate: body.dueDate,
        statusId: body.statusId,
        groupId: body.groupId,
        priority: body.priority,
        assignees: [],
        position: max + 1,
        description: body.description,
      });
      item.assigneeIds = (body.assigneeIds || []).slice();
      item.assignees = people;
      state.payload.items.push(item);
      state.payload.meta.itemCount = state.payload.items.length;
      return created({ item: structuredClone(item) });
    },
    'PATCH /api/items/1': ({ body }) => {
      if (state.failEdit) return fail(400, state.failEdit);
      return applyItemPatch(state, 1, body);
    },
    'PATCH /api/items/2': ({ body }) => {
      if (state.failEdit) return fail(400, state.failEdit);
      return applyItemPatch(state, 2, body);
    },
  };
  const { app, server } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  /* -------- create -------- */
  app.openNewItem();
  app.itemModal.title = '  New Item  ';
  app.itemModal.quantity = ' 2 dozen ';
  app.itemModal.dueDate = '2027-02-11';
  app.itemModal.groupId = 2;
  app.itemModal.statusId = 2;
  app.itemModal.priority = 'High';
  app.toggleModalAssignee(3);
  app.toggleModalAssignee(1);
  app.itemModal.description = '  Notes for the team  ';
  await app.saveItem();

  const createCall = server.calls.find((call) => call.method === 'POST' && call.url === '/api/boards/1/items');
  assert.ok(createCall, 'POST /api/boards/1/items called');
  assert.deepEqual(createCall.body, {
    title: 'New Item',
    quantity: '2 dozen',
    dueDate: '2027-02-11',
    priority: 'High',
    assigneeIds: [3, 1],
    description: 'Notes for the team',
    statusId: 2,
    groupId: 2,
  });
  assert.equal(app.items.length, 9);
  const added = app.items[app.items.length - 1];
  assert.equal(added.id, 9);
  assert.equal(added.title, 'New Item');
  assert.equal(added.position, 8, 'appended at the end (max position + 1)');
  assert.deepEqual(added.assignees.map((entry) => entry.name), ['Grace Holloway', 'Ruby Lancaster']);
  assert.equal(app.itemModal.open, false, 'modal closes on success');
  assert.equal(app.itemModal.mode, 'create', 'modal state is reset');
  assert.equal(app.itemModal.title, '');
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.message, 'Item added');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.boards[0].itemCount, 9, 'refreshBoards ran after create');
  assert.equal(app.laneRows[1].lanes[1].count, 2, 'new Baking/Week 2 item shows in the lane (was 1)');

  /* -------- edit with regroup → append -------- */
  app.openEditItem(app.items[0]); // Alpha Buns: pos 0, High, Gathering, Ruby
  assert.equal(app.itemModal.title, 'Alpha Buns');
  app.itemModal.title = 'Alpha Buns Edited';
  app.itemModal.statusId = 4;
  app.itemModal.priority = 'Low';
  app.toggleModalAssignee(3);
  await app.saveItem();
  const editCall = server.calls.find((call) => call.method === 'PATCH' && call.url === '/api/items/1');
  assert.ok(editCall, 'PATCH /api/items/1 called');
  assert.deepEqual(editCall.body, {
    title: 'Alpha Buns Edited',
    quantity: '2 dozen',
    dueDate: '2027-02-03',
    priority: 'Low',
    assigneeIds: [1, 3],
    description: 'maple glaze',
    statusId: 4,
    groupId: 1,
  });
  const edited = app.items.find((entry) => entry.id === 1);
  assert.equal(edited.title, 'Alpha Buns Edited');
  assert.equal(edited.statusId, 4);
  assert.equal(edited.priority, 'Low');
  assert.equal(edited.position, 9, 'backend appended because statusId/priority changed');
  assert.deepEqual(edited.assignees.map((entry) => entry.name), ['Ruby Lancaster', 'Grace Holloway']);
  assert.equal(app.items[app.items.length - 1].id, 1, 'items stay sorted by position after replace');
  assert.equal(app.itemModal.open, false);
  assert.equal(app.toast.message, 'Item updated');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.laneRows[0].lanes[3].items.some((item) => item.id === 1), true, 'item moved to Delivered lane in Week 1');

  /* -------- API errors keep the modal open with the server message -------- */
  state.failEdit = 'Title is already used by another item.';
  app.openEditItem(app.items.find((entry) => entry.id === 2));
  app.itemModal.title = 'Beta Twists Edited';
  await app.saveItem();
  assert.equal(app.itemModal.open, true);
  assert.equal(app.itemModal.error, 'Title is already used by another item.');
  assert.equal(app.itemModal.saving, false);
  assert.equal(app.items.find((entry) => entry.id === 2).title, 'Beta Twists', 'local item unchanged on API error');
  state.failEdit = null;

  // Retrying after fixing the error succeeds.
  await app.saveItem();
  assert.equal(app.itemModal.open, false);
  assert.equal(app.items.find((entry) => entry.id === 2).title, 'Beta Twists Edited');
  assert.equal(app.toast.message, 'Item updated');

  state.failCreate = 'Database is busy.';
  app.openNewItem();
  app.itemModal.title = 'Nope';
  await app.saveItem();
  assert.equal(app.itemModal.open, true);
  assert.equal(app.itemModal.error, 'Database is busy.');
  assert.equal(app.itemModal.saving, false);
  assert.equal(app.items.length, 9, 'nothing appended on API error');
  state.failCreate = null;

  // A board-list refresh failure after a successful create must not turn the success into a modal error.
  state.failBoards = true;
  app.openNewItem();
  app.itemModal.title = 'Still Created';
  await app.saveItem();
  assert.equal(app.itemModal.open, false);
  assert.equal(app.toast.message, 'Item added');
  assert.equal(app.items.some((item) => item.title === 'Still Created'), true);
  assert.equal(state.failBoards, true);
});

/* -------------------------------------------------------------------------- */
/* Item delete flow + confirm guard                                           */
/* -------------------------------------------------------------------------- */

test('requestDeleteItem + runConfirmedAction: confirm copy, single DELETE, failure handling', async (t) => {
  const state = { payload: board1Payload(), failDelete: null, delay: null };
  const routes = {
    'GET /api/boards': () => ({ boards: [{ id: 1, name: state.payload.board.name, icon: state.payload.board.icon, itemCount: state.payload.items.length, updatedAt: state.payload.board.updatedAt }] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
    'DELETE /api/items/2': async () => {
      if (state.delay) await state.delay;
      if (state.failDelete) return fail(500, state.failDelete);
      state.payload.items = state.payload.items.filter((entry) => entry.id !== 2);
      state.payload.meta.itemCount = state.payload.items.length;
      return { ok: true };
    },
    'DELETE /api/items/3': async () => {
      if (state.delay) await state.delay;
      state.payload.items = state.payload.items.filter((entry) => entry.id !== 3);
      state.payload.meta.itemCount = state.payload.items.length;
      return { ok: true };
    },
  };
  const { app, server } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  // The dialog opens on top of the edit modal.
  app.openEditItem(app.items.find((entry) => entry.id === 2));
  app.requestDeleteItem();
  assert.equal(app.confirmDialog.open, true);
  assert.equal(app.confirmDialog.type, 'delete-item');
  assert.equal(app.confirmDialog.title, 'Delete item?');
  assert.equal(app.confirmDialog.confirmLabel, 'Delete item');
  assert.equal(app.confirmDialog.tone, 'danger');
  assert.match(app.confirmDialog.message, /Beta Twists/);
  assert.equal(app.itemModal.open, true, 'edit modal stays open behind the confirmation');
  assert.equal(server.calls.filter((call) => call.method === 'DELETE').length, 0, 'nothing deleted before confirming');

  // Cancel closes the dialog, clears the pending action and leaves the item alone.
  app.closeConfirm();
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.confirmDialog.type, '');
  await app.runConfirmedAction(); // stray call after cancel must not fire anything
  assert.equal(server.calls.filter((call) => call.method === 'DELETE').length, 0);
  assert.equal(app.items.length, 8);
  app.closeItemModal();

  // API failure: error toast, item and edit modal stay.
  state.failDelete = 'Item is locked by another process.';
  app.openEditItem(app.items.find((entry) => entry.id === 2));
  app.requestDeleteItem();
  await app.runConfirmedAction();
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Item is locked by another process.');
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.items.some((entry) => entry.id === 2), true);
  assert.equal(app.itemModal.open, true, 'edit modal remains open so the user can retry');
  state.failDelete = null;
  app.closeItemModal();

  // Success + double-click guard: two immediate calls produce exactly one DELETE.
  app.openEditItem(app.items.find((entry) => entry.id === 3));
  app.requestDeleteItem();
  let release;
  state.delay = new Promise((resolve) => {
    release = resolve;
  });
  const first = app.runConfirmedAction();
  const second = app.runConfirmedAction();
  assert.equal(app.confirmDialog.open, false, 'confirm closes immediately on action');
  assert.equal(app.confirmDialog.type, '', 'pending action type is cleared');
  release();
  await Promise.all([first, second]);
  state.delay = null;
  const deletesFor3 = server.calls.filter((call) => call.method === 'DELETE' && call.url === '/api/items/3');
  assert.equal(deletesFor3.length, 1, 'double click deletes only once');
  assert.equal(app.items.some((entry) => entry.id === 3), false);
  assert.equal(app.items.length, 7);
  assert.equal(app.itemModal.open, false, 'edit modal closes after delete');
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.toast.message, 'Item deleted');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.boards[0].itemCount, 7, 'boards refreshed after delete');
});

/* -------------------------------------------------------------------------- */
/* Board management                                                           */
/* -------------------------------------------------------------------------- */

test('board create/edit/delete flows: validation, responses, guards and toasts', async (t) => {
  const b1 = board1Payload();
  const state = { payloads: { 1: b1 }, failPatch: null };
  const listSummaries = () =>
    Object.values(state.payloads).map((payload) => ({
      id: payload.board.id,
      name: payload.board.name,
      icon: payload.board.icon,
      itemCount: payload.items.length,
      updatedAt: payload.board.updatedAt,
    }));
  const routes = {
    'GET /api/boards': () => ({ boards: listSummaries() }),
    'GET /api/boards/1': () => structuredClone(state.payloads[1]),
    'GET /api/boards/2': () => structuredClone(state.payloads[2]),
    'POST /api/boards': ({ body }) => {
      const payload = newBoardPayload(2, body.name, body.icon || '📋');
      state.payloads[2] = payload;
      return created(structuredClone(payload));
    },
    'PATCH /api/boards/2': ({ body }) => {
      if (state.failPatch) return fail(400, state.failPatch);
      Object.assign(state.payloads[2].board, body);
      state.payloads[2].board.updatedAt = '2027-01-14T09:00:00.000Z';
      return structuredClone(state.payloads[2]);
    },
    'DELETE /api/boards/2': () => {
      delete state.payloads[2];
      return { ok: true, activeBoardId: 1 };
    },
  };
  const { app, server, store } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();
  assert.equal(app.boards.length, 1);

  // Last-board guard: with one board, delete never opens the confirmation.
  app.openEditBoard();
  assert.equal(app.boardModal.open, true);
  assert.equal(app.boardModal.mode, 'edit');
  assert.equal(app.boardModal.name, 'ABC February Catering');
  assert.equal(app.boardModal.icon, '🧁');
  app.requestDeleteBoard();
  assert.equal(app.confirmDialog.open, false, 'a single remaining board cannot be deleted');
  assert.equal(app.boardModal.open, true, 'edit modal stays open when deletion is not allowed');
  app.closeBoardModal();

  // Create validation: empty and too-long names are rejected locally.
  const postsBefore = server.calls.filter((call) => call.method === 'POST').length;
  app.openCreateBoard();
  assert.equal(app.openMenu, '');
  assert.equal(app.boardModal.open, true);
  assert.equal(app.boardModal.mode, 'create');
  assert.equal(app.boardModal.name, '');
  assert.equal(app.boardModal.icon, '📋');
  await app.saveBoardModal();
  assert.match(app.boardModal.error, /Board name is required/);
  assert.equal(server.calls.filter((call) => call.method === 'POST').length, postsBefore);
  app.boardModal.name = 'x'.repeat(81);
  await app.saveBoardModal();
  assert.match(app.boardModal.error, /80 characters/);
  assert.equal(server.calls.filter((call) => call.method === 'POST').length, postsBefore);

  // Create success: POST, refresh boards, switch to the new board in Kanban view, toast.
  app.view = 'dashboard'; // board creation switches to Kanban
  app.boardModal.name = '  E2E Launch  ';
  app.boardModal.icon = '🚀';
  await app.saveBoardModal();
  const postCall = server.calls.find((call) => call.method === 'POST' && call.url === '/api/boards');
  assert.deepEqual(postCall.body, { name: 'E2E Launch', icon: '🚀' });
  assert.equal(app.board.id, 2);
  assert.equal(app.board.name, 'E2E Launch');
  assert.equal(app.board.icon, '🚀');
  assert.equal(app.view, 'kanban', 'a new board opens in Kanban view');
  assert.equal(app.items.length, 0);
  assert.equal(app.boardModal.open, false);
  assert.equal(app.toast.message, 'Board created');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.boards.length, 2);
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '2');
  assert.deepEqual(app.laneRows.map((row) => row.label), ['Phase 1', 'Phase 2'], 'new board shows its two empty swimlanes');
  assert.equal(app.laneRows.reduce((sum, row) => sum + row.lanes.length, 0), 10, 'new board shows all ten empty lanes');

  // Edit validation + success (board + sidebar summary both updated).
  app.openEditBoard();
  assert.equal(app.boardModal.name, 'E2E Launch');
  app.boardModal.name = '   ';
  await app.saveBoardModal();
  assert.match(app.boardModal.error, /Board name is required/);
  app.boardModal.name = 'Renamed Launch';
  app.boardModal.icon = '🎯';
  await app.saveBoardModal();
  const patchCall = server.calls.find((call) => call.method === 'PATCH' && call.url === '/api/boards/2');
  assert.deepEqual(patchCall.body, { name: 'Renamed Launch', icon: '🎯' });
  assert.equal(app.board.name, 'Renamed Launch');
  assert.equal(app.board.icon, '🎯');
  assert.equal(app.boardModal.open, false);
  assert.equal(app.toast.message, 'Board updated');
  assert.equal(app.boards.find((entry) => entry.id === 2).name, 'Renamed Launch');
  assert.equal(app.boards.find((entry) => entry.id === 2).icon, '🎯');

  // Edit API error → error in the modal, modal stays open, state unchanged.
  state.failPatch = 'Board name is already taken.';
  app.openEditBoard();
  app.boardModal.name = 'Taken';
  await app.saveBoardModal();
  assert.equal(app.boardModal.open, true);
  assert.equal(app.boardModal.error, 'Board name is already taken.');
  assert.equal(app.boardModal.saving, false);
  assert.equal(app.board.name, 'Renamed Launch');
  assert.equal(app.toast.message, 'Board updated', 'no success toast on failure');
  state.failPatch = null;
  app.closeBoardModal();

  // Delete success: delete-board confirm, DELETE, boards refresh, switch to activeBoardId, toast.
  app.view = 'by-status';
  app.openEditBoard();
  app.requestDeleteBoard();
  assert.equal(app.boardModal.open, false, 'board modal closes when the confirm opens');
  assert.equal(app.confirmDialog.open, true);
  assert.equal(app.confirmDialog.type, 'delete-board');
  assert.equal(app.confirmDialog.title, 'Delete board?');
  assert.equal(app.confirmDialog.confirmLabel, 'Delete board');
  assert.equal(app.confirmDialog.tone, 'danger');
  assert.match(app.confirmDialog.message, /Renamed Launch/);
  await app.runConfirmedAction();
  assert.equal(server.calls.filter((call) => call.method === 'DELETE' && call.url === '/api/boards/2').length, 1);
  assert.equal(app.board.id, 1, 'switches to activeBoardId');
  assert.equal(app.board.name, 'ABC February Catering');
  assert.equal(app.items.length, 8);
  assert.equal(app.boards.length, 1);
  assert.equal(app.view, 'by-status', 'view is kept when the next board loads');
  assert.equal(app.toast.message, 'Board deleted');
  assert.equal(app.toast.tone, 'success');
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '1');
  assert.equal(app.confirmDialog.open, false);
});

/* -------------------------------------------------------------------------- */
/* Invite                                                                     */
/* -------------------------------------------------------------------------- */

test('invite flow: local validation, payload, people update, errors', async (t) => {
  const state = { payload: board1Payload(), failInvite: null };
  const routes = {
    'GET /api/boards': () => ({
      boards: [{ id: 1, name: state.payload.board.name, icon: state.payload.board.icon, itemCount: state.payload.items.length, updatedAt: state.payload.board.updatedAt }],
    }),
    'GET /api/boards/1': () => structuredClone(state.payload),
    'POST /api/people': ({ body }) => {
      if (state.failInvite) return fail(400, state.failInvite);
      const role = body.role ? body.role : 'Team member';
      const id = Math.max(0, ...state.payload.people.map((entry) => entry.id)) + 1;
      const parts = String(body.name).split(/\s+/).filter(Boolean);
      const initials = ((parts[0] || '').charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : '')).toUpperCase();
      const person = { id, name: body.name, role, initials, color: '#00c875', avatarUrl: null };
      state.payload.people.push(person);
      return created({ person: structuredClone(person) });
    },
  };
  const { app, server } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  app.openMenu = 'board';
  app.openInviteModal();
  assert.equal(app.openMenu, '');
  assert.equal(app.inviteModal.open, true);
  assert.equal(app.inviteModal.name, '');
  assert.equal(app.inviteModal.role, '');
  assert.equal(app.inviteModal.error, '');

  // Local validation: no request on blank / too-long names.
  const postsBefore = server.calls.filter((call) => call.method === 'POST').length;
  app.inviteModal.name = '   ';
  await app.submitInvite();
  assert.match(app.inviteModal.error, /Full name is required/);
  assert.equal(app.inviteModal.open, true);
  app.inviteModal.name = 'x'.repeat(81);
  await app.submitInvite();
  assert.match(app.inviteModal.error, /80 characters/);
  app.inviteModal.name = 'Jamie Rivera';
  app.inviteModal.role = 'r'.repeat(61);
  await app.submitInvite();
  assert.match(app.inviteModal.error, /60 characters/);
  assert.equal(server.calls.filter((call) => call.method === 'POST').length, postsBefore);
  app.inviteModal.role = '';

  // Blank role is omitted so the API applies its "Team member" default.
  await app.submitInvite();
  let postCall = server.calls.filter((call) => call.method === 'POST' && call.url === '/api/people').at(-1);
  assert.deepEqual(postCall.body, { name: 'Jamie Rivera' });
  assert.equal(app.inviteModal.open, false);
  assert.equal(app.toast.message, 'Teammate invited');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.people.length, 7);
  assert.equal(app.people[6].name, 'Jamie Rivera');
  assert.equal(app.people[6].role, 'Team member');
  assert.equal(app.people[6].avatarUrl, null);

  // A role is sent when provided.
  app.openInviteModal();
  app.inviteModal.name = '  Ana Baker  ';
  app.inviteModal.role = '  QA baker ';
  await app.submitInvite();
  postCall = server.calls.filter((call) => call.method === 'POST' && call.url === '/api/people').at(-1);
  assert.deepEqual(postCall.body, { name: 'Ana Baker', role: 'QA baker' });
  assert.equal(app.people.length, 8);
  assert.equal(app.inviteModal.open, false);

  // API error keeps the modal open with the server's message and does not add a person.
  state.failInvite = 'A teammate with that name already exists.';
  app.openInviteModal();
  app.inviteModal.name = 'Jamie Rivera';
  await app.submitInvite();
  assert.equal(app.inviteModal.open, true);
  assert.equal(app.inviteModal.error, 'A teammate with that name already exists.');
  assert.equal(app.inviteModal.saving, false);
  assert.equal(app.people.length, 8);
  state.failInvite = null;

  // Backdrop/Escape close is ignored while a submit is in flight.
  app.inviteModal.saving = true;
  app.closeInviteModal();
  assert.equal(app.inviteModal.open, true);
  app.onEscape();
  assert.equal(app.inviteModal.open, true);
  app.inviteModal.saving = false;
  app.closeInviteModal();
  assert.equal(app.inviteModal.open, false);
  assert.equal(app.inviteModal.error, '');
});

test('people: inline edit updates team/current user/assignments; removal asks for confirmation and cascades', async (t) => {
  const state = { payload: board1Payload(), failPatch: null, failDelete: null };
  const syncAssignee = (id, patch) => {
    for (const item of state.payload.items) {
      if (!item.assigneeIds.includes(id)) continue;
      item.assignees = item.assignees.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
    }
  };
  const routes = {
    'GET /api/boards': () => ({
      boards: [{
        id: 1,
        name: state.payload.board.name,
        icon: state.payload.board.icon,
        itemCount: state.payload.items.length,
        updatedAt: state.payload.board.updatedAt,
      }],
    }),
    'GET /api/boards/1': () => structuredClone(state.payload),
    'PATCH /api/people/1': ({ body }) => {
      if (state.failPatch) return fail(400, state.failPatch);
      const entry = state.payload.people.find((person) => person.id === 1);
      entry.name = body.name;
      entry.role = body.role ? body.role : 'Team member';
      entry.initials = 'RS';
      syncAssignee(1, entry);
      return { person: structuredClone(entry) };
    },
    'PATCH /api/people/6': ({ body }) => {
      const entry = state.payload.people.find((person) => person.id === 6);
      entry.name = body.name;
      entry.role = body.role ? body.role : 'Team member';
      entry.initials = 'AR';
      syncAssignee(6, entry);
      state.payload.currentUser = structuredClone(entry);
      return { person: structuredClone(entry) };
    },
    'DELETE /api/people/2': () => {
      if (state.failDelete) return fail(400, state.failDelete);
      state.payload.people = state.payload.people.filter((person) => person.id !== 2);
      for (const item of state.payload.items) {
        item.assignees = item.assignees.filter((person) => person.id !== 2);
        item.assigneeIds = item.assigneeIds.filter((id) => id !== 2);
      }
      return { ok: true };
    },
    'DELETE /api/people/4': () => {
      if (state.failDelete) return fail(400, state.failDelete);
      state.payload.people = state.payload.people.filter((person) => person.id !== 4);
      for (const item of state.payload.items) {
        item.assignees = item.assignees.filter((person) => person.id !== 4);
        item.assigneeIds = item.assigneeIds.filter((id) => id !== 4);
      }
      return { ok: true };
    },
  };
  const { app, server } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();
  app.openInviteModal();
  assert.equal(app.inviteModal.open, true);

  // Inline edit: local validation, request shape, local sync and board refresh.
  app.startEditPerson(app.people[0]);
  assert.equal(app.inviteModal.editingId, 1);
  assert.equal(app.inviteModal.editName, 'Ruby Lancaster');
  assert.equal(app.inviteModal.editRole, 'Lead baker');
  const patchesBefore = server.calls.filter((call) => call.method === 'PATCH').length;
  app.inviteModal.editName = '   ';
  await app.savePersonEdit();
  assert.match(app.inviteModal.editError, /Full name is required/);
  assert.equal(app.inviteModal.editingId, 1);
  assert.equal(server.calls.filter((call) => call.method === 'PATCH').length, patchesBefore);

  app.inviteModal.editName = '  Ruby Stone  ';
  app.inviteModal.editRole = 'Head baker';
  await app.savePersonEdit();
  const patchCall = server.calls.filter((call) => call.method === 'PATCH' && call.url === '/api/people/1').at(-1);
  assert.deepEqual(patchCall.body, { name: 'Ruby Stone', role: 'Head baker' });
  assert.equal(app.inviteModal.editingId, null);
  assert.equal(app.inviteModal.open, true);
  assert.equal(app.people[0].name, 'Ruby Stone');
  assert.equal(app.people[0].initials, 'RS');
  assert.equal(app.items.find((item) => item.id === 1).assignees[0].name, 'Ruby Stone');
  assert.equal(app.toast.message, 'Teammate updated');

  // Editing the current user keeps the "You" identity on the same person id.
  app.startEditPerson(app.currentUser);
  app.inviteModal.editName = 'Alex Rivera';
  app.inviteModal.editRole = 'PM';
  await app.savePersonEdit();
  assert.equal(app.currentUser.id, 6);
  assert.equal(app.currentUser.name, 'Alex Rivera');
  assert.equal(app.currentUser.initials, 'AR');
  assert.equal(app.people.find((person) => person.id === 6).name, 'Alex Rivera');

  // API error keeps the inline editor open with the server's message.
  state.failPatch = 'Name already taken.';
  app.startEditPerson(app.people[0]);
  app.inviteModal.editName = 'Ruby Conflict';
  await app.savePersonEdit();
  assert.equal(app.inviteModal.editError, 'Name already taken.');
  assert.equal(app.inviteModal.editingId, 1);
  assert.equal(app.inviteModal.editSaving, false);
  assert.equal(app.people[0].name, 'Ruby Stone');
  state.failPatch = null;
  app.cancelEditPerson();
  assert.equal(app.inviteModal.editingId, null);

  // The current user is never offered for removal / never deleted.
  const deletesBefore = server.calls.filter((call) => call.method === 'DELETE').length;
  app.requestDeletePerson(app.currentUser);
  assert.equal(app.confirmDialog.open, false);
  assert.equal(server.calls.filter((call) => call.method === 'DELETE').length, deletesBefore);

  // Removing Miles (assigned to items 2 and 3): confirm message, cascade, filter cleanup.
  app.selectedPersonIds = [2, 1];
  app.requestDeletePerson(app.people.find((person) => person.id === 2));
  assert.equal(app.confirmDialog.open, true);
  assert.equal(app.confirmDialog.type, 'delete-person');
  assert.equal(app.confirmDialog.personId, 2);
  assert.equal(app.confirmDialog.confirmLabel, 'Remove teammate');
  assert.match(
    app.confirmDialog.message,
    /"Miles Whitaker" will be removed from the workspace and unassigned from 2 items/,
  );
  await app.runConfirmedAction();
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.confirmDialog.type, '');
  assert.equal(app.people.some((person) => person.id === 2), false);
  assert.deepEqual(
    app.items.find((item) => item.id === 2).assignees.map((person) => person.name),
    ['Grace Holloway'],
  );
  assert.ok(!app.items.some((item) => item.assigneeIds.includes(2)));
  assert.deepEqual(app.selectedPersonIds, [1]);
  assert.equal(app.inviteModal.open, true);
  assert.equal(app.toast.message, 'Teammate removed');

  // Delete failure: the person stays, error toast, modal remains open.
  state.failDelete = 'Could not remove.';
  app.requestDeletePerson(app.people.find((person) => person.id === 4));
  await app.runConfirmedAction();
  assert.equal(app.people.some((person) => person.id === 4), true);
  assert.equal(app.toast.tone, 'error');
  assert.match(app.toast.message, /Could not remove/);
  assert.equal(app.inviteModal.open, true);

  // Closing is blocked while an inline save is in flight.
  app.startEditPerson(app.people[0]);
  app.inviteModal.editSaving = true;
  app.closeInviteModal();
  assert.equal(app.inviteModal.open, true);
  app.inviteModal.editSaving = false;
  app.closeInviteModal();
  assert.equal(app.inviteModal.open, false);
});

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

test('settings: PATCH payloads, conflict handling, response re-sync, error revert, filters kept', async (t) => {
  const state = { payload: board1Payload(), failPatch: null, patchDelay: null };
  const conflictRule = (board) => board.divideEnabled && board.divideBy === board.kanbanColumn;
  const routes = {
    'GET /api/boards': () => ({ boards: [{ id: 1, name: state.payload.board.name, icon: state.payload.board.icon, itemCount: state.payload.items.length, updatedAt: state.payload.board.updatedAt }] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
    'PATCH /api/boards/1': async ({ body }) => {
      if (state.patchDelay) await state.patchDelay;
      if (state.failPatch) return fail(400, state.failPatch);
      Object.assign(state.payload.board, body);
      if (conflictRule(state.payload.board)) {
        // Roll the server-side change back so the reload reflects the pre-PATCH state.
        for (const key of Object.keys(body)) {
          if (key === 'kanbanColumn') state.payload.board.kanbanColumn = 'status';
          if (key === 'divideBy') state.payload.board.divideBy = 'group';
          if (key === 'divideEnabled') state.payload.board.divideEnabled = true;
        }
        return fail(400, 'Divide by and Kanban column cannot use the same field.');
      }
      state.payload.board.updatedAt = '2027-01-14T09:00:00.000Z';
      return structuredClone(state.payload);
    },
  };
  const { app, server } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  // Filters/view/collapsed state that must survive every settings change.
  app.view = 'by-date';
  app.search = 'alpha';
  app.filterStatusIds = [1];
  app.collapsedRows = ['group-1'];
  const patchCalls = () => server.calls.filter((call) => call.method === 'PATCH' && call.url === '/api/boards/1');

  // Selecting the option that is already active is a no-op (no PATCH).
  const before = patchCalls().length;
  await app.setKanbanColumn('status');
  assert.equal(patchCalls().length, before);
  assert.equal(app.openMenu, '');

  // Divide by Priority: plain PATCH; response re-syncs rows; filters/view kept.
  app.openMenu = 'divide-by';
  const okDivide = await app.setDivideBy('priority');
  assert.equal(okDivide, true);
  assert.equal(app.openMenu, '');
  assert.deepEqual(patchCalls().at(-1).body, { divideBy: 'priority' });
  assert.equal(app.board.divideBy, 'priority');
  assert.deepEqual(app.laneRows.map((row) => row.key), ['priority-High', 'priority-Medium', 'priority-Low']);
  assert.equal(app.view, 'by-date');
  assert.equal(app.search, 'alpha');
  assert.deepEqual(app.filterStatusIds, [1]);
  assert.deepEqual(app.collapsedRows, ['group-1']);
  assert.equal(app.toast.show, false, 'settings changes do not toast on success');

  // Setting divideBy to the Kanban column is ignored (and no PATCH is sent).
  const countBeforeIgnore = patchCalls().length;
  assert.equal(await app.setDivideBy('status'), false);
  assert.equal(patchCalls().length, countBeforeIgnore, 'divideBy === kanbanColumn is ignored');

  // Kanban Column → Priority while divideBy === 'priority' and enabled:
  // the conflict is resolved in the SAME PATCH ({ kanbanColumn, divideBy: 'group' }).
  app.openMenu = 'kanban-column';
  await app.setKanbanColumn('priority');
  assert.deepEqual(patchCalls().at(-1).body, { kanbanColumn: 'priority', divideBy: 'group' });
  assert.equal(app.board.kanbanColumn, 'priority');
  assert.equal(app.board.divideBy, 'group');
  assert.deepEqual(app.laneColumns.map((column) => column.key), ['priority-High', 'priority-Medium', 'priority-Low']);
  assert.deepEqual(app.laneRows.map((row) => row.key), ['group-1', 'group-2']);
  assert.equal(app.showPriorityOnCards, true);
  assert.equal(app.view, 'by-date');
  assert.equal(app.search, 'alpha');
  assert.deepEqual(app.filterStatusIds, [1]);
  assert.equal(app.boards[0].updatedAt, '2027-01-14T09:00:00.000Z', 'summary updated from the response');

  // Now divideBy 'status' is allowed (kanbanColumn is priority).
  await app.setDivideBy('status');
  assert.deepEqual(patchCalls().at(-1).body, { divideBy: 'status' });
  assert.equal(app.board.divideBy, 'status');
  assert.deepEqual(app.laneRows.map((row) => row.key), ['status-1', 'status-2', 'status-3', 'status-4', 'status-5']);

  // Switching Kanban Column back to Status must move divideBy off Status in the same PATCH.
  await app.setKanbanColumn('status');
  assert.deepEqual(patchCalls().at(-1).body, { kanbanColumn: 'status', divideBy: 'group' });
  assert.equal(app.board.kanbanColumn, 'status');
  assert.equal(app.board.divideBy, 'group');
  assert.equal(app.showPriorityOnCards, false);

  // Toggle Divide by off → one 'none' row; the sidebar select is hidden in the UI.
  await app.toggleDivideBy();
  assert.deepEqual(patchCalls().at(-1).body, { divideEnabled: false });
  assert.equal(app.board.divideEnabled, false);
  assert.equal(app.laneRows.length, 1);
  assert.equal(app.laneRows[0].key, 'all');

  // Enabling while divideBy === kanbanColumn (a state the API allows only while
  // divide is off, so it can only arrive from the server) must switch divideBy
  // to 'group' in the same PATCH.
  state.payload.board.divideEnabled = false;
  state.payload.board.divideBy = 'status';
  state.payload.board.kanbanColumn = 'status';
  await app.loadBoard(1);
  assert.equal(app.laneRows.length, 1);
  app.search = 'alpha';
  app.filterStatusIds = [1];
  app.collapsedRows = ['group-1'];
  await app.toggleDivideBy();
  assert.deepEqual(patchCalls().at(-1).body, { divideEnabled: true, divideBy: 'group' });
  assert.equal(app.board.divideEnabled, true);
  assert.equal(app.board.divideBy, 'group');
  assert.deepEqual(app.laneRows.map((row) => row.key), ['group-1', 'group-2']);
  assert.equal(app.view, 'by-date');
  assert.equal(app.search, 'alpha');
  assert.deepEqual(app.filterStatusIds, [1]);

  // Toggling off then on without a conflict sends only { divideEnabled }.
  await app.toggleDivideBy();
  assert.deepEqual(patchCalls().at(-1).body, { divideEnabled: false });
  await app.toggleDivideBy();
  assert.deepEqual(patchCalls().at(-1).body, { divideEnabled: true });
  assert.equal(app.board.divideEnabled, true);
  assert.equal(app.board.divideBy, 'group');

  // Server rejects a settings PATCH: toast the server message, re-fetch the
  // board, revert to the server state, keep filters/view.
  state.failPatch = 'Divide by and Kanban column cannot use the same field.';
  const getCallsBefore = server.calls.filter((call) => call.method === 'GET' && call.url === '/api/boards/1').length;
  const result = await app.setDivideBy('priority');
  assert.equal(result, false);
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Divide by and Kanban column cannot use the same field.');
  assert.equal(app.board.divideBy, 'group', 'state reverted to the server value');
  assert.deepEqual(app.laneRows.map((row) => row.key), ['group-1', 'group-2']);
  assert.ok(server.calls.filter((call) => call.method === 'GET' && call.url === '/api/boards/1').length > getCallsBefore, 'board reloaded after the error');
  assert.equal(app.view, 'by-date');
  assert.equal(app.search, 'alpha');
  assert.deepEqual(app.filterStatusIds, [1]);
  assert.deepEqual(app.collapsedRows, ['group-1']);
  state.failPatch = null;
});

/* -------------------------------------------------------------------------- */
/* Drag & drop                                                                */
/* -------------------------------------------------------------------------- */

test('drag & drop: target computation for every lane/row combination, append semantics, no-ops', async (t) => {
  const state = { payload: board1Payload(), failMove: null };
  state.payloads = { 1: state.payload }; // alias so applyItemPatch (which edits state.payloads[1]) works
  const routes = {
    'GET /api/boards': () => ({ boards: [] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
  };
  for (const item of state.payload.items) {
    routes[`PATCH /api/items/${item.id}`] = ({ body }) => {
      if (state.failMove) return fail(500, state.failMove);
      return applyItemPatch(state, item.id, body);
    };
  }
  const { app, server } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadBoard(1);
  const reload = async (mutate) => {
    mutate(state.payload);
    await app.loadBoard(1);
  };
  const itemPatches = () => server.calls.filter((call) => call.method === 'PATCH' && call.url.startsWith('/api/items/'));
  const rowByKey = (key) => app.laneRows.find((row) => row.key === key);

  // --- dragstart / dragover / dragleave / dragend bookkeeping ---
  const dt = fakeDataTransfer();
  app.onDragStart({ dataTransfer: dt }, app.items[0]);
  assert.equal(app.dragItemId, 1);
  assert.equal(dt.effectAllowed, 'move');
  assert.equal(dt.getData('text/plain'), '1');

  const rows = app.laneRows;
  app.onDragOverLane({ dataTransfer: dt }, rows[0], rows[0].lanes[0]);
  assert.equal(app.dragOverKey, 'group-1::status-1');
  // dragleave to a child of the same lane keeps the highlight.
  const child = {};
  app.onDragLeaveLane({ relatedTarget: child, currentTarget: { contains: (node) => node === child } }, rows[0], rows[0].lanes[0]);
  assert.equal(app.dragOverKey, 'group-1::status-1');
  // dragleave to something outside the lane clears it.
  app.onDragLeaveLane({ relatedTarget: {}, currentTarget: { contains: () => false } }, rows[0], rows[0].lanes[0]);
  assert.equal(app.dragOverKey, '');
  // A dragleave for a lane that no longer owns the highlight is ignored.
  app.onDragOverLane({ dataTransfer: dt }, rows[0], rows[0].lanes[2]);
  app.onDragLeaveLane({ relatedTarget: null, currentTarget: { contains: () => false } }, rows[0], rows[0].lanes[0]);
  assert.equal(app.dragOverKey, 'group-1::status-3');
  app.onDragEnd();
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);

  // --- status lane move: only statusId changes, no position sent → backend appends ---
  app.onDragStart({ dataTransfer: dt }, app.items[0]); // Alpha: status 1 → 4
  const row1 = rowByKey('group-1');
  const delivered = row1.lanes[3];
  await app.onDropLane({ dataTransfer: dt }, row1, delivered);
  assert.deepEqual(itemPatches().at(-1).body, { statusId: 4 });
  assert.equal('position' in itemPatches().at(-1).body, false, 'no position is sent so the API appends');
  assert.equal('groupId' in itemPatches().at(-1).body, false);
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  let moved = app.items.find((entry) => entry.id === 1);
  assert.equal(moved.statusId, 4);
  assert.equal(moved.position, 8, 'item appended at the end of the board order');
  assert.equal(app.items[app.items.length - 1].id, 1);
  assert.equal(rowByKey('group-1').lanes[3].items.some((entry) => entry.id === 1), true);
  assert.equal(rowByKey('group-1').lanes[0].items.some((entry) => entry.id === 1), false);

  // --- same-lane background drop when the card is ALREADY LAST in the lane is a no-op (v1.4) ---
  const patchesBeforeNoop = itemPatches().length;
  app.onDragStart({ dataTransfer: dt }, moved);
  const row1b = rowByKey('group-1');
  await app.onDropLane({ dataTransfer: dt }, row1b, row1b.lanes[3]); // Delivered: [Epsilon, Alpha] → Alpha is last
  assert.equal(itemPatches().length, patchesBeforeNoop, 'no PATCH when the card is already at the end of the lane');
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);

  // --- multi-field move: group-2 → group-1 AND Packing → Baking on item 8 (Theta) ---
  app.onDragStart({ dataTransfer: dt }, app.items.find((entry) => entry.id === 8));
  const row1c = rowByKey('group-1');
  await app.onDropLane({ dataTransfer: dt }, row1c, row1c.lanes[1]); // Baking lane
  assert.deepEqual(itemPatches().at(-1).body, { groupId: 1, statusId: 2 });
  assert.equal(app.items.find((entry) => entry.id === 8).position, 9);
  assert.equal(app.items.find((entry) => entry.id === 8).groupId, 1);

  // --- dataTransfer fallback when dragItemId was not captured ---
  app.dragItemId = null;
  const row1f = rowByKey('group-1');
  const fallbackEvent = { dataTransfer: { getData: (type) => (type === 'text/plain' ? '4' : '') } };
  await app.onDropLane(fallbackEvent, row1f, row1f.lanes[1]); // Delta (Packing → Baking, same week)
  assert.deepEqual(itemPatches().at(-1).body, { statusId: 2 });

  // --- divide by status + Kanban priority: row status + lane priority ---
  await reload((payload) => {
    payload.board.divideBy = 'status';
    payload.board.kanbanColumn = 'priority';
  });
  app.onDragStart({ dataTransfer: dt }, app.items.find((entry) => entry.id === 2)); // Beta: status 2, High
  const status2 = rowByKey('status-2');
  assert.equal(status2.label, 'Baking');
  await app.onDropLane({ dataTransfer: dt }, status2, status2.lanes[2]); // Low priority lane
  assert.deepEqual(itemPatches().at(-1).body, { priority: 'Low' }, 'status already Baking → only priority changes');
  let beta = app.items.find((entry) => entry.id === 2);
  assert.equal(beta.priority, 'Low');
  assert.equal(beta.statusId, 2);
  assert.equal(beta.groupId, 1, 'group untouched when the row is not group-based');

  // Status row change + same priority lane → only statusId.
  app.onDragStart({ dataTransfer: dt }, beta);
  const status3 = rowByKey('status-3');
  await app.onDropLane({ dataTransfer: dt }, status3, status3.lanes[2]); // Low lane
  assert.deepEqual(itemPatches().at(-1).body, { statusId: 3 });
  beta = app.items.find((entry) => entry.id === 2);
  assert.equal(beta.statusId, 3);
  assert.equal(beta.priority, 'Low');

  // --- divide by priority + Kanban status: row priority + lane status ---
  await reload((payload) => {
    payload.board.divideBy = 'priority';
    payload.board.kanbanColumn = 'status';
  });
  // Gamma: Baking (status 2), Medium priority → drop on Low row, Baking lane: only priority changes.
  app.onDragStart({ dataTransfer: dt }, app.items.find((entry) => entry.id === 3));
  const lowRow = rowByKey('priority-Low');
  await app.onDropLane({ dataTransfer: dt }, lowRow, lowRow.lanes[1]); // Baking lane
  assert.deepEqual(itemPatches().at(-1).body, { priority: 'Low' });
  let gamma = app.items.find((entry) => entry.id === 3);
  assert.equal(gamma.priority, 'Low');
  assert.equal(gamma.statusId, 2, 'status already Baking');
  assert.equal(gamma.groupId, 1);
  // Same Low row, Packing lane → only statusId changes.
  app.onDragStart({ dataTransfer: dt }, gamma);
  const lowRow2 = rowByKey('priority-Low');
  await app.onDropLane({ dataTransfer: dt }, lowRow2, lowRow2.lanes[2]); // Packing
  assert.deepEqual(itemPatches().at(-1).body, { statusId: 3 });
  gamma = app.items.find((entry) => entry.id === 3);
  assert.equal(gamma.priority, 'Low');
  assert.equal(gamma.statusId, 3);

  // --- divide disabled: single 'all' row; only the lane field changes ---
  await reload((payload) => {
    payload.board.divideEnabled = false;
    payload.board.divideBy = 'group';
    payload.board.kanbanColumn = 'status';
  });
  const allRow = rowByKey('all');
  app.onDragStart({ dataTransfer: dt }, app.items.find((entry) => entry.id === 5)); // Epsilon: Delivered, group 1
  await app.onDropLane({ dataTransfer: dt }, allRow, allRow.lanes[0]); // Gathering
  assert.deepEqual(itemPatches().at(-1).body, { statusId: 1 });
  assert.equal(app.items.find((entry) => entry.id === 5).groupId, 1, 'group does not change when divide is off');
  assert.equal(app.items.find((entry) => entry.id === 5).priority, 'Low', 'priority does not change when divide is off');

  // --- API error: error toast, board reloaded, item stays in its server lane, drag state cleared ---
  await reload((payload) => {
    payload.board.divideEnabled = true;
  });
  state.failMove = 'Move rejected by the server.';
  app.onDragStart({ dataTransfer: dt }, app.items.find((entry) => entry.id === 6)); // Zeta: group 2, Gathering
  app.dragOverKey = 'group-1::status-4';
  const getsBefore = server.calls.filter((call) => call.method === 'GET' && call.url === '/api/boards/1').length;
  const group1 = rowByKey('group-1');
  await app.onDropLane({ dataTransfer: dt }, group1, group1.lanes[3]); // Delivered
  assert.deepEqual(itemPatches().at(-1).body, { groupId: 1, statusId: 4 });
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Move rejected by the server.');
  assert.ok(server.calls.filter((call) => call.method === 'GET' && call.url === '/api/boards/1').length > getsBefore, 'board reloaded after a failed move');
  const zeta = app.items.find((entry) => entry.id === 6);
  assert.equal(zeta.groupId, 2, 'failed move is not applied locally');
  assert.equal(zeta.statusId, 1);
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  state.failMove = null;
});

/* -------------------------------------------------------------------------- */
/* v1.4 — Reorder cards: card hover/drop, end-of-lane drops, itemsInLane       */
/* -------------------------------------------------------------------------- */

/**
 * Fake item-PATCH server for the v1.4 DnD tests. Routes for items 1..8 use
 * `applyItemPatch` (append + relative placement/reorder semantics).
 * `state.failPatch = { status, error }` forces an error response.
 */
function makeCardServer(initial = board1Payload()) {
  const state = { payload: initial, failPatch: null };
  state.payloads = { 1: state.payload };
  const routes = {
    'GET /api/boards': () => ({ boards: [] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
  };
  for (let id = 1; id <= 8; id += 1) {
    routes[`PATCH /api/items/${id}`] = ({ body }) => {
      if (state.failPatch) return fail(state.failPatch.status || 500, state.failPatch.error);
      return applyItemPatch(state, id, body);
    };
  }
  return { state, routes };
}

async function bootCards(t) {
  const { state, routes } = makeCardServer();
  const booted = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  booted.state = state;
  booted.routes = routes;
  await booted.app.loadBoard(1);
  return booted;
}

/**
 * Synthetic drop/hover event for a card: cards are laid out in 80px-tall rows
 * starting at `cardId * 100`, so target card N spans [N*100, N*100+80) with its
 * vertical midpoint at N*100+40.
 */
const cardOver = (cardId, clientY) => ({
  clientY,
  currentTarget: { getBoundingClientRect: () => ({ top: cardId * 100, bottom: cardId * 100 + 80, height: 80 }) },
});

test('v1.4 itemsInLane: row/column combinations, position order, independent of filters/sort', async (t) => {
  const { app } = await bootCards(t);
  const lane = (rowKind, rowValue, column) => app.itemsInLane({ kind: rowKind, value: rowValue }, column).map((item) => item.id);
  const status = (value) => ({ kind: 'status', value });
  const priority = (value) => ({ kind: 'priority', value });

  // Group row + status columns (default Kanban view).
  assert.deepEqual(lane('group', 1, status(1)), [1]);
  assert.deepEqual(lane('group', 1, status(2)), [2, 3]);
  assert.deepEqual(lane('group', 1, status(3)), [4]);
  assert.deepEqual(lane('group', 1, status(4)), [5]);
  assert.deepEqual(lane('group', 1, status(5)), [], 'empty lane → []');
  assert.deepEqual(lane('group', 2, status(1)), [6]);
  assert.deepEqual(lane('group', 2, status(2)), [7]);
  assert.deepEqual(lane('group', 2, status(3)), [8]);
  assert.deepEqual(lane('group', 2, status(4)), []);
  // No column constraint → every item of the group, in position order.
  assert.deepEqual(lane('group', 1, null), [1, 2, 3, 4, 5]);
  assert.deepEqual(lane('group', 2, undefined), [6, 7, 8]);

  // 'none' row (divide disabled) + status column → the whole column.
  assert.deepEqual(lane('none', null, status(1)), [1, 6]);
  assert.deepEqual(lane('none', null, status(2)), [2, 3, 7]);
  assert.deepEqual(lane('none', null, status(5)), []);
  // 'none' row + priority column (divide off, Kanban column = Priority).
  assert.deepEqual(lane('none', null, priority('High')), [1, 2]);
  assert.deepEqual(lane('none', null, priority('Medium')), [3, 4, 6, 8]);
  assert.deepEqual(lane('none', null, priority('Low')), [5, 7]);

  // Status row + priority column (divide by Status, Kanban column = Priority).
  assert.deepEqual(lane('status', 1, priority('High')), [1]);
  assert.deepEqual(lane('status', 1, priority('Medium')), [6]);
  assert.deepEqual(lane('status', 2, priority('High')), [2]);
  assert.deepEqual(lane('status', 2, priority('Medium')), [3]);
  assert.deepEqual(lane('status', 2, priority('Low')), [7]);
  assert.deepEqual(lane('status', 5, priority('High')), [], 'empty row/lane → []');
  assert.deepEqual(lane('status', 5, priority('Low')), []);

  // Priority row + status column (divide by Priority, Kanban column = Status).
  assert.deepEqual(lane('priority', 'High', status(1)), [1]);
  assert.deepEqual(lane('priority', 'High', status(2)), [2]);
  assert.deepEqual(lane('priority', 'Medium', status(2)), [3]);
  assert.deepEqual(lane('priority', 'Medium', status(3)), [4, 8]);
  assert.deepEqual(lane('priority', 'Low', status(4)), [5]);
  assert.deepEqual(lane('priority', 'Low', status(2)), [7]);
  assert.deepEqual(lane('priority', 'Low', status(1)), []);

  // Group row + priority column (divide by Group, Kanban column = Priority).
  assert.deepEqual(lane('group', 1, priority('High')), [1, 2]);
  assert.deepEqual(lane('group', 1, priority('Medium')), [3, 4]);
  assert.deepEqual(lane('group', 1, priority('Low')), [5]);
  assert.deepEqual(lane('group', 2, priority('Low')), [7]);
  assert.deepEqual(lane('group', 2, priority('High')), []);

  // Independent of search, filters, sort and view: always every current item.
  app.search = 'theta';
  app.toggleStatusFilter(3);
  app.toggleGroupFilter(2);
  app.togglePriorityFilter('Medium');
  app.sortBy = 'title-desc';
  app.view = 'by-date';
  assert.deepEqual(lane('group', 1, status(2)), [2, 3], 'search/filters/sort do not affect itemsInLane');
  assert.deepEqual(lane('group', 2, status(3)), [8]);
  assert.deepEqual(lane('none', null, priority('Low')), [5, 7]);
  assert.notDeepEqual(app.filteredItems.map((item) => item.id), [1, 2, 3, 4, 5, 6, 7, 8], 'the filtered view itself is narrower');

  // Even if the items array were out of order, the helper returns position order.
  const original = app.items;
  app.items = original.slice().reverse();
  assert.deepEqual(lane('none', null, status(2)), [2, 3, 7], 'always position asc (id asc)');
  app.items = original;

  // Unknown/missing row falls back to "any row"; unknown column kind only applies the row constraint.
  assert.deepEqual(lane(undefined, null, status(4)), [5]);
  assert.deepEqual(app.itemsInLane({ kind: 'none' }, { kind: 'mystery', value: 1 }).map((item) => item.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(app.itemsInLane(null, null).map((item) => item.id), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('v1.4 card hover: onCardDragOver midpoint logic, no-churn, lane highlight replaced, onCardDragLeave, drag-state clearing', async (t) => {
  const { app } = await bootCards(t);
  const dt = fakeDataTransfer();
  const byId = (id) => app.items.find((item) => item.id === id);
  const card3 = byId(3); // geometry [300, 380), midpoint 340
  const card2 = byId(2); // geometry [200, 280), midpoint 240

  // No drag in progress → hovers are ignored.
  app.onCardDragOver(cardOver(3, 310), card3);
  assert.equal(app.dragOverCard, null);

  // onDragStart clears stale over-card/over-lane indicators.
  app.dragOverCard = { itemId: 5, position: 'after' };
  app.dragOverKey = 'group-1::status-1';
  app.onDragStart({ dataTransfer: dt }, byId(4)); // dragging Delta (id 4)
  assert.equal(app.dragItemId, 4);
  assert.equal(app.dragOverCard, null, 'onDragStart clears dragOverCard');
  assert.equal(app.dragOverKey, '', 'onDragStart clears dragOverKey');

  // Above the midpoint → 'before'; the lane highlight is cleared when a card takes over.
  app.dragOverKey = 'group-1::status-2';
  app.onCardDragOver(cardOver(3, 310), card3);
  assert.deepEqual(app.dragOverCard, { itemId: 3, position: 'before' });
  assert.equal(app.dragOverKey, '', 'card hover clears the lane highlight');

  // Same target + same side again → same state object (no churn on every dragover).
  const firstRef = app.dragOverCard;
  app.onCardDragOver(cardOver(3, 320), card3);
  assert.equal(app.dragOverCard, firstRef, 'unchanged hover keeps the same dragOverCard object');

  // Below the midpoint → 'after' for the same target (new state object).
  app.onCardDragOver(cardOver(3, 380), card3);
  assert.deepEqual(app.dragOverCard, { itemId: 3, position: 'after' });
  assert.notEqual(app.dragOverCard, firstRef);

  // Exactly on the midpoint is not "above" → 'after'.
  app.onCardDragOver(cardOver(2, 240), card2);
  assert.deepEqual(app.dragOverCard, { itemId: 2, position: 'after' });

  // Hovering the dragged card itself is ignored (the existing indicator stays).
  app.onCardDragOver(cardOver(4, 410), byId(4));
  assert.deepEqual(app.dragOverCard, { itemId: 2, position: 'after' });

  // Unknown / missing targets are ignored.
  app.onCardDragOver(cardOver(2, 10), null);
  app.onCardDragOver(cardOver(2, 10), undefined);
  app.onCardDragOver(cardOver(2, 10), {});
  app.onCardDragOver(cardOver(2, 10), { id: null });
  assert.deepEqual(app.dragOverCard, { itemId: 2, position: 'after' });

  // No geometry available → 'before' fallback for a new target.
  app.onCardDragOver({ clientY: 420 }, byId(5));
  assert.deepEqual(app.dragOverCard, { itemId: 5, position: 'before' });

  // Hovering the lane background clears the card indicator and highlights the lane.
  const row1 = app.laneRows.find((row) => row.key === 'group-1');
  app.onDragOverLane({ dataTransfer: dt }, row1, row1.lanes[1]);
  assert.equal(app.dragOverCard, null, 'lane dragover clears dragOverCard');
  assert.equal(app.dragOverKey, 'group-1::status-2');

  // onCardDragLeave: only the highlighted card; child-pointer moves keep it; true leaves clear it.
  app.onCardDragOver(cardOver(3, 310), card3);
  const inside = {};
  app.onCardDragLeave({ relatedTarget: inside, currentTarget: { contains: (node) => node === inside } }, card3);
  assert.deepEqual(app.dragOverCard, { itemId: 3, position: 'before' }, 'moving onto a child of the card keeps the indicator');
  app.onCardDragLeave({ relatedTarget: {}, currentTarget: { contains: () => false } }, card2);
  assert.deepEqual(app.dragOverCard, { itemId: 3, position: 'before' }, 'leaving a different card does not clear it');
  app.onCardDragLeave({ relatedTarget: {}, currentTarget: { contains: () => false } }, card3);
  assert.equal(app.dragOverCard, null, 'leaving the highlighted card clears it');
  // Leaving with no relatedTarget also counts as leaving; with no indicator it is a no-op.
  app.onCardDragOver(cardOver(2, 270), card2);
  app.onCardDragLeave({ relatedTarget: null, currentTarget: null }, card2);
  assert.equal(app.dragOverCard, null);
  app.onCardDragLeave({}, card2);
  assert.equal(app.dragOverCard, null);
  app.onCardDragLeave(null, card2);
  assert.equal(app.dragOverCard, null);

  // onDragEnd clears all three drag fields.
  app.onCardDragOver(cardOver(3, 310), card3);
  app.dragOverKey = 'group-1::status-2';
  app.onDragEnd();
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null, 'onDragEnd clears dragOverCard');

  // No active drag → hovers are ignored again, and dragend left no highlight.
  app.onCardDragOver(cardOver(3, 310), card3);
  assert.equal(app.dragOverCard, null);

  // resetTransientUi clears all three drag fields (board switch/reset/full load).
  app.dragItemId = 2;
  app.dragOverKey = 'group-1::status-2';
  app.dragOverCard = { itemId: 3, position: 'before' };
  app.resetTransientUi();
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null, 'resetTransientUi clears dragOverCard');
});

test('v1.4 onCardDrop same-lane: {beforeId}/{afterId} only, hover vs geometry, fallbacks, self/no-drag no-ops', async (t) => {
  const { app, server, state } = await bootCards(t);
  const dt = fakeDataTransfer();
  const byId = (id) => app.items.find((item) => item.id === id);
  const ids = () => app.items.map((item) => item.id);
  const positions = () => app.items.map((item) => item.position);
  const patches = () => server.calls.filter((call) => call.method === 'PATCH' && call.url.startsWith('/api/items/'));
  const boardGets = () => server.calls.filter((call) => call.method === 'GET' && call.url === '/api/boards/1').length;
  const rowByKey = (key) => app.laneRows.find((row) => row.key === key);
  const resetBoard = async () => {
    state.payload = board1Payload();
    state.payloads = { 1: state.payload };
    app.sortBy = 'default';
    await app.loadBoard(1);
  };
  // Same lane for all subcases below: group-1 / Baking with [Beta (id 2, pos 1), Gamma (id 3, pos 2)].

  /* ---- 1. same lane, hover says 'before' → PATCH { beforeId } only; sort reset; state preserved ---- */
  app.view = 'by-status';
  app.search = 'a';
  app.filterStatusIds = [2];
  app.filterPriorityValues = ['High'];
  app.filterGroupIds = [1];
  app.collapsedRows = ['group-2'];
  app.sidebarOpen = false;
  app.sortBy = 'title-asc';
  app.onDragStart({ dataTransfer: dt }, byId(3)); // Gamma (group 1, Baking, pos 2)
  const row1 = rowByKey('group-1');
  const baking = row1.lanes[1];
  app.onCardDragOver(cardOver(2, 210), byId(2)); // above Beta's midpoint (240) → before
  assert.deepEqual(app.dragOverCard, { itemId: 2, position: 'before' });
  const patchesBefore = patches().length;
  const getsBefore = boardGets();
  await app.onCardDrop(cardOver(2, 210), byId(2), row1, baking);
  assert.equal(patches().length - patchesBefore, 1);
  assert.equal(patches().at(-1).url, '/api/items/3');
  assert.deepEqual(patches().at(-1).body, { beforeId: 2 }, 'same-lane card drop sends ONLY the placement field');
  assert.equal('afterId' in patches().at(-1).body, false);
  assert.equal('position' in patches().at(-1).body, false);
  assert.ok(boardGets() > getsBefore, 'board reloaded to pick up the renumbered positions');
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8], 'Gamma is now immediately before Beta');
  assert.deepEqual(positions(), [0, 1, 2, 3, 4, 5, 6, 7], 'positions renumbered 0..N-1');
  // The rendered (filtered) Baking lane still only contains Beta; the real lane order is Gamma, Beta.
  assert.deepEqual(rowByKey('group-1').lanes[1].items.map((item) => item.id), [2], 'filter hides Gamma from the lane view');
  assert.deepEqual(app.itemsInLane({ kind: 'group', value: 1 }, { kind: 'status', value: 2 }).map((item) => item.id), [3, 2], 'Baking lane order: Gamma, Beta');
  assert.equal(byId(3).title, 'Gamma Donuts', 'only the placement changed');
  assert.equal(byId(3).statusId, 2);
  assert.equal(byId(3).groupId, 1);
  assert.deepEqual(byId(3).assigneeIds, [2, 5], 'assignees untouched');
  assert.equal(app.sortBy, 'default', 'a non-default sort resets to Default after a card drop');
  // Everything else the user was looking at is preserved.
  assert.equal(app.view, 'by-status');
  assert.equal(app.search, 'a');
  assert.deepEqual(app.filterStatusIds, [2]);
  assert.deepEqual(app.filterPriorityValues, ['High']);
  assert.deepEqual(app.filterGroupIds, [1]);
  assert.deepEqual(app.collapsedRows, ['group-2']);
  assert.equal(app.sidebarOpen, false);
  // Drag state is cleared; no success toast is specified for reorders.
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);
  assert.equal(app.toast.show, false);

  /* ---- 2. 'after' side: drag Beta (2) after Gamma (3) → reorder within Baking ---- */
  await resetBoard();
  app.onDragStart({ dataTransfer: dt }, byId(2)); // Beta: group 1, Baking, pos 1
  app.onCardDragOver(cardOver(3, 370), byId(3)); // below Gamma's midpoint (340) → after
  assert.deepEqual(app.dragOverCard, { itemId: 3, position: 'after' });
  await app.onCardDrop(cardOver(3, 370), byId(3), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.deepEqual(patches().at(-1).url, '/api/items/2');
  assert.deepEqual(patches().at(-1).body, { afterId: 3 });
  // [1,2,3,4,5,6,7,8] → remove 2 → [1,3,4,5,6,7,8] → insert after 3 → [1,3,2,4,5,6,7,8]
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);
  assert.deepEqual(positions(), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(rowByKey('group-1').lanes[1].items.map((item) => item.id), [3, 2], 'Baking: Gamma, Beta');
  assert.equal(byId(2).statusId, 2);
  assert.equal(byId(2).groupId, 1, 'group is unchanged when the target is in the same row');
  assert.equal(byId(2).priority, 'High');
  assert.equal(app.sortBy, 'default');

  /* ---- 3. matching hover indicator wins over pointer geometry ---- */
  await resetBoard();
  app.onDragStart({ dataTransfer: dt }, byId(3)); // Gamma
  app.dragOverCard = { itemId: 2, position: 'before' }; // indicator says before Beta…
  await app.onCardDrop(cardOver(2, 270), byId(2), rowByKey('group-1'), rowByKey('group-1').lanes[1]); // …pointer is below the midpoint
  assert.deepEqual(patches().at(-1).body, { beforeId: 2 }, 'matching hover indicator wins over geometry');
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);

  /* ---- 4. stale hover (for another card) is ignored → geometry decides ---- */
  await resetBoard();
  app.onDragStart({ dataTransfer: dt }, byId(3)); // Gamma
  app.dragOverCard = { itemId: 7, position: 'after' }; // stale: not the drop target
  await app.onCardDrop(cardOver(2, 210), byId(2), rowByKey('group-1'), rowByKey('group-1').lanes[1]); // 210 < Beta midpoint 240 → before
  assert.deepEqual(patches().at(-1).body, { beforeId: 2 }, 'stale indicator ignored → pointer geometry decides');
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);

  /* ---- 5. no hover + no geometry → 'before' fallback ---- */
  await resetBoard();
  app.onDragStart({ dataTransfer: dt }, byId(3)); // Gamma
  await app.onCardDrop({ clientY: 999 }, byId(2), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.deepEqual(patches().at(-1).body, { beforeId: 2 }, 'no hover and no geometry → before fallback');
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);

  /* ---- 6. dataTransfer fallback resolves the dragged card when dragItemId is missing ---- */
  await resetBoard();
  app.dragItemId = null;
  const fallbackEvent = {
    clientY: 210,
    dataTransfer: { getData: (type) => (type === 'text/plain' ? '3' : '') },
    currentTarget: { getBoundingClientRect: () => ({ top: 200, bottom: 280, height: 80 }) },
  };
  await app.onCardDrop(fallbackEvent, byId(2), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.equal(patches().at(-1).url, '/api/items/3');
  assert.deepEqual(patches().at(-1).body, { beforeId: 2 });
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);
  assert.equal(app.dragItemId, null);

  /* ---- 7. self-drop / no drag / missing target / vanished item: clear state, no request, no reload ---- */
  await resetBoard();
  const patchesBeforeNoop = patches().length;
  const getsBeforeNoop = boardGets();

  // Dropping a card onto itself.
  app.onDragStart({ dataTransfer: dt }, byId(3));
  app.dragOverCard = { itemId: 3, position: 'before' };
  app.dragOverKey = 'group-1::status-2';
  await app.onCardDrop(cardOver(3, 310), byId(3), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.equal(patches().length, patchesBeforeNoop, 'self-drop sends nothing');
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);

  // Nothing being dragged.
  await app.onCardDrop(cardOver(3, 310), byId(3), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.equal(patches().length, patchesBeforeNoop, 'no dragged item → no request');

  // Missing target card.
  app.onDragStart({ dataTransfer: dt }, byId(3));
  await app.onCardDrop(cardOver(3, 310), null, rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.equal(patches().length, patchesBeforeNoop, 'no target → no request');
  assert.equal(app.dragItemId, null);

  // Dragged item id that no longer exists.
  app.onDragStart({ dataTransfer: dt }, byId(3));
  app.dragItemId = 999;
  await app.onCardDrop(cardOver(3, 310), byId(4), rowByKey('group-1'), rowByKey('group-1').lanes[2]);
  assert.equal(patches().length, patchesBeforeNoop, 'unknown dragged item → no request');
  assert.equal(app.dragItemId, null);
  assert.equal(boardGets(), getsBeforeNoop, 'no-op drops never reload the board');
  assert.deepEqual(ids(), [1, 2, 3, 4, 5, 6, 7, 8]);

  /* ---- 8. API error: error toast + board reload, sort NOT reset, drag state cleared ---- */
  await resetBoard();
  app.sortBy = 'title-asc';
  app.view = 'main';
  app.collapsedRows = ['group-2'];
  app.sidebarOpen = false;
  state.failPatch = { status: 500, error: 'Reorder rejected.' };
  app.onDragStart({ dataTransfer: dt }, byId(3)); // Gamma (same lane as Beta)
  app.onCardDragOver(cardOver(2, 210), byId(2)); // before Beta
  assert.deepEqual(app.dragOverCard, { itemId: 2, position: 'before' });
  const getsBeforeError = boardGets();
  await app.onCardDrop(cardOver(2, 210), byId(2), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.deepEqual(patches().at(-1).url, '/api/items/3');
  assert.deepEqual(patches().at(-1).body, { beforeId: 2 });
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Reorder rejected.');
  assert.ok(boardGets() > getsBeforeError, 'board reloaded after a failed card drop');
  assert.equal(app.sortBy, 'title-asc', 'sort is not reset when the reorder fails');
  assert.deepEqual(ids(), [1, 2, 3, 4, 5, 6, 7, 8], 'server state unchanged on error');
  assert.equal(app.view, 'main');
  assert.deepEqual(app.collapsedRows, ['group-2']);
  assert.equal(app.sidebarOpen, false);
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);
  state.failPatch = null;

  // Retrying after the failure works and then resets the sort to Default.
  app.onDragStart({ dataTransfer: dt }, byId(3));
  app.onCardDragOver(cardOver(2, 210), byId(2));
  await app.onCardDrop(cardOver(2, 210), byId(2), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);
  assert.equal(app.sortBy, 'default');
  assert.equal(app.toast.message, 'Reorder rejected.', 'no new toast on the successful retry');
});

test('v1.4 onCardDrop cross-lane: changed grouping fields + beforeId/afterId, sort reset, reload', async (t) => {
  const { app, server, state } = await bootCards(t);
  const dt = fakeDataTransfer();
  const byId = (id) => app.items.find((item) => item.id === id);
  const ids = () => app.items.map((item) => item.id);
  const patches = () => server.calls.filter((call) => call.method === 'PATCH' && call.url.startsWith('/api/items/'));
  const rowByKey = (key) => app.laneRows.find((row) => row.key === key);
  const resetBoard = async () => {
    state.payload = board1Payload();
    state.payloads = { 1: state.payload };
    app.sortBy = 'default';
    await app.loadBoard(1);
  };

  /* ---- Alpha (Gathering) dropped before Eta (Baking): { statusId, beforeId } ---- */
  app.sortBy = 'due-asc';
  app.view = 'main';
  app.collapsedRows = ['group-2'];
  app.sidebarOpen = false;
  app.onDragStart({ dataTransfer: dt }, byId(1)); // Alpha: group 1, status 1, High
  app.onCardDragOver(cardOver(7, 610), byId(7)); // above Eta's midpoint (740) → before
  assert.deepEqual(app.dragOverCard, { itemId: 7, position: 'before' });
  await app.onCardDrop(cardOver(7, 610), byId(7), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.equal(patches().at(-1).url, '/api/items/1');
  assert.deepEqual(patches().at(-1).body, { statusId: 2, beforeId: 7 }, 'only changed grouping fields + placement');
  // [1,2,3,4,5,6,7,8] → remove 1 → [2,3,4,5,6,7,8] → insert before 7 → [2,3,4,5,6,1,7,8]
  assert.deepEqual(ids(), [2, 3, 4, 5, 6, 1, 7, 8]);
  assert.deepEqual(app.items.map((item) => item.position), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(byId(1).statusId, 2, 'Alpha moved into the target lane');
  assert.equal(byId(1).groupId, 1, 'group unchanged');
  assert.equal(byId(1).priority, 'High', 'priority unchanged');
  assert.deepEqual(rowByKey('group-1').lanes[1].items.map((item) => item.id), [2, 3, 1], 'group-1 Baking: Beta, Gamma, Alpha');
  assert.deepEqual(rowByKey('group-2').lanes[1].items.map((item) => item.id), [7], 'Eta (group 2) is unaffected and still Baking');
  assert.deepEqual(rowByKey('group-1').lanes[0].items.map((item) => item.id), [], 'Alpha left the Gathering lane');
  assert.equal(app.sortBy, 'default', 'non-default sort resets after a card drop');
  assert.equal(app.view, 'main');
  assert.deepEqual(app.collapsedRows, ['group-2']);
  assert.equal(app.sidebarOpen, false);
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);

  /* ---- Zeta (Sprint 2 / Gathering) dropped after Beta (Sprint 1 / Baking): { groupId, statusId, afterId } ---- */
  await resetBoard();
  app.onDragStart({ dataTransfer: dt }, byId(6)); // Zeta: group 2, status 1, Medium
  app.onCardDragOver(cardOver(2, 270), byId(2)); // below Beta's midpoint → after
  assert.deepEqual(app.dragOverCard, { itemId: 2, position: 'after' });
  await app.onCardDrop(cardOver(2, 270), byId(2), rowByKey('group-1'), rowByKey('group-1').lanes[1]);
  assert.deepEqual(patches().at(-1).body, { groupId: 1, statusId: 2, afterId: 2 }, 'changed group + status + placement');
  // [1,2,3,4,5,6,7,8] → remove 6 → [1,2,3,4,5,7,8] → insert after 2 → [1,2,6,3,4,5,7,8]
  assert.deepEqual(ids(), [1, 2, 6, 3, 4, 5, 7, 8]);
  assert.equal(byId(6).groupId, 1, 'Zeta moved into the target phase');
  assert.equal(byId(6).statusId, 2, 'Zeta moved into the target column');
  assert.equal(byId(6).priority, 'Medium', 'priority unchanged');
  assert.deepEqual(rowByKey('group-1').lanes[1].items.map((item) => item.id), [2, 6, 3], 'group-1 Baking: Beta, Zeta, Gamma');
  assert.deepEqual(rowByKey('group-2').lanes[1].items.map((item) => item.id), [7], 'Eta (group 2) stays in Baking');
  assert.equal(app.sortBy, 'default');

  /* ---- Divide by Priority: dropping on a Low-priority card changes priority + status + placement ---- */
  await resetBoard();
  state.payload.board.divideBy = 'priority';
  state.payload.board.kanbanColumn = 'status';
  await app.loadBoard(1);
  assert.deepEqual(app.laneRows.map((row) => row.key), ['priority-High', 'priority-Medium', 'priority-Low']);
  const lowRow = rowByKey('priority-Low');
  const deliveredLane = lowRow.lanes[3]; // Delivered column within the Low row
  app.onDragStart({ dataTransfer: dt }, byId(2)); // Beta: High, Baking (status 2), group 1
  app.onCardDragOver(cardOver(5, 510), byId(5)); // above Epsilon's midpoint (540) → before
  assert.deepEqual(app.dragOverCard, { itemId: 5, position: 'before' });
  await app.onCardDrop(cardOver(5, 510), byId(5), lowRow, deliveredLane);
  assert.deepEqual(patches().at(-1).body, { priority: 'Low', statusId: 4, beforeId: 5 }, 'row priority + lane status + placement');
  // [1,2,3,4,5,6,7,8] → remove 2 → [1,3,4,5,6,7,8] → insert before 5 → [1,3,4,2,5,6,7,8]
  assert.deepEqual(ids(), [1, 3, 4, 2, 5, 6, 7, 8]);
  assert.equal(byId(2).priority, 'Low');
  assert.equal(byId(2).statusId, 4);
  assert.equal(byId(2).groupId, 1, 'group unchanged when the row is not group-based');
  assert.deepEqual(rowByKey('priority-Low').lanes[3].items.map((item) => item.id), [2, 5], 'Low/Delivered: Beta then Epsilon');
  assert.deepEqual(rowByKey('priority-High').lanes[1].items.map((item) => item.id), [], 'Beta left High/Baking');
  assert.equal(app.sortBy, 'default');
});

test('v1.4 onDropLane: same-lane background reorders to the end via { afterId }, no-ops, sort reset, cross-lane append keeps sort, errors', async (t) => {
  const { app, server, state } = await bootCards(t);
  const dt = fakeDataTransfer();
  const ids = () => app.items.map((item) => item.id);
  const patches = () => server.calls.filter((call) => call.method === 'PATCH' && call.url.startsWith('/api/items/'));
  const boardGets = () => server.calls.filter((call) => call.method === 'GET' && call.url === '/api/boards/1').length;
  const rowByKey = (key) => app.laneRows.find((row) => row.key === key);
  const laneIds = (row, column) => app.itemsInLane(row, column).map((item) => item.id);
  const resetBoard = async () => {
    state.payload = board1Payload();
    state.payloads = { 1: state.payload };
    app.sortBy = 'default';
    await app.loadBoard(1);
  };

  /* ---- 1. same-lane lane-background drop: last item in the lane is the target (even when filtered out) ---- */
  app.view = 'by-date';
  app.filterPriorityValues = ['High']; // hides Gamma (Medium) and Eta (Low) from the rendered lane
  app.filterGroupIds = [1, 2];
  app.filterStatusIds = [1, 2];
  app.sortBy = 'title-desc';
  app.collapsedRows = ['group-2'];
  app.sidebarOpen = false;
  const group1 = rowByKey('group-1');
  const bakingLane = group1.lanes[1];
  // Visible cards in the Baking lane: only Beta (High). itemsInLane still knows Gamma is the last card.
  assert.deepEqual(bakingLane.items.map((item) => item.id), [2]);
  assert.deepEqual(laneIds(group1, bakingLane.column), [2, 3], 'itemsInLane is independent of the active filter');
  app.onDragStart({ dataTransfer: dt }, app.items.find((item) => item.id === 2)); // Beta (pos 1)
  app.dragOverCard = { itemId: 3, position: 'before' };
  const patchesBefore = patches().length;
  const getsBefore = boardGets();
  await app.onDropLane({ dataTransfer: dt }, group1, bakingLane);
  assert.equal(patches().length - patchesBefore, 1);
  assert.equal(patches().at(-1).url, '/api/items/2');
  assert.deepEqual(patches().at(-1).body, { afterId: 3 }, 'end-of-lane reorder sends only { afterId: lastOther }');
  assert.equal('beforeId' in patches().at(-1).body, false);
  assert.equal('statusId' in patches().at(-1).body, false, 'same-lane reorder sends no grouping fields');
  assert.ok(boardGets() > getsBefore, 'board reloaded to pick up the renumbered positions');
  // [1,2,3,4,5,6,7,8] → remove 2 → [1,3,4,5,6,7,8] → insert after 3 → [1,3,2,4,5,6,7,8]
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);
  assert.deepEqual(app.items.map((item) => item.position), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(laneIds(group1, bakingLane.column), [3, 2], 'Baking lane now Gamma, Beta (Eta remains after them in position order)');
  assert.equal(app.sortBy, 'default', 'a non-default sort resets to Default after an end-of-lane reorder');
  // Filters/view/collapsed/sidebar survive; drag state is cleared; no success toast.
  assert.equal(app.view, 'by-date');
  assert.deepEqual(app.filterPriorityValues, ['High']);
  assert.deepEqual(app.filterGroupIds, [1, 2]);
  assert.deepEqual(app.filterStatusIds, [1, 2]);
  assert.deepEqual(app.collapsedRows, ['group-2']);
  assert.equal(app.sidebarOpen, false);
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);
  assert.equal(app.toast.show, false);

  /* ---- 2. no-op when the lane has only the dragged card (≤1 item) ---- */
  await resetBoard();
  const patchesBeforeSingle = patches().length;
  const getsBeforeSingle = boardGets();
  app.onDragStart({ dataTransfer: dt }, app.items.find((item) => item.id === 5)); // Epsilon is alone in group-1 / Delivered
  app.dragOverKey = 'group-1::status-4';
  app.dragOverCard = { itemId: 5, position: 'after' };
  const singleRow = rowByKey('group-1');
  await app.onDropLane({ dataTransfer: dt }, singleRow, singleRow.lanes[3]);
  assert.equal(patches().length, patchesBeforeSingle, 'a lane with only the dragged card sends nothing');
  assert.equal(boardGets(), getsBeforeSingle, 'no reload for a no-op drop');
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);

  /* ---- 3. no-op when the dragged card is already LAST in the lane ---- */
  const patchesBeforeLast = patches().length;
  app.onDragStart({ dataTransfer: dt }, app.items.find((item) => item.id === 3)); // Gamma is last in Baking [Beta, Gamma]
  app.dragOverKey = 'group-1::status-2';
  app.dragOverCard = { itemId: 2, position: 'before' };
  const lastRow = rowByKey('group-1');
  await app.onDropLane({ dataTransfer: dt }, lastRow, lastRow.lanes[1]);
  assert.equal(patches().length, patchesBeforeLast, 'a card already at the end of its lane is a no-op');
  assert.equal(boardGets(), getsBeforeSingle, 'no reload for an already-last drop');
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);

  /* ---- 4. dataTransfer fallback resolves the dragged card for an end-of-lane reorder ---- */
  await resetBoard();
  app.dragItemId = null;
  const rowFallback = rowByKey('group-1');
  await app.onDropLane({ dataTransfer: { getData: (type) => (type === 'text/plain' ? '2' : '') } }, rowFallback, rowFallback.lanes[1]);
  assert.equal(patches().at(-1).url, '/api/items/2');
  assert.deepEqual(patches().at(-1).body, { afterId: 3 });
  assert.deepEqual(ids(), [1, 3, 2, 4, 5, 6, 7, 8]);

  /* ---- 5. cross-lane lane-background drop still APPENDS (grouping-only PATCH) and keeps the current sort ---- */
  await resetBoard();
  app.sortBy = 'title-asc';
  app.view = 'by-status';
  const beforeAppend = patches().length;
  app.onDragStart({ dataTransfer: dt }, app.items.find((item) => item.id === 1)); // Alpha: group 1, Gathering
  const group2 = rowByKey('group-2');
  const stuckLane = group2.lanes[4];
  await app.onDropLane({ dataTransfer: dt }, group2, stuckLane);
  assert.equal(patches().length, beforeAppend + 1);
  assert.deepEqual(patches().at(-1).body, { groupId: 2, statusId: 5 }, 'cross-lane lane drop sends grouping fields only (append, no placement)');
  assert.equal('afterId' in patches().at(-1).body, false);
  assert.equal('beforeId' in patches().at(-1).body, false);
  const alpha = app.items.find((item) => item.id === 1);
  assert.equal(alpha.groupId, 2);
  assert.equal(alpha.statusId, 5);
  assert.equal(alpha.position, 8, 'appended to the end of the board order (max position + 1)');
  assert.deepEqual(ids(), [2, 3, 4, 5, 6, 7, 8, 1], 'items stay sorted by position after the append');
  assert.equal(app.sortBy, 'title-asc', 'cross-lane lane-background drags keep the current sort');
  assert.equal(app.view, 'by-status');
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);

  /* ---- 6. same-lane end-of-lane error: error toast + reload, sort kept, state unchanged ---- */
  await resetBoard();
  app.sortBy = 'title-desc';
  app.view = 'main';
  state.failPatch = { status: 500, error: 'Reorder failed.' };
  app.onDragStart({ dataTransfer: dt }, app.items.find((item) => item.id === 2)); // Beta
  const rowErr = rowByKey('group-1');
  const getsBeforeErr = boardGets();
  await app.onDropLane({ dataTransfer: dt }, rowErr, rowErr.lanes[1]);
  assert.deepEqual(patches().at(-1).body, { afterId: 3 });
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Reorder failed.');
  assert.ok(boardGets() > getsBeforeErr, 'board reloaded after a failed end-of-lane reorder');
  assert.deepEqual(ids(), [1, 2, 3, 4, 5, 6, 7, 8], 'server state unchanged on error');
  assert.equal(app.sortBy, 'title-desc', 'sort is not reset when the reorder fails');
  assert.equal(app.view, 'main');
  assert.equal(app.dragItemId, null);
  assert.equal(app.dragOverKey, '');
  assert.equal(app.dragOverCard, null);
  state.failPatch = null;
});

/* -------------------------------------------------------------------------- */
/* Escape, menus, sidebar                                                    */
/* -------------------------------------------------------------------------- */

test('onEscape closes popover → confirm → item modal → board modal → structure modal → invite → mobile sidebar', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app, store } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' }, windowWidth: 390 });
  await app.loadApp();
  app.sidebarOpen = true;

  app.openMenu = 'board';
  app.confirmDialog = { open: true, type: 'delete-item', title: 't', message: 'm', confirmLabel: 'Delete item', tone: 'danger' };
  app.itemModal.open = true;
  app.boardModal.open = true;
  app.structureModalOpen = true;
  app.inviteModal.open = true;

  app.onEscape();
  assert.equal(app.openMenu, '', 'popover closes first');
  assert.equal(app.confirmDialog.open, true, 'only the topmost layer closes');
  app.onEscape();
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.confirmDialog.type, '');
  assert.equal(app.itemModal.open, true);
  app.onEscape();
  assert.equal(app.itemModal.open, false);
  assert.equal(app.boardModal.open, true);
  app.onEscape();
  assert.equal(app.boardModal.open, false);
  assert.equal(app.structureModalOpen, true, 'structure modal is closed after the board modal');
  app.onEscape();
  assert.equal(app.structureModalOpen, false);
  assert.equal(app.inviteModal.open, true);
  app.onEscape();
  assert.equal(app.inviteModal.open, false);
  assert.equal(app.sidebarOpen, true, 'sidebar closes last');
  app.onEscape();
  assert.equal(app.sidebarOpen, false, 'on phones a final Escape closes the drawer');
  assert.equal(store.storage.getItem('boardly.sidebarOpen'), '0');

  // Nothing open → Escape does nothing harmful.
  app.onEscape();
  assert.equal(app.sidebarOpen, false);
});

test('Escape on desktop never closes the sidebar; saving modals resist Escape', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();
  assert.equal(app.sidebarOpen, true);

  app.openMenu = 'sort';
  app.onEscape();
  assert.equal(app.openMenu, '');
  assert.equal(app.sidebarOpen, true);

  app.itemModal.open = true;
  app.itemModal.saving = true;
  app.onEscape();
  assert.equal(app.itemModal.open, true);
  app.itemModal.saving = false;
  app.onEscape();
  assert.equal(app.itemModal.open, false);

  app.boardModal.open = true;
  app.boardModal.saving = true;
  app.onEscape();
  assert.equal(app.boardModal.open, true);
  app.boardModal.saving = false;
  app.onEscape();
  assert.equal(app.boardModal.open, false);

  app.inviteModal.open = true;
  app.inviteModal.saving = true;
  app.onEscape();
  assert.equal(app.inviteModal.open, true);
  app.inviteModal.saving = false;
  app.onEscape();
  assert.equal(app.inviteModal.open, false);
  assert.equal(app.sidebarOpen, true, 'desktop sidebar stays open');

  // The structure modal sits between the board modal and the invite modal and
  // resists Escape while any of its inline forms is saving.
  app.structureModalOpen = true;
  app.newPhase.saving = true;
  app.onEscape();
  assert.equal(app.structureModalOpen, true, 'saving add-phase form keeps the structure modal open');
  app.newPhase.saving = false;
  app.newColumn.saving = true;
  app.onEscape();
  assert.equal(app.structureModalOpen, true, 'saving add-column form keeps the structure modal open');
  app.newColumn.saving = false;
  app.structureEdit = { kind: 'group', id: 1, name: 'Feb Week 1', color: '#579bfc', error: '', saving: true };
  app.onEscape();
  assert.equal(app.structureModalOpen, true, 'saving inline edit keeps the structure modal open');
  app.structureEdit.saving = false;
  app.onEscape();
  assert.equal(app.structureModalOpen, false, 'Escape closes the structure modal once no form is saving');
  assert.equal(app.structureEdit.kind, '', 'closing resets the inline edit');
  assert.equal(app.inviteModal.open, false);
  assert.equal(app.sidebarOpen, true);
});

test('sidebar persistence, menu helpers, setView, closeMenus(event) and toggleRow', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app, store } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  // Sidebar toggles persist immediately.
  app.toggleSidebar();
  assert.equal(app.sidebarOpen, false);
  assert.equal(store.storage.getItem('boardly.sidebarOpen'), '0');
  app.toggleSidebar();
  assert.equal(app.sidebarOpen, true);
  assert.equal(store.storage.getItem('boardly.sidebarOpen'), '1');
  app.closeSidebar();
  assert.equal(app.sidebarOpen, false);
  assert.equal(store.storage.getItem('boardly.sidebarOpen'), '0');

  // toggleMenu toggles a single open menu name.
  app.toggleMenu('person');
  assert.equal(app.openMenu, 'person');
  app.toggleMenu('filter');
  assert.equal(app.openMenu, 'filter');
  app.toggleMenu('filter');
  assert.equal(app.openMenu, '');
  app.toggleMenu('board');
  app.closeMenus();
  assert.equal(app.openMenu, '');

  // closeMenus(event): sibling click.outside handlers must not close a menu
  // when the click happened on a trigger or inside a popover/menu widget.
  app.openMenu = 'person';
  const insideEvent = { target: { closest: (selector) => (selector.includes('.toolbar-menu-wrap') ? {} : null) } };
  app.closeMenus(insideEvent);
  assert.equal(app.openMenu, 'person', 'click inside a menu widget keeps the menu open');
  const outsideEvent = { target: { closest: () => null } };
  app.closeMenus(outsideEvent);
  assert.equal(app.openMenu, '', 'a real outside click closes the menu');
  app.openMenu = 'board';
  app.closeMenus({ target: {} });
  assert.equal(app.openMenu, '', 'events without closest() fall back to closing');

  // setView: valid views switch and close menus; unknown falls back to kanban.
  app.openMenu = 'sort';
  app.setView('main');
  assert.equal(app.view, 'main');
  assert.equal(app.openMenu, '');
  app.openMenu = 'board';
  app.setView('nope');
  assert.equal(app.view, 'kanban');
  assert.equal(app.openMenu, '');
  for (const view of ['main', 'dashboard', 'by-status', 'by-date', 'kanban']) {
    app.setView(view);
    assert.equal(app.view, view);
  }

  // toggleRow (swimlane collapse state).
  app.toggleRow('group-1');
  assert.deepEqual(app.collapsedRows, ['group-1']);
  app.toggleRow('group-1');
  assert.deepEqual(app.collapsedRows, []);
});

/* -------------------------------------------------------------------------- */
/* Toast, CSV, share                                                          */
/* -------------------------------------------------------------------------- */

test('toast: tone/message, auto-hide after 2600ms, dismissToast', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = createAppData();
  assert.deepEqual(app.toast, { show: false, message: '', tone: 'success' });

  app.showToast('Saved');
  assert.deepEqual(app.toast, { show: true, message: 'Saved', tone: 'success' });
  t.mock.timers.tick(2599);
  assert.equal(app.toast.show, true, 'still visible just before 2600ms');
  t.mock.timers.tick(1);
  assert.equal(app.toast.show, false, 'auto-hides after ~2600ms');

  app.showToast('Something failed', 'error');
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Something failed');
  app.dismissToast();
  assert.equal(app.toast.show, false);
  app.dismissToast(); // safe when already hidden
  assert.equal(app.toast.show, false);
});

test('exportCsv: filename, headers, filtering, date/name formatting and escaped cells', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app, server } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' } });
  await app.loadApp();

  // Minimal browser shims for Blob download.
  const downloads = [];
  const previousBlob = Object.getOwnPropertyDescriptor(globalThis, 'Blob');
  const previousCreate = URL.createObjectURL;
  const previousRevoke = URL.revokeObjectURL;
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  class FakeBlob {
    constructor(parts, options = {}) {
      this.parts = parts;
      this.type = options.type || '';
    }
  }
  Object.defineProperty(globalThis, 'Blob', { value: FakeBlob, configurable: true, writable: true });
  URL.createObjectURL = (blob) => {
    downloads.push({ blob, href: 'blob:fake' });
    return 'blob:fake';
  };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', {
    value: {
      body: { appendChild() {} },
      createElement(tag) {
        return {
          tagName: tag,
          style: {},
          href: '',
          download: '',
          rel: '',
          click() {
            downloads[downloads.length - 1].download = this.download;
            downloads[downloads.length - 1].clicked = true;
          },
          remove() {},
        };
      },
    },
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (previousBlob) Object.defineProperty(globalThis, 'Blob', previousBlob);
    else delete globalThis.Blob;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
    URL.createObjectURL = previousCreate;
    URL.revokeObjectURL = previousRevoke;
  });

  // Filter to a single item: CSV only exports filteredItems.
  app.openMenu = 'more';
  app.search = 'beta';
  app.exportCsv();
  assert.equal(app.openMenu, '', 'export closes menus');
  assert.equal(app.toast.message, 'CSV exported');
  assert.equal(app.toast.tone, 'success');
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].clicked, true);
  assert.equal(downloads[0].download, 'ABC February Catering.csv');
  assert.match(downloads[0].blob.type, /^text\/csv/);
  assert.equal(
    downloads[0].blob.parts[0],
    'Item,Quantity,Due date,Status,Priority,Group,Assignees\r\n' +
      'Beta Twists,2 dozen,"Feb 1, 2027",Baking,High,Feb Week 1,"Miles Whitaker, Grace Holloway"\r\n',
  );

  // Unfiltered: header + one row per filtered item, in sort order.
  app.search = '';
  app.setSort('title-asc');
  app.exportCsv();
  const lines = downloads[1].blob.parts[0].split('\r\n');
  assert.equal(lines[0], 'Item,Quantity,Due date,Status,Priority,Group,Assignees');
  assert.equal(lines.length, 10, 'header + 8 rows + trailing empty line');
  assert.equal(lines[1], 'Alpha Buns,2 dozen,"Feb 3, 2027",Gathering ingredients,High,Feb Week 1,Ruby Lancaster');
  assert.equal(lines[2], 'Beta Twists,2 dozen,"Feb 1, 2027",Baking,High,Feb Week 1,"Miles Whitaker, Grace Holloway"');
  assert.equal(lines[3], 'Delta Danishes,3 dozen,"Feb 3, 2027",Packing,Medium,Feb Week 1,Ruby Lancaster');
  assert.equal(lines[4], 'Epsilon Scones,5 dozen,"Feb 5, 2027",Delivered,Low,Feb Week 1,"Grace Holloway, Finn Wallace"');
  assert.equal(lines[5], 'Eta Muffins,3 dozen,"Feb 9, 2027",Baking,Low,Feb Week 2,Grace Holloway');
  assert.equal(lines[6], 'Gamma Donuts,5 dozen,,Baking,Medium,Feb Week 1,"Miles Whitaker, Nora Winslow"');
  assert.equal(lines[7], 'Theta Rye,12 mini,"Feb 9, 2027",Packing,Medium,Feb Week 2,Nora Winslow');
  assert.equal(lines[8], 'Zeta Loaves,4 dozen,"Feb 8, 2027",Gathering ingredients,Medium,Feb Week 2,Ruby Lancaster');
  assert.equal(lines[9], '', 'file ends with CRLF');

  // Cells containing commas/quotes are quoted and quotes doubled.
  app.clearFilters();
  app.setSort('default');
  app.items = app.items.map((item) => (item.id === 1 ? { ...item, title: 'Alpha, "Buns"', description: '' } : item));
  app.search = 'alpha';
  app.exportCsv();
  assert.equal(
    downloads[2].blob.parts[0].split('\r\n')[1],
    '"Alpha, ""Buns""",2 dozen,"Feb 3, 2027",Gathering ingredients,High,Feb Week 1,Ruby Lancaster',
  );

  // An empty result set still downloads a header-only CSV.
  app.search = 'nothing-at-all';
  app.exportCsv();
  assert.equal(downloads[3].blob.parts[0], 'Item,Quantity,Due date,Status,Priority,Group,Assignees\r\n');

  // Filenames strip characters filesystems reject but keep the board name readable.
  app.search = '';
  app.board = { ...app.board, name: 'Q1/Q2: Plan' };
  app.exportCsv();
  assert.equal(downloads[4].download, 'Q1-Q2- Plan.csv');
  assert.equal(server.calls.filter((call) => call.method === 'POST').length, 0, 'export never writes to the API');
});

test('deep links: #board-2 wins over lastBoardId and board switches update the hash', async (t) => {
  const { routes } = boardServer({ 1: board1Payload(), 2: board2Payload() });
  const { app, store } = boot(t, routes, {
    storage: { 'boardly.lastBoardId': '1' },
    windowWidth: 1280,
    href: 'http://127.0.0.1:3000/#board-2',
  });
  await app.loadApp();
  assert.equal(app.board.id, 2, 'the shared link hash takes precedence over the stored board');
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '2');

  await app.switchBoard(1);
  assert.equal(app.board.id, 1);
  assert.equal(globalThis.window.location.hash, '#board-1');
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '1');

  // A stale/unknown hash falls back to the stored board and rewrites the hash.
  globalThis.window.location.hash = '#board-999';
  store.storage.setItem('boardly.lastBoardId', '2');
  await app.loadApp();
  assert.equal(app.board.id, 2);
  assert.equal(globalThis.window.location.hash, '#board-2');
});

test('shareBoard copies the current URL, tolerates clipboard failure and toasts', async (t) => {
  const { routes } = boardServer({ 1: board1Payload() });
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' }, windowWidth: 1280, href: 'http://127.0.0.1:3000/?board=1' });
  await app.loadApp();

  const copied = [];
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async (text) => { copied.push(text); } } },
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
  });

  app.openMenu = 'more';
  await app.shareBoard();
  assert.deepEqual(copied, ['http://127.0.0.1:3000/?board=1']);
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.message, 'Board link copied');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.openMenu, '', 'share closes menus');

  // Clipboard rejection + no legacy document → silent fallback, toast still shown.
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
    configurable: true,
    writable: true,
  });
  app.dismissToast();
  await app.shareBoard();
  assert.equal(app.toast.show, true);
  assert.equal(app.toast.message, 'Board link copied');
});

/* -------------------------------------------------------------------------- */
/* Reset                                                                      */
/* -------------------------------------------------------------------------- */

test('reset flow: POST /api/reset, land on board 1, clear view/filters/sort, keep sidebar, failure handling', async (t) => {
  const b1 = board1Payload();
  const b2 = board2Payload();
  const state = { payloads: { 1: b1, 2: b2 }, failReset: null };
  let resetCount = 0;
  const routes = {
    'GET /api/boards': () => ({
      boards: Object.values(state.payloads).map((payload) => ({
        id: payload.board.id,
        name: payload.board.name,
        icon: payload.board.icon,
        itemCount: payload.items.length,
        updatedAt: payload.board.updatedAt,
      })),
    }),
    'GET /api/boards/1': () => structuredClone(state.payloads[1]),
    'GET /api/boards/2': () => structuredClone(state.payloads[2]),
    'POST /api/reset': () => {
      if (state.failReset) return fail(500, state.failReset);
      state.payloads = { 1: board1Payload(), 2: board2Payload() };
      resetCount += 1;
      return { ok: true };
    },
  };
  const { app, server, store } = boot(t, routes, { storage: { 'boardly.lastBoardId': '2' }, windowWidth: 1280 });
  await app.loadApp();
  assert.equal(app.board.id, 2);

  // Put the UI in a non-default state.
  app.openMenu = 'more';
  app.askReset();
  assert.equal(app.openMenu, '');
  assert.equal(app.confirmDialog.open, true);
  assert.equal(app.confirmDialog.type, 'reset-data');
  assert.equal(app.confirmDialog.tone, 'danger');
  assert.equal(app.confirmDialog.confirmLabel, 'Reset data');
  app.closeConfirm();
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.confirmDialog.type, '');

  app.view = 'by-status';
  app.search = 'sprint';
  app.selectedPersonIds = [3];
  app.filterStatusIds = [6];
  app.filterPriorityValues = ['High'];
  app.filterGroupIds = [3];
  app.sortBy = 'title-desc';
  app.collapsedRows = ['group-3'];
  app.openMenu = 'more';
  app.itemModal.open = true;

  // Failure: error toast, nothing else changes (no reload).
  state.failReset = 'Reset is temporarily unavailable.';
  app.askReset();
  const viewBefore = app.view;
  await app.runConfirmedAction();
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Reset is temporarily unavailable.');
  assert.equal(resetCount, 0);
  assert.equal(app.view, viewBefore);
  assert.equal(app.search, 'sprint');
  assert.equal(app.confirmDialog.open, false);
  state.failReset = null;

  // Success.
  app.itemModal.open = true;
  app.openMenu = 'more';
  app.askReset();
  await app.runConfirmedAction();
  assert.equal(resetCount, 1);
  assert.equal(server.calls.filter((call) => call.method === 'POST' && call.url === '/api/reset').length, 2, 'first POST failed, second succeeded');
  assert.equal(app.board.id, 1, 'reset clears the stored board id and lands on ABC February Catering');
  assert.equal(app.board.name, 'ABC February Catering');
  assert.equal(app.view, 'kanban');
  assert.equal(app.search, '');
  assert.deepEqual(app.selectedPersonIds, []);
  assert.deepEqual(app.filterStatusIds, []);
  assert.deepEqual(app.filterPriorityValues, []);
  assert.deepEqual(app.filterGroupIds, []);
  assert.equal(app.sortBy, 'default');
  assert.deepEqual(app.collapsedRows, []);
  assert.equal(app.openMenu, '');
  assert.equal(app.itemModal.open, false);
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.items.length, 8, 'seeded board 1 data restored');
  assert.equal(app.people.length, 6);
  assert.equal(app.toast.message, 'Demo data restored');
  assert.equal(app.toast.tone, 'success');
  assert.equal(store.storage.getItem('boardly.lastBoardId'), '1');
  assert.equal(app.sidebarOpen, true, 'sidebar preference is kept');
});

/* -------------------------------------------------------------------------- */
/* v1.3 — Structure management: phases (groups) & columns (statuses)          */
/* -------------------------------------------------------------------------- */

const STRUCTURE_COLORS = ['#579bfc', '#00c875', '#fdab3d', '#a25ddc', '#e2445c', '#c4c4c4', '#0086c0', '#ffcb00', '#9cd326', '#ff7575'];

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** First unused palette color (test-side mirror of the API default rule). */
function nextStructureColorForTest(entries) {
  const used = new Set(entries.map((entry) => String(entry.color || '').toLowerCase()));
  for (const color of STRUCTURE_COLORS) {
    if (!used.has(color)) return color;
  }
  return STRUCTURE_COLORS[entries.length % STRUCTURE_COLORS.length];
}

/**
 * Fake structure API: GET board(s) + the eight v1.3 endpoints, each returning a
 * full board payload. `state.fail[op] = { status, error }` forces an error;
 * `state.gate[op] = Promise` holds a request in flight (for busy/double-submit
 * assertions). Ops: add-group, edit-group, order-groups, delete-group and the
 * matching `*-status`/`*-statuses` names.
 */
function makeStructureServer(initial = board1Payload()) {
  const state = { payload: initial, fail: {}, gate: {} };
  const nextId = (list) => Math.max(0, ...list.map((entry) => Number(entry.id) || 0)) + 1;
  const payload = () => structuredClone(state.payload);
  const run = async (op, fn) => {
    if (state.gate[op]) await state.gate[op];
    if (state.fail[op]) return fail(state.fail[op].status || 400, state.fail[op].error);
    return fn();
  };
  const routes = {
    'GET /api/boards': () => ({
      boards: [
        {
          id: 1,
          name: state.payload.board.name,
          icon: state.payload.board.icon,
          itemCount: state.payload.items.length,
          updatedAt: state.payload.board.updatedAt,
        },
      ],
    }),
    'GET /api/boards/1': () => payload(),
    'POST /api/boards/1/groups': ({ body }) =>
      run('add-group', () => {
        const list = state.payload.groups;
        list.push({
          id: nextId(list),
          name: body.name,
          color: body.color || nextStructureColorForTest(list),
          position: Math.max(-1, ...list.map((entry) => entry.position)) + 1,
        });
        return created(payload());
      }),
    'POST /api/boards/1/statuses': ({ body }) =>
      run('add-status', () => {
        const list = state.payload.statuses;
        list.push({
          id: nextId(list),
          name: body.name,
          color: body.color || nextStructureColorForTest(list),
          position: Math.max(-1, ...list.map((entry) => entry.position)) + 1,
        });
        return created(payload());
      }),
    'POST /api/boards/1/groups/order': ({ body }) =>
      run('order-groups', () => {
        const byId = new Map(state.payload.groups.map((entry) => [entry.id, entry]));
        state.payload.groups = body.groupIds.map((id, index) => ({ ...byId.get(id), position: index }));
        return payload();
      }),
    'POST /api/boards/1/statuses/order': ({ body }) =>
      run('order-statuses', () => {
        const byId = new Map(state.payload.statuses.map((entry) => [entry.id, entry]));
        state.payload.statuses = body.statusIds.map((id, index) => ({ ...byId.get(id), position: index }));
        return payload();
      }),
  };
  // PATCH/DELETE per id over a generous id range so newly created entries work too.
  for (let id = 1; id <= 30; id += 1) {
    routes[`PATCH /api/boards/1/groups/${id}`] = ({ body }) =>
      run('edit-group', () => {
        const entry = state.payload.groups.find((item) => item.id === id);
        if (!entry) return fail(404, 'Phase not found.');
        if (typeof body.name === 'string') entry.name = body.name;
        if (typeof body.color === 'string') entry.color = body.color.toLowerCase();
        return payload();
      });
    routes[`PATCH /api/boards/1/statuses/${id}`] = ({ body }) =>
      run('edit-status', () => {
        const entry = state.payload.statuses.find((item) => item.id === id);
        if (!entry) return fail(404, 'Column not found.');
        if (typeof body.name === 'string') entry.name = body.name;
        if (typeof body.color === 'string') entry.color = body.color.toLowerCase();
        return payload();
      });
    routes[`DELETE /api/boards/1/groups/${id}`] = () =>
      run('delete-group', () => {
        const list = state.payload.groups;
        if (!list.some((item) => item.id === id)) return fail(404, 'Phase not found.');
        if (list.length <= 1) return fail(400, 'A board needs at least one phase.');
        const destination = list.find((item) => item.id !== id);
        state.payload.items = state.payload.items.map((item) => (item.groupId === id ? { ...item, groupId: destination.id } : item));
        state.payload.groups = list.filter((item) => item.id !== id);
        return payload();
      });
    routes[`DELETE /api/boards/1/statuses/${id}`] = () =>
      run('delete-status', () => {
        const list = state.payload.statuses;
        if (!list.some((item) => item.id === id)) return fail(404, 'Column not found.');
        if (list.length <= 1) return fail(400, 'A board needs at least one column.');
        const destination = list.find((item) => item.id !== id);
        state.payload.items = state.payload.items.map((item) => (item.statusId === id ? { ...item, statusId: destination.id } : item));
        state.payload.statuses = list.filter((item) => item.id !== id);
        return payload();
      });
  }
  return { state, routes };
}

/** Boot the app against the fake structure API and load board 1. */
async function bootStructure(t, initial = board1Payload(), windowWidth = 1280) {
  const { state, routes } = makeStructureServer(initial);
  const booted = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' }, windowWidth });
  booted.state = state;
  booted.routes = routes;
  await booted.app.loadApp();
  return booted;
}

test('openStructureModal closes the mobile sidebar drawer on overlay layouts and keeps the desktop sidebar', async (t) => {
  // Phone/tablet: the sidebar is an overlay drawer; opening the modal from it must close the drawer.
  const phone = await bootStructure(t, board1Payload(), 390);
  phone.app.sidebarOpen = true;
  phone.app.openStructureModal();
  assert.equal(phone.app.structureModalOpen, true);
  assert.equal(phone.app.sidebarOpen, false, 'mobile drawer closes when the structure modal opens');
  assert.equal(phone.store.storage.getItem('boardly.sidebarOpen'), '0', 'the closed drawer preference is persisted');
  phone.cleanup();

  // Desktop: the sidebar keeps whatever state the user chose (open or closed).
  const desktop = await bootStructure(t, board1Payload(), 1280);
  desktop.app.sidebarOpen = true;
  desktop.app.openStructureModal();
  assert.equal(desktop.app.sidebarOpen, true, 'desktop sidebar stays open');
  assert.equal(desktop.store.storage.getItem('boardly.sidebarOpen'), null, 'opening on desktop does not write a sidebar preference');
  desktop.app.closeStructureModal();
  desktop.app.sidebarOpen = false;
  desktop.app.openStructureModal();
  assert.equal(desktop.app.sidebarOpen, false, 'a closed desktop sidebar stays closed');
});

test('structure helpers: nextStructureColor rule, item counts, open/close, inline edit state', async (t) => {
  const { app } = await bootStructure(t);

  // nextStructureColor: first unused palette color for that kind; palette[count % len] when all ten are used.
  assert.equal(app.nextStructureColor([]), '#579bfc');
  assert.equal(app.nextStructureColor(undefined), '#579bfc');
  assert.equal(app.nextStructureColor([{ color: '#579bfc' }]), '#00c875');
  assert.equal(app.nextStructureColor([{ color: '#579BFC' }, { color: '#00c875' }, { color: '#fdab3d' }]), '#a25ddc', 'colors compare case-insensitively');
  assert.equal(app.nextStructureColor([{ color: '#fdab3d' }, { color: '#579bfc' }]), '#00c875', 'palette order decides, not entry order');
  assert.equal(app.nextStructureColor([{ color: '#123456' }, { color: null }]), '#579bfc', 'non-palette/missing colors do not consume palette slots');
  const all = STRUCTURE_COLORS.map((color, index) => ({ id: index + 1, color }));
  assert.equal(app.nextStructureColor(all), STRUCTURE_COLORS[10 % 10], 'all ten used → palette[count % length]');
  assert.equal(app.nextStructureColor([...all, { id: 11, color: '#579bfc' }]), STRUCTURE_COLORS[11 % 10]);
  assert.equal(app.nextStructureColor(all.slice(0, 3).concat([{ color: STRUCTURE_COLORS[3].toUpperCase() }])), '#e2445c');

  // groupItemCount / statusItemCount count current items (ignoring search/filters).
  assert.equal(app.groupItemCount(1), 5);
  assert.equal(app.groupItemCount(2), 3);
  assert.equal(app.groupItemCount(999), 0);
  assert.equal(app.groupItemCount(null), 0);
  assert.equal(app.statusItemCount(1), 2);
  assert.equal(app.statusItemCount(2), 3);
  assert.equal(app.statusItemCount(4), 1);
  assert.equal(app.statusItemCount(5), 0);
  assert.equal(app.statusItemCount(999), 0);
  app.toggleStatusFilter(2);
  app.search = 'alpha';
  assert.equal(app.groupItemCount(1), 5, 'counts ignore the active filters/search');
  assert.equal(app.statusItemCount(4), 1);
  app.clearFilters();

  // openStructureModal: closes menus, resets edit/add forms, sets next-unused default colors.
  app.openMenu = 'board';
  app.structureEdit = { kind: 'group', id: 1, name: 'Dirty', color: '#ff0000', error: 'old', saving: true };
  app.newPhase = { name: 'Draft phase', color: '#e2445c', error: 'boom', saving: true };
  app.newColumn = { name: 'Draft column', color: '#9cd326', error: 'bang', saving: true };
  app.structureModalOpen = false;
  app.structureBusy = true;
  app.openStructureModal();
  assert.equal(app.openMenu, '');
  assert.equal(app.structureModalOpen, true);
  assert.equal(app.structureBusy, false);
  assert.deepEqual(app.structureEdit, { kind: '', id: null, name: '', color: '#579bfc', error: '', saving: false });
  // Groups already use #579bfc + #00c875 → next unused #fdab3d.
  assert.deepEqual(app.newPhase, { name: '', color: '#fdab3d', error: '', saving: false });
  // Statuses use #0086c0/#fdab3d/#a25ddc/#00c875/#e2445c → first unused palette color is #579bfc.
  assert.deepEqual(app.newColumn, { name: '', color: '#579bfc', error: '', saving: false });

  // startEditStructure seeds the editor from the current entry (id or object; color lowercased).
  app.startEditStructure('group', app.groups[1]);
  assert.deepEqual(app.structureEdit, { kind: 'group', id: 2, name: 'Feb Week 2', color: '#00c875', error: '', saving: false });
  app.startEditStructure('status', 3);
  assert.equal(app.structureEdit.kind, 'status');
  assert.equal(app.structureEdit.id, 3);
  assert.equal(app.structureEdit.name, 'Packing');
  assert.equal(app.structureEdit.color, '#a25ddc');
  // Stale/invalid entries and unknown kinds are ignored; the current edit stays.
  app.startEditStructure('group', { id: 999, name: 'Ghost', color: '#000000' });
  assert.equal(app.structureEdit.kind, 'status');
  assert.equal(app.structureEdit.id, 3, 'stale entries cannot seed the editor');
  app.startEditStructure('nonsense', app.groups[0]);
  assert.equal(app.structureEdit.kind, 'status');
  app.startEditStructure('status', null);
  assert.equal(app.structureEdit.id, 3);

  // cancelEditStructure clears the editor but is ignored while saving.
  app.structureEdit.saving = true;
  app.cancelEditStructure();
  assert.equal(app.structureEdit.kind, 'status');
  app.structureEdit.saving = false;
  app.cancelEditStructure();
  assert.deepEqual(app.structureEdit, { kind: '', id: null, name: '', color: '#579bfc', error: '', saving: false });

  // closeStructureModal: ignored while any inline form is saving; otherwise closes and resets edit/errors.
  app.startEditStructure('group', app.groups[0]);
  app.structureEdit.error = 'server said no';
  app.newPhase.error = 'bad phase';
  app.newColumn.error = 'bad column';
  app.newPhase.name = 'Half typed';
  app.newPhase.saving = true;
  app.closeStructureModal();
  assert.equal(app.structureModalOpen, true, 'saving add-phase form blocks close');
  app.newPhase.saving = false;
  app.newColumn.saving = true;
  app.closeStructureModal();
  assert.equal(app.structureModalOpen, true, 'saving add-column form blocks close');
  app.newColumn.saving = false;
  app.structureEdit.saving = true;
  app.closeStructureModal();
  assert.equal(app.structureModalOpen, true, 'saving inline edit blocks close');
  app.structureEdit.saving = false;
  app.closeStructureModal();
  assert.equal(app.structureModalOpen, false);
  assert.deepEqual(app.structureEdit, { kind: '', id: null, name: '', color: '#579bfc', error: '', saving: false });
  assert.equal(app.newPhase.error, '');
  assert.equal(app.newColumn.error, '');

  // Reopening always starts from clean add forms with fresh default colors.
  app.openStructureModal();
  assert.equal(app.newPhase.name, '');
  assert.equal(app.newColumn.name, '');
  assert.equal(app.newPhase.color, '#fdab3d');
  assert.equal(app.newColumn.color, '#579bfc');
});

test('saveStructureEdit: validation, PATCH shape, payload applied, error keeps edit open, double-submit guard', async (t) => {
  const { app, state, server } = await bootStructure(t);
  app.view = 'by-status';
  app.search = 'alpha';
  app.filterStatusIds = [1];
  app.filterPriorityValues = ['High'];
  app.filterGroupIds = [1];
  app.sortBy = 'title-asc';
  app.collapsedRows = ['group-2'];
  app.sidebarOpen = false;
  app.openStructureModal();
  const patchCalls = () => server.calls.filter((call) => call.method === 'PATCH' && call.url.startsWith('/api/boards/1/'));

  // Local validation: trimmed-required and ≤ 60 chars — no request, inline error, edit stays open.
  app.startEditStructure('group', app.groups[0]);
  app.structureEdit.name = '   ';
  await app.saveStructureEdit();
  assert.equal(app.structureEdit.error, 'Name is required.');
  assert.equal(patchCalls().length, 0);
  assert.equal(app.structureEdit.kind, 'group');
  assert.equal(app.structureEdit.saving, false);
  assert.equal(app.structureModalOpen, true);

  app.structureEdit.name = 'p'.repeat(61);
  await app.saveStructureEdit();
  assert.equal(app.structureEdit.error, 'Name must be 60 characters or fewer.');
  assert.equal(patchCalls().length, 0);
  assert.equal(patchCalls().length, 0, 'validation failures never hit the API');

  // Success: PATCH {name, color} on the group endpoint, payload applied, edit closed, toast, modal stays open.
  app.structureEdit.name = '  Phase One  ';
  app.structureEdit.color = '#00C875';
  const gate = deferred();
  state.gate['edit-group'] = gate.promise;
  const pending = app.saveStructureEdit();
  assert.equal(app.structureEdit.saving, true, 'saving flag while the request is in flight');
  assert.equal(app.structureBusy, true, 'structureBusy while the request is in flight');
  gate.resolve();
  await pending;
  state.gate['edit-group'] = undefined;
  assert.equal(patchCalls().length, 1);
  assert.equal(patchCalls()[0].url, '/api/boards/1/groups/1');
  assert.deepEqual(patchCalls()[0].body, { name: 'Phase One', color: '#00c875' });
  assert.equal(app.groups[0].name, 'Phase One');
  assert.equal(app.groups[0].color, '#00c875');
  assert.equal(app.structureModalOpen, true, 'modal stays open across mutations');
  assert.deepEqual(app.structureEdit, { kind: '', id: null, name: '', color: '#579bfc', error: '', saving: false });
  assert.equal(app.structureBusy, false);
  assert.equal(app.toast.message, 'Phase updated');
  assert.equal(app.toast.tone, 'success');
  // Everything else the user was looking at is preserved.
  assert.equal(app.view, 'by-status');
  assert.equal(app.search, 'alpha');
  assert.deepEqual(app.filterStatusIds, [1]);
  assert.deepEqual(app.filterPriorityValues, ['High']);
  assert.deepEqual(app.filterGroupIds, [1]);
  assert.equal(app.sortBy, 'title-asc');
  assert.deepEqual(app.collapsedRows, ['group-2']);
  assert.equal(app.sidebarOpen, false);
  assert.equal(app.laneRows[0].label, 'Phase One', 'swimlane label follows the renamed phase');
  assert.equal(app.tableGroups[0].label, 'Gathering ingredients', 'by-status table groups stay keyed by columns, not phases');

  // Status edit: statuses endpoint + "Column updated" toast; rename + recolor applied.
  app.startEditStructure('status', app.statuses[1]);
  app.structureEdit.name = 'Baking & Pastry';
  app.structureEdit.color = '#ff7575';
  await app.saveStructureEdit();
  const statusPatch = patchCalls().at(-1);
  assert.equal(statusPatch.url, '/api/boards/1/statuses/2');
  assert.deepEqual(statusPatch.body, { name: 'Baking & Pastry', color: '#ff7575' });
  assert.equal(app.statuses[1].name, 'Baking & Pastry');
  assert.equal(app.statuses[1].color, '#ff7575');
  assert.equal(app.laneColumns[1].label, 'Baking & Pastry', 'lane columns use the renamed column');
  assert.equal(app.laneColumns[1].color, '#ff7575');
  assert.equal(app.toast.message, 'Column updated');
  assert.equal(app.structureEdit.kind, '');

  // API error: server message shown inline, edit stays open and intact, nothing applied.
  state.fail['edit-group'] = { status: 400, error: 'A phase with that name already exists.' };
  app.startEditStructure('group', app.groups[1]);
  app.structureEdit.name = 'Phase One';
  await app.saveStructureEdit();
  assert.equal(app.structureEdit.error, 'A phase with that name already exists.');
  assert.equal(app.structureEdit.kind, 'group');
  assert.equal(app.structureEdit.id, 2);
  assert.equal(app.structureEdit.name, 'Phase One', 'typed value is kept for correction');
  assert.equal(app.structureEdit.saving, false);
  assert.equal(app.structureBusy, false);
  assert.equal(app.groups[1].name, 'Feb Week 2', 'board state unchanged on error');
  assert.equal(app.structureModalOpen, true);
  // Fixing the name and retrying succeeds.
  delete state.fail['edit-group'];
  app.structureEdit.name = 'Phase Two';
  await app.saveStructureEdit();
  assert.equal(app.groups[1].name, 'Phase Two');
  assert.equal(app.toast.message, 'Phase updated');
  assert.equal(app.structureEdit.kind, '');

  // Double submit is guarded by structureEdit.saving.
  app.startEditStructure('status', app.statuses[0]);
  app.structureEdit.name = 'Sourcing';
  const callsBefore = patchCalls().length;
  const gate2 = deferred();
  state.gate['edit-status'] = gate2.promise;
  const first = app.saveStructureEdit();
  const second = app.saveStructureEdit();
  gate2.resolve();
  await Promise.all([first, second]);
  state.gate['edit-status'] = undefined;
  assert.equal(patchCalls().length - callsBefore, 1, 'only one PATCH for a double submit');
  assert.equal(app.statuses[0].name, 'Sourcing');
  assert.equal(app.toast.message, 'Column updated');
});

test('addPhase / addColumn: validation, POST shape, defaults, form reset + color refresh, error, double-submit guard', async (t) => {
  const { app, state, server } = await bootStructure(t);
  app.openStructureModal();
  const postCalls = () => server.calls.filter((call) => call.method === 'POST' && (call.url === '/api/boards/1/groups' || call.url === '/api/boards/1/statuses'));

  // Local validation: no request, inline error, form kept, structureBusy untouched.
  app.newPhase.name = '   ';
  await app.addPhase();
  assert.equal(app.newPhase.error, 'Name is required.');
  assert.equal(postCalls().length, 0);
  assert.equal(app.newPhase.saving, false);
  assert.equal(app.structureBusy, false);
  app.newPhase.name = 'p'.repeat(61);
  await app.addPhase();
  assert.equal(app.newPhase.error, 'Name must be 60 characters or fewer.');
  assert.equal(postCalls().length, 0);
  assert.equal(app.structureModalOpen, true);

  // Add phase: POST { name, color } with the default next-unused color; payload applied; form reset + next color.
  app.newPhase.name = '  Phase 3  ';
  assert.equal(app.newPhase.color, '#fdab3d');
  const gate = deferred();
  state.gate['add-group'] = gate.promise;
  const pending = app.addPhase();
  assert.equal(app.newPhase.saving, true);
  assert.equal(app.structureBusy, true);
  gate.resolve();
  await pending;
  state.gate['add-group'] = undefined;
  assert.equal(postCalls().length, 1);
  assert.equal(postCalls()[0].url, '/api/boards/1/groups');
  assert.deepEqual(postCalls()[0].body, { name: 'Phase 3', color: '#fdab3d' });
  assert.deepEqual(app.groups.map((group) => group.name), ['Feb Week 1', 'Feb Week 2', 'Phase 3']);
  const added = app.groups[2];
  assert.equal(added.color, '#fdab3d');
  assert.equal(added.position, 2);
  // Reset: name/error cleared; color = first unused for the groups' new palette usage
  // (used: #579bfc, #00c875, #fdab3d → next unused #a25ddc).
  assert.deepEqual(app.newPhase, { name: '', color: '#a25ddc', error: '', saving: false });
  assert.equal(app.toast.message, 'Phase added');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.structureBusy, false);
  assert.equal(app.structureModalOpen, true);
  assert.deepEqual(app.laneRows.map((row) => row.label), ['Feb Week 1', 'Feb Week 2', 'Phase 3'], 'new swimlane appears');
  assert.equal(app.groupItemCount(added.id), 0);
  assert.equal(app.groups.length, 3);

  // Add column: a picked color is sent as picked; reset color uses the columns' palette usage.
  app.newColumn.name = 'Blocked';
  app.newColumn.color = '#ff7575';
  await app.addColumn();
  const columnPost = postCalls().at(-1);
  assert.equal(columnPost.url, '/api/boards/1/statuses');
  assert.deepEqual(columnPost.body, { name: 'Blocked', color: '#ff7575' });
  assert.equal(app.statuses.length, 6);
  assert.equal(app.statuses[5].name, 'Blocked');
  assert.equal(app.statuses[5].color, '#ff7575');
  // Statuses now use #0086c0/#fdab3d/#a25ddc/#00c875/#e2445c/#ff7575; #579bfc is still free.
  assert.deepEqual(app.newColumn, { name: '', color: '#579bfc', error: '', saving: false });
  assert.equal(app.toast.message, 'Column added');
  assert.equal(app.laneColumns.length, 6);
  assert.equal(app.laneColumns[5].label, 'Blocked');
  assert.equal(app.laneRows[0].lanes.length, 6, 'every swimlane shows the new column');
  assert.equal(app.structureModalOpen, true);

  // API error: server message inline, typed name + picked color kept, nothing applied, modal stays open.
  state.fail['add-group'] = { status: 400, error: 'A phase with that name already exists.' };
  app.newPhase.name = 'Phase 3';
  app.newPhase.color = '#9cd326';
  await app.addPhase();
  assert.equal(app.newPhase.error, 'A phase with that name already exists.');
  assert.equal(app.newPhase.name, 'Phase 3', 'typed name kept for correction');
  assert.equal(app.newPhase.color, '#9cd326', 'picked color kept for correction');
  assert.equal(app.newPhase.saving, false);
  assert.equal(app.structureBusy, false);
  assert.equal(app.groups.length, 3, 'nothing appended on error');
  assert.equal(app.structureModalOpen, true);
  // Retry after fixing succeeds and clears the old error.
  delete state.fail['add-group'];
  app.newPhase.name = 'Phase 4';
  await app.addPhase();
  assert.deepEqual(app.groups.map((group) => group.name), ['Feb Week 1', 'Feb Week 2', 'Phase 3', 'Phase 4']);
  assert.equal(app.groups[3].color, '#9cd326');
  assert.equal(app.newPhase.error, '');
  assert.equal(app.newPhase.name, '');
  assert.equal(
    app.newPhase.color,
    '#a25ddc',
    'phase colors are now #579bfc/#00c875/#fdab3d/#9cd326 → first unused palette color is #a25ddc',
  );

  // Column error path.
  state.fail['add-status'] = { status: 400, error: 'A column with that name already exists.' };
  app.newColumn.name = 'Blocked';
  await app.addColumn();
  assert.equal(app.newColumn.error, 'A column with that name already exists.');
  assert.equal(app.newColumn.name, 'Blocked');
  assert.equal(app.newColumn.saving, false);
  assert.equal(app.structureBusy, false);
  assert.equal(app.statuses.length, 6);
  assert.equal(app.structureModalOpen, true);
  delete state.fail['add-status'];

  // Double submit is guarded by form.saving.
  app.newColumn.name = 'Waiting';
  const postCountBefore = postCalls().length;
  const gate2 = deferred();
  state.gate['add-status'] = gate2.promise;
  const first = app.addColumn();
  const second = app.addColumn();
  gate2.resolve();
  await Promise.all([first, second]);
  state.gate['add-status'] = undefined;
  assert.equal(postCalls().length - postCountBefore, 1, 'only one POST for a double submit');
  assert.equal(app.statuses.at(-1).name, 'Waiting');
  assert.equal(app.newColumn.name, '');
  assert.equal(app.newColumn.error, '');
});

test('moveStructure: order payloads, out-of-bounds no-ops, busy guard, error keeps state', async (t) => {
  const { app, state, server } = await bootStructure(t);
  app.openStructureModal();
  app.view = 'by-date';
  app.search = 'a';
  app.filterStatusIds = [2];
  app.filterGroupIds = [1];
  app.sortBy = 'title-desc';
  app.collapsedRows = ['group-2'];
  app.sidebarOpen = false;
  const orderCalls = () => server.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/order'));

  // Out-of-bounds / degenerate moves are no-ops: no request, no toast, no busy flag.
  const before = orderCalls().length;
  for (const args of [
    ['group', 0, -1],
    ['group', 1, 1],
    ['group', 99, 1],
    ['group', -1, 1],
    ['group', 0, 0],
    ['bogus', 0, 1],
    ['group', 0.5, 1],
  ]) {
    await app.moveStructure(...args);
  }
  assert.equal(orderCalls().length, before, 'out-of-bounds/degenerate moves send nothing');
  assert.equal(app.structureBusy, false);
  assert.equal(app.toast.show, false);
  assert.deepEqual(app.groups.map((group) => group.id), [1, 2]);

  // Move group 0 down: [1, 2] → [2, 1].
  const gate = deferred();
  state.gate['order-groups'] = gate.promise;
  const pending = app.moveStructure('group', 0, 1);
  assert.equal(app.structureBusy, true);
  // While one reorder is in flight, further moves are guarded (no second request).
  await app.moveStructure('group', 1, -1);
  gate.resolve();
  await pending;
  state.gate['order-groups'] = undefined;
  assert.equal(app.structureBusy, false);
  assert.equal(orderCalls().length, before + 1, 'busy guard blocks the nested move');
  assert.equal(orderCalls().at(-1).url, '/api/boards/1/groups/order');
  assert.deepEqual(orderCalls().at(-1).body, { groupIds: [2, 1] });
  assert.deepEqual(app.groups.map((group) => group.id), [2, 1]);
  assert.deepEqual(app.laneRows.map((row) => row.label), ['Feb Week 2', 'Feb Week 1'], 'swimlane order follows the group order');
  assert.equal(app.toast.message, 'Order updated');
  assert.equal(app.toast.tone, 'success');
  // View/search/filters/sort/collapsed/sidebar preserved; modal stays open.
  assert.equal(app.view, 'by-date');
  assert.equal(app.search, 'a');
  assert.deepEqual(app.filterStatusIds, [2]);
  assert.deepEqual(app.filterGroupIds, [1]);
  assert.equal(app.sortBy, 'title-desc');
  assert.deepEqual(app.collapsedRows, ['group-2']);
  assert.equal(app.sidebarOpen, false);
  assert.equal(app.structureModalOpen, true);
  assert.equal(app.toast.show, true);

  // Move group 1 up: [2, 1] → [1, 2]; same POST shape.
  await app.moveStructure('group', 1, -1);
  assert.deepEqual(orderCalls().at(-1).body, { groupIds: [1, 2] });
  assert.deepEqual(app.groups.map((group) => group.id), [1, 2]);

  // Columns: [1,2,3,4,5] → move index 2 down → [1,2,4,3,5]; positions re-indexed; lanes follow.
  await app.moveStructure('status', 2, 1);
  assert.equal(orderCalls().at(-1).url, '/api/boards/1/statuses/order');
  assert.deepEqual(orderCalls().at(-1).body, { statusIds: [1, 2, 4, 3, 5] });
  assert.deepEqual(app.statuses.map((status) => status.id), [1, 2, 4, 3, 5]);
  assert.deepEqual(app.statuses.map((status) => status.position), [0, 1, 2, 3, 4]);
  assert.deepEqual(app.laneColumns.map((column) => column.label), ['Gathering ingredients', 'Baking', 'Delivered', 'Packing', 'Stuck']);
  assert.equal(app.toast.message, 'Order updated');
  assert.equal(app.structureModalOpen, true);

  // An unrelated inline edit survives a reorder (applyBoardPayload keeps edit state).
  app.startEditStructure('group', app.groups[0]); // group id 1 at index 0
  await app.moveStructure('group', 1, -1); // [1, 2] → [2, 1]: group 1 moves to index 1
  assert.deepEqual(app.groups.map((group) => group.id), [2, 1]);
  assert.equal(app.structureEdit.kind, 'group');
  assert.equal(app.structureEdit.id, 1, 'edit stays on the same entry after its position changed');
  assert.equal(app.structureEdit.name, 'Feb Week 1');
  app.cancelEditStructure();

  // API error: error toast with the server message; order untouched; busy cleared; modal stays open.
  state.fail['order-groups'] = { status: 400, error: 'groupIds must list every phase exactly once.' };
  const idsBefore = app.groups.map((group) => group.id);
  await app.moveStructure('group', 0, 1);
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'groupIds must list every phase exactly once.');
  assert.deepEqual(app.groups.map((group) => group.id), idsBefore, 'state unchanged on error');
  assert.equal(app.structureBusy, false);
  assert.equal(app.structureModalOpen, true);
  assert.equal(app.view, 'by-date');
  assert.equal(app.search, 'a');
  delete state.fail['order-groups'];
});

test('structure delete: confirmation copy (counts/destination/singular), dispatch, filters cleaned, edit cancel, modal stays open, errors', async (t) => {
  const { app, state, server } = await bootStructure(t);
  app.openStructureModal();
  const deleteCalls = () => server.calls.filter((call) => call.method === 'DELETE');

  // Group with 5 items + destination = first other group in order.
  app.requestDeleteStructure('group', app.groups[0]);
  assert.equal(app.confirmDialog.open, true);
  assert.equal(app.confirmDialog.type, 'delete-structure');
  assert.equal(app.confirmDialog.structureKind, 'group');
  assert.equal(app.confirmDialog.structureId, 1);
  assert.equal(app.confirmDialog.title, 'Delete phase?');
  assert.equal(app.confirmDialog.confirmLabel, 'Delete phase');
  assert.equal(app.confirmDialog.tone, 'danger');
  assert.equal(app.confirmDialog.message, '"Feb Week 1" will be deleted. 5 items will move to "Feb Week 2". This action cannot be undone.');
  assert.equal(app.structureModalOpen, true, 'structure modal stays open behind the confirm');
  assert.equal(deleteCalls().length, 0, 'nothing is deleted before confirming');

  // Cancel clears the pending action and a stray confirmed action fires nothing.
  app.closeConfirm();
  assert.equal(app.confirmDialog.open, false);
  assert.equal(app.confirmDialog.type, '');
  await app.runConfirmedAction();
  assert.equal(deleteCalls().length, 0);
  assert.equal(app.groups.length, 2);

  // Singular wording + destination for a column with exactly one item: Delivered (status 4) → first other is status 1.
  app.requestDeleteStructure('status', app.statuses[3]);
  assert.equal(app.confirmDialog.type, 'delete-structure');
  assert.equal(app.confirmDialog.structureKind, 'status');
  assert.equal(app.confirmDialog.structureId, 4);
  assert.equal(app.confirmDialog.title, 'Delete column?');
  assert.equal(app.confirmDialog.confirmLabel, 'Delete column');
  assert.equal(app.confirmDialog.message, '"Delivered" will be deleted. 1 item will move to "Gathering ingredients". This action cannot be undone.');

  // Empty column: no "items will move" clause, destination not mentioned.
  app.closeConfirm();
  app.requestDeleteStructure('status', app.statuses[4]); // Stuck, 0 items
  assert.equal(app.confirmDialog.type, 'delete-structure');
  assert.equal(app.confirmDialog.message, '"Stuck" will be deleted. This action cannot be undone.');

  // Changing the order changes the destination (first OTHER entry in the current order).
  app.closeConfirm();
  await app.moveStructure('status', 0, 1); // order: 2, 1, 3, 4, 5
  app.requestDeleteStructure('status', app.statuses[0]); // id 2 → destination id 1
  assert.equal(
    app.confirmDialog.message,
    '"Baking" will be deleted. 3 items will move to "Gathering ingredients". This action cannot be undone.',
  );
  app.closeConfirm();

  // Unknown/stale entries and unknown kinds are ignored.
  app.requestDeleteStructure('status', { id: 999, name: 'Ghost' });
  assert.equal(app.confirmDialog.open, false);
  app.requestDeleteStructure('group', { id: 999, name: 'Ghost' });
  assert.equal(app.confirmDialog.open, false);
  app.requestDeleteStructure('nonsense', app.groups[0]);
  assert.equal(app.confirmDialog.open, false);

  // --- Confirm flow: delete a column with items ---
  app.view = 'main';
  app.search = 'a';
  app.filterStatusIds = [2, 4];
  app.filterGroupIds = [1];
  app.sortBy = 'title-asc';
  app.collapsedRows = ['group-2'];
  app.sidebarOpen = false;
  app.requestDeleteStructure('status', app.statuses[0]); // Baking (id 2, 3 items) → destination status 1
  assert.equal(
    app.confirmDialog.message,
    '"Baking" will be deleted. 3 items will move to "Gathering ingredients". This action cannot be undone.',
  );
  const gate = deferred();
  state.gate['delete-status'] = gate.promise;
  const pending = app.runConfirmedAction();
  assert.equal(app.confirmDialog.open, false, 'confirm closes immediately');
  assert.equal(app.confirmDialog.type, '', 'pending action is cleared');
  assert.equal(app.structureBusy, true, 'structureBusy while deleting');
  gate.resolve();
  await pending;
  state.gate['delete-status'] = undefined;
  assert.equal(deleteCalls().length, 1);
  assert.equal(deleteCalls()[0].url, '/api/boards/1/statuses/2');
  // Payload applied: column gone; its three items moved to status 1 (destination).
  assert.deepEqual(app.statuses.map((status) => status.id), [1, 3, 4, 5]);
  assert.equal(app.statusItemCount(1), 5, 'Baking items joined the destination column (2 + 3)');
  assert.equal(app.items.filter((item) => item.statusId === 2).length, 0);
  assert.equal(app.laneColumns.length, 4);
  // Filters: deleted status removed from filterStatusIds; other filters untouched.
  assert.deepEqual(app.filterStatusIds, [4]);
  assert.deepEqual(app.filterGroupIds, [1]);
  assert.equal(app.view, 'main');
  assert.equal(app.search, 'a');
  assert.equal(app.sortBy, 'title-asc');
  assert.deepEqual(app.collapsedRows, ['group-2']);
  assert.equal(app.sidebarOpen, false);
  assert.equal(app.structureModalOpen, true, 'modal stays open after delete');
  assert.equal(app.toast.message, 'Column deleted');
  assert.equal(app.toast.tone, 'success');
  assert.equal(app.structureBusy, false);
  // Add-form color refreshed for columns: remaining use #0086c0/#a25ddc/#00c875/#e2445c → first unused #579bfc.
  assert.equal(app.newColumn.color, '#579bfc');

  // --- Confirm flow: delete a phase that is the target of the inline edit; items move to the remaining phase ---
  app.clearFilters();
  app.openStructureModal();
  assert.equal(app.newPhase.color, '#fdab3d');
  app.filterGroupIds = [1, 2];
  app.filterStatusIds = [1, 4];
  app.startEditStructure('group', app.groups[1]); // editing Feb Week 2
  app.requestDeleteStructure('group', app.groups[1]);
  await app.runConfirmedAction();
  assert.equal(app.groups.length, 1);
  assert.equal(app.groups[0].id, 1);
  assert.equal(app.groupItemCount(1), 8, 'all items now live in the remaining phase');
  assert.equal(app.items.filter((item) => item.groupId === 2).length, 0);
  assert.equal(app.structureEdit.kind, '', 'inline edit of the deleted phase is cancelled');
  assert.equal(app.structureEdit.id, null);
  assert.deepEqual(app.filterGroupIds, [1], 'deleted group removed from the active group filter');
  assert.deepEqual(app.filterStatusIds, [1, 4], 'status filter untouched by a phase delete');
  assert.equal(app.structureModalOpen, true);
  assert.equal(app.toast.message, 'Phase deleted');
  // Add-form color refreshed for phases: only #579bfc remains → first unused #00c875.
  assert.equal(app.newPhase.color, '#00c875');

  // Only one phase remains: requesting its deletion is ignored.
  app.requestDeleteStructure('group', app.groups[0]);
  assert.equal(app.confirmDialog.open, false, 'the last phase cannot be requested for deletion');

  // --- Delete an empty column while editing a different column: the unrelated edit survives ---
  app.startEditStructure('status', app.statuses.find((status) => status.id === 3));
  app.requestDeleteStructure('status', app.statuses.find((status) => status.id === 5)); // Stuck, empty
  await app.runConfirmedAction();
  assert.equal(app.statuses.some((status) => status.id === 5), false);
  assert.equal(app.structureEdit.kind, 'status');
  assert.equal(app.structureEdit.id, 3, 'edit of another column survives the delete');
  assert.equal(app.structureEdit.name, 'Packing');
  assert.equal(app.structureModalOpen, true);
  assert.equal(app.newColumn.color, '#579bfc', 'add-column color refreshed (used: #0086c0/#a25ddc/#00c875)');

  // --- API error on delete: error toast, nothing applied, edit kept, modal stays open, busy cleared ---
  state.fail['delete-status'] = { status: 500, error: 'Column not found.' };
  const statusIdsBefore = app.statuses.map((status) => status.id);
  await app.performDeleteStructure('status', 3);
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'Column not found.');
  assert.deepEqual(app.statuses.map((status) => status.id), statusIdsBefore);
  assert.equal(app.structureEdit.id, 3, 'inline edit kept on a failed delete');
  assert.equal(app.structureModalOpen, true);
  assert.equal(app.structureBusy, false);
  delete state.fail['delete-status'];

  // --- Server-side last-entry guard surfaces as an error toast; nothing changes ---
  app.cancelEditStructure();
  state.fail['delete-group'] = { status: 400, error: 'A board needs at least one phase.' };
  app.confirmDialog = {
    open: true,
    type: 'delete-structure',
    structureKind: 'group',
    structureId: 1,
    title: 'Delete phase?',
    message: 'x',
    confirmLabel: 'Delete phase',
    tone: 'danger',
  };
  await app.runConfirmedAction();
  assert.equal(app.toast.tone, 'error');
  assert.equal(app.toast.message, 'A board needs at least one phase.');
  assert.equal(app.groups.length, 1, 'the last group is still present after the rejected delete');
  assert.equal(app.structureModalOpen, true);
  delete state.fail['delete-group'];

  // --- Double-click on confirm deletes only once (confirmBusy) ---
  const deletesOfPackingBefore = deleteCalls().filter((call) => call.url === '/api/boards/1/statuses/3').length;
  const gate2 = deferred();
  state.gate['delete-status'] = gate2.promise;
  app.requestDeleteStructure('status', app.statuses.find((status) => status.id === 3)); // Packing, 2 items
  assert.equal(app.confirmDialog.open, true);
  const first = app.runConfirmedAction();
  const second = app.runConfirmedAction();
  gate2.resolve();
  await Promise.all([first, second]);
  state.gate['delete-status'] = undefined;
  assert.equal(
    deleteCalls().filter((call) => call.url === '/api/boards/1/statuses/3').length - deletesOfPackingBefore,
    1,
    'double click deletes once',
  );
  assert.equal(app.statuses.some((status) => status.id === 3), false);
  assert.equal(app.toast.message, 'Column deleted');
});

test('structure UI lifecycle: applyBoardPayload keeps modal/forms, resetTransientUi/loadBoard/reset close it', async (t) => {
  const initial = board1Payload();
  const b2 = board2Payload();
  const { state, routes } = makeStructureServer(initial);
  routes['GET /api/boards'] = () => ({
    boards: [
      { id: 1, name: state.payload.board.name, icon: state.payload.board.icon, itemCount: state.payload.items.length, updatedAt: state.payload.board.updatedAt },
      { id: 2, name: b2.board.name, icon: b2.board.icon, itemCount: b2.items.length, updatedAt: b2.board.updatedAt },
    ],
  });
  routes['GET /api/boards/2'] = () => structuredClone(b2);
  routes['POST /api/reset'] = () => {
    state.payload = board1Payload();
    return { ok: true };
  };
  const { app } = boot(t, routes, { storage: { 'boardly.lastBoardId': '1' }, windowWidth: 1280 });
  await app.loadApp();

  // applyBoardPayload must not reset structureModalOpen or the edit/add form state.
  app.openStructureModal();
  app.newPhase.name = 'Draft phase';
  app.newPhase.color = '#e2445c';
  app.newColumn.name = 'Draft column';
  app.startEditStructure('group', app.groups[0]);
  app.structureEdit.name = 'Editing...';
  app.applyBoardPayload(structuredClone(initial));
  assert.equal(app.structureModalOpen, true, 'payload application keeps the modal open');
  assert.equal(app.newPhase.name, 'Draft phase');
  assert.equal(app.newPhase.color, '#e2445c');
  assert.equal(app.newColumn.name, 'Draft column');
  assert.equal(app.structureEdit.kind, 'group');
  assert.equal(app.structureEdit.id, 1);
  assert.equal(app.structureEdit.name, 'Editing...');

  // resetTransientUi closes the modal and blanks all structure state + confirm fields.
  app.structureBusy = true;
  app.resetTransientUi();
  assert.equal(app.structureModalOpen, false);
  assert.equal(app.structureBusy, false);
  assert.deepEqual(app.structureEdit, { kind: '', id: null, name: '', color: '#579bfc', error: '', saving: false });
  assert.deepEqual(app.newPhase, { name: '', color: '#579bfc', error: '', saving: false });
  assert.deepEqual(app.newColumn, { name: '', color: '#579bfc', error: '', saving: false });
  assert.deepEqual(app.confirmDialog, {
    open: false,
    type: '',
    personId: null,
    structureKind: null,
    structureId: null,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    tone: 'danger',
  });

  // Switching boards (loadBoard → resetTransientUi) closes the structure modal and resets forms.
  app.openStructureModal();
  app.startEditStructure('status', app.statuses[0]);
  app.newPhase.name = 'Draft phase';
  app.newPhase.error = 'oops';
  app.newColumn.name = 'Draft column';
  app.newColumn.error = 'oops';
  assert.equal(await app.switchBoard(2), true);
  assert.equal(app.board.id, 2);
  assert.equal(app.structureModalOpen, false, 'switching boards closes the structure modal');
  assert.equal(app.structureBusy, false);
  assert.equal(app.structureEdit.kind, '');
  assert.equal(app.structureEdit.id, null);
  assert.equal(app.newPhase.name, '');
  assert.equal(app.newPhase.error, '');
  assert.equal(app.newColumn.name, '');
  assert.equal(app.newColumn.error, '');
  assert.equal(await app.switchBoard(1), true);
  assert.equal(app.board.id, 1);

  // The reset flow closes the structure modal too (askReset → performReset → resetTransientUi → loadApp).
  app.openStructureModal();
  app.startEditStructure('group', app.groups[0]);
  app.newPhase.name = 'Draft phase';
  app.askReset();
  assert.equal(app.confirmDialog.type, 'reset-data');
  assert.equal(app.structureModalOpen, true, 'the structure modal stays behind the confirm');
  await app.runConfirmedAction();
  assert.equal(app.structureModalOpen, false, 'reset closes the structure modal');
  assert.equal(app.structureBusy, false);
  assert.equal(app.structureEdit.kind, '');
  assert.equal(app.structureEdit.id, null);
  assert.equal(app.newPhase.name, '');
  assert.equal(app.newPhase.error, '');
  assert.equal(app.newColumn.name, '');
  assert.equal(app.newColumn.error, '');
  assert.equal(app.toast.message, 'Demo data restored');
});

/* -------------------------------------------------------------------------- */
/* Misc getters / constants                                                   */
/* -------------------------------------------------------------------------- */

test('constants and getters exposed to markup: boardIcons, sortOptions, options and labels', async (t) => {
  const state = { payload: board1Payload() };
  const routes = {
    'GET /api/boards': () => ({ boards: [] }),
    'GET /api/boards/1': () => structuredClone(state.payload),
  };
  const { app } = boot(t, routes);
  await app.loadBoard(1);

  assert.equal(Array.isArray(app.boardIcons), true);
  assert.equal(app.boardIcons.length, 10);
  assert.deepEqual(app.boardIcons.slice(0, 3), ['🧁', '🚀', '📋']);
  assert.equal(new Set(app.boardIcons).size, 10, 'icons are unique (usable as x-for keys)');
  assert.deepEqual(app.sortOptions, [
    { value: 'default', label: 'Default' },
    { value: 'title-asc', label: 'Name A–Z' },
    { value: 'title-desc', label: 'Name Z–A' },
    { value: 'due-asc', label: 'Due date (earliest)' },
    { value: 'due-desc', label: 'Due date (latest)' },
    { value: 'priority-desc', label: 'Priority (high first)' },
  ]);
  assert.deepEqual(app.kanbanColumnOptions, [
    { value: 'status', label: 'Status', color: '#00c875' },
    { value: 'priority', label: 'Priority', color: '#fdab3d' },
  ]);
  assert.equal(app.kanbanColumnLabel, 'Status');
  assert.equal(app.divideLabel, 'Group');
  assert.deepEqual(app.divideOptions, [
    { value: 'group', label: 'Group', color: '#ffcb00', disabled: false },
    { value: 'status', label: 'Status', color: '#00c875', disabled: true },
    { value: 'priority', label: 'Priority', color: '#fdab3d', disabled: false },
  ]);

  // The divide option equal to the Kanban column is disabled.
  state.payload.board.kanbanColumn = 'priority';
  await app.loadBoard(1);
  assert.equal(app.kanbanColumnLabel, 'Priority');
  assert.deepEqual(app.divideOptions.map((option) => [option.value, option.disabled]), [
    ['group', false],
    ['status', false],
    ['priority', true],
  ]);

  state.payload.board.kanbanColumn = 'status';
  state.payload.board.divideBy = 'status';
  await app.loadBoard(1);
  assert.equal(app.divideLabel, 'Status');
  assert.deepEqual(app.divideOptions.map((option) => [option.value, option.disabled]), [
    ['group', false],
    ['status', true],
    ['priority', false],
  ]);

  state.payload.board.divideBy = 'priority';
  await app.loadBoard(1);
  assert.equal(app.divideLabel, 'Priority');
  assert.deepEqual(app.divideOptions.map((option) => [option.value, option.disabled]), [
    ['group', false],
    ['status', true],
    ['priority', false],
  ]);

  // Exposed state fields start with the exact contract defaults.
  const fresh = createAppData();
  assert.equal(fresh.loading, true);
  assert.equal(fresh.loadError, '');
  assert.deepEqual(fresh.boards, []);
  assert.equal(fresh.board, null);
  assert.equal(fresh.view, 'kanban');
  assert.equal(fresh.search, '');
  assert.equal(fresh.sortBy, 'default');
  assert.equal(fresh.openMenu, '');
  assert.equal(fresh.sidebarOpen, true);
  assert.deepEqual(fresh.collapsedRows, []);
  assert.equal(fresh.dragItemId, null);
  assert.equal(fresh.dragOverKey, '');
  assert.equal(fresh.dragOverCard, null);
  assert.deepEqual(fresh.toast, { show: false, message: '', tone: 'success' });
  assert.equal(fresh.itemModal.open, false);
  assert.equal(fresh.itemModal.mode, 'create');
  assert.equal(fresh.itemModal.itemId, null);
  assert.equal(fresh.itemModal.priority, 'Medium');
  assert.deepEqual(fresh.itemModal.assigneeIds, []);
  assert.equal(fresh.itemModal.saving, false);
  assert.equal(fresh.boardModal.open, false);
  assert.equal(fresh.boardModal.mode, 'create');
  assert.equal(fresh.boardModal.icon, '📋');
  assert.equal(fresh.inviteModal.open, false);
  assert.deepEqual(fresh.confirmDialog, {
    open: false,
    type: '',
    personId: null,
    structureKind: null,
    structureId: null,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    tone: 'danger',
  });
  // v1.3 structure-management state defaults.
  assert.equal(fresh.structureModalOpen, false);
  assert.equal(fresh.structureBusy, false);
  assert.deepEqual(fresh.structureEdit, { kind: '', id: null, name: '', color: '#579bfc', error: '', saving: false });
  assert.deepEqual(fresh.newPhase, { name: '', color: '#579bfc', error: '', saving: false });
  assert.deepEqual(fresh.newColumn, { name: '', color: '#579bfc', error: '', saving: false });
  assert.deepEqual(fresh.structureColors, ['#579bfc', '#00c875', '#fdab3d', '#a25ddc', '#e2445c', '#c4c4c4', '#0086c0', '#ffcb00', '#9cd326', '#ff7575']);
  assert.equal(new Set(fresh.structureColors).size, 10, 'palette colors are unique (usable as x-for keys)');
  assert.equal(fresh.inviteModal.editingId, null);
  assert.equal(fresh.inviteModal.editSaving, false);
  assert.equal(fresh.settingsCardOpen, true);
  fresh.toggleSettingsCard();
  assert.equal(fresh.settingsCardOpen, false);
  fresh.toggleSettingsCard();
  assert.equal(fresh.settingsCardOpen, true);
  assert.ok(fresh.formatDateTime('2027-02-03T14:05:00.000Z').length > 0);
  assert.equal(fresh.formatDateTime(''), '');
  assert.equal(fresh.formatDateTime('not-a-date'), '');
});
