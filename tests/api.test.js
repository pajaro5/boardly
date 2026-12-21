// Boardly backend API tests.
// Run with: node --test tests/api.test.js
//
// Every test talks to a real Express server on an ephemeral port backed by an
// in-memory SQLite database (`:memory:`) or an isolated temp file. The default
// data/boardly.db is never opened, and no test needs the frontend or network.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createApp } from '../server.js';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

async function startServer(options = {}) {
  const app = createApp({ dbPath: ':memory:', ...options });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return {
    app,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      try {
        app.locals.db.close();
      } catch {
        /* already closed */
      }
    },
  };
}

async function withServer(options, fn) {
  const context = await startServer(options);
  try {
    return await fn(context);
  } finally {
    await context.close();
  }
}

async function readResponse(response) {
  const text = await response.text();
  let data = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: response.status, headers: response.headers, data, text };
}

/** JSON request. */
async function call(baseUrl, method, pathname, body, headers = {}) {
  const hasBody = body !== undefined;
  const response = await fetch(baseUrl + pathname, {
    method,
    headers: hasBody ? { 'Content-Type': 'application/json', ...headers } : headers,
    body: hasBody ? JSON.stringify(body) : undefined,
  });
  return readResponse(response);
}

/** Request with a raw (possibly malformed) body. */
async function callRaw(baseUrl, method, pathname, rawBody, headers = {}) {
  const response = await fetch(baseUrl + pathname, { method, headers, body: rawBody });
  return readResponse(response);
}

function expectJson(result, status = 200) {
  assert.equal(result.status, status, `Expected HTTP ${status}, got ${result.status}: ${result.text}`);
  assert.match(result.headers.get('content-type') ?? '', /application\/json/);
  assert.notEqual(result.data, null, `Expected JSON body, got: ${result.text}`);
  return result.data;
}

function assertError(result, status, expected) {
  assert.equal(result.status, status, `Expected HTTP ${status}, got ${result.status}: ${result.text}`);
  assert.match(result.headers.get('content-type') ?? '', /application\/json/);
  assert.ok(result.data && typeof result.data === 'object' && !Array.isArray(result.data), 'error body must be a JSON object');
  assert.equal(typeof result.data.error, 'string');
  assert.ok(result.data.error.length > 0, 'error message must not be empty');
  if (expected instanceof RegExp) assert.match(result.data.error, expected);
  else if (typeof expected === 'string') assert.equal(result.data.error, expected);
  return result.data.error;
}

function assertIso(value) {
  assert.equal(typeof value, 'string');
  assert.ok(!Number.isNaN(Date.parse(value)), `not a parseable date: ${value}`);
  assert.equal(new Date(value).toISOString(), value);
}

const findItem = (state, id) => state.items.find((item) => item.id === id);
const itemIds = (state) => state.items.map((item) => item.id);

async function getState(baseUrl, boardId = 1) {
  return expectJson(await call(baseUrl, 'GET', `/api/boards/${boardId}`));
}

// ---------------------------------------------------------------------------
// Expected seed content (docs/CONTRACT.md "Seed data")
// ---------------------------------------------------------------------------

const EXPECTED_PEOPLE = [
  { id: 1, name: 'Ruby Lancaster', role: 'Lead baker', initials: 'RL', color: '#e8827c', avatarUrl: '/assets/avatars/ruby.jpg' },
  { id: 2, name: 'Miles Whitaker', role: 'Pastry chef', initials: 'MW', color: '#5b8def', avatarUrl: '/assets/avatars/miles.jpg' },
  { id: 3, name: 'Grace Holloway', role: 'Operations lead', initials: 'GH', color: '#a25ddc', avatarUrl: '/assets/avatars/grace.jpg' },
  { id: 4, name: 'Finn Wallace', role: 'Logistics', initials: 'FW', color: '#00a884', avatarUrl: '/assets/avatars/finn.jpg' },
  { id: 5, name: 'Nora Winslow', role: 'Packaging', initials: 'NW', color: '#fdab3d', avatarUrl: '/assets/avatars/nora.jpg' },
  { id: 6, name: 'Alex Morgan', role: 'Project manager', initials: 'AM', color: '#0073ea', avatarUrl: '/assets/avatars/alex.jpg' },
];

const EXPECTED_PRIORITIES = [
  { value: 'High', label: 'High', color: '#e2445c', position: 0 },
  { value: 'Medium', label: 'Medium', color: '#fdab3d', position: 1 },
  { value: 'Low', label: 'Low', color: '#579bfc', position: 2 },
];

// [position, title, quantity, dueDate, status name, group name, priority, assignee names, description]
const ABC_ITEMS = [
  [0, 'Cinnamon-Maple Morning Buns', '2 dozen', '2027-02-03', 'Gathering ingredients', 'Feb Week 1', 'High', ['Ruby Lancaster'], 'Warm spiced buns with maple glaze'],
  [1, 'Savory Puff Pastry Twists', '2 dozen', '2027-02-01', 'Baking', 'Feb Week 1', 'High', ['Miles Whitaker', 'Grace Holloway'], 'Flaky twists with herbs and parmesan'],
  [2, 'Apple Cider Doughnuts', '5 dozen', '2027-02-01', 'Baking', 'Feb Week 1', 'Medium', ['Miles Whitaker', 'Nora Winslow'], 'Cider-glazed cake doughnuts'],
  [3, 'Pistachio-Orange Danishes', '3 dozen', '2027-02-03', 'Packing', 'Feb Week 1', 'Medium', ['Ruby Lancaster'], 'Pistachio cream and orange zest'],
  [4, 'Cheddar-Chive Scones', '5 dozen', '2027-02-05', 'Delivered', 'Feb Week 1', 'Low', ['Grace Holloway', 'Finn Wallace'], 'Sharp cheddar and fresh chive'],
  [5, 'Mini Quiches', '4 dozen', '2027-02-05', 'Delivered', 'Feb Week 1', 'Medium', ['Ruby Lancaster'], 'Three-cheese mini quiches'],
  [6, 'Sourdough Country Loaves', '4 dozen', '2027-02-08', 'Gathering ingredients', 'Feb Week 2', 'Medium', ['Ruby Lancaster'], 'Long-fermented country loaves'],
  [7, 'Sourdough English Muffins', '2 dozen', '2027-02-08', 'Baking', 'Feb Week 2', 'Medium', ['Miles Whitaker'], 'Griddled sourdough muffins'],
  [8, 'Blueberry Streusel Muffins', '3 dozen', '2027-02-09', 'Baking', 'Feb Week 2', 'Low', ['Grace Holloway'], 'Buttermilk muffins with oat streusel'],
  [9, 'Seeded Rye Loaf', '12 mini loafs', '2027-02-09', 'Packing', 'Feb Week 2', 'Medium', ['Nora Winslow'], 'Dense rye with toasted seeds'],
  [10, 'Rosemary Focaccia', '6 trays', '2027-02-10', 'Packing', 'Feb Week 2', 'Low', ['Ruby Lancaster'], 'Olive-oil focaccia with rosemary'],
];

const SPRING_ITEMS = [
  [0, 'Finalize launch messaging', '1 brief', '2027-03-01', 'Not started', 'Sprint 1', 'High', ['Alex Morgan', 'Grace Holloway'], 'Align the launch story, key dates and messaging across channels'],
  [1, 'Design landing page hero', '3 concepts', '2027-03-03', 'In progress', 'Sprint 1', 'High', ['Grace Holloway'], 'Explore three hero concepts for the spring launch page'],
  [2, 'Set up analytics events', '12 events', '2027-03-04', 'In progress', 'Sprint 1', 'Medium', ['Finn Wallace'], 'Instrument the twelve key actions in the product funnel'],
  [3, 'Beta tester feedback round', '8 testers', '2027-03-02', 'In review', 'Sprint 1', 'Medium', ['Nora Winslow', 'Miles Whitaker'], 'Collect and triage feedback from the beta tester group'],
  [4, 'Publish press kit', '1 kit', '2027-02-26', 'Done', 'Sprint 1', 'Low', ['Ruby Lancaster'], 'Finalize and publish the press kit for launch week'],
  [5, 'Record product demo video', '1 video', '2027-03-10', 'Not started', 'Sprint 2', 'Medium', ['Miles Whitaker'], 'Film a short walkthrough of the product demo flow'],
  [6, 'QA checkout flow', '6 flows', '2027-03-08', 'Stuck', 'Sprint 2', 'High', ['Finn Wallace'], 'Verify the checkout flow across six core scenarios'],
  [7, 'Schedule launch email', '3 sends', '2027-03-12', 'Not started', 'Sprint 2', 'Low', ['Nora Winslow', 'Alex Morgan'], 'Draft and schedule three launch announcement emails'],
];

/** Reduce a board-state payload's items to the seed table columns, resolving names. */
function seedSnapshot(state) {
  const statusName = new Map(state.statuses.map((status) => [status.id, status.name]));
  const groupName = new Map(state.groups.map((group) => [group.id, group.name]));
  return state.items.map((item) => [
    item.position,
    item.title,
    item.quantity,
    item.dueDate,
    statusName.get(item.statusId),
    groupName.get(item.groupId),
    item.priority,
    item.assignees.map((person) => person.name),
    item.description,
  ]);
}

// ---------------------------------------------------------------------------
// Health + seed
// ---------------------------------------------------------------------------

test('GET /api/health responds { ok: true }', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const result = await call(baseUrl, 'GET', '/api/health');
    assert.deepEqual(expectJson(result), { ok: true });
  });
});

test('a fresh database is seeded with the two reference boards, six people and exact item data', async () => {
  await withServer({}, async ({ baseUrl }) => {
    // ---- boards list ------------------------------------------------------
    const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(
      boards.map((board) => [board.id, board.name, board.icon, board.itemCount]),
      [
        [1, 'ABC February Catering', '🧁', 11],
        [2, 'Spring Product Launch', '🚀', 8],
      ],
    );
    for (const board of boards) {
      assert.deepEqual(Object.keys(board).sort(), ['icon', 'id', 'itemCount', 'name', 'updatedAt']);
      assertIso(board.updatedAt);
    }

    // ---- people -----------------------------------------------------------
    const { people } = expectJson(await call(baseUrl, 'GET', '/api/people'));
    assert.deepEqual(people, EXPECTED_PEOPLE);

    // ---- board 1 ----------------------------------------------------------
    const board1 = await getState(baseUrl, 1);
    assert.deepEqual(Object.keys(board1).sort(), ['board', 'currentUser', 'groups', 'items', 'meta', 'people', 'priorities', 'statuses']);

    const b1 = board1.board;
    assert.deepEqual(
      { ...b1, createdAt: undefined, updatedAt: undefined },
      {
        id: 1,
        name: 'ABC February Catering',
        icon: '🧁',
        kanbanColumn: 'status',
        divideEnabled: true,
        divideBy: 'group',
        createdAt: undefined,
        updatedAt: undefined,
      },
    );
    assertIso(b1.createdAt);
    assertIso(b1.updatedAt);

    assert.deepEqual(board1.groups, [
      { id: 1, name: 'Feb Week 1', color: '#579bfc', position: 0 },
      { id: 2, name: 'Feb Week 2', color: '#00c875', position: 1 },
    ]);
    assert.deepEqual(board1.statuses, [
      { id: 1, name: 'Gathering ingredients', color: '#0086c0', position: 0 },
      { id: 2, name: 'Baking', color: '#fdab3d', position: 1 },
      { id: 3, name: 'Packing', color: '#a25ddc', position: 2 },
      { id: 4, name: 'Delivered', color: '#00c875', position: 3 },
      { id: 5, name: 'Stuck', color: '#e2445c', position: 4 },
    ]);
    assert.deepEqual(board1.priorities, EXPECTED_PRIORITIES);
    assert.deepEqual(board1.people, EXPECTED_PEOPLE);
    assert.deepEqual(board1.currentUser, EXPECTED_PEOPLE[5]);
    assert.deepEqual(board1.meta, { itemCount: 11, teamCount: 6 });

    assert.equal(board1.items.length, 11);
    assert.deepEqual(itemIds(board1), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    assert.deepEqual(seedSnapshot(board1), ABC_ITEMS);
    for (const [index, item] of board1.items.entries()) {
      assert.equal(item.boardId, 1);
      assert.equal(item.position, index);
      assert.equal(item.id, index + 1);
      assert.deepEqual(item.assigneeIds, item.assignees.map((person) => person.id));
      assertIso(item.createdAt);
      assertIso(item.updatedAt);
    }
    // Exact item shape (contract payload).
    assert.deepEqual(Object.keys(board1.items[0]).sort(), [
      'assigneeIds',
      'assignees',
      'boardId',
      'createdAt',
      'description',
      'dueDate',
      'groupId',
      'id',
      'position',
      'priority',
      'quantity',
      'statusId',
      'title',
      'updatedAt',
    ]);
    assert.deepEqual(board1.items[0], {
      id: 1,
      boardId: 1,
      title: 'Cinnamon-Maple Morning Buns',
      quantity: '2 dozen',
      dueDate: '2027-02-03',
      statusId: 1,
      groupId: 1,
      priority: 'High',
      description: 'Warm spiced buns with maple glaze',
      position: 0,
      assigneeIds: [1],
      assignees: [EXPECTED_PEOPLE[0]],
      createdAt: board1.items[0].createdAt,
      updatedAt: board1.items[0].updatedAt,
    });
    // Assignees follow the contract table order, not people id order.
    assert.deepEqual(board1.items[1].assigneeIds, [2, 3]);
    assert.deepEqual(board1.items[1].assignees.map((person) => person.name), ['Miles Whitaker', 'Grace Holloway']);

    // ---- board 2 ----------------------------------------------------------
    const board2 = await getState(baseUrl, 2);
    assert.deepEqual(
      { ...board2.board, createdAt: undefined, updatedAt: undefined },
      {
        id: 2,
        name: 'Spring Product Launch',
        icon: '🚀',
        kanbanColumn: 'status',
        divideEnabled: true,
        divideBy: 'group',
        createdAt: undefined,
        updatedAt: undefined,
      },
    );
    assertIso(board2.board.createdAt);
    assertIso(board2.board.updatedAt);
    assert.deepEqual(board2.groups, [
      { id: 3, name: 'Sprint 1', color: '#579bfc', position: 0 },
      { id: 4, name: 'Sprint 2', color: '#a25ddc', position: 1 },
    ]);
    assert.deepEqual(board2.statuses, [
      { id: 6, name: 'Not started', color: '#c4c4c4', position: 0 },
      { id: 7, name: 'In progress', color: '#fdab3d', position: 1 },
      { id: 8, name: 'In review', color: '#a25ddc', position: 2 },
      { id: 9, name: 'Done', color: '#00c875', position: 3 },
      { id: 10, name: 'Stuck', color: '#e2445c', position: 4 },
    ]);
    assert.deepEqual(board2.priorities, EXPECTED_PRIORITIES);
    assert.equal(board2.people.length, 6);
    assert.deepEqual(board2.currentUser, EXPECTED_PEOPLE[5]);
    assert.deepEqual(board2.meta, { itemCount: 8, teamCount: 6 });
    assert.equal(board2.items.length, 8);
    assert.deepEqual(itemIds(board2), [12, 13, 14, 15, 16, 17, 18, 19]);
    assert.deepEqual(seedSnapshot(board2), SPRING_ITEMS);
    for (const [index, item] of board2.items.entries()) {
      assert.equal(item.boardId, 2);
      assert.equal(item.position, index);
      assert.equal(item.id, 12 + index);
      assert.deepEqual(item.assigneeIds, item.assignees.map((person) => person.id));
    }
    // "Finalize launch messaging" lists Alex then Grace in the seed table.
    assert.deepEqual(board2.items[0].assigneeIds, [6, 3]);
    assert.deepEqual(board2.items[0].assignees.map((person) => person.name), ['Alex Morgan', 'Grace Holloway']);
  });
});

test('a database is seeded only once and keeps its data across restarts', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'boardly-api-'));
  const dbPath = path.join(tmpRoot, 'nested', 'dir', 'boardly.db');
  try {
    await withServer({ dbPath }, async ({ baseUrl, app }) => {
      assert.equal(app.locals.dbPath, dbPath);
      expectJson(await call(baseUrl, 'POST', '/api/boards', { name: 'Persisted Board' }), 201);
      expectJson(await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'Persisted item' }), 201);
      const invited = expectJson(await call(baseUrl, 'POST', '/api/people', { name: 'Jamie Rivera', role: 'Designer' }), 201);
      assert.equal(invited.person.id, 7);
    });
    assert.ok(fs.existsSync(dbPath), 'the database file (and its parent directories) should be created');

    // Reopen the same file: nothing is re-seeded or wiped.
    await withServer({ dbPath }, async ({ baseUrl }) => {
      const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
      assert.deepEqual(
        boards.map((board) => [board.id, board.name, board.itemCount]),
        [
          [1, 'ABC February Catering', 12],
          [2, 'Spring Product Launch', 8],
          [3, 'Persisted Board', 0],
        ],
      );
      const { people } = expectJson(await call(baseUrl, 'GET', '/api/people'));
      assert.equal(people.length, 7);
      assert.equal(people[6].name, 'Jamie Rivera');
      const board1 = await getState(baseUrl, 1);
      assert.equal(board1.items.length, 12);
      assert.equal(board1.items[11].title, 'Persisted item');
      assert.equal(board1.items[11].position, 11);
      assert.equal(board1.items[11].id, 20);
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Items: create / update / move / delete
// ---------------------------------------------------------------------------

test('POST item applies defaults, trims the title, appends, and accepts explicit fields', async () => {
  await withServer({}, async ({ baseUrl }) => {
    // Defaults only.
    const created = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', { title: '  Lemon Tart  ' }),
      201,
    );
    const item = created.item;
    assert.deepEqual(Object.keys(item).sort(), [
      'assigneeIds',
      'assignees',
      'boardId',
      'createdAt',
      'description',
      'dueDate',
      'groupId',
      'id',
      'position',
      'priority',
      'quantity',
      'statusId',
      'title',
      'updatedAt',
    ]);
    assert.equal(item.id, 20); // items 1-11 are board 1, 12-19 are board 2
    assert.equal(item.boardId, 1);
    assert.equal(item.title, 'Lemon Tart');
    assert.equal(item.quantity, '');
    assert.equal(item.description, '');
    assert.equal(item.dueDate, null);
    assert.equal(item.statusId, 1); // first status by position
    assert.equal(item.groupId, 1); // first group by position
    assert.equal(item.priority, 'Medium');
    assert.deepEqual(item.assigneeIds, []);
    assert.deepEqual(item.assignees, []);
    assert.equal(item.position, 11); // max(0..10) + 1
    assertIso(item.createdAt);
    assertIso(item.updatedAt);

    // Explicit fields; duplicate assignees are de-duplicated keeping first occurrence.
    const explicit = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', {
        title: '  Berry Pavlova  ',
        quantity: '3 trays',
        dueDate: '2027-02-14',
        statusId: 3,
        groupId: 2,
        priority: 'High',
        assigneeIds: [6, 1, 6],
        description: 'Crisp meringue with macerated berries',
      }),
      201,
    ).item;
    assert.equal(explicit.id, 21);
    assert.equal(explicit.title, 'Berry Pavlova');
    assert.equal(explicit.quantity, '3 trays');
    assert.equal(explicit.dueDate, '2027-02-14');
    assert.equal(explicit.statusId, 3);
    assert.equal(explicit.groupId, 2);
    assert.equal(explicit.priority, 'High');
    assert.deepEqual(explicit.assigneeIds, [6, 1]);
    assert.deepEqual(explicit.assignees.map((person) => person.name), ['Alex Morgan', 'Ruby Lancaster']);
    assert.deepEqual(explicit.assignees, [EXPECTED_PEOPLE[5], EXPECTED_PEOPLE[0]]);
    assert.equal(explicit.description, 'Crisp meringue with macerated berries');
    assert.equal(explicit.position, 12);

    // Empty due date forms are stored as null.
    const emptyDate = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'No date A', dueDate: '' }),
      201,
    ).item;
    assert.equal(emptyDate.dueDate, null);
    assert.equal(emptyDate.position, 13);
    const nullDate = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'No date B', dueDate: null }),
      201,
    ).item;
    assert.equal(nullDate.dueDate, null);

    const state = await getState(baseUrl, 1);
    assert.equal(state.meta.itemCount, 15);
    assert.deepEqual(itemIds(state).slice(0, 11), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    assert.deepEqual(itemIds(state).slice(11), [20, 21, 22, 23]);
    assert.deepEqual(state.items.slice(11).map((entry) => entry.position), [11, 12, 13, 14]);
    // Board summaries pick up the new count.
    const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(boards.map((board) => board.itemCount), [15, 8]);
  });
});

test('PATCH item updates only supplied fields and keeps position when the lane does not change', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = findItem(await getState(baseUrl, 1), 6); // Mini Quiches is item 6, position 5

    // Non-lane fields only: position stays 5, status/group stay unchanged.
    const updated = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/6', {
        title: '  Mini Quiches (v2)  ',
        quantity: '6 dozen',
        description: 'Now with leeks',
        dueDate: '2027-02-07',
        assigneeIds: [4, 4, 2],
      }),
    ).item;
    assert.equal(updated.id, 6);
    assert.equal(updated.title, 'Mini Quiches (v2)');
    assert.equal(updated.quantity, '6 dozen');
    assert.equal(updated.description, 'Now with leeks');
    assert.equal(updated.dueDate, '2027-02-07');
    assert.deepEqual(updated.assigneeIds, [4, 2]);
    assert.deepEqual(updated.assignees.map((person) => person.name), ['Finn Wallace', 'Miles Whitaker']);
    assert.equal(updated.statusId, before.statusId);
    assert.equal(updated.groupId, before.groupId);
    assert.equal(updated.priority, before.priority);
    assert.equal(updated.position, 5);
    assert.equal(updated.createdAt, before.createdAt);
    assertIso(updated.updatedAt);

    // Empty dueDate clears it; omitted fields stay unchanged.
    const cleared = expectJson(await call(baseUrl, 'PATCH', '/api/items/6', { dueDate: '' })).item;
    assert.equal(cleared.dueDate, null);
    assert.equal(cleared.title, 'Mini Quiches (v2)');
    assert.deepEqual(cleared.assigneeIds, [4, 2]);

    // Assignee list can be replaced and cleared; order is preserved as sent.
    const replaced = expectJson(await call(baseUrl, 'PATCH', '/api/items/6', { assigneeIds: [2, 5, 1] })).item;
    assert.deepEqual(replaced.assigneeIds, [2, 5, 1]);
    assert.deepEqual(replaced.assignees.map((person) => person.name), ['Miles Whitaker', 'Nora Winslow', 'Ruby Lancaster']);
    const emptied = expectJson(await call(baseUrl, 'PATCH', '/api/items/6', { assigneeIds: [] })).item;
    assert.deepEqual(emptied.assigneeIds, []);
    assert.deepEqual(emptied.assignees, []);

    // Only priority changed, with an explicit position: stored verbatim (no append).
    const pinned = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/6', { priority: 'High', position: 5 }),
    ).item;
    assert.equal(pinned.priority, 'High');
    assert.equal(pinned.position, 5);

    // An empty object is accepted and changes nothing.
    const unchanged = expectJson(await call(baseUrl, 'PATCH', '/api/items/6', {})).item;
    assert.deepEqual(unchanged, expectJson(await call(baseUrl, 'GET', '/api/boards/1')).items.find((i) => i.id === 6));

    // Board order is still the seed order after non-lane edits.
    assert.deepEqual(itemIds(await getState(baseUrl, 1)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

test('changing statusId, groupId or priority without position appends the item to the board order', async () => {
  await withServer({}, async ({ baseUrl }) => {
    // Seed order: item 1 @0 ... item 11 @10. Max is 10.
    const movedByStatus = expectJson(await call(baseUrl, 'PATCH', '/api/items/1', { statusId: 2 })).item;
    assert.equal(movedByStatus.statusId, 2);
    assert.equal(movedByStatus.position, 11);
    assert.equal(movedByStatus.groupId, 1);
    assert.equal(movedByStatus.priority, 'High');

    const movedByGroup = expectJson(await call(baseUrl, 'PATCH', '/api/items/2', { groupId: 2 })).item;
    assert.equal(movedByGroup.groupId, 2);
    assert.equal(movedByGroup.statusId, 2);
    assert.equal(movedByGroup.position, 12);

    const movedByPriority = expectJson(await call(baseUrl, 'PATCH', '/api/items/3', { priority: 'Low' })).item;
    assert.equal(movedByPriority.priority, 'Low');
    assert.equal(movedByPriority.position, 13);

    // Several lane fields at once still append exactly once (max is now 13 -> 14).
    const movedByTwo = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/4', { statusId: 5, priority: 'High' }),
    ).item;
    assert.equal(movedByTwo.statusId, 5);
    assert.equal(movedByTwo.priority, 'High');
    assert.equal(movedByTwo.position, 14);

    // Supplying the value an item already has is NOT a change: position is kept.
    const sameStatus = expectJson(await call(baseUrl, 'PATCH', '/api/items/5', { statusId: 4 })).item;
    assert.equal(sameStatus.position, 4);
    const sameGroupAndPriority = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/6', { groupId: 1, priority: 'Medium' }),
    ).item;
    assert.equal(sameGroupAndPriority.position, 5);
    const samePriority = expectJson(await call(baseUrl, 'PATCH', '/api/items/7', { priority: 'Medium' })).item;
    assert.equal(samePriority.position, 6);

    // Mixed: one changed (status 2 -> 3) + one same (priority Medium) -> append.
    const mixed = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/8', { statusId: 3, priority: 'Medium' }),
    ).item;
    assert.equal(mixed.statusId, 3);
    assert.equal(mixed.priority, 'Medium');
    assert.equal(mixed.position, 15);

    const state = await getState(baseUrl, 1);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [
        [5, 4],
        [6, 5],
        [7, 6],
        [9, 8],
        [10, 9],
        [11, 10],
        [1, 11],
        [2, 12],
        [3, 13],
        [4, 14],
        [8, 15],
      ],
    );
    // Lanes shown by the board state reflect the moves.
    assert.equal(findItem(state, 1).statusId, 2);
    assert.equal(findItem(state, 2).groupId, 2);
    assert.equal(findItem(state, 3).priority, 'Low');
    assert.equal(findItem(state, 5).statusId, 4);
    assert.equal(findItem(state, 8).statusId, 3);
  });
});

test('PATCH item stores an explicit position (0 and fractions allowed) and orders with an id tiebreak', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const fractional = expectJson(await call(baseUrl, 'PATCH', '/api/items/1', { position: 0.5 })).item;
    assert.equal(fractional.position, 0.5);
    assert.deepEqual(itemIds(await getState(baseUrl, 1)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

    const zero = expectJson(await call(baseUrl, 'PATCH', '/api/items/11', { position: 0 })).item;
    assert.equal(zero.position, 0);
    assert.deepEqual(itemIds(await getState(baseUrl, 1)), [11, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // Items 11 (id 11) and 2 (id 2) share position 0: lower id first.
    expectJson(await call(baseUrl, 'PATCH', '/api/items/2', { position: 0 }));
    assert.deepEqual(itemIds(await getState(baseUrl, 1)), [2, 11, 1, 3, 4, 5, 6, 7, 8, 9, 10]);

    // Lane change + explicit position: the supplied position wins over append.
    const moved = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/8', { statusId: 4, position: 0.25 }),
    ).item;
    assert.equal(moved.statusId, 4);
    assert.equal(moved.position, 0.25);
    const order = itemIds(await getState(baseUrl, 1));
    assert.deepEqual(order, [2, 11, 8, 1, 3, 4, 5, 6, 7, 9, 10]);

    // Position only, with a fractional value: item 9 moves after item 10 (position 9).
    const onlyPosition = expectJson(await call(baseUrl, 'PATCH', '/api/items/9', { position: 9.5 })).item;
    assert.equal(onlyPosition.position, 9.5);
    assert.deepEqual(itemIds(await getState(baseUrl, 1)), [2, 11, 8, 1, 3, 4, 5, 6, 7, 10, 9]);
  });
});

test('item create rejects invalid input with 400 and creates nothing', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const invalidCreates = [
      {},
      { title: '' },
      { title: '   ' },
      { title: 'T'.repeat(141) },
      { title: 42 },
      { title: null },
      { title: 'ok', quantity: 'Q'.repeat(61) },
      { title: 'ok', quantity: 5 },
      { title: 'ok', quantity: null },
      { title: 'ok', description: 'D'.repeat(2001) },
      { title: 'ok', description: null },
      { title: 'ok', dueDate: '2027-02-30' },
      { title: 'ok', dueDate: '2027-13-01' },
      { title: 'ok', dueDate: '2027-2-3' },
      { title: 'ok', dueDate: 'tomorrow' },
      { title: 'ok', dueDate: 20270203 },
      { title: 'ok', statusId: 6 }, // status of board 2
      { title: 'ok', statusId: 999 },
      { title: 'ok', statusId: '1' },
      { title: 'ok', statusId: null },
      { title: 'ok', groupId: 3 }, // group of board 2
      { title: 'ok', groupId: 999 },
      { title: 'ok', groupId: '1' },
      { title: 'ok', priority: 'Urgent' },
      { title: 'ok', priority: 'high' },
      { title: 'ok', priority: 1 },
      { title: 'ok', assigneeIds: 'people' },
      { title: 'ok', assigneeIds: [999] },
      { title: 'ok', assigneeIds: ['1'] },
      { title: 'ok', assigneeIds: [0] },
      { title: 'ok', assigneeIds: [1.5] },
      { title: 'ok', assigneeIds: [null] },
    ];
    for (const body of invalidCreates) {
      assertError(await call(baseUrl, 'POST', '/api/boards/1/items', body), 400);
    }

    // Non-object JSON bodies: arrays reach the handler, primitives fail strict JSON parsing.
    assertError(await call(baseUrl, 'POST', '/api/boards/1/items', [1, 2]), 400, /JSON object/);
    assertError(await call(baseUrl, 'POST', '/api/boards/1/items', 'just a string'), 400, /valid JSON/);

    // Unknown board -> 404, not 400.
    assertError(await call(baseUrl, 'POST', '/api/boards/999/items', { title: 'ok' }), 404, /Board not found/);
    assertError(await call(baseUrl, 'POST', '/api/boards/abc/items', { title: 'ok' }), 404, /Board not found/);

    // Nothing was created.
    const state = await getState(baseUrl, 1);
    assert.equal(state.items.length, 11);
    assert.deepEqual(itemIds(state), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    assert.equal((await getState(baseUrl, 2)).items.length, 8);
  });
});

test('item PATCH rejects invalid input with 400 and leaves the item untouched', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);
    const original = findItem(before, 1);

    const invalidPatches = [
      { title: '' },
      { title: '   ' },
      { title: 'T'.repeat(141) },
      { title: null },
      { title: 42 },
      { quantity: 'Q'.repeat(61) },
      { quantity: 5 },
      { description: 'D'.repeat(2001) },
      { description: null },
      { dueDate: '2027-02-30' },
      { dueDate: '2027-02-29' }, // 2027 is not a leap year
      { dueDate: 'not-a-date' },
      { dueDate: 20270203 },
      { statusId: 6 }, // status of board 2
      { statusId: 999 },
      { statusId: '2' },
      { statusId: null },
      { groupId: 3 }, // group of board 2
      { groupId: 999 },
      { groupId: '1' },
      { priority: 'Critical' },
      { priority: 'high' },
      { priority: null },
      { assigneeIds: 'people' },
      { assigneeIds: [999] },
      { assigneeIds: ['1'] },
      { assigneeIds: [1.5] },
      { assigneeIds: [0] },
      { assigneeIds: [null] },
      { position: -1 },
      { position: -0.5 },
      { position: '5' },
      { position: null },
      { position: true },
    ];
    for (const body of invalidPatches) {
      assertError(await call(baseUrl, 'PATCH', '/api/items/1', body), 400);
    }
    // Non-object body.
    assertError(await call(baseUrl, 'PATCH', '/api/items/1', [1, 2]), 400, /JSON object/);

    // Unknown item -> 404, checked before body validation.
    assertError(await call(baseUrl, 'PATCH', '/api/items/999', { title: 'Nope' }), 404, /Item not found/);
    assertError(await call(baseUrl, 'PATCH', '/api/items/abc', { title: 'Nope' }), 404, /Item not found/);
    assertError(await call(baseUrl, 'PATCH', '/api/items/0', { title: 'Nope' }), 404, /Item not found/);

    // The item (including timestamps and position) is exactly as before.
    const after = await getState(baseUrl, 1);
    assert.deepEqual(after.items, before.items);
  });
});

test('DELETE item removes it and its assignee links; deleting again is 404', async () => {
  await withServer({}, async ({ baseUrl, app }) => {
    const count = (sql, ...params) => app.locals.db.prepare(sql).get(...params).c;
    assert.equal(count('SELECT COUNT(*) AS c FROM item_assignees WHERE item_id = 2'), 2);
    assert.equal(count('SELECT COUNT(*) AS c FROM item_assignees'), 25); // 14 on board 1 + 11 on board 2

    assert.deepEqual(expectJson(await call(baseUrl, 'DELETE', '/api/items/2')), { ok: true });

    const state = await getState(baseUrl, 1);
    assert.equal(state.items.length, 10);
    assert.equal(state.meta.itemCount, 10);
    assert.equal(findItem(state, 2), undefined);
    assert.deepEqual(itemIds(state), [1, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    assert.equal(count('SELECT COUNT(*) AS c FROM item_assignees WHERE item_id = 2'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM item_assignees'), 23); // 25 - the 2 links of item 2
    assert.equal(count('SELECT COUNT(*) AS c FROM items WHERE id = 2'), 0);

    assertError(await call(baseUrl, 'DELETE', '/api/items/2'), 404, /Item not found/);
    assertError(await call(baseUrl, 'DELETE', '/api/items/abc'), 404, /Item not found/);

    // Board summaries reflect the deletion.
    const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(boards.map((board) => board.itemCount), [10, 8]);

    // The next created item appends after the current max (10 -> 11), reusing no id.
    const created = expectJson(await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'After delete' }), 201).item;
    assert.equal(created.id, 20);
    assert.equal(created.position, 11);
    // Board 2 is untouched.
    assert.equal((await getState(baseUrl, 2)).items.length, 8);
  });
});

// ---------------------------------------------------------------------------
// Length / date boundaries
// ---------------------------------------------------------------------------

test('length limits and calendar dates are enforced at the boundaries', async () => {
  await withServer({}, async ({ baseUrl }) => {
    // ---- items ------------------------------------------------------------
    const longItem = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', {
        title: 'T'.repeat(140),
        quantity: 'Q'.repeat(60),
        description: 'D'.repeat(2000),
        dueDate: '2028-02-29', // leap day
      }),
      201,
    ).item;
    assert.equal(longItem.title.length, 140);
    assert.equal(longItem.quantity.length, 60);
    assert.equal(longItem.description.length, 2000);
    assert.equal(longItem.dueDate, '2028-02-29');
    assert.equal(longItem.position, 11);

    assertError(await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'T'.repeat(141) }), 400);
    assertError(await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'ok', quantity: 'Q'.repeat(61) }), 400);
    assertError(await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'ok', description: 'D'.repeat(2001) }), 400);

    for (const badDate of [
      '2027-02-29', // not a leap year
      '2028-02-30',
      '2027-00-10',
      '2027-13-01',
      '2027-04-31',
      '2027-1-01',
      '03/02/2027',
      '2027-02-03T00:00:00.000Z',
      ' 2027-02-03',
      '2027-02-03 ',
    ]) {
      assertError(await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'ok', dueDate: badDate }), 400);
    }

    for (const goodDate of ['2027-01-01', '2027-12-31', '2028-02-29', '2027-02-03']) {
      const item = expectJson(
        await call(baseUrl, 'POST', '/api/boards/1/items', { title: `Due ${goodDate}`, dueDate: goodDate }),
        201,
      ).item;
      assert.equal(item.dueDate, goodDate);
    }
    // Trimming applies to titles (and board/person names), not to dates.
    const trimmed = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', { title: '  Trim me  ' }),
      201,
    ).item;
    assert.equal(trimmed.title, 'Trim me');

    // ---- boards -----------------------------------------------------------
    const longBoard = expectJson(
      await call(baseUrl, 'POST', '/api/boards', { name: 'B'.repeat(80), icon: '🚀' }),
      201,
    );
    assert.equal(longBoard.board.name.length, 80);
    assert.equal(longBoard.board.icon, '🚀');
    assertError(await call(baseUrl, 'POST', '/api/boards', { name: 'B'.repeat(81) }), 400);
    assertError(await call(baseUrl, 'PATCH', `/api/boards/${longBoard.board.id}`, { name: '' }), 400);
    assertError(await call(baseUrl, 'PATCH', `/api/boards/${longBoard.board.id}`, { name: 'B'.repeat(81) }), 400);

    // ---- people -----------------------------------------------------------
    const longPerson = expectJson(
      await call(baseUrl, 'POST', '/api/people', { name: 'P'.repeat(80), role: 'R'.repeat(60) }),
      201,
    ).person;
    assert.equal(longPerson.name.length, 80);
    assert.equal(longPerson.role.length, 60);
    assert.equal(longPerson.initials, 'PP');
    assertError(await call(baseUrl, 'POST', '/api/people', { name: 'P'.repeat(81) }), 400);
    assertError(await call(baseUrl, 'POST', '/api/people', { name: 'Ok', role: 'R'.repeat(61) }), 400);
  });
});

// ---------------------------------------------------------------------------
// Board settings
// ---------------------------------------------------------------------------

test('board settings PATCH validates the final combined state (divide rule)', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const conflict = 'Divide by and Kanban column cannot use the same field.';

    // status/group -> kanban priority is fine (divideBy stays group).
    let state = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1', { kanbanColumn: 'priority' }));
    assert.equal(state.board.kanbanColumn, 'priority');
    assert.equal(state.board.divideBy, 'group');
    assert.equal(state.board.divideEnabled, true);
    assert.notEqual(state.board.updatedAt, '2027-02-01T08:00:00.000Z');
    assertIso(state.board.updatedAt);
    assert.equal(state.items.length, 11);
    assert.equal(state.groups.length, 2);
    assert.equal(state.statuses.length, 5);
    assert.equal(state.people.length, 6);
    assert.deepEqual(state.currentUser, EXPECTED_PEOPLE[5]);

    // divideBy priority now collides with kanbanColumn priority.
    assertError(await call(baseUrl, 'PATCH', '/api/boards/1', { divideBy: 'priority' }), 400, conflict);
    state = await getState(baseUrl, 1);
    assert.equal(state.board.kanbanColumn, 'priority');
    assert.equal(state.board.divideBy, 'group');

    // Switching both fields together succeeds.
    state = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1', { divideBy: 'priority', kanbanColumn: 'status' }));
    assert.equal(state.board.kanbanColumn, 'status');
    assert.equal(state.board.divideBy, 'priority');

    // kanbanColumn priority while divideBy is already priority -> conflict.
    assertError(await call(baseUrl, 'PATCH', '/api/boards/1', { kanbanColumn: 'priority' }), 400, conflict);
    // Fixing both together works.
    state = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1', { kanbanColumn: 'priority', divideBy: 'group' }));
    assert.equal(state.board.kanbanColumn, 'priority');
    assert.equal(state.board.divideBy, 'group');

    // Disabling divide allows divideBy === kanbanColumn anyway...
    state = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1', { divideEnabled: false, divideBy: 'priority' }));
    assert.equal(state.board.divideEnabled, false);
    assert.equal(state.board.divideBy, 'priority');
    assert.equal(state.board.kanbanColumn, 'priority');

    // ...but re-enabling without moving divideBy is rejected.
    assertError(await call(baseUrl, 'PATCH', '/api/boards/1', { divideEnabled: true }), 400, conflict);
    state = await getState(baseUrl, 1);
    assert.equal(state.board.divideEnabled, false);
    assert.equal(state.board.divideBy, 'priority');

    // Re-enable with a compatible divideBy in the same PATCH.
    state = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1', { divideEnabled: true, divideBy: 'group' }));
    assert.equal(state.board.divideEnabled, true);
    assert.equal(state.board.divideBy, 'group');
    assert.equal(state.board.kanbanColumn, 'priority');

    // Invalid values are rejected and change nothing.
    const before = await getState(baseUrl, 1);
    for (const body of [
      { kanbanColumn: 'group' },
      { kanbanColumn: 'owner' },
      { kanbanColumn: null },
      { divideBy: 'owner' },
      { divideBy: null },
      { divideEnabled: 'yes' },
      { divideEnabled: 1 },
      { divideEnabled: null },
      { name: '' },
      { name: '   ' },
      { name: 'B'.repeat(81) },
      { name: 7 },
      { icon: 'X'.repeat(9) },
      { icon: 12 },
      { icon: null },
      { icon: '' },
    ]) {
      assertError(await call(baseUrl, 'PATCH', '/api/boards/1', body), 400);
    }
    assert.deepEqual(await getState(baseUrl, 1), before);

    // 404s.
    assertError(await call(baseUrl, 'PATCH', '/api/boards/999', { name: 'x' }), 404, /Board not found/);
    assertError(await call(baseUrl, 'PATCH', '/api/boards/abc', { name: 'x' }), 404, /Board not found/);
  });
});

test('PATCH board updates name/icon and keeps settings, groups, statuses and items intact', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 2);
    const renamed = expectJson(
      await call(baseUrl, 'PATCH', '/api/boards/2', { name: '  Spring Launch  ', icon: '🌸' }),
    );
    assert.equal(renamed.board.id, 2);
    assert.equal(renamed.board.name, 'Spring Launch');
    assert.equal(renamed.board.icon, '🌸');
    assert.equal(renamed.board.kanbanColumn, 'status');
    assert.equal(renamed.board.divideEnabled, true);
    assert.equal(renamed.board.divideBy, 'group');
    assert.notEqual(renamed.board.updatedAt, before.board.updatedAt);
    assert.equal(renamed.board.createdAt, before.board.createdAt);
    assertIso(renamed.board.updatedAt);
    assert.deepEqual(renamed.groups, before.groups);
    assert.deepEqual(renamed.statuses, before.statuses);
    assert.deepEqual(renamed.priorities, before.priorities);
    assert.deepEqual(renamed.people, before.people);
    assert.deepEqual(renamed.currentUser, before.currentUser);
    assert.deepEqual(renamed.items, before.items);
    assert.deepEqual(renamed.meta, { itemCount: 8, teamCount: 6 });

    // Omitted fields stay unchanged.
    const onlyName = expectJson(await call(baseUrl, 'PATCH', '/api/boards/2', { name: 'Spring Launch 2027' }));
    assert.equal(onlyName.board.name, 'Spring Launch 2027');
    assert.equal(onlyName.board.icon, '🌸');
    assertIso(onlyName.board.updatedAt);

    const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(
      boards.map((board) => [board.id, board.name, board.icon, board.itemCount]),
      [
        [1, 'ABC February Catering', '🧁', 11],
        [2, 'Spring Launch 2027', '🌸', 8],
      ],
    );
    // Board 1 untouched.
    assert.equal((await getState(baseUrl, 1)).board.name, 'ABC February Catering');
  });
});

// ---------------------------------------------------------------------------
// Board create / delete
// ---------------------------------------------------------------------------

test('POST board creates the default Phase content, an empty board and appears in the board list', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const created = expectJson(
      await call(baseUrl, 'POST', '/api/boards', { name: '  Client Onboarding  ' }),
      201,
    );
    assert.deepEqual(Object.keys(created).sort(), ['board', 'currentUser', 'groups', 'items', 'meta', 'people', 'priorities', 'statuses']);
    assert.equal(created.board.id, 3);
    assert.equal(created.board.name, 'Client Onboarding');
    assert.equal(created.board.icon, '📋');
    assert.equal(created.board.kanbanColumn, 'status');
    assert.equal(created.board.divideEnabled, true);
    assert.equal(created.board.divideBy, 'group');
    assertIso(created.board.createdAt);
    assertIso(created.board.updatedAt);
    assert.equal(created.board.createdAt, created.board.updatedAt);

    assert.deepEqual(created.groups, [
      { id: 5, name: 'Phase 1', color: '#579bfc', position: 0 },
      { id: 6, name: 'Phase 2', color: '#a25ddc', position: 1 },
    ]);
    assert.deepEqual(created.statuses, [
      { id: 11, name: 'Not started', color: '#c4c4c4', position: 0 },
      { id: 12, name: 'In progress', color: '#fdab3d', position: 1 },
      { id: 13, name: 'In review', color: '#a25ddc', position: 2 },
      { id: 14, name: 'Done', color: '#00c875', position: 3 },
      { id: 15, name: 'Stuck', color: '#e2445c', position: 4 },
    ]);
    assert.deepEqual(created.priorities, EXPECTED_PRIORITIES);
    assert.deepEqual(created.people, EXPECTED_PEOPLE);
    assert.deepEqual(created.currentUser, EXPECTED_PEOPLE[5]);
    assert.deepEqual(created.items, []);
    assert.deepEqual(created.meta, { itemCount: 0, teamCount: 6 });

    // The new board is listed last (id order) with itemCount 0.
    let { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(
      boards.map((board) => [board.id, board.name, board.icon, board.itemCount]),
      [
        [1, 'ABC February Catering', '🧁', 11],
        [2, 'Spring Product Launch', '🚀', 8],
        [3, 'Client Onboarding', '📋', 0],
      ],
    );
    assertIso(boards[2].updatedAt);

    // GET returns the same payload.
    assert.deepEqual(await getState(baseUrl, 3), created);

    // Explicit icon works; omitted icon defaults to 📋.
    const second = expectJson(await call(baseUrl, 'POST', '/api/boards', { name: 'Rocket', icon: '🚀' }), 201);
    assert.equal(second.board.id, 4);
    assert.equal(second.board.icon, '🚀');
    assert.deepEqual(second.groups.map((group) => group.id), [7, 8]);
    assert.deepEqual(second.statuses.map((status) => status.id), [16, 17, 18, 19, 20]);

    // Invalid creates: nothing is added.
    const invalidCreates = [
      {},
      { name: '' },
      { name: '   ' },
      { name: 'B'.repeat(81) },
      { name: 7 },
      { name: null },
      { name: 'Ok', icon: 'X'.repeat(9) },
      { name: 'Ok', icon: 12 },
      { name: 'Ok', icon: null },
      { name: 'Ok', icon: '' },
    ];
    for (const body of invalidCreates) {
      assertError(await call(baseUrl, 'POST', '/api/boards', body), 400);
    }
    assertError(await call(baseUrl, 'POST', '/api/boards', [1, 2]), 400, /JSON object/);
    ({ boards } = expectJson(await call(baseUrl, 'GET', '/api/boards')));
    assert.equal(boards.length, 4);

    // First item on an empty board: position 0, Phase 1 / Not started / Medium defaults.
    const firstItem = expectJson(
      await call(baseUrl, 'POST', '/api/boards/3/items', { title: 'Kickoff call' }),
      201,
    ).item;
    assert.equal(firstItem.id, 20);
    assert.equal(firstItem.boardId, 3);
    assert.equal(firstItem.position, 0);
    assert.equal(firstItem.groupId, 5);
    assert.equal(firstItem.statusId, 11);
    assert.equal(firstItem.priority, 'Medium');
    assert.deepEqual(firstItem.assigneeIds, []);
    const secondItem = expectJson(
      await call(baseUrl, 'POST', '/api/boards/3/items', { title: 'Collect requirements' }),
      201,
    ).item;
    assert.equal(secondItem.id, 21);
    assert.equal(secondItem.position, 1);
    const board3 = await getState(baseUrl, 3);
    assert.deepEqual(itemIds(board3), [20, 21]);
    assert.equal(board3.meta.itemCount, 2);
    ({ boards } = expectJson(await call(baseUrl, 'GET', '/api/boards')));
    assert.equal(boards.find((board) => board.id === 3).itemCount, 2);
  });
});

test('DELETE board cascades its content, returns activeBoardId, and refuses to delete the only board', async () => {
  await withServer({}, async ({ baseUrl, app }) => {
    const count = (sql, ...params) => app.locals.db.prepare(sql).get(...params).c;
    assert.equal(app.locals.db.pragma('foreign_keys', { simple: true }), 1);
    assert.equal(count('SELECT COUNT(*) AS c FROM item_assignees'), 25);

    // Delete board 2 (not the lowest id): caller is pointed at the lowest remaining board.
    assert.deepEqual(expectJson(await call(baseUrl, 'DELETE', '/api/boards/2')), { ok: true, activeBoardId: 1 });
    assert.equal(count('SELECT COUNT(*) AS c FROM "groups" WHERE board_id = 2'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM statuses WHERE board_id = 2'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM items WHERE board_id = 2'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM item_assignees WHERE item_id BETWEEN 12 AND 19'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM item_assignees'), 14); // board 1 links remain
    assert.equal(count('SELECT COUNT(*) AS c FROM people'), 6); // people are global

    assertError(await call(baseUrl, 'GET', '/api/boards/2'), 404, /Board not found/);
    let { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(boards.map((board) => [board.id, board.name, board.itemCount]), [[1, 'ABC February Catering', 11]]);
    assert.deepEqual(itemIds(await getState(baseUrl, 1)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

    // Deleting the only remaining board is refused; state is unchanged.
    assertError(await call(baseUrl, 'DELETE', '/api/boards/1'), 400, /only board/i);
    ({ boards } = expectJson(await call(baseUrl, 'GET', '/api/boards')));
    assert.equal(boards.length, 1);
    assert.equal((await getState(baseUrl, 1)).items.length, 11);

    assertError(await call(baseUrl, 'DELETE', '/api/boards/999'), 404, /Board not found/);
    assertError(await call(baseUrl, 'DELETE', '/api/boards/abc'), 404, /Board not found/);
  });

  // Deleting the lowest-id board points the caller at the next remaining board.
  await withServer({}, async ({ baseUrl }) => {
    assert.deepEqual(expectJson(await call(baseUrl, 'DELETE', '/api/boards/1')), { ok: true, activeBoardId: 2 });
    const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(boards.map((board) => [board.id, board.name, board.itemCount]), [[2, 'Spring Product Launch', 8]]);
    assert.equal((await getState(baseUrl, 2)).items.length, 8);
    assertError(await call(baseUrl, 'DELETE', '/api/boards/2'), 400, /only board/i);
  });
});

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

test('POST people invites a teammate with derived initials, colour, default role and null avatar', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const jamie = expectJson(
      await call(baseUrl, 'POST', '/api/people', { name: '  Jamie Rivera  ', role: '  Designer  ' }),
      201,
    );
    assert.deepEqual(Object.keys(jamie), ['person']);
    assert.deepEqual(jamie.person, {
      id: 7,
      name: 'Jamie Rivera',
      role: 'Designer',
      initials: 'JR',
      color: '#e2445c', // 7th person -> palette index 6
      avatarUrl: null,
    });

    // Omitted role -> "Team member"; multi-word initials use first + last word.
    const pat = expectJson(await call(baseUrl, 'POST', '/api/people', { name: 'Pat Lee' }), 201).person;
    assert.deepEqual(pat, {
      id: 8,
      name: 'Pat Lee',
      role: 'Team member',
      initials: 'PL',
      color: '#0086c0',
      avatarUrl: null,
    });

    // Blank role -> default; three-word name -> first + last initials.
    const mary = expectJson(
      await call(baseUrl, 'POST', '/api/people', { name: 'Mary Jane Watson', role: '   ' }),
      201,
    ).person;
    assert.equal(mary.id, 9);
    assert.equal(mary.name, 'Mary Jane Watson');
    assert.equal(mary.role, 'Team member');
    assert.equal(mary.initials, 'MW');
    assert.equal(mary.color, '#00c875');
    assert.equal(mary.avatarUrl, null);

    // Single-word name -> first two letters.
    const solo = expectJson(await call(baseUrl, 'POST', '/api/people', { name: 'Solo' }), 201).person;
    assert.equal(solo.id, 10);
    assert.equal(solo.initials, 'SO');
    assert.equal(solo.color, '#ffcb00');

    // GET /api/people lists everyone in id order.
    const { people } = expectJson(await call(baseUrl, 'GET', '/api/people'));
    assert.equal(people.length, 10);
    assert.deepEqual(people.slice(0, 6), EXPECTED_PEOPLE);
    assert.deepEqual(people.slice(6), [jamie.person, pat, mary, solo]);

    // Board payloads include the new teammates and keep Alex Morgan as currentUser.
    const board = await getState(baseUrl, 1);
    assert.equal(board.people.length, 10);
    assert.equal(board.meta.teamCount, 10);
    assert.deepEqual(board.people, people);
    assert.deepEqual(board.currentUser, EXPECTED_PEOPLE[5]);
    assert.equal(board.items.length, 11);

    // New person can be assigned to an item.
    const item = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/1', { assigneeIds: [1, 7] }),
    ).item;
    assert.deepEqual(item.assigneeIds, [1, 7]);
    assert.deepEqual(item.assignees.map((person) => person.name), ['Ruby Lancaster', 'Jamie Rivera']);
    assert.equal(item.assignees[1].avatarUrl, null);

    // Invalid invites: 400 and no new people.
    for (const body of [
      {},
      { name: '' },
      { name: '   ' },
      { name: 'P'.repeat(81) },
      { name: 7 },
      { name: null },
      { name: 'Ok', role: 5 },
      { name: 'Ok', role: 'R'.repeat(61) },
    ]) {
      assertError(await call(baseUrl, 'POST', '/api/people', body), 400);
    }
    assertError(await call(baseUrl, 'POST', '/api/people', [1, 2]), 400, /JSON object/);
    assert.equal(expectJson(await call(baseUrl, 'GET', '/api/people')).people.length, 10);
  });
});

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

test('POST reset wipes all data, restores the exact seed payload and restarts ids at 1', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const initial = {
      boards: expectJson(await call(baseUrl, 'GET', '/api/boards')),
      people: expectJson(await call(baseUrl, 'GET', '/api/people')),
      board1: await getState(baseUrl, 1),
      board2: await getState(baseUrl, 2),
    };

    // Mutate across every table.
    const tempBoard = expectJson(await call(baseUrl, 'POST', '/api/boards', { name: 'Temporary' }), 201);
    assert.equal(tempBoard.board.id, 3);
    expectJson(await call(baseUrl, 'POST', '/api/boards/3/items', { title: 'Temporary item' }), 201);
    expectJson(await call(baseUrl, 'POST', '/api/people', { name: 'Temp Person' }), 201);
    expectJson(await call(baseUrl, 'PATCH', '/api/boards/1', { name: 'Changed', kanbanColumn: 'priority' }));
    expectJson(await call(baseUrl, 'PATCH', '/api/items/1', { title: 'Changed title', statusId: 5 }));
    expectJson(await call(baseUrl, 'DELETE', '/api/items/2'));
    expectJson(await call(baseUrl, 'DELETE', '/api/boards/2'));

    assert.equal(expectJson(await call(baseUrl, 'GET', '/api/boards')).boards.length, 2);
    assert.equal(expectJson(await call(baseUrl, 'GET', '/api/people')).people.length,7);
    assert.equal((await getState(baseUrl, 1)).board.name, 'Changed');
    assert.equal((await getState(baseUrl, 1)).items.length, 10);
    assertError(await call(baseUrl, 'GET', '/api/boards/2'), 404);

    // Reset.
    assert.deepEqual(expectJson(await call(baseUrl, 'POST', '/api/reset')), { ok: true });

    // Everything is byte-for-byte the original seed payload.
    assert.deepEqual(expectJson(await call(baseUrl, 'GET', '/api/boards')), initial.boards);
    assert.deepEqual(expectJson(await call(baseUrl, 'GET', '/api/people')), initial.people);
    assert.deepEqual(await getState(baseUrl, 1), initial.board1);
    assert.deepEqual(await getState(baseUrl, 2), initial.board2);

    // Ids restart from 1 for every table (people 7, board 3, group 5, status 11, item 20).
    const freshBoard = expectJson(await call(baseUrl, 'POST', '/api/boards', { name: 'Fresh Board' }), 201);
    assert.equal(freshBoard.board.id, 3);
    assert.deepEqual(freshBoard.groups.map((group) => group.id), [5, 6]);
    assert.deepEqual(freshBoard.statuses.map((status) => status.id), [11, 12, 13, 14, 15]);
    const freshPerson = expectJson(await call(baseUrl, 'POST', '/api/people', { name: 'Fresh Person' }), 201).person;
    assert.equal(freshPerson.id, 7);
    assert.equal(freshPerson.color, '#e2445c');
    const freshItem = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'Fresh item' }),
      201,
    ).item;
    assert.equal(freshItem.id, 20);
    assert.equal(freshItem.position, 11);

    // A second reset is deterministic again.
    expectJson(await call(baseUrl, 'POST', '/api/reset'));
    assert.deepEqual(await getState(baseUrl, 1), initial.board1);
    assert.deepEqual(await getState(baseUrl, 2), initial.board2);
    assert.deepEqual(expectJson(await call(baseUrl, 'GET', '/api/people')), initial.people);
  });
});

// ---------------------------------------------------------------------------
// 404s and malformed bodies
// ---------------------------------------------------------------------------

test('unknown ids and unknown API routes return JSON 404 errors', async () => {
  await withServer({}, async ({ baseUrl }) => {
    // Known resources with missing / malformed ids: specific 404 message.
    const missingBoardCases = [
      ['GET', '/api/boards/999'],
      ['GET', '/api/boards/abc'],
      ['GET', '/api/boards/0'],
      ['GET', '/api/boards/-1'],
      ['GET', '/api/boards/1.5'],
      ['GET', '/api/boards/999999999999999999999'],
      ['PATCH', '/api/boards/999', { name: 'x' }],
      ['DELETE', '/api/boards/999'],
      ['POST', '/api/boards/999/items', { title: 'x' }],
      // v1.3 structure endpoints: the board is resolved before anything else.
      ['POST', '/api/boards/999/groups', { name: 'x' }],
      ['POST', '/api/boards/999/statuses', { name: 'x' }],
      ['PATCH', '/api/boards/999/groups/1', { name: 'x' }],
      ['PATCH', '/api/boards/999/statuses/1', { name: 'x' }],
      ['DELETE', '/api/boards/999/groups/1'],
      ['DELETE', '/api/boards/999/statuses/1'],
      ['POST', '/api/boards/999/groups/order', { groupIds: [] }],
      ['POST', '/api/boards/999/statuses/order', { statusIds: [] }],
      ['POST', '/api/boards/abc/groups', { name: 'x' }],
      ['DELETE', '/api/boards/abc/statuses/1'],
    ];
    for (const [method, pathname, body] of missingBoardCases) {
      assertError(await call(baseUrl, method, pathname, body), 404, 'Board not found.');
    }
    const missingItemCases = [
      ['PATCH', '/api/items/999', { title: 'x' }],
      ['DELETE', '/api/items/999'],
      ['PATCH', '/api/items/abc', { title: 'x' }],
      ['DELETE', '/api/items/abc'],
    ];
    for (const [method, pathname, body] of missingItemCases) {
      assertError(await call(baseUrl, method, pathname, body), 404, 'Item not found.');
    }

    // Structure entries that are unknown, malformed or belong to another board
    // are 404 with a kind-specific message ("order" is not a numeric id either).
    const missingGroupCases = [
      ['PATCH', '/api/boards/1/groups/999', { name: 'x' }],
      ['PATCH', '/api/boards/1/groups/abc', { name: 'x' }],
      ['PATCH', '/api/boards/1/groups/0', { name: 'x' }],
      ['PATCH', '/api/boards/1/groups/1.5', { name: 'x' }],
      ['PATCH', '/api/boards/1/groups/3', { name: 'x' }], // group of board 2
      ['PATCH', '/api/boards/1/groups/order', { name: 'x' }],
      ['DELETE', '/api/boards/1/groups/999'],
      ['DELETE', '/api/boards/1/groups/abc'],
      ['DELETE', '/api/boards/1/groups/3'],
      ['DELETE', '/api/boards/1/groups/order'],
      ['PATCH', '/api/boards/2/groups/1', { name: 'x' }], // board 1's group via board 2
      ['DELETE', '/api/boards/2/groups/1'],
    ];
    for (const [method, pathname, body] of missingGroupCases) {
      assertError(await call(baseUrl, method, pathname, body), 404, 'Phase not found.');
    }
    const missingStatusCases = [
      ['PATCH', '/api/boards/1/statuses/999', { name: 'x' }],
      ['PATCH', '/api/boards/1/statuses/abc', { name: 'x' }],
      ['PATCH', '/api/boards/1/statuses/0', { name: 'x' }],
      ['PATCH', '/api/boards/1/statuses/6', { name: 'x' }], // status of board 2
      ['PATCH', '/api/boards/1/statuses/order', { name: 'x' }],
      ['DELETE', '/api/boards/1/statuses/999'],
      ['DELETE', '/api/boards/1/statuses/abc'],
      ['DELETE', '/api/boards/1/statuses/6'],
      ['DELETE', '/api/boards/1/statuses/order'],
      ['PATCH', '/api/boards/2/statuses/1', { name: 'x' }], // board 1's status via board 2
      ['DELETE', '/api/boards/2/statuses/1'],
    ];
    for (const [method, pathname, body] of missingStatusCases) {
      assertError(await call(baseUrl, method, pathname, body), 404, 'Column not found.');
    }

    // Unknown routes / methods under /api: generic JSON 404.
    const unknownRouteCases = [
      ['GET', '/api'],
      ['GET', '/api/'],
      ['GET', '/api/nope'],
      ['POST', '/api/health'],
      ['PUT', '/api/boards/1'],
      ['DELETE', '/api/people'],
      ['GET', '/api/items/1'],
      ['GET', '/api/boards/1/items'],
      ['GET', '/api/boards/1/unknown'],
      ['PATCH', '/api/boards'],
      ['POST', '/api/boards/1'],
      ['GET', '/api/boards/1/groups'],
      ['GET', '/api/boards/1/statuses'],
      ['GET', '/api/boards/1/groups/1'],
      ['GET', '/api/boards/1/groups/order'],
      ['POST', '/api/boards/1/groups/1'],
      ['PUT', '/api/boards/1/statuses/1'],
      ['DELETE', '/api/boards/1/groups/order/extra'],
    ];
    for (const [method, pathname, body] of unknownRouteCases) {
      assertError(await call(baseUrl, method, pathname, body), 404, 'Not found.');
    }

    // The API is still healthy and untouched.
    assert.equal((await getState(baseUrl, 1)).items.length, 11);
    assert.deepEqual(expectJson(await call(baseUrl, 'GET', '/api/health')), { ok: true });
  });
});

test('malformed JSON bodies return 400 JSON errors without changing state', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);
    const json = { 'Content-Type': 'application/json' };

    const malformed = [
      ['POST', '/api/boards', '{not json'],
      ['POST', '/api/boards', '{"name": }'],
      ['POST', '/api/people', '{"name": "x",}'],
      ['POST', '/api/boards/1/items', '{"title": "x"'],
      ['PATCH', '/api/items/1', '{"title": }'],
      ['PATCH', '/api/items/1', '{"beforeId": }'],
      ['POST', '/api/reset', 'not json'],
      ['POST', '/api/boards/1/groups', '{"name": }'],
      ['PATCH', '/api/boards/1/groups/1', '{"name": }'],
      ['POST', '/api/boards/1/statuses/order', '{"statusIds": [1,'],
    ];
    for (const [method, pathname, raw] of malformed) {
      const result = await callRaw(baseUrl, method, pathname, raw, json);
      assertError(result, 400, 'Request body must be valid JSON.');
    }

    // Valid JSON that is not an object: primitives fail JSON parsing (strict mode),
    // arrays reach the handler and fail the object check.
    for (const raw of ['null', '"text"', '123', 'true']) {
      assertError(await callRaw(baseUrl, 'POST', '/api/boards', raw, json), 400, /JSON/);
    }
    assertError(await callRaw(baseUrl, 'POST', '/api/boards', '[1, 2]', json), 400, /JSON object/);
    assertError(await callRaw(baseUrl, 'PATCH', '/api/items/1', '[]', json), 400, /JSON object/);
    assertError(await callRaw(baseUrl, 'POST', '/api/boards/1/groups/order', '[1, 2]', json), 400, /JSON object/);
    assertError(await callRaw(baseUrl, 'PATCH', '/api/boards/1/statuses/1', '[]', json), 400, /JSON object/);

    // Empty body with a JSON content type is a bad request, not a crash.
    const empty = await callRaw(baseUrl, 'POST', '/api/boards', '', json);
    assert.equal(empty.status, 400);
    assert.equal(typeof empty.data.error, 'string');

    // No state changed, and the server still accepts valid requests.
    assert.deepEqual(await getState(baseUrl, 1), before);
    const after = expectJson(await call(baseUrl, 'PATCH', '/api/items/1', { title: 'Still works' }));
    assert.equal(after.item.title, 'Still works');
    assert.equal(after.item.position, 0);
  });
});

// ---------------------------------------------------------------------------
// Static files + SPA fallback
// ---------------------------------------------------------------------------

test('static files are served and non-API GETs fall back to index.html without swallowing API 404s', async () => {
  const tmpPublic = fs.mkdtempSync(path.join(os.tmpdir(), 'boardly-public-'));
  try {
    fs.writeFileSync(
      path.join(tmpPublic, 'index.html'),
      '<!doctype html><html><body><div id="app">Boardly fallback shell</div></body></html>',
    );
    fs.writeFileSync(path.join(tmpPublic, 'app.js'), 'window.__boardlyTest = true;\n');
    fs.mkdirSync(path.join(tmpPublic, 'assets'));
    fs.writeFileSync(path.join(tmpPublic, 'assets', 'note.txt'), 'static asset body');

    await withServer({ publicDir: tmpPublic }, async ({ baseUrl }) => {
      // Static files (index at /, asset, js).
      const root = await call(baseUrl, 'GET', '/');
      assert.equal(root.status, 200);
      assert.match(root.headers.get('content-type') ?? '', /text\/html/);
      assert.match(root.text, /Boardly fallback shell/);

      const js = await call(baseUrl, 'GET', '/app.js');
      assert.equal(js.status, 200);
      assert.match(js.headers.get('content-type') ?? '', /javascript/);
      assert.match(js.text, /__boardlyTest/);

      const asset = await call(baseUrl, 'GET', '/assets/note.txt');
      assert.equal(asset.status, 200);
      assert.equal(asset.text, 'static asset body');

      // Extension-less non-API GETs fall back to index.html for HTML-accepting clients.
      for (const [pathname, headers] of [
        ['/boards/42', { Accept: 'text/html,application/xhtml+xml' }],
        ['/some/client/route', { Accept: 'text/html' }],
        ['/deep/nested/path', {}], // fetch's default Accept: */*
      ]) {
        const fallback = await call(baseUrl, 'GET', pathname, undefined, headers);
        assert.equal(fallback.status, 200, `${pathname} should fall back to index.html`);
        assert.match(fallback.headers.get('content-type') ?? '', /text\/html/);
        assert.match(fallback.text, /Boardly fallback shell/);
      }

      // Missing static files stay 404 (never index.html).
      assertError(await call(baseUrl, 'GET', '/assets/missing.png'), 404);
      assertError(await call(baseUrl, 'GET', '/missing.js'), 404);
      assertError(await call(baseUrl, 'GET', '/data.json', undefined, { Accept: 'text/html' }), 404);
      assertError(await call(baseUrl, 'POST', '/some/route'), 404);
      // API routes are never swallowed by the SPA fallback.
      assertError(await call(baseUrl, 'GET', '/api/nope', undefined, { Accept: 'text/html' }), 404);
      assertError(await call(baseUrl, 'GET', '/api', undefined, { Accept: 'text/html' }), 404);
      const boards = expectJson(await call(baseUrl, 'GET', '/api/boards', undefined, { Accept: 'text/html' }));
      assert.equal(boards.boards.length, 2);
    });

    // Without an index.html the fallback simply 404s as JSON.
    const emptyPublic = fs.mkdtempSync(path.join(os.tmpdir(), 'boardly-empty-public-'));
    try {
      await withServer({ publicDir: emptyPublic }, async ({ baseUrl }) => {
        assertError(await call(baseUrl, 'GET', '/'), 404);
        assertError(await call(baseUrl, 'GET', '/some/route', undefined, { Accept: 'text/html' }), 404);
        const health = expectJson(await call(baseUrl, 'GET', '/api/health'));
        assert.deepEqual(health, { ok: true });
      });
    } finally {
      fs.rmSync(emptyPublic, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpPublic, { recursive: true, force: true });
  }
});

test('rate limiting returns JSON 429 with rate-limit headers once the per-IP budget is spent', async () => {
  await withServer({ rateLimitMax: 4 }, async ({ baseUrl }) => {
    for (let i = 0; i < 4; i += 1) {
      const health = expectJson(await call(baseUrl, 'GET', '/api/health'));
      assert.deepEqual(health, { ok: true });
    }

    const limited = await call(baseUrl, 'GET', '/api/health');
    assertError(limited, 429, /Too many requests/i);
    assert.ok(
      limited.headers.get('ratelimit') || limited.headers.get('ratelimit-policy'),
      '429 should include RateLimit / RateLimit-Policy headers',
    );

    // The limiter is global: static assets and the SPA fallback are covered too.
    assertError(await call(baseUrl, 'GET', '/assets/missing.png'), 429);
    assertError(await call(baseUrl, 'GET', '/boards/42', undefined, { Accept: 'text/html' }), 429);
  });
});

test('PATCH people edits name/role, recomputes initials and updates assignments and the current user', async () => {
  await withServer({}, async ({ baseUrl }) => {
    // Rename Ruby (id 1): initials recompute, colour/avatar stay, assignments refresh.
    const ruby = expectJson(
      await call(baseUrl, 'PATCH', '/api/people/1', { name: 'Ruby Stone', role: 'Head baker' }),
    ).person;
    assert.deepEqual(ruby, {
      id: 1,
      name: 'Ruby Stone',
      role: 'Head baker',
      initials: 'RS',
      color: '#e8827c',
      avatarUrl: '/assets/avatars/ruby.jpg',
    });

    let board = expectJson(await call(baseUrl, 'GET', '/api/boards/1'));
    assert.equal(board.people[0].name, 'Ruby Stone');
    assert.deepEqual(board.items[0].assignees, [ruby]);
    assert.deepEqual(board.items[0].assigneeIds, [1]);

    // Omitted fields stay unchanged; a blank role falls back to the default.
    assert.equal(
      expectJson(await call(baseUrl, 'PATCH', '/api/people/1', { role: '   ' })).person.role,
      'Team member',
    );
    const noop = expectJson(await call(baseUrl, 'PATCH', '/api/people/1', {})).person;
    assert.equal(noop.name, 'Ruby Stone');
    assert.equal(noop.role, 'Team member');
    assert.equal(noop.initials, 'RS');

    // Renaming the current user keeps currentUser pointing at the same person
    // (the flag, not the literal "Alex Morgan" name, is the identity).
    const alex = expectJson(await call(baseUrl, 'PATCH', '/api/people/6', { name: 'Alex Rivera' })).person;
    assert.equal(alex.name, 'Alex Rivera');
    assert.equal(alex.initials, 'AR');
    board = expectJson(await call(baseUrl, 'GET', '/api/boards/1'));
    assert.deepEqual(board.currentUser, alex);
    assert.equal(board.currentUser.id, 6);

    // Boards that reference the renamed people return the new name/initials.
    const board2 = expectJson(await call(baseUrl, 'GET', '/api/boards/2'));
    assert.deepEqual(board2.items[0].assignees.map((person) => person.name), ['Alex Rivera', 'Grace Holloway']);
    assert.equal(board2.currentUser.name, 'Alex Rivera');

    // The renamed current user is still protected from removal.
    assertError(
      await call(baseUrl, 'DELETE', '/api/people/6'),
      400,
      'The current user cannot be removed.',
    );
  });
});

test('PATCH/DELETE people validate input, cascade assignments and protect the current user', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = expectJson(await call(baseUrl, 'GET', '/api/boards/1'));

    // Invalid updates leave state untouched.
    for (const [body, expected] of [
      [{ name: '   ' }, 400],
      [{ name: 'N'.repeat(81) }, 400],
      [{ name: 42 }, 400],
      [{ role: 'R'.repeat(61) }, 400],
      [{ role: 12 }, 400],
      [{ role: null }, 400],
    ]) {
      assertError(await call(baseUrl, 'PATCH', '/api/people/1', body), expected);
    }
    assertError(await call(baseUrl, 'PATCH', '/api/people/999', { name: 'Ghost' }), 404, 'Person not found.');
    assertError(await call(baseUrl, 'PATCH', '/api/people/nope', { name: 'Ghost' }), 404);

    const unchanged = expectJson(await call(baseUrl, 'GET', '/api/boards/1'));
    assert.deepEqual(unchanged.people, before.people);

    // Deleting Miles (id 2, assigned on both boards) removes him from every
    // assignment while leaving the items themselves intact.
    const deleted = expectJson(await call(baseUrl, 'DELETE', '/api/people/2'));
    assert.deepEqual(deleted, { ok: true });
    const board = expectJson(await call(baseUrl, 'GET', '/api/boards/1'));
    assert.equal(board.people.length, 5);
    assert.ok(!board.people.some((person) => person.id === 2));
    assert.equal(board.meta.teamCount, 5);
    for (const item of board.items) {
      assert.ok(!item.assigneeIds.includes(2), `item ${item.id} should not reference deleted person 2`);
      assert.ok(item.assignees.every((person) => person.id !== 2));
      assert.deepEqual(item.assigneeIds, item.assignees.map((person) => person.id));
    }
    assert.deepEqual(
      board.items.find((item) => item.id === 2).assignees.map((person) => person.name),
      ['Grace Holloway'],
    );
    // Miles is also assigned on the second board; the cascade is global.
    const board2 = expectJson(await call(baseUrl, 'GET', '/api/boards/2'));
    for (const item of board2.items) {
      assert.ok(!item.assigneeIds.includes(2));
      assert.ok(item.assignees.every((person) => person.id !== 2));
    }

    // Current user deletion is blocked; unknown/invalid ids are 404.
    assertError(await call(baseUrl, 'DELETE', '/api/people/6'), 400, 'The current user cannot be removed.');
    assertError(await call(baseUrl, 'DELETE', '/api/people/999'), 404, 'Person not found.');
    assertError(await call(baseUrl, 'DELETE', '/api/people/0'), 404);
    assertError(await call(baseUrl, 'DELETE', '/api/people/abc'), 404);

    // Invited people can be edited and removed too.
    const invited = expectJson(await call(baseUrl, 'POST', '/api/people', { name: 'Jamie Rivera', role: 'QA' }), 201).person;
    const edited = expectJson(await call(baseUrl, 'PATCH', `/api/people/${invited.id}`, { name: 'Jamie Stone' })).person;
    assert.equal(edited.name, 'Jamie Stone');
    assert.equal(edited.initials, 'JS');
    assert.equal(edited.role, 'QA');
    expectJson(await call(baseUrl, 'DELETE', `/api/people/${invited.id}`));
    assertError(await call(baseUrl, 'DELETE', `/api/people/${invited.id}`), 404, 'Person not found.');

    // Reset brings the original six people and the current-user flag back.
    expectJson(await call(baseUrl, 'POST', '/api/reset'));
    const reset = expectJson(await call(baseUrl, 'GET', '/api/boards/1'));
    assert.equal(reset.people.length, 6);
    assert.deepEqual(reset.currentUser, EXPECTED_PEOPLE[5]);
    assert.ok(reset.items.some((item) => item.assignees.some((person) => person.id === 2)));
  });
});

// ---------------------------------------------------------------------------
// v1.3 — Structure management: phases (groups) & columns (statuses)
// ---------------------------------------------------------------------------

const BOARD_PAYLOAD_KEYS = ['board', 'currentUser', 'groups', 'items', 'meta', 'people', 'priorities', 'statuses'];

/** Every structure endpoint returns the full board-state payload, same shape as GET board. */
function assertBoardPayload(payload) {
  assert.deepEqual(Object.keys(payload).sort(), BOARD_PAYLOAD_KEYS);
  assert.ok(Array.isArray(payload.groups) && Array.isArray(payload.statuses) && Array.isArray(payload.items));
  assert.equal(payload.meta.itemCount, payload.items.length);
  assert.equal(payload.meta.teamCount, payload.people.length);
  assertIso(payload.board.updatedAt);
  return payload;
}

test('POST groups/statuses append entries with first-unused default colours and explicit colours', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);
    const beforeItems = before.items;

    // Default colour = first palette colour unused by a phase on this board.
    // Board 1 phases use #579bfc and #00c875 -> #fdab3d. Name is trimmed, position = max + 1.
    let payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: '  Phase 3  ' }), 201);
    assertBoardPayload(payload);
    assert.deepEqual(payload.groups, [
      { id: 1, name: 'Feb Week 1', color: '#579bfc', position: 0 },
      { id: 2, name: 'Feb Week 2', color: '#00c875', position: 1 },
      { id: 5, name: 'Phase 3', color: '#fdab3d', position: 2 },
    ]);
    assert.deepEqual(payload.statuses, before.statuses);
    assert.deepEqual(payload.items, beforeItems); // structure changes never touch items
    assert.deepEqual(payload.people, before.people);
    assert.deepEqual(payload.currentUser, before.currentUser);
    assert.deepEqual(payload.priorities, before.priorities);
    assert.deepEqual(payload.meta, { itemCount: 11, teamCount: 6 });
    assert.equal(payload.board.kanbanColumn, 'status');
    assert.equal(payload.board.divideEnabled, true);
    assert.equal(payload.board.divideBy, 'group');
    assert.equal(payload.board.name, 'ABC February Catering');
    assert.equal(payload.board.icon, '🧁');
    assert.equal(payload.board.createdAt, before.board.createdAt);
    assertIso(payload.board.updatedAt);
    assert.notEqual(payload.board.updatedAt, before.board.updatedAt); // bumped

    // Next default: #a25ddc (the first unused palette colour after #fdab3d).
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Phase 4' }), 201);
    assert.deepEqual(payload.groups.at(-1), { id: 6, name: 'Phase 4', color: '#a25ddc', position: 3 });

    // Explicit colour: stored lowercase; the name is trimmed.
    payload = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/groups', { name: '  Phase 5  ', color: '#A1B2C3' }),
      201,
    );
    assert.deepEqual(payload.groups.at(-1), { id: 7, name: 'Phase 5', color: '#a1b2c3', position: 4 });

    // Explicit colours may repeat an existing colour and are still normalised.
    payload = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Phase 6', color: '#579BFC' }),
      201,
    );
    assert.deepEqual(payload.groups.at(-1), { id: 8, name: 'Phase 6', color: '#579bfc', position: 5 });

    // A phase may share a name with a column (duplicate checks are per kind).
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Baking' }), 201);
    assert.deepEqual(payload.groups.at(-1), { id: 9, name: 'Baking', color: '#e2445c', position: 6 });

    // Columns on board 1 use #0086c0,#fdab3d,#a25ddc,#00c875,#e2445c -> first unused #579bfc.
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Blocked' }), 201);
    assertBoardPayload(payload);
    assert.deepEqual(payload.statuses.at(-1), { id: 11, name: 'Blocked', color: '#579bfc', position: 5 });
    assert.deepEqual(payload.items, beforeItems);
    assert.notEqual(payload.board.updatedAt, before.board.updatedAt);

    // Next default: #c4c4c4.
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Waiting' }), 201);
    assert.deepEqual(payload.statuses.at(-1), { id: 12, name: 'Waiting', color: '#c4c4c4', position: 6 });

    // Explicit colour; a column may share a name with a phase ("Phase 3" exists as a phase).
    payload = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Phase 3', color: '#00C875' }),
      201,
    );
    assert.deepEqual(payload.statuses.at(-1), { id: 13, name: 'Phase 3', color: '#00c875', position: 7 });
    assert.deepEqual(payload.items, beforeItems);

    // Board 2 defaults look at board 2's own entries, not board 1's.
    const board2Before = await getState(baseUrl, 2);
    // Board 2 phases use #579bfc, #a25ddc -> first unused #00c875.
    let board2 = expectJson(await call(baseUrl, 'POST', '/api/boards/2/groups', { name: 'Sprint 3' }), 201);
    assert.deepEqual(board2.groups.at(-1), { id: 10, name: 'Sprint 3', color: '#00c875', position: 2 });
    // Board 2 columns use #c4c4c4,#fdab3d,#a25ddc,#00c875,#e2445c -> first unused #579bfc.
    board2 = expectJson(await call(baseUrl, 'POST', '/api/boards/2/statuses', { name: 'Blocked' }), 201);
    assert.deepEqual(board2.statuses.at(-1), { id: 14, name: 'Blocked', color: '#579bfc', position: 5 });
    assert.deepEqual(board2.items, board2Before.items);
    assert.equal(board2.meta.itemCount, 8);

    // Board 1 is unaffected by board 2's additions.
    const board1 = await getState(baseUrl, 1);
    assert.deepEqual(board1.groups.map((group) => group.id), [1, 2, 5, 6, 7, 8, 9]);
    assert.deepEqual(board1.statuses.map((status) => status.id), [1, 2, 3, 4, 5, 11, 12, 13]);
    assert.deepEqual(board1.items, beforeItems);

    // Board summaries show the bumped updatedAt and unchanged item counts.
    const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(boards.map((board) => [board.id, board.itemCount]), [[1, 11], [2, 8]]);
    assert.notEqual(boards[0].updatedAt, before.board.updatedAt);
    assert.notEqual(boards[1].updatedAt, board2Before.board.updatedAt);
  });
});

test('default structure colours fall back to palette[count % length] once all ten colours are used', async () => {
  await withServer({}, async ({ baseUrl }) => {
    // New board: phases Phase 1 #579bfc / Phase 2 #a25ddc; five template columns.
    const created = expectJson(await call(baseUrl, 'POST', '/api/boards', { name: 'Palette Board' }), 201);
    const boardId = created.board.id;
    assert.equal(boardId, 3);

    // First eight new phases get every remaining palette colour in order; creates 9
    // and 10 find all ten colours used and fall back to palette[count % 10].
    const expectedPhaseColors = [
      '#00c875',
      '#fdab3d',
      '#e2445c',
      '#c4c4c4',
      '#0086c0',
      '#ffcb00',
      '#9cd326',
      '#ff7575',
      '#579bfc', // count 10 -> palette[0]
      '#00c875', // count 11 -> palette[1]
    ];
    let payload;
    for (const [index, expectedColor] of expectedPhaseColors.entries()) {
      payload = expectJson(
        await call(baseUrl, 'POST', `/api/boards/${boardId}/groups`, { name: `Extra phase ${index + 1}` }),
        201,
      );
      const added = payload.groups.find((group) => group.name === `Extra phase ${index + 1}`);
      assert.ok(added, `phase ${index + 1} should exist`);
      assert.equal(added.color, expectedColor, `phase create ${index + 1}`);
      assert.equal(added.position, 2 + index);
      assert.equal(payload.groups.length, 2 + index + 1);
      assert.equal(payload.items.length, 0);
      assert.equal(payload.meta.itemCount, 0);
    }
    assert.deepEqual(
      payload.groups.map((group) => group.color),
      ['#579bfc', '#a25ddc', ...expectedPhaseColors],
    );

    // Seven new columns: the first five fill the unused palette colours, then the
    // count-based fallback takes over (count 10 -> palette[0], count 11 -> palette[1]).
    const expectedStatusColors = [
      '#579bfc',
      '#0086c0',
      '#ffcb00',
      '#9cd326',
      '#ff7575',
      '#579bfc', // count 10 -> palette[0]
      '#00c875', // count 11 -> palette[1]
    ];
    for (const [index, expectedColor] of expectedStatusColors.entries()) {
      payload = expectJson(
        await call(baseUrl, 'POST', `/api/boards/${boardId}/statuses`, { name: `Extra column ${index + 1}` }),
        201,
      );
      const added = payload.statuses.find((status) => status.name === `Extra column ${index + 1}`);
      assert.ok(added, `column ${index + 1} should exist`);
      assert.equal(added.color, expectedColor, `column create ${index + 1}`);
      assert.equal(added.position, 5 + index);
      assert.equal(payload.statuses.length, 5 + index + 1);
    }
    assert.deepEqual(
      payload.statuses.map((status) => status.color),
      ['#c4c4c4', '#fdab3d', '#a25ddc', '#00c875', '#e2445c', ...expectedStatusColors],
    );
    // Adding structure entries never creates or changes items; the seeded board is untouched.
    assert.deepEqual(payload.items, []);
    assert.equal(payload.meta.itemCount, 0);
    const board1 = await getState(baseUrl, 1);
    assert.equal(board1.groups.length, 2);
    assert.equal(board1.statuses.length, 5);
    assert.equal(board1.items.length, 11);
  });
});

test('structure create/update validate names, colours and duplicates with exact 400 messages', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);

    // ---- name validation (create) ----
    const invalidNames = [
      [{}, 'Name is required.'],
      [{ name: '' }, 'Name is required.'],
      [{ name: '   ' }, 'Name is required.'],
      [{ name: 42 }, 'Name must be a string.'],
      [{ name: null }, 'Name must be a string.'],
      [{ name: true }, 'Name must be a string.'],
      [{ name: ['x'] }, 'Name must be a string.'],
      [{ name: { text: 'x' } }, 'Name must be a string.'],
      [{ name: 'N'.repeat(61) }, 'Name must be 60 characters or fewer.'],
    ];
    for (const [body, expected] of invalidNames) {
      assertError(await call(baseUrl, 'POST', '/api/boards/1/groups', body), 400, expected);
      assertError(await call(baseUrl, 'POST', '/api/boards/1/statuses', body), 400, expected);
    }

    // ---- colour validation (create): regex ^#[0-9a-fA-F]{6}$, no trimming ----
    const invalidColors = [
      '579bfc',
      '#fff',
      '#12345',
      '#1234567',
      '#12345g',
      '#gggggg',
      '',
      ' #579bfc',
      '#579bfc ',
      123,
      null,
      true,
      ['#579bfc'],
      { hex: '#579bfc' },
    ];
    for (const color of invalidColors) {
      assertError(
        await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Valid phase', color }),
        400,
        'Color must be a hex value like #579bfc.',
      );
      assertError(
        await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Valid column', color }),
        400,
        'Color must be a hex value like #579bfc.',
      );
    }

    // ---- duplicate names: case-insensitive after trimming, within board + kind ----
    for (const name of ['Feb Week 1', 'feb week 1', '  FEB WEEK 2  ']) {
      assertError(
        await call(baseUrl, 'POST', '/api/boards/1/groups', { name }),
        400,
        'A phase with that name already exists.',
      );
    }
    for (const name of ['Baking', 'baking', '  STUCK  ', 'Gathering ingredients']) {
      assertError(
        await call(baseUrl, 'POST', '/api/boards/1/statuses', { name }),
        400,
        'A column with that name already exists.',
      );
    }
    assert.deepEqual(await getState(baseUrl, 1), before); // nothing created, no timestamp moved

    // ---- boundaries and trimming ----
    const longName = 'N'.repeat(60);
    let payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: longName }), 201);
    assert.deepEqual(payload.groups.at(-1), { id: 5, name: longName, color: '#fdab3d', position: 2 });
    payload = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/groups', { name: '  Trimmed Phase  ', color: '#ABCDEF' }),
      201,
    );
    assert.deepEqual(payload.groups.at(-1), { id: 6, name: 'Trimmed Phase', color: '#abcdef', position: 3 });

    // Same names are allowed across kinds and across boards (uniqueness is per board + kind).
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Baking' }), 201);
    assert.deepEqual(payload.groups.at(-1), { id: 7, name: 'Baking', color: '#a25ddc', position: 4 });
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Sprint 1' }), 201);
    assert.deepEqual(payload.groups.at(-1), { id: 8, name: 'Sprint 1', color: '#e2445c', position: 5 });
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Feb Week 1' }), 201);
    assert.deepEqual(payload.statuses.at(-1), { id: 11, name: 'Feb Week 1', color: '#579bfc', position: 5 });
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Not started' }), 201);
    assert.deepEqual(payload.statuses.at(-1), { id: 12, name: 'Not started', color: '#c4c4c4', position: 6 });

    // ---- PATCH validation: every failed request leaves the board byte-identical ----
    const beforePatch = await getState(baseUrl, 1);
    for (const [body, expected] of [
      [{ name: '' }, 'Name is required.'],
      [{ name: '   ' }, 'Name is required.'],
      [{ name: 42 }, 'Name must be a string.'],
      [{ name: null }, 'Name must be a string.'],
      [{ name: 'N'.repeat(61) }, 'Name must be 60 characters or fewer.'],
      [{ name: 'feb week 2' }, 'A phase with that name already exists.'], // clashes with group 2
      [{ name: 'trimmed phase' }, 'A phase with that name already exists.'], // clashes with group 6
      [{ name: 'n'.repeat(60) }, 'A phase with that name already exists.'], // case-insensitive vs group 5
      [{ name: 'baking' }, 'A phase with that name already exists.'], // clashes with group 7
    ]) {
      assertError(await call(baseUrl, 'PATCH', '/api/boards/1/groups/1', body), 400, expected);
    }
    for (const color of ['red', '', null, 42, '#12345', '#1234567', '579bfc', ['#579bfc']]) {
      assertError(
        await call(baseUrl, 'PATCH', '/api/boards/1/groups/1', { color }),
        400,
        'Color must be a hex value like #579bfc.',
      );
      assertError(
        await call(baseUrl, 'PATCH', '/api/boards/1/statuses/1', { color }),
        400,
        'Color must be a hex value like #579bfc.',
      );
    }
    for (const [body, expected] of [
      [{ name: '' }, 'Name is required.'],
      [{ name: 42 }, 'Name must be a string.'],
      [{ name: 'N'.repeat(61) }, 'Name must be 60 characters or fewer.'],
      [{ name: 'baking' }, 'A column with that name already exists.'], // clashes with column 2
      [{ name: 'FEB WEEK 1' }, 'A column with that name already exists.'], // clashes with column 11
      [{ name: 'not started' }, 'A column with that name already exists.'], // clashes with column 12
    ]) {
      assertError(await call(baseUrl, 'PATCH', '/api/boards/1/statuses/1', body), 400, expected);
    }
    // Valid name + invalid colour is still rejected before anything is written.
    assertError(
      await call(baseUrl, 'PATCH', '/api/boards/1/groups/1', { name: 'New Name', color: 'nope' }),
      400,
      'Color must be a hex value like #579bfc.',
    );
    assert.deepEqual(await getState(baseUrl, 1), beforePatch);

    // ---- duplicate checks are per board: board 2 accepts board 1's group/column names ----
    const board2 = expectJson(await call(baseUrl, 'POST', '/api/boards/2/groups', { name: 'Feb Week 1' }), 201);
    assert.equal(board2.groups.at(-1).id, 9);
    assert.equal(board2.groups.at(-1).name, 'Feb Week 1');
    const board2b = expectJson(await call(baseUrl, 'POST', '/api/boards/2/statuses', { name: 'Baking' }), 201);
    assert.equal(board2b.statuses.at(-1).id, 13);
    assert.equal(board2b.statuses.at(-1).name, 'Baking');
    assert.deepEqual(await getState(baseUrl, 1), beforePatch); // board 1 untouched

    // Duplicate detection folds case for non-ASCII letters too (not just ASCII).
    const accented = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Équipe Créative' }),
      201,
    );
    assert.equal(accented.groups.at(-1).id, 10);
    assert.equal(accented.groups.at(-1).name, 'Équipe Créative');
    assertError(
      await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'équipe créative' }),
      400,
      'A phase with that name already exists.',
    );
    assertError(
      await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'ÉQUIPE CRÉATIVE' }),
      400,
      'A phase with that name already exists.',
    );
  });
});

test('PATCH groups/statuses renames/recolours, allows case-only renames and treats {} as a no-op', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);

    // {} (and only unknown fields) is a true no-op: identical payload, updatedAt not bumped.
    for (const pathname of ['/api/boards/1/groups/1', '/api/boards/1/statuses/2']) {
      assert.deepEqual(expectJson(await call(baseUrl, 'PATCH', pathname, {})), before);
      assert.deepEqual(expectJson(await call(baseUrl, 'PATCH', pathname, { position: 99, foo: 'bar' })), before);
    }

    // Rename only: colour/position untouched, board.updatedAt bumped, everything else intact.
    let payload = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1/groups/1', { name: '  Week One  ' }));
    assertBoardPayload(payload);
    assert.deepEqual(payload.groups, [
      { id: 1, name: 'Week One', color: '#579bfc', position: 0 },
      { id: 2, name: 'Feb Week 2', color: '#00c875', position: 1 },
    ]);
    assert.deepEqual(payload.statuses, before.statuses);
    assert.deepEqual(payload.items, before.items);
    assert.equal(payload.board.kanbanColumn, 'status');
    assert.equal(payload.board.divideBy, 'group');
    assert.equal(payload.board.divideEnabled, true);
    assert.equal(payload.board.name, before.board.name);
    assert.equal(payload.board.icon, before.board.icon);
    assert.equal(payload.board.createdAt, before.board.createdAt);
    assertIso(payload.board.updatedAt);
    assert.notEqual(payload.board.updatedAt, before.board.updatedAt);

    // Case-only rename of the same entry is allowed...
    payload = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1/groups/2', { name: 'FEB WEEK 2' }));
    assert.deepEqual(payload.groups[1], { id: 2, name: 'FEB WEEK 2', color: '#00c875', position: 1 });
    // ...but a case-insensitive clash with another entry is rejected without writes.
    assertError(
      await call(baseUrl, 'PATCH', '/api/boards/1/groups/2', { name: 'WEEK ONE' }),
      400,
      'A phase with that name already exists.',
    );
    assert.deepEqual(await getState(baseUrl, 1), payload);

    // Recolour only: name/position untouched, hex stored lowercase.
    payload = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1/groups/2', { color: '#E2445C' }));
    assert.deepEqual(payload.groups[1], { id: 2, name: 'FEB WEEK 2', color: '#e2445c', position: 1 });
    // Colours may be shared between entries; case-only rename + recolour together is fine.
    payload = expectJson(
      await call(baseUrl, 'PATCH', '/api/boards/1/groups/1', { name: 'WEEK ONE', color: '#E2445C' }),
    );
    assert.deepEqual(payload.groups[0], { id: 1, name: 'WEEK ONE', color: '#e2445c', position: 0 });
    assert.deepEqual(payload.groups[1], { id: 2, name: 'FEB WEEK 2', color: '#e2445c', position: 1 });
    assert.deepEqual(payload.items, before.items);

    // Columns: rename + recolour (trimmed, lowercased) work the same way.
    payload = expectJson(
      await call(baseUrl, 'PATCH', '/api/boards/1/statuses/2', { name: '  Baking  ', color: '#FDAB3D' }),
    );
    assert.deepEqual(payload.statuses[1], { id: 2, name: 'Baking', color: '#fdab3d', position: 1 });
    assertError(
      await call(baseUrl, 'PATCH', '/api/boards/1/statuses/2', { name: 'gathering ingredients' }),
      400,
      'A column with that name already exists.',
    );
    assert.deepEqual(await getState(baseUrl, 1), payload);

    // Duplicate checks are per kind: a column may take a phase's name and vice versa.
    payload = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1/statuses/1', { name: 'WEEK ONE' }));
    assert.deepEqual(payload.statuses[0], { id: 1, name: 'WEEK ONE', color: '#0086c0', position: 0 });
    payload = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1/groups/2', { name: 'baking' }));
    assert.deepEqual(payload.groups[1], { id: 2, name: 'baking', color: '#e2445c', position: 1 });

    // Board-level invariants held throughout.
    assert.equal(payload.board.kanbanColumn, 'status');
    assert.equal(payload.board.divideEnabled, true);
    assert.equal(payload.board.divideBy, 'group');
    assert.equal(payload.board.name, 'ABC February Catering');
    assert.equal(payload.board.icon, '🧁');
    assert.deepEqual(payload.items, before.items);
    assert.deepEqual(payload.meta, before.meta);
    assert.deepEqual(payload.people, before.people);
    assert.deepEqual(payload.currentUser, before.currentUser);
    assert.equal(payload.groups.length, 2);
    assert.equal(payload.statuses.length, 5);
  });
});

test('reordering groups/statuses accepts only exact permutations and bumps board.updatedAt', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);
    const groupOrderError = 'groupIds must list every phase exactly once.';
    const statusOrderError = 'statusIds must list every column exactly once.';

    // Invalid phase orders: missing key, wrong type/length, duplicates, unknown/other-board/non-number ids.
    for (const body of [
      {},
      { groupIds: null },
      { groupIds: '1,2' },
      { groupIds: 5 },
      { groupIds: { 0: 1, 1: 2 } },
      { ids: [2, 1] },
      { phaseIds: [2, 1] },
      { groupIds: [] },
      { groupIds: [1] },
      { groupIds: [2] },
      { groupIds: [1, 2, 3] },
      { groupIds: [1, 1] },
      { groupIds: [2, 2] },
      { groupIds: [2, 3] }, // 3 is a phase of board 2
      { groupIds: [0, 1] },
      { groupIds: [1, '2'] },
      { groupIds: [null, 2] },
      { groupIds: [1, 2.5] },
    ]) {
      assertError(await call(baseUrl, 'POST', '/api/boards/1/groups/order', body), 400, groupOrderError);
    }
    // Invalid column orders: board 1 has columns 1-5; 6 is board 2's first column.
    for (const body of [
      {},
      { statusIds: null },
      { statusIds: '1,2,3,4,5' },
      { statusIds: [1, 2, 3, 4] },
      { statusIds: [1, 2, 3, 4, 5, 6] },
      { statusIds: [1, 2, 3, 4, 4] },
      { statusIds: [1, 2, 3, 4, 6] },
      { statusIds: [1, 2, 3, 4, 0] },
      { statusIds: [1, 2, 3, 4, '5'] },
      { ids: [1, 2, 3, 4, 5] },
    ]) {
      assertError(await call(baseUrl, 'POST', '/api/boards/1/statuses/order', body), 400, statusOrderError);
    }
    // A bare array body is not a JSON object.
    assertError(
      await call(baseUrl, 'POST', '/api/boards/1/groups/order', [2, 1]),
      400,
      'Request body must be a JSON object.',
    );
    assertError(
      await call(baseUrl, 'POST', '/api/boards/1/statuses/order', [2, 1]),
      400,
      'Request body must be a JSON object.',
    );
    // None of the rejected requests changed anything, including updatedAt.
    assert.deepEqual(await getState(baseUrl, 1), before);

    // Valid phase order: positions become 0..n-1 in array order; items/settings untouched.
    let payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups/order', { groupIds: [2, 1] }));
    assertBoardPayload(payload);
    assert.deepEqual(payload.groups, [
      { id: 2, name: 'Feb Week 2', color: '#00c875', position: 0 },
      { id: 1, name: 'Feb Week 1', color: '#579bfc', position: 1 },
    ]);
    assert.deepEqual(payload.items, before.items);
    assert.deepEqual(payload.statuses, before.statuses);
    assert.equal(payload.board.kanbanColumn, 'status');
    assert.equal(payload.board.divideBy, 'group');
    assert.equal(payload.board.name, 'ABC February Catering');
    assert.equal(payload.board.icon, '🧁');
    assertIso(payload.board.updatedAt);
    assert.notEqual(payload.board.updatedAt, before.board.updatedAt);

    // Reorder back: payload follows position (and id on ties).
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups/order', { groupIds: [1, 2] }));
    assert.deepEqual(payload.groups.map((group) => [group.id, group.position]), [[1, 0], [2, 1]]);
    assert.deepEqual(payload.items, before.items);

    // Valid column order with the board on non-default settings (Kanban: priority, divide: status).
    payload = expectJson(
      await call(baseUrl, 'PATCH', '/api/boards/1', { kanbanColumn: 'priority', divideBy: 'status' }),
    );
    assert.equal(payload.board.kanbanColumn, 'priority');
    assert.equal(payload.board.divideBy, 'status');
    payload = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/statuses/order', { statusIds: [5, 3, 1, 4, 2] }),
    );
    assertBoardPayload(payload);
    assert.deepEqual(payload.statuses, [
      { id: 5, name: 'Stuck', color: '#e2445c', position: 0 },
      { id: 3, name: 'Packing', color: '#a25ddc', position: 1 },
      { id: 1, name: 'Gathering ingredients', color: '#0086c0', position: 2 },
      { id: 4, name: 'Delivered', color: '#00c875', position: 3 },
      { id: 2, name: 'Baking', color: '#fdab3d', position: 4 },
    ]);
    // Reorder touches only positions: item references, fields and order are unchanged.
    assert.deepEqual(payload.items, before.items);
    assert.deepEqual(payload.groups.map((group) => group.id), [1, 2]);
    assert.equal(payload.board.kanbanColumn, 'priority');
    assert.equal(payload.board.divideBy, 'status');
    assert.equal(payload.board.divideEnabled, true);
    assertIso(payload.board.updatedAt);
    assert.notEqual(payload.board.updatedAt, before.board.updatedAt); // still bumped (seed timestamp)

    // Board 2 is untouched by board 1's reorders.
    const board2 = await getState(baseUrl, 2);
    assert.deepEqual(board2.statuses.map((status) => status.id), [6, 7, 8, 9, 10]);
  });
});

test('deleting a phase moves its items to the first remaining phase and bumps only moved items', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);
    const seedBoardUpdatedAt = before.board.updatedAt;
    const seedItemUpdatedAt = before.items[0].updatedAt;

    // Deleting an empty phase touches no item at all.
    let payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Temp Phase' }), 201);
    assert.deepEqual(payload.groups.at(-1), { id: 5, name: 'Temp Phase', color: '#fdab3d', position: 2 });
    payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/groups/5')); // no body required
    assertBoardPayload(payload);
    assert.deepEqual(payload.groups, before.groups);
    assert.deepEqual(payload.items, before.items); // no item moved, so no item timestamp bumped
    assert.deepEqual(payload.statuses, before.statuses);
    assert.notEqual(payload.board.updatedAt, seedBoardUpdatedAt);

    // Deleting "Feb Week 2" (positions 6-10, items 7-11) moves them to the first remaining
    // phase, "Feb Week 1" (id 1). Payload is the full board state.
    payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/groups/2'));
    assertBoardPayload(payload);
    assert.deepEqual(payload.groups, [{ id: 1, name: 'Feb Week 1', color: '#579bfc', position: 0 }]);
    assert.deepEqual(payload.statuses, before.statuses);
    assert.deepEqual(payload.meta, before.meta);
    assert.equal(payload.board.name, before.board.name);
    assert.equal(payload.board.icon, before.board.icon);
    assert.equal(payload.board.kanbanColumn, 'status');
    assert.equal(payload.board.divideEnabled, true);
    assert.equal(payload.board.divideBy, 'group');
    assertIso(payload.board.updatedAt);
    assert.notEqual(payload.board.updatedAt, seedBoardUpdatedAt);

    // Items survive with their order, position, assignees and every other field.
    assert.equal(payload.items.length, 11);
    assert.deepEqual(payload.items.map((item) => item.id), before.items.map((item) => item.id));
    assert.deepEqual(payload.items.map((item) => item.position), before.items.map((item) => item.position));
    const movedIds = [7, 8, 9, 10, 11];
    for (const original of before.items) {
      const item = findItem(payload, original.id);
      assert.ok(item);
      assert.equal(item.groupId, 1, `item ${item.id} should now be in Feb Week 1`);
      // Everything except groupId/updatedAt is byte-identical to the seed payload.
      assert.deepEqual({ ...item, groupId: original.groupId, updatedAt: original.updatedAt }, original);
      assertIso(item.updatedAt);
      if (movedIds.includes(item.id)) {
        assert.notEqual(item.updatedAt, original.updatedAt, `moved item ${item.id} should bump updatedAt`);
        assert.notEqual(item.updatedAt, seedItemUpdatedAt);
      } else {
        assert.equal(item.updatedAt, original.updatedAt, `item ${item.id} was already in Feb Week 1`);
      }
    }
    assert.deepEqual(payload.items.slice(0, 6).map((item) => item.groupId), [1, 1, 1, 1, 1, 1]);
    // Board 2 is untouched.
    assert.equal((await getState(baseUrl, 2)).items.length, 8);

    // Deleting the only remaining phase is rejected and changes nothing (not even updatedAt).
    const beforeLast = await getState(baseUrl, 1);
    assertError(await call(baseUrl, 'DELETE', '/api/boards/1/groups/1'), 400, 'A board needs at least one phase.');
    assert.deepEqual(await getState(baseUrl, 1), beforeLast);
    assertError(await call(baseUrl, 'DELETE', '/api/boards/1/groups/2'), 404, 'Phase not found.');

    // Destination = first remaining by position, id tiebreak (not by id): delete the
    // first phase on a fresh board; its items move to the next phase.
    await withServer({}, async ({ baseUrl: freshUrl }) => {
      const freshBefore = await getState(freshUrl, 1);
      const deleted = expectJson(await call(freshUrl, 'DELETE', '/api/boards/1/groups/1'));
      assert.deepEqual(deleted.groups, [{ id: 2, name: 'Feb Week 2', color: '#00c875', position: 1 }]);
      assert.equal(deleted.items.length, 11);
      assert.deepEqual(deleted.items.map((item) => item.groupId), Array(11).fill(2));
      for (const item of deleted.items) {
        const original = findItem(freshBefore, item.id);
        assert.equal(item.position, original.position);
        assert.deepEqual(item.assigneeIds, original.assigneeIds);
        assert.deepEqual(item.assignees, original.assignees);
        if (item.id <= 6) assert.notEqual(item.updatedAt, original.updatedAt, `item ${item.id} moved`);
        else assert.equal(item.updatedAt, original.updatedAt, `item ${item.id} stayed`);
      }
      // Position gaps are kept: the survivor sits at position 1, so a new phase appends at 2
      // (id 5) and takes the first palette colour not used by the survivor (#579bfc).
      const added = expectJson(await call(freshUrl, 'POST', '/api/boards/1/groups', { name: 'Phase 3' }), 201);
      assert.deepEqual(added.groups.at(-1), { id: 5, name: 'Phase 3', color: '#579bfc', position: 2 });
      assert.equal(added.items.length, 11);
      assert.ok(added.items.every((item) => item.groupId === 2));
    });
  });
});

test('deleting a column moves its items to the first remaining column and keeps positions/assignees', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);
    const seedBoardUpdatedAt = before.board.updatedAt;
    const seedItemUpdatedAt = before.items[0].updatedAt;

    // Empty column: create then delete; no item is touched.
    let payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Blocked' }), 201);
    assert.deepEqual(payload.statuses.at(-1), { id: 11, name: 'Blocked', color: '#579bfc', position: 5 });
    payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/statuses/11'));
    assert.deepEqual(payload.statuses, before.statuses);
    assert.deepEqual(payload.items, before.items);
    assert.notEqual(payload.board.updatedAt, seedBoardUpdatedAt);

    // Deleting "Baking" (id 2, items 2, 3, 8, 9) moves them to the first remaining
    // column, "Gathering ingredients" (id 1, position 0). Remaining positions keep their gaps.
    payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/statuses/2'));
    assertBoardPayload(payload);
    assert.deepEqual(payload.statuses, [
      { id: 1, name: 'Gathering ingredients', color: '#0086c0', position: 0 },
      { id: 3, name: 'Packing', color: '#a25ddc', position: 2 },
      { id: 4, name: 'Delivered', color: '#00c875', position: 3 },
      { id: 5, name: 'Stuck', color: '#e2445c', position: 4 },
    ]);
    assert.equal(payload.items.length, 11);
    assert.deepEqual(payload.items.map((item) => item.id), before.items.map((item) => item.id));
    assert.deepEqual(payload.items.map((item) => item.position), before.items.map((item) => item.position));
    assert.deepEqual(payload.meta, before.meta);

    const movedIds = [2, 3, 8, 9];
    for (const original of before.items) {
      const item = findItem(payload, original.id);
      assert.ok(item);
      // Only statusId/updatedAt may differ; order, position, assignees, everything else stays.
      assert.deepEqual({ ...item, statusId: original.statusId, updatedAt: original.updatedAt }, original);
      if (movedIds.includes(item.id)) {
        assert.equal(item.statusId, 1, `item ${item.id} should now be in Gathering ingredients`);
        assert.notEqual(item.updatedAt, original.updatedAt);
        assert.notEqual(item.updatedAt, seedItemUpdatedAt);
      } else {
        assert.equal(item.updatedAt, original.updatedAt, `item ${item.id} should be untouched`);
      }
    }
    // Dashboard-relevant grouping changes implicitly: column 1 now holds 6 items (1,2,3,7,8,9).
    assert.deepEqual(payload.items.filter((item) => item.statusId === 1).map((item) => item.id), [1, 2, 3, 7, 8, 9]);
    assert.equal(payload.board.kanbanColumn, 'status');
    assert.equal(payload.board.divideBy, 'group');
    assert.equal(payload.board.divideEnabled, true);
    assert.notEqual(payload.board.updatedAt, seedBoardUpdatedAt);

    // The deleted column can no longer be referenced by item create or item PATCH.
    assertError(
      await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'Orphan attempt', statusId: 2 }),
      400,
      'Status does not belong to this board.',
    );
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { statusId: 2 }),
      400,
      'Status does not belong to this board.',
    );

    // First remaining by position: deleting "Gathering ingredients" (id 1, 6 items) moves
    // them to "Packing" (id 3, position 2), which is the lowest remaining position.
    const beforeFirstDelete = expectJson(await call(baseUrl, 'GET', '/api/boards/1'));
    payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/statuses/1'));
    assert.deepEqual(payload.statuses.map((status) => status.id), [3, 4, 5]);
    assert.deepEqual(payload.statuses.map((status) => status.position), [2, 3, 4]);
    assert.deepEqual(payload.items.filter((item) => item.statusId === 3).map((item) => item.id), [1, 2, 3, 4, 7, 8, 9, 10, 11]);
    for (const item of payload.items.filter((entry) => entry.statusId === 3)) {
      const original = findItem(beforeFirstDelete, item.id);
      if ([1, 2, 3, 7, 8, 9].includes(item.id)) assert.notEqual(item.updatedAt, original.updatedAt);
      else assert.equal(item.updatedAt, original.updatedAt);
    }
    assert.equal(payload.items.length, 11);

    // A new column appends after the current max (position 4 -> 5), gets the first unused
    // palette colour for columns (#579bfc) and the next id (12: 11 was used and deleted).
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'After deletes' }), 201);
    assert.deepEqual(payload.statuses.at(-1), { id: 12, name: 'After deletes', color: '#579bfc', position: 5 });
    assert.deepEqual(payload.statuses.map((status) => status.id), [3, 4, 5, 12]);

    // Board 2 is untouched.
    const board2 = await getState(baseUrl, 2);
    assert.deepEqual(board2.statuses.map((status) => status.id), [6, 7, 8, 9, 10]);
    assert.equal(board2.items.length, 8);
  });
});

test('the last phase and the last column cannot be deleted, and items end up in the survivors', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);

    // Delete columns 5, 4, 3 and 2 in turn: every item is reassigned each time and never lost.
    for (const statusId of [5, 4, 3, 2]) {
      const payload = expectJson(await call(baseUrl, 'DELETE', `/api/boards/1/statuses/${statusId}`));
      assert.equal(payload.items.length, 11);
      assert.deepEqual(payload.items.map((item) => item.id), before.items.map((item) => item.id));
      assert.ok(payload.items.every((item) => payload.statuses.some((status) => status.id === item.statusId)));
      for (const item of payload.items) {
        const original = findItem(before, item.id);
        assert.equal(item.position, original.position);
        assert.deepEqual(item.assigneeIds, original.assigneeIds);
        assert.deepEqual(item.assignees, original.assignees);
      }
    }
    const onlyStatus = await getState(baseUrl, 1);
    assert.deepEqual(onlyStatus.statuses, [
      { id: 1, name: 'Gathering ingredients', color: '#0086c0', position: 0 },
    ]);
    assert.ok(onlyStatus.items.every((item) => item.statusId === 1));

    // Last column: 400 and the state (including board.updatedAt) is unchanged.
    assertError(await call(baseUrl, 'DELETE', '/api/boards/1/statuses/1'), 400, 'A board needs at least one column.');
    assert.deepEqual(await getState(baseUrl, 1), onlyStatus);

    // Delete phase 2: every item ends up in the surviving phase 1.
    let payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/groups/2'));
    assert.deepEqual(payload.groups, [{ id: 1, name: 'Feb Week 1', color: '#579bfc', position: 0 }]);
    assert.ok(payload.items.every((item) => item.groupId === 1));
    assert.ok(payload.items.every((item) => item.statusId === 1));
    const onlyPhase = await getState(baseUrl, 1);
    assertError(await call(baseUrl, 'DELETE', '/api/boards/1/groups/1'), 400, 'A board needs at least one phase.');
    assert.deepEqual(await getState(baseUrl, 1), onlyPhase);

    // Defaults still work on the one-entry board: new items go to the surviving column/phase.
    const created = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/items', { title: 'Last item standing' }),
      201,
    ).item;
    assert.equal(created.statusId, 1);
    assert.equal(created.groupId, 1);
    assert.equal(created.position, 11);

    // Deleting a column never cascades items (11 seeded + 1 created = 12 now).
    assertError(await call(baseUrl, 'DELETE', '/api/boards/1/statuses/1'), 400, 'A board needs at least one column.');
    assert.equal((await getState(baseUrl, 1)).items.length, 12);
  });
});

test('structure mutations never change board settings, names or other boards, and reset restores the template', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const initial = {
      board1: await getState(baseUrl, 1),
      board2: await getState(baseUrl, 2),
      boards: expectJson(await call(baseUrl, 'GET', '/api/boards')),
    };
    const settings = {
      kanbanColumn: 'priority',
      divideBy: 'status',
      divideEnabled: true,
      name: 'ABC February Catering',
      icon: '🧁',
    };
    const assertSettings = (state) => {
      for (const [key, value] of Object.entries(settings)) {
        assert.equal(state.board[key], value, `board.${key} must survive structure mutations`);
      }
    };

    // Move board 1 to non-default settings; structure edits must leave them alone.
    let payload = expectJson(
      await call(baseUrl, 'PATCH', '/api/boards/1', { kanbanColumn: 'priority', divideBy: 'status' }),
    );
    assertSettings(payload);

    // Create phase (id 5) + column (id 11) on board 1.
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Phase 3' }), 201);
    assertSettings(payload);
    assert.equal(payload.groups.at(-1).id, 5);
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Blocked' }), 201);
    assertSettings(payload);
    assert.equal(payload.statuses.at(-1).id, 11);

    // Rename/recolour phase 1 and recolour column 2.
    payload = expectJson(
      await call(baseUrl, 'PATCH', '/api/boards/1/groups/1', { name: 'Week One', color: '#e2445c' }),
    );
    assertSettings(payload);
    payload = expectJson(await call(baseUrl, 'PATCH', '/api/boards/1/statuses/2', { color: '#a25ddc' }));
    assertSettings(payload);

    // Reorder phases [2, 1, 5] and columns [11, 1, 2, 3, 4, 5].
    payload = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups/order', { groupIds: [2, 1, 5] }));
    assertSettings(payload);
    assert.deepEqual(payload.groups.map((group) => [group.id, group.position]), [[2, 0], [1, 1], [5, 2]]);
    payload = expectJson(
      await call(baseUrl, 'POST', '/api/boards/1/statuses/order', { statusIds: [11, 1, 2, 3, 4, 5] }),
    );
    assertSettings(payload);
    assert.deepEqual(
      payload.statuses.map((status) => [status.id, status.position]),
      [[11, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5]],
    );

    // Delete the empty phase 5; then delete column 2. Its items (Baking: 2, 3, 8, 9) move to
    // the FIRST remaining column by the NEW order, which is the freshly added "Blocked" (id 11).
    payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/groups/5'));
    assertSettings(payload);
    assert.deepEqual(payload.groups.map((group) => [group.id, group.position]), [[2, 0], [1, 1]]);
    payload = expectJson(await call(baseUrl, 'DELETE', '/api/boards/1/statuses/2'));
    assertSettings(payload);
    assert.deepEqual(
      payload.statuses.map((status) => [status.id, status.position]),
      [[11, 0], [1, 1], [3, 3], [4, 4], [5, 5]],
    );
    assert.deepEqual(payload.items.filter((item) => item.statusId === 11).map((item) => item.id), [2, 3, 8, 9]);
    assert.deepEqual(payload.items.map((item) => item.id), initial.board1.items.map((item) => item.id));
    for (const item of payload.items) {
      const original = findItem(initial.board1, item.id);
      assert.equal(item.position, original.position);
      assert.deepEqual(item.assigneeIds, original.assigneeIds);
      assert.deepEqual(item.assignees, original.assignees);
      if ([2, 3, 8, 9].includes(item.id)) assert.notEqual(item.updatedAt, original.updatedAt);
      else assert.equal(item.updatedAt, original.updatedAt);
    }

    // Board 2: add a phase, rename a column, delete "Sprint 2" (items 17-19 -> "Sprint 1").
    const board2Before = await getState(baseUrl, 2);
    let board2 = expectJson(await call(baseUrl, 'POST', '/api/boards/2/groups', { name: 'Sprint 3' }), 201);
    assert.deepEqual(board2.groups.at(-1), { id: 6, name: 'Sprint 3', color: '#00c875', position: 2 });
    board2 = expectJson(await call(baseUrl, 'PATCH', '/api/boards/2/statuses/6', { name: 'Todo' }));
    assert.equal(board2.statuses[0].name, 'Todo');
    assert.equal(board2.board.kanbanColumn, 'status');
    assert.equal(board2.board.divideBy, 'group');
    board2 = expectJson(await call(baseUrl, 'DELETE', '/api/boards/2/groups/4'));
    assert.deepEqual(board2.groups.map((group) => group.id), [3, 6]);
    assert.equal(board2.items.length, 8);
    for (const item of board2.items) {
      const original = findItem(board2Before, item.id);
      assert.equal(item.groupId, 3);
      assert.equal(item.position, original.position);
      if ([17, 18, 19].includes(item.id)) assert.notEqual(item.updatedAt, original.updatedAt);
      else assert.equal(item.updatedAt, original.updatedAt);
    }
    // Board 1 was not touched by board 2's mutations.
    assert.deepEqual(await getState(baseUrl, 1), payload);

    // Reset wipes every structure change, restores the exact seed payloads and restarts ids.
    assert.deepEqual(expectJson(await call(baseUrl, 'POST', '/api/reset')), { ok: true });
    assert.deepEqual(await getState(baseUrl, 1), initial.board1);
    assert.deepEqual(await getState(baseUrl, 2), initial.board2);
    assert.deepEqual(expectJson(await call(baseUrl, 'GET', '/api/boards')), initial.boards);

    // Sequences were reset too: the next phase is id 5 and the next column is id 11 again,
    // with the seed's first-unused default colours (groups: #fdab3d, columns: #579bfc).
    let afterReset = expectJson(await call(baseUrl, 'POST', '/api/boards/1/groups', { name: 'Fresh phase' }), 201);
    assert.deepEqual(afterReset.groups.at(-1), { id: 5, name: 'Fresh phase', color: '#fdab3d', position: 2 });
    afterReset = expectJson(await call(baseUrl, 'POST', '/api/boards/1/statuses', { name: 'Fresh column' }), 201);
    assert.deepEqual(afterReset.statuses.at(-1), { id: 11, name: 'Fresh column', color: '#579bfc', position: 5 });
  });
});

// ---------------------------------------------------------------------------
// v1.4 — Reorder cards: relative placement (beforeId / afterId) on PATCH item
// ---------------------------------------------------------------------------

const PLACEMENT_BOTH_ERROR = 'Specify either beforeId or afterId, not both.';
const PLACEMENT_WITH_POSITION_ERROR = 'Position cannot be combined with beforeId or afterId.';
const PLACEMENT_TARGET_ERROR = 'Placement target must be another item on the same board.';

const itemOrder = (state) => state.items.map((item) => item.id);

/**
 * Assert the side effects of a relative placement:
 * - board, groups, statuses, priorities, people, currentUser and meta are unchanged
 *   (in particular board.updatedAt is NOT bumped);
 * - every item is renumbered 0..N-1 in payload order;
 * - every item except the patched one keeps all fields AND updatedAt (only position moves);
 * - the patched item's updatedAt is bumped (its other fields are asserted per test).
 */
function assertRelativePlacement(beforeState, afterState, patchedId) {
  assert.equal(afterState.items.length, beforeState.items.length);
  assert.deepEqual(afterState.board, beforeState.board);
  assert.deepEqual(afterState.groups, beforeState.groups);
  assert.deepEqual(afterState.statuses, beforeState.statuses);
  assert.deepEqual(afterState.priorities, beforeState.priorities);
  assert.deepEqual(afterState.people, beforeState.people);
  assert.deepEqual(afterState.currentUser, beforeState.currentUser);
  assert.deepEqual(afterState.meta, beforeState.meta);
  assert.deepEqual(
    afterState.items.map((item) => item.position),
    afterState.items.map((_, index) => index),
    'every item of the board must be renumbered 0..N-1 in payload order',
  );
  assert.deepEqual(
    afterState.items.map((item) => item.id).slice().sort((a, b) => a - b),
    beforeState.items.map((item) => item.id).slice().sort((a, b) => a - b),
  );
  for (const beforeItem of beforeState.items) {
    const afterItem = afterState.items.find((item) => item.id === beforeItem.id);
    assert.ok(afterItem, `item ${beforeItem.id} must survive the relative placement`);
    assertIso(afterItem.updatedAt);
    if (beforeItem.id === patchedId) {
      assert.notEqual(
        afterItem.updatedAt,
        beforeItem.updatedAt,
        `patched item ${patchedId} updatedAt must bump`,
      );
      assert.equal(afterItem.createdAt, beforeItem.createdAt);
    } else {
      const beforeRest = { ...beforeItem };
      delete beforeRest.position;
      const afterRest = { ...afterItem };
      delete afterRest.position;
      assert.deepEqual(afterRest, beforeRest, `item ${beforeItem.id} must keep all fields and updatedAt`);
    }
  }
}

test('PATCH item with beforeId/afterId reorders the board, renumbers positions 0..N-1 and bumps only the moved item', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const initial = await getState(baseUrl, 1);
    const board2Before = await getState(baseUrl, 2);

    // ---- afterId (middle): Apple Cider Doughnuts (id 3, pos 2) right AFTER Cinnamon-Maple (id 1) ----
    let prev = initial;
    let res = expectJson(await call(baseUrl, 'PATCH', '/api/items/3', { afterId: 1 }));
    assert.deepEqual(Object.keys(res), ['item']);
    assert.equal(res.item.id, 3);
    assert.equal(res.item.position, 1);
    assert.equal(res.item.statusId, 2);
    assert.equal(res.item.groupId, 1);
    assert.equal(res.item.priority, 'Medium');
    assert.deepEqual(res.item.assigneeIds, [2, 5]);
    assert.equal(res.item.createdAt, findItem(prev, 3).createdAt);
    let state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [1, 3, 2, 4, 5, 6, 7, 8, 9, 10, 11]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[1, 0], [3, 1], [2, 2], [4, 3], [5, 4], [6, 5], [7, 6], [8, 7], [9, 8], [10, 9], [11, 10]],
    );
    assertRelativePlacement(prev, state, 3);
    assert.deepEqual(res.item, findItem(state, 3)); // response is the persisted item
    // Same-lane move without field changes: only position and updatedAt differ.
    assert.deepEqual(
      { ...findItem(state, 3), position: findItem(prev, 3).position, updatedAt: findItem(prev, 3).updatedAt },
      findItem(prev, 3),
    );
    assert.deepEqual(await getState(baseUrl, 2), board2Before); // other board untouched

    // ---- beforeId (first): Rosemary Focaccia (id 11, currently last) immediately BEFORE Cinnamon-Maple (id 1) ----
    prev = state;
    res = expectJson(await call(baseUrl, 'PATCH', '/api/items/11', { beforeId: 1 }));
    assert.equal(res.item.position, 0);
    state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [11, 1, 3, 2, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[11, 0], [1, 1], [3, 2], [2, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9], [10, 10]],
    );
    assertRelativePlacement(prev, state, 11);
    assert.deepEqual(res.item, findItem(state, 11));
    // Item 3 (moved in the previous step) keeps its step-1 timestamp and fields.
    assert.equal(findItem(state, 3).updatedAt, findItem(prev, 3).updatedAt);

    // ---- afterId (last): Cinnamon-Maple (id 1) immediately AFTER Seeded Rye Loaf (id 10) ----
    prev = state;
    res = expectJson(await call(baseUrl, 'PATCH', '/api/items/1', { afterId: 10 }));
    assert.equal(res.item.position, 10);
    state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [11, 3, 2, 4, 5, 6, 7, 8, 9, 10, 1]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[11, 0], [3, 1], [2, 2], [4, 3], [5, 4], [6, 5], [7, 6], [8, 7], [9, 8], [10, 9], [1, 10]],
    );
    assertRelativePlacement(prev, state, 1);
    assert.deepEqual(res.item, findItem(state, 1));
    // Board settings/name/icon/updatedAt and the other board never change.
    assert.deepEqual(state.board, initial.board);
    assert.deepEqual(await getState(baseUrl, 2), board2Before);
    const { boards } = expectJson(await call(baseUrl, 'GET', '/api/boards'));
    assert.deepEqual(boards.map((board) => [board.id, board.itemCount]), [[1, 11], [2, 8]]);
    assert.equal(boards[0].updatedAt, initial.board.updatedAt);
    assert.equal(boards[1].updatedAt, board2Before.board.updatedAt);
  });
});

test('relative placement combined with grouping, field and assignee changes inserts next to the target instead of appending', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const initial = await getState(baseUrl, 1);
    const board2Before = await getState(baseUrl, 2);

    // Move Cinnamon-Maple (id 1) from Feb Week 1 / Gathering ingredients into Feb Week 2 / Baking,
    // right AFTER Sourdough English Muffins (id 8, position 7), changing several fields at once.
    // It must land at position 7 (next to the target), NOT be appended at 11.
    let prev = initial;
    let res = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/1', {
        title: '  Cinnamon Buns (moved)  ',
        statusId: 2,
        groupId: 2,
        priority: 'Low',
        assigneeIds: [2, 3],
        description: 'Moved into the Baking lane',
        afterId: 8,
      }),
    );
    const moved = res.item;
    assert.equal(moved.id, 1);
    assert.equal(moved.title, 'Cinnamon Buns (moved)');
    assert.equal(moved.quantity, '2 dozen'); // untouched
    assert.equal(moved.dueDate, '2027-02-03'); // untouched
    assert.equal(moved.statusId, 2);
    assert.equal(moved.groupId, 2);
    assert.equal(moved.priority, 'Low');
    assert.equal(moved.description, 'Moved into the Baking lane');
    assert.deepEqual(moved.assigneeIds, [2, 3]);
    assert.deepEqual(moved.assignees.map((person) => person.name), ['Miles Whitaker', 'Grace Holloway']);
    assert.equal(moved.position, 7);
    let state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [2, 3, 4, 5, 6, 7, 8, 1, 9, 10, 11]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[2, 0], [3, 1], [4, 2], [5, 3], [6, 4], [7, 5], [8, 6], [1, 7], [9, 8], [10, 9], [11, 10]],
    );
    assertRelativePlacement(prev, state, 1);
    assert.deepEqual(moved, findItem(state, 1));
    // Target item (id 8) only got a new position: updatedAt and grouping are untouched.
    assert.equal(findItem(state, 8).updatedAt, findItem(prev, 8).updatedAt);
    assert.equal(findItem(state, 8).statusId, 2);
    assert.equal(findItem(state, 8).groupId, 2);
    // The moved item sits next to its target inside the target lane (Feb Week 2 / Baking):
    // id 8, then the inserted id 1, then id 9 — the appended position 11 was NOT used.
    assert.deepEqual(
      state.items.filter((item) => item.statusId === 2 && item.groupId === 2).map((item) => item.id),
      [8, 1, 9],
    );
    assert.deepEqual(await getState(baseUrl, 2), board2Before);

    // ---- beforeId across lanes WITHOUT changing grouping: Rosemary Focaccia (id 11, Feb Week 2 /
    // Packing) is placed immediately before Pistachio-Orange Danishes (id 4, Feb Week 1 / Packing). ----
    prev = state;
    res = expectJson(await call(baseUrl, 'PATCH', '/api/items/11', { beforeId: 4 }));
    assert.equal(res.item.position, 2);
    assert.equal(res.item.statusId, 3); // grouping untouched
    assert.equal(res.item.groupId, 2);
    assert.deepEqual(res.item.assigneeIds, [1]);
    state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [2, 3, 11, 4, 5, 6, 7, 8, 1, 9, 10]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[2, 0], [3, 1], [11, 2], [4, 3], [5, 4], [6, 5], [7, 6], [8, 7], [1, 8], [9, 9], [10, 10]],
    );
    assertRelativePlacement(prev, state, 11);
    assert.deepEqual(res.item, findItem(state, 11));

    // ---- beforeId + grouping change: Cheddar-Chive Scones (id 5, Feb Week 1 / Delivered) moves to
    // Feb Week 2 / Gathering ingredients immediately BEFORE Sourdough Country Loaves (id 7). ----
    prev = state;
    res = expectJson(
      await call(baseUrl, 'PATCH', '/api/items/5', {
        groupId: 2,
        statusId: 1,
        priority: 'High',
        beforeId: 7,
      }),
    );
    assert.equal(res.item.position, 5);
    assert.equal(res.item.groupId, 2);
    assert.equal(res.item.statusId, 1);
    assert.equal(res.item.priority, 'High');
    assert.deepEqual(res.item.assigneeIds, [3, 4]); // untouched
    state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [2, 3, 11, 4, 6, 5, 7, 8, 1, 9, 10]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[2, 0], [3, 1], [11, 2], [4, 3], [6, 4], [5, 5], [7, 6], [8, 7], [1, 8], [9, 9], [10, 10]],
    );
    assertRelativePlacement(prev, state, 5);
    assert.deepEqual(res.item, findItem(state, 5));
    // In the target lane (Feb Week 2 / Gathering ingredients) it lands before id 7: order [5, 7].
    assert.deepEqual(
      state.items.filter((item) => item.groupId === 2 && item.statusId === 1).map((item) => item.id),
      [5, 7],
    );
    // Board settings/name/icon/updatedAt stay untouched by all three placements.
    assert.deepEqual(state.board, initial.board);
    assert.deepEqual(await getState(baseUrl, 2), board2Before);
  });
});

test('relative placement uses the position/id order as tiebreak and canonicalizes fractional positions', async () => {
  // ---- id tiebreak: items 1 and 6 share position 5; the lower id comes first ----
  await withServer({}, async ({ baseUrl }) => {
    const initial = await getState(baseUrl, 1);

    // Explicit position (existing semantics): item 1 takes position 5, tying with item 6 (id 6).
    // Positions are not renumbered and only item 1's updatedAt changes.
    let res = expectJson(await call(baseUrl, 'PATCH', '/api/items/1', { position: 5 }));
    assert.equal(res.item.position, 5);
    let state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [2, 3, 4, 5, 1, 6, 7, 8, 9, 10, 11]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[2, 1], [3, 2], [4, 3], [5, 4], [1, 5], [6, 5], [7, 6], [8, 7], [9, 8], [10, 9], [11, 10]],
    );
    for (const original of initial.items) {
      const current = findItem(state, original.id);
      if (original.id === 1) continue;
      assert.deepEqual(current, original);
    }
    assert.notEqual(findItem(state, 1).updatedAt, findItem(initial, 1).updatedAt);

    // Place Blueberry Streusel Muffins (id 9) immediately BEFORE Mini Quiches (id 6). The board
    // order is built by position then id, so item 1 (position 5, id 1) precedes item 6
    // (position 5, id 6): item 9 lands between them and everything is renumbered 0..N-1.
    const prev = state;
    res = expectJson(await call(baseUrl, 'PATCH', '/api/items/9', { beforeId: 6 }));
    assert.equal(res.item.position, 5);
    state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [2, 3, 4, 5, 1, 9, 6, 7, 8, 10, 11]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[2, 0], [3, 1], [4, 2], [5, 3], [1, 4], [9, 5], [6, 6], [7, 7], [8, 8], [10, 9], [11, 10]],
    );
    assertRelativePlacement(prev, state, 9);
    assert.deepEqual(res.item, findItem(state, 9));
    // The id tiebreak (1 before 6) is what puts item 1 before the inserted item 9.
    assert.ok(findItem(state, 1).position < findItem(state, 9).position);
    assert.ok(findItem(state, 9).position < findItem(state, 6).position);
  });

  // ---- fractional positions (and gaps) are canonicalized to integers 0..N-1 ----
  await withServer({}, async ({ baseUrl }) => {
    expectJson(await call(baseUrl, 'PATCH', '/api/items/2', { position: 0.25 }));
    expectJson(await call(baseUrl, 'PATCH', '/api/items/9', { position: 3.5 }));
    const before = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(before), [1, 2, 3, 4, 9, 5, 6, 7, 8, 10, 11]);
    assert.deepEqual(before.items.map((item) => item.position), [0, 0.25, 2, 3, 3.5, 4, 5, 6, 7, 9, 10]);

    // Place Seeded Rye Loaf (id 10) immediately AFTER Apple Cider Doughnuts (id 2, position 0.25).
    const res = expectJson(await call(baseUrl, 'PATCH', '/api/items/10', { afterId: 2 }));
    assert.equal(res.item.position, 2);
    const after = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(after), [1, 2, 10, 3, 4, 9, 5, 6, 7, 8, 11]);
    assert.deepEqual(
      after.items.map((item) => [item.id, item.position]),
      [[1, 0], [2, 1], [10, 2], [3, 3], [4, 4], [9, 5], [5, 6], [6, 7], [7, 8], [8, 9], [11, 10]],
    );
    assertRelativePlacement(before, after, 10);
    assert.deepEqual(res.item, findItem(after, 10));
    assert.ok(after.items.every((item) => Number.isInteger(item.position)));
  });
});

test('PATCH item placement validation rejects conflicting options and bad targets with exact 400s and no state change', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const before = await getState(baseUrl, 1);
    const board2Before = await getState(baseUrl, 2);

    // ---- both beforeId and afterId (mutual exclusivity wins, even with position) ----
    for (const body of [
      { beforeId: 2, afterId: 3 },
      { beforeId: 2, afterId: 2 },
      { beforeId: 2, afterId: null },
      { beforeId: '2', afterId: '3' },
      { beforeId: 2, afterId: 3, title: 'Valid title' },
      { beforeId: 2, afterId: 3, position: 4 },
      { beforeId: 2, afterId: 3, position: 'bad' },
    ]) {
      assertError(await call(baseUrl, 'PATCH', '/api/items/1', body), 400, PLACEMENT_BOTH_ERROR);
    }

    // ---- position combined with beforeId or afterId ----
    for (const body of [
      { position: 3, beforeId: 2 },
      { position: 3, afterId: 2 },
      { position: 0, beforeId: 2 },
      { position: 1.5, afterId: 2 },
      { position: null, afterId: 2 },
      { position: 'bad', beforeId: 2 }, // the combination is checked before the position value
      { position: 3, beforeId: 2, title: 'Valid title' },
      { position: 3, beforeId: 999 }, // ...and before the target
    ]) {
      assertError(await call(baseUrl, 'PATCH', '/api/items/1', body), 400, PLACEMENT_WITH_POSITION_ERROR);
    }

    // ---- bad placement targets: self, unknown, other board, non-number, null, zero, negatives, floats ----
    // Board 1 items are 1-11 (1 is the patched item itself); 12 and 19 belong to board 2.
    for (const value of [1, 999, 12, 19, '2', 'abc', '', null, true, false, ['2'], { id: 2 }, 0, -1, 2.5, 1.5, 999999]) {
      assertError(await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: value }), 400, PLACEMENT_TARGET_ERROR);
      assertError(await call(baseUrl, 'PATCH', '/api/items/1', { afterId: value }), 400, PLACEMENT_TARGET_ERROR);
    }
    // A board-2 item referencing board-1 items (12 is the patched item itself) is rejected too.
    assertError(await call(baseUrl, 'PATCH', '/api/items/12', { beforeId: 1 }), 400, PLACEMENT_TARGET_ERROR);
    assertError(await call(baseUrl, 'PATCH', '/api/items/12', { afterId: 11 }), 400, PLACEMENT_TARGET_ERROR);
    assertError(await call(baseUrl, 'PATCH', '/api/items/12', { beforeId: 12 }), 400, PLACEMENT_TARGET_ERROR);

    // ---- other-field validation keeps its existing messages even with a valid placement ----
    assertError(await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: 2, title: '' }), 400, 'Title is required.');
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: 2, title: 'T'.repeat(141) }),
      400,
      'Title must be 140 characters or fewer.',
    );
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: 2, statusId: 6 }),
      400,
      'Status does not belong to this board.',
    );
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { afterId: 2, groupId: 3 }),
      400,
      'Group does not belong to this board.',
    );
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: 2, priority: 'Urgent' }),
      400,
      'Priority must be one of: High, Medium, Low.',
    );
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: 2, dueDate: '2027-02-30' }),
      400,
      'Due date must be a valid date in YYYY-MM-DD format.',
    );
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { afterId: 2, assigneeIds: [999] }),
      400,
      'Assignee 999 does not exist.',
    );
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: 2, quantity: 'Q'.repeat(61) }),
      400,
      'Quantity must be 60 characters or fewer.',
    );
    // Other fields are validated before the placement options.
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', { beforeId: 2, position: 3, title: '' }),
      400,
      'Title is required.',
    );

    // Item lookup still comes first: unknown item -> 404, not a placement error.
    assertError(await call(baseUrl, 'PATCH', '/api/items/999', { beforeId: 2 }), 404, 'Item not found.');
    assertError(await call(baseUrl, 'PATCH', '/api/items/abc', { afterId: 2 }), 404, 'Item not found.');
    // Non-object JSON body still fails the body check.
    assertError(
      await call(baseUrl, 'PATCH', '/api/items/1', [{ beforeId: 2 }]),
      400,
      'Request body must be a JSON object.',
    );

    // ---- nothing changed: positions, fields and updatedAt of every item on both boards ----
    assert.deepEqual(await getState(baseUrl, 1), before);
    assert.deepEqual(await getState(baseUrl, 2), board2Before);
    assert.equal(before.items.map((item) => item.position).join(','), '0,1,2,3,4,5,6,7,8,9,10');
  });
});

test('relative placement is board-scoped, renumbers only that board and leaves the other board untouched', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const board1Before = await getState(baseUrl, 1);
    const board2Initial = await getState(baseUrl, 2);

    // Board 2: move the last item (id 19, position 7) immediately BEFORE the first (id 12, position 0).
    let prev = board2Initial;
    let res = expectJson(await call(baseUrl, 'PATCH', '/api/items/19', { beforeId: 12 }));
    assert.equal(res.item.id, 19);
    assert.equal(res.item.position, 0);
    let board2 = await getState(baseUrl, 2);
    assert.deepEqual(itemOrder(board2), [19, 12, 13, 14, 15, 16, 17, 18]);
    assert.deepEqual(
      board2.items.map((item) => [item.id, item.position]),
      [[19, 0], [12, 1], [13, 2], [14, 3], [15, 4], [16, 5], [17, 6], [18, 7]],
    );
    assertRelativePlacement(prev, board2, 19);

    // Board 2 again: move item 12 immediately AFTER the last item (id 18).
    prev = board2;
    res = expectJson(await call(baseUrl, 'PATCH', '/api/items/12', { afterId: 18 }));
    assert.equal(res.item.position, 7);
    board2 = await getState(baseUrl, 2);
    assert.deepEqual(itemOrder(board2), [19, 13, 14, 15, 16, 17, 18, 12]);
    assert.deepEqual(
      board2.items.map((item) => [item.id, item.position]),
      [[19, 0], [13, 1], [14, 2], [15, 3], [16, 4], [17, 5], [18, 6], [12, 7]],
    );
    assertRelativePlacement(prev, board2, 12);
    assert.equal(board2.board.updatedAt, board2Initial.board.updatedAt);

    // Board 1 never moved: identical positions, fields and timestamps.
    assert.deepEqual(await getState(baseUrl, 1), board1Before);

    // Cross-board targets are rejected in both directions and change nothing.
    assertError(await call(baseUrl, 'PATCH', '/api/items/12', { beforeId: 1 }), 400, PLACEMENT_TARGET_ERROR);
    assertError(await call(baseUrl, 'PATCH', '/api/items/1', { afterId: 19 }), 400, PLACEMENT_TARGET_ERROR);
    assert.deepEqual(await getState(baseUrl, 1), board1Before);
    assert.deepEqual(await getState(baseUrl, 2), board2);

    // A relative placement on board 1 renumbers board 1's items only.
    const beforeBoard1Move = await getState(baseUrl, 1);
    res = expectJson(await call(baseUrl, 'PATCH', '/api/items/2', { beforeId: 1 }));
    assert.equal(res.item.position, 0);
    const board1After = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(board1After), [2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    assertRelativePlacement(beforeBoard1Move, board1After, 2);
    assert.deepEqual(await getState(baseUrl, 2), board2);
  });
});

test('append on lane change and explicit position semantics are unchanged by relative placement', async () => {
  await withServer({}, async ({ baseUrl }) => {
    const initial = await getState(baseUrl, 1);

    // Lane change without placement still appends at max + 1 and does not renumber.
    let res = expectJson(await call(baseUrl, 'PATCH', '/api/items/1', { statusId: 2 }));
    assert.equal(res.item.position, 11);
    assert.equal(res.item.statusId, 2);
    let state = await getState(baseUrl, 1);
    assert.deepEqual(itemOrder(state), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1]);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[2, 1], [3, 2], [4, 3], [5, 4], [6, 5], [7, 6], [8, 7], [9, 8], [10, 9], [11, 10], [1, 11]],
    );
    for (const original of initial.items) {
      const current = findItem(state, original.id);
      if (original.id === 1) continue;
      assert.deepEqual(current, original); // other items keep positions, fields and timestamps
    }
    assert.notEqual(findItem(state, 1).updatedAt, findItem(initial, 1).updatedAt);
    assert.deepEqual(state.board, initial.board);

    // Explicit position still stores the value verbatim without renumbering anything.
    res = expectJson(await call(baseUrl, 'PATCH', '/api/items/6', { position: 2.5 }));
    assert.equal(res.item.position, 2.5);
    state = await getState(baseUrl, 1);
    assert.deepEqual(
      state.items.map((item) => [item.id, item.position]),
      [[2, 1], [3, 2], [6, 2.5], [4, 3], [5, 4], [7, 6], [8, 7], [9, 8], [10, 9], [11, 10], [1, 11]],
    );
    for (const original of initial.items) {
      if (original.id === 1 || original.id === 6) continue;
      assert.deepEqual(findItem(state, original.id), original);
    }
  });
});
