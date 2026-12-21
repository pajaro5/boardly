# Boardly — build contract (single source of truth)

We are building **Boardly**, a small project-management Kanban app inspired by monday.com's
Kanban view. Stack: **Node.js + Express, SQLite (better-sqlite3), Tailwind CSS v4, Alpine.js**.
The reference image is the paused monday.com tutorial frame attached to the session
(`ABC February Catering` board).

Everything below is the agreed contract between the team. If a change is needed, message the
affected owner and the lead **before** changing the interface.

## Ownership / write scopes

| Area | Owner | Files |
| --- | --- | --- |
| Scaffold, markup, e2e tests, README | lead | `package.json`, `scripts/**`, `public/index.html`, `tests/e2e.mjs`, `README.md`, `docs/**` |
| Backend + SQLite + API tests | **backend** | `server.js`, `src/server/**`, `tests/api.test.js`, `data/**` |
| Alpine state, API client, browser actions | **frontend** | `src/client/**` |
| Visual design, CSS, brand assets, visual QA | **design** | `src/styles.css`, `public/assets/**` (except `avatars/*` already downloaded by lead), `public/favicon.svg` |

Rules:
- Never edit a file outside your scope. Message the owner instead (small suggestions are welcome).
- `public/app.js` and `public/styles.css` are **generated** by `pnpm build` — do not hand-edit them.
- Markup (`public/index.html`) is written by the lead and styled by design. Design may request or
  apply visual markup tweaks once the lead announces the first markup pass; coordinate in chat.
- English UI copy, matching the reference. Board data is the reference catering board.
- Dependencies are already installed. Do not add new dependencies without asking the lead.
- Build: `pnpm build` (Tailwind -> `public/styles.css`, esbuild -> `public/app.js`).
- Run: `pnpm start` (port 3000 by default; supports `PORT` and `DATABASE_PATH` env vars).
- Do not use CDNs; all assets/fonts/JS must be local and work offline.

## Product summary

A single-page app to manage projects as boards. The default board is the reference
**ABC February Catering** board, grouped into `Feb Week 1` / `Feb Week 2` swimlanes, with status
lanes `Gathering ingredients`, `Baking`, `Packing`, `Delivered`, `Stuck`. Users can switch/create
boards, manage items (create, edit, delete, drag between lanes/swimlanes), search/filter/sort,
change the Kanban column and divide-by field, invite teammates, view a table (plain, grouped by
status, grouped by date) and a small dashboard. Everything persists in SQLite.

Views (tab ids): `main` ("Main Table"), `dashboard` ("Dashboard"), `by-status`
("Group By Status"), `by-date` ("Grouped by Date"), `kanban` ("Kanban" — default).

## API contract

All endpoints are JSON. Errors: non-2xx with `{ "error": "human readable message" }`.
API routes live under `/api`; anything else is served from `public/` (Express static).
The server exports `createApp({ dbPath, publicDir, rateLimitMax } = {})`; when `server.js` is run
directly it listens on `PORT` (default 3000) and `HOST` (default `127.0.0.1`). Running it on a
fresh database creates the schema and seeds the demo data. `GET /api/health` → `{ "ok": true }`.

**Rate limiting (added after the first CodeQL run):** every route — API, static assets and the SPA
fallback — goes through `express-rate-limit` before any handler runs. The default budget is
**1000 requests per minute per IP** (`createApp({ rateLimitMax })` overrides it). Excess requests
get `429` JSON `{ "error": "Too many requests. Please slow down and try again shortly." }` plus
`RateLimit` / `RateLimit-Policy` headers. API tests set a small `rateLimitMax` and assert the 429;
the CodeQL query `js/missing-rate-limiting` recognises `express-rate-limit` on the route
installations.

### Board state payload (returned by GET board, POST board, PATCH board)

```jsonc
{
  "board": {
    "id": 1, "name": "ABC February Catering", "icon": "🧁",
    "kanbanColumn": "status",          // "status" | "priority"
    "divideEnabled": true,             // boolean
    "divideBy": "group",               // "group" | "status" | "priority"
    "createdAt": "ISO", "updatedAt": "ISO"
  },
  "groups":   [{ "id": 1, "name": "Feb Week 1", "color": "#579bfc", "position": 0 }],
  "statuses": [{ "id": 1, "name": "Gathering ingredients", "color": "#0086c0", "position": 0 }],
  "priorities": [
    { "value": "High",   "label": "High",   "color": "#e2445c", "position": 0 },
    { "value": "Medium", "label": "Medium", "color": "#fdab3d", "position": 1 },
    { "value": "Low",    "label": "Low",    "color": "#579bfc", "position": 2 }
  ],
  "people": [
    { "id": 1, "name": "Ruby Lancaster", "role": "Lead baker", "initials": "RL",
      "color": "#e8827c", "avatarUrl": "/assets/avatars/ruby.jpg" }
  ],
  "currentUser": { /* same shape as a person; Alex Morgan */ },
  "items": [
    { "id": 1, "boardId": 1, "title": "Cinnamon-Maple Morning Buns",
      "quantity": "2 dozen", "dueDate": "2027-02-03", "statusId": 1, "groupId": 1,
      "priority": "High", "description": "…", "position": 0,
      "assigneeIds": [1],
      "assignees": [{ "id": 1, "name": "Ruby Lancaster", "role": "Lead baker",
                      "initials": "RL", "color": "#e8827c", "avatarUrl": "/assets/avatars/ruby.jpg" }],
      "createdAt": "ISO", "updatedAt": "ISO" }
  ],
  "meta": { "itemCount": 11, "teamCount": 6 }
}
```

Notes:
- `items` are ordered by `position` ascending (id tiebreak). `assigneeIds` is the same order as
  `assignees`. Invited people have `avatarUrl: null` (UI falls back to coloured initials).
- `dueDate` is `YYYY-MM-DD` or `null`. `quantity` / `description` are strings (possibly empty).
- `priority` is always one of `High`, `Medium`, `Low`.
- People are global across boards. `currentUser` is the seeded Alex Morgan row, tracked internally by
  an `is_current_user` flag (not by name), so renaming the current user keeps the identity. The flag
  is never exposed in the person shape; the API continues to return `people` + `currentUser` as above.

### Endpoints

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/api/health` | — | `{ ok: true }` |
| GET | `/api/boards` | — | `{ boards: [{ id, name, icon, itemCount, updatedAt }] }` order = board id asc |
| GET | `/api/boards/:id` | — | board state payload |
| POST | `/api/boards` | `{ name, icon? }` | **201** board state payload for the new board |
| PATCH | `/api/boards/:id` | any subset of `{ name, icon, kanbanColumn, divideEnabled, divideBy }` | board state payload |
| DELETE | `/api/boards/:id` | — | `{ ok: true, activeBoardId }` (400 if it is the only board) |
| POST | `/api/boards/:id/items` | `{ title, quantity?, dueDate?, statusId?, groupId?, priority?, assigneeIds?, description? }` | **201** `{ item }` |
| PATCH | `/api/items/:id` | any subset of `{ title, quantity, dueDate, statusId, groupId, priority, assigneeIds, description, position }` | `{ item }` |
| DELETE | `/api/items/:id` | — | `{ ok: true }` |
| GET | `/api/people` | — | `{ people }` |
| POST | `/api/people` | `{ name, role? }` | **201** `{ person }` (new teammate, `avatarUrl: null`) |
| PATCH | `/api/people/:id` | any subset of `{ name, role }` | `{ person }` (recomputes `initials` on rename; colour/avatar unchanged) |
| DELETE | `/api/people/:id` | — | `{ ok: true }` (cascades `item_assignees`; 400 for the current user) |
| POST | `/api/reset` | — | `{ ok: true }` — wipes and re-seeds the demo data |

Validation / behaviour:
- Titles: required, trimmed, 1–140 chars. quantity ≤ 60 chars, description ≤ 2000 chars. Name of
  board/person: trimmed, 1–80 chars. icon: string ≤ 8 chars (emoji). `role` ≤ 60 chars, default
  "Team member".
- `dueDate`: `null`, `""` or valid `YYYY-MM-DD` (store `null` for empty). Reject invalid dates.
- `statusId` / `groupId` must belong to the item's/board's board; `assigneeIds` must be existing
  people ids (array of numbers, de-duplicated). `priority` must be High/Medium/Low.
- On PATCH item: omitted fields stay unchanged. If any of `statusId`, `groupId`, `priority`
  changes **and** `position` is not supplied, set `position = max(position of board items) + 1`
  (append to the end of the board order, which appends in the target lane). If `position` is
  supplied, store it (finite number ≥ 0; fractions allowed).
- On item create: defaults are first group, first status (by position), priority `Medium`,
  empty quantity/description, `dueDate: null`, no assignees; `position = max + 1`.
- `PATCH /api/boards/:id`: validate final combined state. If `divideEnabled` is true and
  `divideBy === kanbanColumn`, respond 400 `{ error: "Divide by and Kanban column cannot use the same field." }`.
  (The UI avoids this by switching `divideBy` to `"group"` in the same PATCH when needed.)
- Create board default content: groups `Phase 1` (`#579bfc`), `Phase 2` (`#a25ddc`); statuses
  `Not started` (`#c4c4c4`), `In progress` (`#fdab3d`), `In review` (`#a25ddc`),
  `Done` (`#00c875`), `Stuck` (`#e2445c`), positions in that order; settings `status` /
  `divideEnabled: true` / `divideBy: "group"`; no items. Icon default `📋`.
- Deleting the only board → 400. Deleting a board cascades its groups/statuses/items.
- People PATCH/DELETE: `PATCH /api/people/:id` accepts any subset of `{ name, role }`; `name`
  trimmed 1–80, `role` string ≤ 60 and a blank role normalises to `"Team member"`, omitted fields
  stay unchanged, `initials` is recomputed from the (new) name, colour and avatar never change;
  `{}` returns the person unchanged. Unknown/non-numeric ids → 404 `"Person not found."`.
  `DELETE /api/people/:id` returns `{ ok: true }` and cascades the person's rows in `item_assignees`
  (items themselves remain); deleting the current user → 400 `{ error: "The current user cannot be removed." }`.
  Renames are reflected in every board payload because assignees are joined from `people` on read;
  the seeded current user is protected by the `is_current_user` flag, so a rename never loses it.
- Reset: deletes all rows and re-seeds the two demo boards with deterministic data; IDs start
  again at 1. Reset also happens automatically only when the database has zero boards.
- Keep it local/simple: synchronous better-sqlite3 access is fine. Enable `PRAGMA foreign_keys = ON`.
- Tests (`tests/api.test.js`, Node built-in test runner) must cover: health, board state shape,
  item create/update/move append/delete, invalid input cases, settings conflict rule,
  board create/update/delete (incl. last-board rule), people invite/edit/delete (initials,
  assignment cascade, current-user protection), reset, 404s, rate limiting
  (`rateLimitMax`, 429 JSON + headers for API and static/fallback), and that a fresh
  DB gets seeded only once. Use `createApp({ dbPath: ':memory:' })` + `app.listen(0)` or an
  ephemeral temp file; never touch `data/boardly.db`.

### Seed data (exact, for visual parity)

People (in this order):
1. Ruby Lancaster — Lead baker — `/assets/avatars/ruby.jpg` — `#e8827c`
2. Miles Whitaker — Pastry chef — `/assets/avatars/miles.jpg` — `#5b8def`
3. Grace Holloway — Operations lead — `/assets/avatars/grace.jpg` — `#a25ddc`
4. Finn Wallace — Logistics — `/assets/avatars/finn.jpg` — `#00a884`
5. Nora Winslow — Packaging — `/assets/avatars/nora.jpg` — `#fdab3d`
6. Alex Morgan — Project manager — `/assets/avatars/alex.jpg` — `#0073ea` (**currentUser**)

Initials are derived from the first + last name (e.g. "RL").

**Board 1 — "ABC February Catering", icon `🧁`**, settings status/group.
Groups: `Feb Week 1` (`#579bfc`, pos 0), `Feb Week 2` (`#00c875`, pos 1) — blue / green like the reference.
Statuses: `Gathering ingredients` (`#0086c0`), `Baking` (`#fdab3d`), `Packing` (`#a25ddc`),
`Delivered` (`#00c875`), `Stuck` (`#e2445c`), positions 0–4.
Items, in this global position order (0–10) — reference titles, quantities, dates,
statuses, groups and assignees:

| pos | title | quantity | dueDate | status | group | priority | assignees (name) | description (short, write something sensible) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Cinnamon-Maple Morning Buns | 2 dozen | 2027-02-03 | Gathering ingredients | Feb Week 1 | High | Ruby | Warm spiced buns with maple glaze |
| 1 | Savory Puff Pastry Twists | 2 dozen | 2027-02-01 | Baking | Feb Week 1 | High | Miles, Grace | Flaky twists with herbs and parmesan |
| 2 | Apple Cider Doughnuts | 5 dozen | 2027-02-01 | Baking | Feb Week 1 | Medium | Miles, Nora | Cider-glazed cake doughnuts |
| 3 | Pistachio-Orange Danishes | 3 dozen | 2027-02-03 | Packing | Feb Week 1 | Medium | Ruby | Pistachio cream and orange zest |
| 4 | Cheddar-Chive Scones | 5 dozen | 2027-02-05 | Delivered | Feb Week 1 | Low | Grace, Finn | Sharp cheddar and fresh chive |
| 5 | Mini Quiches | 4 dozen | 2027-02-05 | Delivered | Feb Week 1 | Medium | Ruby | Three-cheese mini quiches |
| 6 | Sourdough Country Loaves | 4 dozen | 2027-02-08 | Gathering ingredients | Feb Week 2 | Medium | Ruby | Long-fermented country loaves |
| 7 | Sourdough English Muffins | 2 dozen | 2027-02-08 | Baking | Feb Week 2 | Medium | Miles | Griddled sourdough muffins |
| 8 | Blueberry Streusel Muffins | 3 dozen | 2027-02-09 | Baking | Feb Week 2 | Low | Grace | Buttermilk muffins with oat streusel |
| 9 | Seeded Rye Loaf | 12 mini loafs | 2027-02-09 | Packing | Feb Week 2 | Medium | Nora | Dense rye with toasted seeds |
| 10 | Rosemary Focaccia | 6 trays | 2027-02-10 | Packing | Feb Week 2 | Low | Ruby | Olive-oil focaccia with rosemary |

**Board 2 — "Spring Product Launch", icon `🚀`**, settings status/group.
Groups: `Sprint 1` (`#579bfc`), `Sprint 2` (`#a25ddc`).
Statuses: `Not started` (`#c4c4c4`), `In progress` (`#fdab3d`), `In review` (`#a25ddc`),
`Done` (`#00c875`), `Stuck` (`#e2445c`).
Items (positions 0–7):

| pos | title | quantity | dueDate | status | group | priority | assignees |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Finalize launch messaging | 1 brief | 2027-03-01 | Not started | Sprint 1 | High | Alex, Grace |
| 1 | Design landing page hero | 3 concepts | 2027-03-03 | In progress | Sprint 1 | High | Grace |
| 2 | Set up analytics events | 12 events | 2027-03-04 | In progress | Sprint 1 | Medium | Finn |
| 3 | Beta tester feedback round | 8 testers | 2027-03-02 | In review | Sprint 1 | Medium | Nora, Miles |
| 4 | Publish press kit | 1 kit | 2027-02-26 | Done | Sprint 1 | Low | Ruby |
| 5 | Record product demo video | 1 video | 2027-03-10 | Not started | Sprint 2 | Medium | Miles |
| 6 | QA checkout flow | 6 flows | 2027-03-08 | Stuck | Sprint 2 | High | Finn |
| 7 | Schedule launch email | 3 sends | 2027-03-12 | Not started | Sprint 2 | Low | Nora, Alex |

Descriptions can be short sensible sentences. Exact item count: board 1 = 11, board 2 = 8.

## Alpine.js app contract (`src/client/app.js`)

`src/client/app.js` imports Alpine, registers `Alpine.data('app', () => ({ ... }))`, calls
`Alpine.start()`, and sets `window.Alpine` (optional). Markup uses `<div id="app" x-data="app">`.
API helpers can live in `src/client/api.js`. The built bundle is `public/app.js` (loaded with
`<script defer src="/app.js"></script>`).

### State (exact property names)

```js
loading: true,
loadError: '',
boards: [],              // summaries from GET /api/boards
board: null,             // current board (settings)
groups: [], statuses: [], priorities: [],
people: [], currentUser: null, items: [],
view: 'kanban',          // 'main' | 'dashboard' | 'by-status' | 'by-date' | 'kanban'
search: '',
selectedPersonIds: [], filterStatusIds: [], filterPriorityValues: [], filterGroupIds: [],
sortBy: 'default',
openMenu: '',            // '' | 'board' | 'person' | 'filter' | 'sort' | 'more' | 'kanban-column' | 'divide-by'
sidebarOpen: true,
settingsCardOpen: true,  // "Kanban" accordion inside the Widget settings sidebar
collapsedRows: [],       // row keys of collapsed swimlanes
dragItemId: null,
dragOverKey: '',
itemModal: { open:false, mode:'create', itemId:null, title:'', quantity:'', dueDate:'',
             statusId:null, groupId:null, priority:'Medium', assigneeIds:[], description:'',
             error:'', saving:false },
boardModal: { open:false, mode:'create', name:'', icon:'📋', error:'', saving:false },
inviteModal: { open:false, name:'', role:'', error:'', saving:false,
               editingId:null, editName:'', editRole:'', editError:'', editSaving:false },
confirmDialog: { open:false, type:'', personId:null, title:'', message:'', confirmLabel:'Confirm', tone:'danger' },
toast: { show:false, message:'', tone:'success' }   // tone: 'success' | 'info' | 'error'
```

Also exposed constants (used by markup): `boardIcons` (array of 10 emoji, starting `🧁`,`🚀`,`📋`),
`sortOptions` = `[{value:'default',label:'Default'}, {value:'title-asc',label:'Name A–Z'},
{value:'title-desc',label:'Name Z–A'}, {value:'due-asc',label:'Due date (earliest)'},
{value:'due-desc',label:'Due date (latest)'}, {value:'priority-desc',label:'Priority (high first)'}]`.

### Getters (exact names; markup reads them)

- `hasActiveFilters` (bool): search trimmed or any of the four filter arrays non-empty.
- `activeFilterCount` (number): search counts 1 if non-empty, plus the total number of selected
  people/status/priority/group values.
- `sortActive` (bool): `sortBy !== 'default'`.
- `filteredItems`: `items` filtered by search + person + status + priority + group, then sorted.
  - Search: case-insensitive substring match over title, quantity, description, status name,
    group name, priority, and assignee names.
  - Person filter: item must have at least one selected assignee. Status/priority/group filters:
    when non-empty, item value must be in the selected list (multi-select OR within a filter,
    AND across filters).
  - Sort: `default` = position asc; `title-asc` / `title-desc` = localeCompare; `due-asc` =
    earliest first, items without dueDate last; `due-desc` = latest first, no-date last;
    `priority-desc` = High > Medium > Low (then position).
- `laneColumns`: for the current board Kanban column:
  `[{ key: 'status-1'|'priority-High', kind: 'status'|'priority', value: <id|priority string>,
      label, color }]` (ordered by status position / priority position).
- `laneRows`: swimlane rows for the Kanban view, built from `filteredItems`:
  `[{ key: 'group-1'|'status-1'|'priority-High'|'all', kind: 'group'|'status'|'priority'|'none',
      value, label, color, count, items, lanes: [
        { key, dropKey, column: <laneColumn object>, items, count, pct }
      ] }]`
  - Rows follow `board.divideEnabled`: when true, grouped by `board.divideBy` in natural order
    (groups by position, statuses by position, priorities by position); each row's `lanes` has
    one entry per `laneColumns` element in the same order. Lane `pct` = `count / row.count * 100`
    (0 when row.count is 0). `dropKey` is unique per row/lane (e.g. `group-1::status-1`).
    **Every configured swimlane row is present even when it has zero filtered items** (so an
    empty/new board still renders its groups, all lanes and the per-lane Add item buttons).
  - When divide is disabled: exactly one row `{ key:'all', kind:'none', value:null, label:'',
    color:'#579bfc', ... }`.
  - Every configured lane appears even when empty (0 items) so the board always shows all five
    columns. Group/status/priority summaries: `row.color` for the row header.
- `showPriorityOnCards` (bool): true when `board.kanbanColumn === 'priority'` or
  `(board.divideEnabled && board.divideBy === 'priority')`.
- `tableGroups`: for non-kanban/non-dashboard views:
  `[{ key, kind: 'none'|'status'|'date', label, color, count, items }]`.
  - `view === 'main'`: one group `{ key:'all', kind:'none', label:'', color:'#579bfc', items: filteredItems }` (may have 0 items).
  - `view === 'by-status'`: one group per status that has at least one filtered item, in status
    order; label = status name, color = status color, key `status-<id>`.
  - `view === 'by-date'`: one group per distinct dueDate that has filtered items, ordered
    ascending by date, label = `formatDateLong(date)` (e.g. "Feb 3, 2027"); items without a due
    date go last under label "No due date", key `date-none`; key `date-<iso>` otherwise; color `#579bfc`.
- `showTableGroupHeaders` (bool): `view === 'by-status' || view === 'by-date'`.
- `dashboard`: computed from `filteredItems`:
  ```js
  {
    total, completed, open, highPriority, teamCount, completionRate, // numbers; completionRate 0–100 integer
    statusBreakdown: [{ id, name, color, count, pct }],  // all statuses, pct relative to total (0 when total 0), integer
    workload: [{ person, count, pct }],                  // people with >=1 item, sorted count desc then name; pct relative to highest count, integer
    upcoming: [item, …]                                  // filtered items with dueDate sorted ascending, max 6
  }
  ```
  `completed` = items whose status name matches `/delivered|done|complete/i`.
- `kanbanColumnOptions`: `[{value:'status',label:'Status',color:'#00c875'}, {value:'priority',label:'Priority',color:'#fdab3d'}]`.
- `divideOptions`: `[{value:'group',label:'Group',color:'#ffcb00'}, {value:'status',label:'Status',color:'#00c875'}, {value:'priority',label:'Priority',color:'#fdab3d'}]`; each has `disabled: true` for the option equal to `board.kanbanColumn`.
- `kanbanColumnLabel`, `divideLabel` (strings for the select buttons).

### Methods (exact names)

Lifecycle / shell:
- `async init()` (Alpine calls it): load localStorage (`boardly.sidebarOpen`, `boardly.lastBoardId`),
  then `loadApp()`. Restore `sidebarOpen` if stored ('0'/'1'); with no stored value default to
  `true` on desktop and `false` on viewports under 1024px (so the mobile drawer doesn't cover the board).
- `async loadApp()`: fetch boards + chosen/first board, apply state, set `loading=false`; on error
  set `loadError` (and `loading=false`). Store board id in localStorage. Set `document.title`.
- `async refreshBoards()`: refresh `boards` summaries without touching the current board.
- `async loadBoard(id)`: fetch board payload, apply it, persist last board id, reset
  `search`, filters, `openMenu`, `collapsedRows`, `dragItemId`, `dragOverKey`, `itemModal.open=false`;
  keep `view` (if unknown fall back to `'kanban'`), keep `sidebarOpen`; set document title;
  close modals/menus. On failure: show error toast, keep previous state.
- `setView(id)`: set view, close menus and any open popover.
- `toggleSidebar()`, `closeSidebar()`: flip/close `sidebarOpen` and persist to localStorage.
- `toggleSettingsCard()`: flip `settingsCardOpen` (the "Kanban" settings accordion); the chevron
  rotates and `#kanban-settings-body` hides/shows. Starts expanded.
- `toggleMenu(name)`: toggle `openMenu` (set `name` or `''`). `closeMenus()` sets `''`.
- `onEscape()`: close openMenu; else close confirmDialog; else itemModal; else boardModal; else
  inviteModal; else if viewport < 1024 close sidebar. (Markup binds `@keydown.escape.window`.)
- `showToast(message, tone = 'success')` (auto-hide after ~2600 ms), `dismissToast()`.
- `async shareBoard()`: copy `location.href` to clipboard (fallback silently), toast "Board link copied".
  The active board is reflected in the URL as `#board-<id>` (via `history.replaceState`, helper
  `syncBoardHash`), so the copied link reopens that project. On load, `loadApp()` prefers a valid
  `#board-<id>` over `boardly.lastBoardId` (shared link wins); board switches, creates and
  reset keep the hash in sync (`performReset` clears it and lands on the first board).
- `exportCsv()`: download CSV of `filteredItems` (columns: Item, Quantity, Due date, Status,
  Priority, Group, Assignees) via Blob; close menus; toast. Use `statusName`/group names.
- `formatDate(iso)`: `"Feb 3"` (or `''` when falsy); `formatDateLong(iso)`: `"Feb 3, 2027"` (or `''`);
  timezone-safe (parse as local date from YYYY-MM-DD). `formatDateTime(iso)`: local
  `"Dec 20, 2026, 6:42 PM"` for the Activity section (empty string for falsy/invalid input).
- `isOverdue(item)`: dueDate before today (local midnight) and not completed status.
- Colour/label helpers: `statusColor(id)` (fallback `#c4c4c4`), `statusName(id)` (fallback `''`),
  `groupColor(id)` (fallback `#579bfc`), `groupName(id)` (fallback `''`),
  `priorityColor(value)` (fallback `#c4c4c4`).
- `switchBoard(id)`: close menus; if same id do nothing; `loadBoard(id)` (and show a toast on failure).
- `toggleRow(rowKey)`: add/remove from `collapsedRows` (collapse a swimlane).

Settings (PATCH board, then apply response with the board-state payload; keep current filters/view):
- `async setKanbanColumn(value)`: PATCH `{ kanbanColumn: value }`; if `board.divideEnabled && board.divideBy === value`,
  include `divideBy: 'group'` in the same PATCH. Close menus. On error reload the board and toast.
- `async setDivideBy(value)`: ignore if `value === board.kanbanColumn`; PATCH `{ divideBy: value }`.
- `async toggleDivideBy()`: PATCH `{ divideEnabled: !board.divideEnabled }`; when enabling and
  `divideBy === kanbanColumn`, include `divideBy: 'group'`. Close menus on success.
  (All three update local state from the returned payload; on error revert/reload + error toast.)

Filters / sorting:
- `togglePersonFilter(id)`, `toggleStatusFilter(id)`, `togglePriorityFilter(value)`,
  `toggleGroupFilter(id)`; `clearFilters()` (clears search + all four filter arrays, leaves sort).
- `setSort(value)`: set `sortBy`, close menus.
- `openMenu` toggling is via `toggleMenu`; popover "Clear" buttons call `clearFilters`.

Board management:
- `openCreateBoard()` (closes menus, opens boardModal create, name `''`, icon `'📋'`),
  `openEditBoard()` (closes menus, opens boardModal edit prefilled with current name/icon),
  `closeBoardModal()`, `async saveBoardModal()`, `requestDeleteBoard()` (only when `boards.length > 1`;
  opens confirmDialog type `delete-board`; closes boardModal), `switchBoard(id)`.
  - Create: POST `/api/boards` `{ name, icon }`; refresh boards; switch to the new board; set view
    `'kanban'`; close modal; toast "Board created". Edit: PATCH `/api/boards/:id` `{ name, icon }`;
    update board + boards; close; toast "Board updated". Validate non-empty name locally.
- `requestDeleteBoard()` confirm flow: on confirm calls DELETE; refresh boards; switch to
  `activeBoardId`; toast "Board deleted".
- `askReset()`: open confirmDialog type `reset-data`; on confirm POST `/api/reset`, `loadApp()`,
  reset `view='kanban'`, filters, search, sort; toast "Demo data restored".

People:
- `openInviteModal()` (resets fields, opens), `closeInviteModal()`, `async submitInvite()`:
  validate name locally; POST `/api/people` `{ name, role }`; push person into `people`; close;
  toast "Teammate invited"; on error set `inviteModal.error`.
- `startEditPerson(person)`: enter inline edit mode for one team row (seed `editName`/`editRole`,
  clear `editError`, set `editingId`). `cancelEditPerson()`: leave edit mode (guarded while saving).
- `async savePersonEdit()`: validate locally (name required ≤80, role ≤60); PATCH
  `/api/people/:id` `{ name, role }` (blank role allowed → API normalises to "Team member"); on
  success `applyPersonUpdate(person)` (team list, `currentUser`, item assignee copies), leave edit
  mode, `reloadBoardState()` to refresh from SQLite, toast "Teammate updated"; on error keep the
  editor open and set `inviteModal.editError`; `editSaving` guards double submits.
- `applyPersonUpdate(person)`: local sync helper for renames (people, currentUser if same id, item
  assignees); used before the follow-up board refresh so the UI never shows stale names.
- `requestDeletePerson(person)`: ignore the current user; open confirmDialog type `delete-person`
  with `personId`, title "Remove teammate?", confirmLabel "Remove teammate" and a message that
  mentions how many items the person is assigned to. `performDeletePerson(personId)` (internal):
  DELETE `/api/people/:id`; remove from `people`, strip from item assignees/assigneeIds and
  `selectedPersonIds`; keep the Team modal open; refresh board state; toast "Teammate removed";
  failure → error toast and no local removal.
- `runConfirmedAction()` dispatches `delete-person` with the captured `confirmDialog.personId`
  (in addition to the existing delete-item/delete-board/reset-data actions). The Team modal lists
  every person with an inline edit button and (except for the current user) a remove button; the
  current user shows the "You" pill instead of a remove button.

Items:
- `openNewItem(context = {})`: reset itemModal (mode create), defaults: first group, first status,
  priority 'Medium'; apply `context` `{ groupId?, statusId?, priority? }` when provided.
- `addItemToLane(row, lane)`: open new item prefilled from the row/lane combination:
  groupId from row if kind group else first group; statusId from lane if kind status else row if
  kind status else first status; priority from lane if kind priority else row if kind priority
  else 'Medium'. (Markup calls this from the "+" button at the bottom of each lane.)
- `openEditItem(item, focusSection = '')`: populate itemModal (mode edit, itemId, title, quantity,
  dueDate || '', statusId, groupId, priority, assigneeIds copy, description); error ''; open. The
  optional `focusSection` (`'notes'` | `'activity'`) scrolls the modal body to `#item-notes` /
  `#item-activity` after it opens (used by the card's note/activity icon buttons). `scrollItemModalTo`
  is a cosmetic helper that safely no-ops without a DOM. The edit modal shows an **Activity**
  section with "Item created" (`createdAt`) and, when different, "Last updated" (`updatedAt`),
  formatted with `formatDateTime`; the Notes field is anchored at `#item-notes`.
- `closeItemModal()`; `toggleModalAssignee(personId)`; `async saveItem()`:
  - Validate title non-empty locally (set `itemModal.error`). Build payload: trim title;
    quantity optional string; dueDate `''` → `null`; statusId/groupId numbers; priority;
    assigneeIds; description. Disable with `itemModal.saving`.
  - Create: POST `/api/boards/:boardId/items` → append returned item to `items` (then sort by
    position), close, `refreshBoards()`, toast "Item added". Edit: PATCH `/api/items/:id` →
    replace item in `items`, close, toast "Item updated". On API error set `itemModal.error`.
- `requestDeleteItem()`: from the open edit modal, open confirmDialog type `delete-item`
  (title "Delete item?", message includes item title, confirmLabel "Delete item").
  On confirm: DELETE `/api/items/:id`, remove from `items`, close itemModal + confirm, refresh
  boards, toast "Item deleted".
- `runConfirmedAction()`: dispatch by `confirmDialog.type` ('delete-item', 'delete-board',
  'reset-data'); close confirm; guard double clicks. `closeConfirm()`.

Drag & drop (HTML5 DnD, drop on a lane; appends to that lane):
- `onDragStart(event, item)`: set `dragItemId = item.id`; `event.dataTransfer.effectAllowed = 'move'`
  and `setData('text/plain', String(item.id))`.
- `onDragEnd()`: clear `dragItemId` and `dragOverKey`.
- `onDragOverLane(event, row, lane)`: set `dragOverKey = lane.dropKey` (event.preventDefault is in markup).
- `onDragLeaveLane(event, row, lane)`: if the pointer truly left the lane, clear dragOverKey.
- `onDropLane(event, row, lane)`: compute target groupId/statusId/priority:
  - groupId: `row.kind === 'group' ? row.value : item.groupId`
  - statusId: `lane.column.kind === 'status' ? lane.column.value : (row.kind === 'status' ? row.value : item.statusId)`
  - priority: `lane.column.kind === 'priority' ? lane.column.value : (row.kind === 'priority' ? row.value : item.priority)`
  - if none of the three changed, do nothing (still clear drag state). Otherwise PATCH
    `/api/items/:id` with exactly the changed fields (no `position` → backend appends); replace the
    returned item in `items`. Clear drag state in `finally`. On API error: error toast + reload board.
  - Markup: lane wrapper `@dragover.prevent="onDragOverLane($event, row, lane)"`,
    `@dragleave="onDragLeaveLane($event, row, lane)"`, `@drop.prevent="onDropLane($event, row, lane)"`;
    card `draggable="true"` `@dragstart.stop="onDragStart($event, item)"` `@dragend="onDragEnd()"`.

Markup interactions (bound by lead's `public/index.html`):
- Root `#app` has `x-data="app"`, `x-cloak`, `@keydown.escape.window="onEscape()"`; loading,
  loadError and main UI sections use `loading` / `loadError`.
- Popovers: each wrapper has `@click.outside="closeMenus()"`; buttons `@click="toggleMenu('…')"`;
  panels `x-show="openMenu === '…'"` with `x-transition`.
- Board link/title opens `board` menu; its items call `switchBoard`, `openCreateBoard`, `openEditBoard`.
- View tabs call `setView('main'|'dashboard'|'by-status'|'by-date'|'kanban')`.
- Item card click opens edit; card action icons use `.stop`: the speech-bubble icon calls
  `openEditItem(item, 'notes')` (opens the editor at Notes) and the pulse icon calls
  `openEditItem(item, 'activity')` (opens the editor at Activity). Both are real shortcuts, not
  placeholder buttons; there is no separate comments thread.
- Search input uses `x-model="search"`; filter toggles call the methods above; sort uses `setSort`.
- "New item" header button calls `openNewItem()`; lane "+" calls `addItemToLane(row, lane)`.
- Sidebar section buttons call `setKanbanColumn`, `setDivideBy`, `toggleDivideBy`; options bind
  `divideOptions` / `kanbanColumnOptions`.
- Modals: `x-show="itemModal.open"`, etc.; forms use `@submit.prevent="saveItem()"` etc.;
  backdrop click closes (except while saving).
- Confirm dialog uses `confirmDialog.title/message/confirmLabel`, `runConfirmedAction()`, `closeConfirm()`.
- Toast `x-show="toast.show"` with `toast.message`, tone-based class.

## Markup & CSS contract

The lead writes semantic markup in `public/index.html`. Design styles it in `src/styles.css`
(Tailwind v4: `@import "tailwindcss"; @source "../public/index.html"; @source "./client/**/*.js";`
plus local `@font-face` for `/fonts/figtree-latin-wght-normal.woff2`). Do **not** rely on CDN fonts
or icons: icons are inline SVGs in the markup; fonts are local; avatars are local files.

Reference/design direction (see attached monday.com frame):
- Bright, airy monday.com-like workspace: `#f6f7fb` app canvas, white top bar/tabs/toolbar
  surfaces, soft hairline borders (`#e6e9ef`), subtle shadows, blue primary `#0073ea`,
  Figtree typeface, 13–15px dense typography.
- Top bar: colorful brand mark + `Boardly` + board title dropdown on the left; Invite button,
  share and avatar on the right. Tabs row with blue underline on active tab. Toolbar with primary
  blue "New item" button, search, Person / Filter / Sort, and right-side settings gear (active
  when the Widget settings sidebar is open).
- Board: group rows with blue group title, chevron, count and a compact multi-colour
  distribution bar on the right. Lanes across with full-width rounded colour headers
  (`Gathering ingredients` `#0086c0`, `Baking` `#fdab3d`, `Packing` `#a25ddc`, `Delivered`
  `#00c875`, `Stuck` `#e2445c`), white count; light lane background; white cards with subtle
  border/shadow, 14px semibold titles, light pill chips (quantity, date, status with coloured
  left edge, assignee with tiny avatar/person glyph), card footer avatar + comment/activity icons.
  Lane column width roughly 230–260px at 1440px+, five lanes fit on wide screens; horizontal
  scroll on narrower ones. Swimlanes flow vertically.
- Right sidebar "Widget settings" (white, 300px): gear icon heading + close chevron, accordion-like
  "Kanban" card with `Kanban Column` select (`Status`) and checked `Divide by` checkbox + select
  (`Group`), info icons, dropdown menus matching the reference (yellow Group / green Status /
  orange Priority swatches), and a short helper note. On mobile the sidebar becomes a drawer.
- Modals: white rounded cards on a soft dark backdrop, clean form inputs with blue focus,
  primary/secondary/danger buttons. Toast near bottom center/right.
- Accessibility: visible focus rings, labels for icon buttons, `aria-*` where useful, no text
  below 11px, adequate contrast, prefers-reduced-motion respected.

Design owns the final look; lead's class names are hooks. If markup needs a hook your CSS can't
reach, message the lead (or patch the markup once lead announces the markup pass is complete).

## Implementation notes (learned while building)

- **Never combine `x-show` with a string `:style` binding on the same element.** Alpine's string
  style binding rewrites `cssText` when it re-runs, which drops the `display: none` that `x-show`
  set (e.g. priority chips reappeared after a board reset). Use object syntax
  (`:style="{ '--chip-color': color }"`) — it sets individual properties and preserves `display`.
  The affected elements are `.group-header`, `.summary-seg`, `.lanes-grid`, `.status-chip` and
  `.priority-chip`. If you add an `x-show` + dynamic style combo, use object syntax.
- **Sibling `@click.outside` wrappers:** each menu wrapper passes the event
  (`@click.outside="closeMenus($event)"`). `closeMenus(event)` ignores clicks whose target is inside
  `.popover, .select-menu, .board-switcher, .toolbar-menu-wrap, .select-wrap`, so clicking one
  trigger or a chip inside a popover does not get closed by a sibling wrapper's outside handler.
  `closeMenus()` with no argument always closes (used by "Done"/"Clear"/brand/actions).
- **Mobile tab visibility:** `.view-tabs` scrolls horizontally under 1024px; `revealActiveTab()`
  (called after load/switch/view changes) scrolls `.view-tab.is-active` into view without moving
  the page vertically. E2E asserts the active Kanban tab is inside the 390px viewport.
- **X-for templates:** every `x-for` is on a `<template>` with a single root element; table views
  render one `<tbody>` per group with the optional group header row first.
- **Group colors:** board 1 groups are `Feb Week 1` `#579bfc` and `Feb Week 2` `#00c875` (matching
  the reference). Group chevrons/counts use `--group-color` set on `.group-header`.
- **pnpm 11:** build-script approvals live in `pnpm-workspace.yaml` (`allowBuilds`), because pnpm 11
  no longer reads the `pnpm` field in `package.json`. `better-sqlite3` and `esbuild` are allowed;
  `@parcel/watcher` is explicitly denied (only Tailwind's optional watch mode needs it).
- **Build output:** `public/app.js` and `public/styles.css` are committed generated artifacts;
  `pnpm start` works after install without a build. Run `pnpm build` after touching `src/client/**`
  or `src/styles.css`.
- **GitHub QA:** `.github/workflows/qa.yml` runs the 82 unit tests, `pnpm audit --audit-level high`
  and 27 browser checks (plus a screenshot capture artifact) on every push/PR;
  `.github/workflows/codeql.yml` runs CodeQL
  JavaScript analysis. Dependabot security alerts are currently not enabled on the repository
  (the `gh` token lacks `admin:repo_hook` to toggle them; enable under Settings → Code security).
  The first CodeQL run reported four `js/missing-rate-limiting` alerts on
  DB/filesystem routes; they were fixed by adding global `express-rate-limit` middleware and a
  dedicated 429 test. `pnpm test` now runs 38 API + 44 client tests, and the CI job verifies that
  committed `public/` assets match a fresh build.
- **UX completeness pass (v1.2):** the brand logo is a real home link (no longer a no-op), the
  "Kanban" sidebar card is a real accordion (`settingsCardOpen`), card note/activity icons open the
  editor at Notes/Activity (activity = created/last-updated, not a full audit trail), and Share
  deep-links the active board with `#board-<id>` (hash wins over `lastBoardId` on load). The
  e2e suite asserts all four; client tests cover hash precedence and invalid-hash fallback.
- **Team management (v1.1):** the Team modal (`Invite / N`) now supports inline name/role edits and
  removal. The backend adds `is_current_user` to `people` with an idempotent migration for v1
  databases (the old name-based lookup would break on rename); `PATCH/DELETE /api/people/:id` were
  added, the current user cannot be deleted, and deleting a person cascades `item_assignees`.
  Inline forms live inside the team list, so the "Invite someone new" form is separate and the
  footer's invite button uses `form="invite-add-form"` (nested forms are invalid HTML). Inline edit
  rows are `.invite-person.is-editing`; the row actions are `.invite-person-action` buttons.
  `screenshots/17-team-modal.png`, `18-team-edit-inline.png`, `19-remove-teammate-confirm.png`
  show the new flow, and e2e covers edit + rename-current-user + remove-with-cascade.
- **CI Chrome:** `tests/e2e.mjs` and `scripts/screenshot.mjs` pass `--no-sandbox` and
  `--disable-dev-shm-usage` when `CI=true`, and auto-detect Chrome/Edge (or `CHROME_PATH`).

## v1.3 — Structure management: phases (groups) & columns (statuses)

Users must be able to create, rename, recolor, reorder and delete a board's **phases** (groups,
swimlanes) and **columns** (statuses, lanes). Priorities stay fixed (High/Medium/Low). All
structure endpoints return the **full board-state payload** (same shape as `GET /api/boards/:id`)
so the client can apply them with `applyBoardPayload`; they never change `board.kanbanColumn`,
`divideBy`, item titles, assignees, etc.

### API (all under `/api/boards/:id`, board 404 → `"Board not found."`)

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/groups` | `{ name, color? }` | **201** board payload; new group appended (max position + 1) |
| PATCH | `/groups/:groupId` | any subset of `{ name, color }` | board payload; `{}` returns state unchanged |
| DELETE | `/groups/:groupId` | — | board payload; items in the group move to the first remaining group; 400 if it is the only group |
| POST | `/groups/order` | `{ groupIds: [ids in new order] }` | board payload |
| POST | `/statuses` | `{ name, color? }` | **201** board payload; new status appended |
| PATCH | `/statuses/:statusId` | any subset of `{ name, color }` | board payload |
| DELETE | `/statuses/:statusId` | — | board payload; items in the status move to the first remaining status; 400 if it is the only status |
| POST | `/statuses/order` | `{ statusIds: [ids in new order] }` | board payload |

Rules:
- **Name:** required trimmed string, 1–60 chars. Duplicate names are rejected case-insensitively
  within the same board and kind: 400 `"A phase with that name already exists."` /
  `"A column with that name already exists."` (renaming to the same name with different case is
  allowed). Errors for missing/invalid name: 400 `"Name is required."` /
  `"Name must be 60 characters or fewer."` / `"Name must be a string."` (when not a string).
- **Color:** optional on create (default = first color of the palette below not already used by an
  entry of that kind, else `palette[count % palette.length]`); optional on PATCH (omitted = keep).
  If supplied it must match `/^#[0-9a-fA-F]{6}$/`, stored lowercase; otherwise 400
  `"Color must be a hex value like #579bfc."` (null/empty string/other type included).
  Palette: `['#579bfc', '#00c875', '#fdab3d', '#a25ddc', '#e2445c', '#c4c4c4', '#0086c0',
  '#ffcb00', '#9cd326', '#ff7575']`.
- **Not found:** unknown, non-numeric or other-board group/status id → 404 `"Phase not found."` /
  `"Column not found."`.
- **Delete last:** 400 `"A board needs at least one phase."` / `"A board needs at least one column."`.
  The delete button is disabled/hidden in the UI when only one remains.
- **Delete with items:** in a transaction, move every item whose `group_id`/`status_id` is the
  deleted one to the first remaining group/status (by position, id tiebreak); keep the item's
  `position` and all other fields; bump the moved items' `updated_at`; then delete the entry.
  `group_id`/`status_id` references remain valid (no cascade of items). The confirmation dialog
  tells the user how many items move and where.
- **Create:** `position = max(position of that kind) + 1`; `id` autoincrement; board `updated_at`
  is bumped. **PATCH** bumps board `updated_at`. **Order:** body must be an array of numbers that is
  an exact permutation (every id exactly once) of the board's existing ids for that kind; else 400
  `"groupIds must list every phase exactly once."` / `"statusIds must list every column exactly
  once."` (all/duplicates/unknown/missing/extra, non-array, non-number ids included). Applies
  position = index in the array and bumps board
  `updated_at`. **Reorder** only changes positions; group/status lists in the payload are always
  ordered by position then id.
- **DELETE response** does not require a body; `200` board payload (so the UI can verify moved
  items). Item PATCH/board PATCH semantics are unchanged.
- Existing API tests expecting exact groups/statuses arrays and `board.updatedAt` before structure
  changes remain valid; new tests may assert updatedAt bumps after structure mutations. Board
  create defaults are unchanged (`Phase 1`/`Phase 2`, five statuses). Seed/reset is unchanged.
- `createApp` helpers: add `STRUCTURE_COLORS` (exported from seed.js or app.js) and use it for
  both defaults. `MAX_STRUCTURE_NAME_LENGTH = 60`.

### Alpine state / methods (exact names)

State additions:
```js
structureModalOpen: false,
structureBusy: false,            // true while an add/edit/reorder/delete request is in flight
structureEdit: { kind:'', id:null, name:'', color:'#579bfc', error:'', saving:false },
newPhase:  { name:'', color:'#579bfc', error:'', saving:false },
newColumn: { name:'', color:'#579bfc', error:'', saving:false },
```
Constants: `structureColors` = the 10-color palette above. Default new-entry colors = first unused
palette color for that kind (same rule as the API); refresh the add-form color after a successful
add/delete. `confirmDialog` gains `structureKind: null` and `structureId: null` (initial/null);
existing `personId` stays. `blankConfirmDialog` includes all three nulls.

Methods:
- `openStructureModal()`: close menus, reset edit/add forms (name/error cleared, default colors),
  `structureModalOpen = true`, `structureBusy = false`. `closeStructureModal()`: ignore while
  `structureEdit.saving || newPhase.saving || newColumn.saving`; else close and reset error/edit.
- `startEditStructure(kind, entry)` (`kind`: `'group' | 'status'`): set `structureEdit` to that
  entry's name/color, error '', saving false. `cancelEditStructure()`: clear kind/id/error (guard
  while saving).
- `async saveStructureEdit()`: validate name locally (required/≤60); PATCH
  `/api/boards/:id/groups/:id` or `/statuses/:id` with `{ name, color }`; on success
  `applyBoardPayload(payload)`, close edit, toast `"Phase updated"` / `"Column updated"`; on error
  set `structureEdit.error` (from server) and keep edit open. `saving` guards double submit.
- `async addPhase()` / `async addColumn()`: validate name locally; POST `/groups` or `/statuses`
  with `{ name, color }`; on success apply payload, reset the add form (name '', error '',
  color = next unused palette color for that kind), toast `"Phase added"` / `"Column added"`; on
  error set `newPhase.error` / `newColumn.error`. `saving` guards double submit.
- `async moveStructure(kind, index, delta)`: compute the new order by swapping the entry at
  `index` with `index + delta` in the current ordered list (`groups`/`statuses`); POST
  `/groups/order` with `{ groupIds }` or `/statuses/order` with `{ statusIds }`; apply payload;
  toast `"Order updated"`; on error toast the server message (or fallback) and keep state.
  Guard while `structureBusy`; set/clear it in `finally`. No-op if out of bounds.
- `requestDeleteStructure(kind, entry)`: if only one entry of that kind, ignore; compute
  `itemCount` (items whose groupId/statusId matches) and destination = first other entry in
  order; open confirmDialog type `delete-structure` with `structureKind`, `structureId`, title
  `"Delete phase?"` / `"Delete column?"`, confirmLabel `"Delete phase"` / `"Delete column"`,
  tone danger, message `"\"<name>\" will be deleted."` + (count > 0 ? ` <n> item(s) will move to
  \"<destination>\".` : '') + `" This action cannot be undone."` (singular/plural correctly).
  `performDeleteStructure(kind, id)` (internal): DELETE endpoint; `applyBoardPayload(payload)`;
  remove the id from `filterGroupIds`/`filterStatusIds`; cancel edit if it targets the deleted
  entry; keep the structure modal open; on error error toast and change nothing. Toast
  `"Phase deleted"` / `"Column deleted"`.
- `runConfirmedAction()` captures `structureKind`/`structureId` alongside `personId` before
  `closeConfirm()` and dispatches `delete-structure` to `performDeleteStructure`.
- `onEscape()` order: openMenu → confirm → itemModal → boardModal → structureModal → inviteModal →
  mobile sidebar. `resetTransientUi()` resets `structureModalOpen=false`, `structureBusy=false`,
  `structureEdit` (blank), `newPhase`/`newColumn` (blank). Add a helper
  `nextStructureColor(entries)` (module-level or method) implementing the first-unused rule.
- `groupItemCount(id)` / `statusItemCount(id)` helpers returning the number of current items in
  that group/status (used in the management rows).
- All structure API errors are shown inline for add/edit (form error text) or via error toast for
  reorder/delete. `applyBoardPayload` already refreshes groups/statuses/items; it must not reset
  `structureModalOpen` or edit/add form state.
- Existing behavior preserved: `loadBoard`, `loadApp`, reset, board switch and people changes still
  reset/close modals appropriately; `structureModalOpen` must be false after `resetTransientUi`
  (used by loadBoard/reset/loadApp). After a structure mutation, current view, search, filters
  (minus removed ids), sort, collapsed rows and sidebar state are preserved.

### Markup / CSS hooks (lead writes markup; design styles)

- Entry points: sidebar button `.sidebar-structure-btn` (between the settings card and Quick tip)
  and board menu item `Phases & columns` in `.board-menu` → `openStructureModal()`.
- Modal: `.modal-backdrop[data-testid="structure-modal-backdrop"]`, `.modal-card.structure-modal`
  (`data-testid="structure-modal"`, `role="dialog"`, `aria-modal="true"`), header `.modal-header`
  with eyebrow "Board" and title `Phases & columns`, `.modal-body.structure-body`, footer with a
  `Done` button (`.btn.btn-secondary`).
- Two sections in `.structure-grid`: `.structure-section` for phases and columns; each has
  `.structure-section-head`/heading (`Phases` / `Columns`), count `.count-pill`, existing entries
  as `.structure-row` (with `.structure-main`: `.structure-swatch` colored square, `.structure-name`,
  `.structure-count`, `.structure-actions` with `.structure-action` icon buttons for up/down/edit/
  delete; disabled at boundaries/last; danger trash `.structure-action-danger`), optional inline
  edit form `.structure-edit-form` (`.structure-edit-name` input, color picker, Cancel/Save
  `.btn-sm`, `.structure-error`), and add form `.structure-add-form` with input
  (`data-testid="new-phase-name"` / `"new-column-name"`), color picker, Add button
  (`data-testid="add-phase-btn"` / `"add-column-btn"`), `.structure-error`.
- Color picker hooks: `.color-picker` (role group) + `.color-choice` buttons
  (`:style="'background:' + color"`, `.is-selected`), 10 palette choices.
- Test ids: `data-testid="structure-modal"`, `"new-phase-name"`, `"add-phase-btn"`,
  `"new-column-name"`, `"add-column-btn"`, `"structure-edit-name"`, `"structure-edit-save"`,
  `"structure-row"` + `data-kind="group|status"` + `data-id="<id>"`, `"structure-move-up"`,
  `"structure-move-down"`, `"structure-edit-btn"`, `"structure-delete-btn"`.
- Design: modal ~max-width 760px on desktop, two-column `.structure-grid` (phases left, columns
  right) collapsing to one column below ~760px; rows compact and scrollable inside the modal;
  color swatches 24px; disabled states dimmed; inline error text in coral; match existing modal
  design. Mobile: modal body scrolls, footer stays visible. Sidebar button styled as a compact
  card/row similar to `settings-tip-card`, clear affordance.
- The existing sidebar structure and Kanban settings accordion remain; the new button sits below
  the settings card. Board menu gains one item after "Board settings".

### Tests expected for v1.3

- API (`tests/api.test.js`): create group/status with defaults + explicit colors; duplicate name
  (case-insensitive) and validation (name blank/too long/non-string, bad color, unknown/other-board
  ids, non-numeric path ids); PATCH name/color and `{}` no-op; reorder permutations incl. invalid
  arrays/unknown/duplicates; delete empty and with items (items moved to first remaining, item
  count/order/assignees preserved, item updatedAt bumped, board updatedAt bumped); delete last
  group/status → 400; unknown ids → 404; structure changes do not alter kanbanColumn/divideBy;
  delete status used by items also updates dashboard-relevant counts implicitly; reset restores
  template; group/status names duplicate check per kind (same name allowed for a phase and a
  column).
- Client (`src/client/__tests__/app.test.mjs`): open/close structure modal; add phase/column
  (local validation, request shape, payload applied, color defaults, toast, error); inline edit
  (validation, PATCH shape, error keeps edit open, toast); reorder (order payload, out-of-bounds
  no-op, error); delete confirmation flow (message/counts/destination, type/ids, apply payload,
  filters cleaned, modal stays open, error toast); `runConfirmedAction` delete-structure dispatch;
  `nextStructureColor` / count helpers; fresh-state fields; existing tests updated for the new
  confirmDialog fields. Modal stays open across mutations; `resetTransientUi` closes it.
- E2E (`tests/e2e.mjs`): open from board menu and from sidebar; add a phase and a column; rename a
  phase and recolor/reorder; delete an empty phase and a column that has items (confirm message,
  items appear in the destination lane, lane/column counts update); last-entry delete disabled;
  close modal; reset restores the template. Keep all existing 25 checks green.

### Screenshots / docs

- Add `screenshots/21-structure-modal.png` (desktop, phases + columns), `22-structure-edit.png`,
  `23-structure-delete-confirm.png` and `24-structure-mobile.png`; `scripts/screenshot.mjs` has a
  `structure` mode (idle, inline edit, delete-with-items confirm, mobile bottom sheet).
- README: features, "Cómo crear/editar fases y columnas", counts (tests/e2e), structure, QA table;
  limitations removed/adjusted (groups/statuses are now customizable; only priorities fixed).
- Contract test counts: v1.4 backend 38 API tests, client 44, e2e 27 (total 82 unit tests). The 8
  structure endpoints are listed in the v1.3 API table; the main endpoint table above predates them.
  Screenshots for reorder: `29-reorder-drop-indicator.png`, `30-reorder-drop-on-lane.png`,
  `31-reorder-mobile-indicator.png` (the full QA set was removed).
- **Order error strings:** `groupIds must list every phase exactly once.` and
  `statusIds must list every column exactly once.` (the second is the symmetric form).

## v1.4 — Reorder cards (drag & drop within a lane, and insert before/after a card)

Users can now reorder cards inside the same lane (and drop a card before/after a specific card in
any lane). Positions are still the single source of order; item `position` values may be
canonicalized when a relative placement happens. All existing endpoints/payload shapes are
unchanged except the PATCH item body accepts optional `beforeId` / `afterId`.

### API: `PATCH /api/items/:id` relative placement

New optional body fields:
- `beforeId`: integer id of another item on the same board → place this item immediately before it.
- `afterId`: integer id of another item on the same board → place this item immediately after it.

Rules:
- `beforeId` and `afterId` are mutually exclusive; both → 400
  `"Specify either beforeId or afterId, not both."`
- They cannot be combined with `position`; if any of the three placement options is combined with
  another → 400 `"Position cannot be combined with beforeId or afterId."` (position + before/after).
  If all three are present, the "Specify either beforeId or afterId, not both." error wins (the
  both-ids check runs first).
- `beforeId` / `afterId` must be a JSON number that is a positive integer, must not equal the
  patched item's id, and must reference an existing item on the **same board**; otherwise 400
  `"Placement target must be another item on the same board."` (strings, null, floats, 0, unknown,
  other-board ids and self all produce this error).
- When a relative placement is supplied (and any other PATCH fields are valid):
  1. Apply the other PATCH fields to the item (title, quantity, dueDate, statusId, groupId,
     priority, description, assigneeIds); grouping changes do **not** trigger the append rule
     because placement is explicit.
  2. Build the board's item order by `position ASC, id ASC`; remove the patched item; find the
     target item in the remaining order; insert the patched item immediately before (`beforeId`) or
     after (`afterId`) the target.
  3. Renumber all items of that board to `position = 0..N-1` in that order. Only the patched item's
     `updated_at` changes (as with any PATCH); other items keep their `updatedAt` and all other
     fields. `board.updatedAt` is not bumped (item mutations never bump it).
  4. Response stays `{ item }` with the patched item (its new `position` and updated fields).
     Because positions of other items changed, the UI refreshes the board payload after a relative
     move (see below).
- If neither `position` nor `beforeId`/`afterId` is supplied, the existing append rule is unchanged
  (lane change appends to `max(position)+1`; same-lane PATCH without placement leaves position
  untouched). `{}` PATCH still leaves position and `updated_at` semantics as before (existing
  handler behaviour; a PATCH always bumps updated_at when fields are supplied; `{}` still runs the
  existing update path — tests for v1.3 only applied no-op semantics to group/status PATCH).
- Validation errors for other fields keep their existing messages; relative-placement option
  validation is independent (use valid other fields when testing placement errors). Malformed JSON
  works as before.
- Target cards in other lanes/rows are allowed at the API level (the client only targets cards in
  the lane where the card is dropped); the placement is relative to the target in the global board
  order.

### Alpine state / methods (exact names)

State additions:
```js
dragOverCard: null,   // null | { itemId: <target item id>, position: 'before' | 'after' }
```
`resetTransientUi()` sets `dragOverCard = null` (in addition to existing dragItemId/dragOverKey).
`onDragStart` clears `dragOverCard`/`dragOverKey`; `onDragEnd` clears all three drag fields.

New / changed methods:
- `itemsInLane(row, column)`: helper returning all current `items` matching the row (kind `'none'`
  → any; `'group'` → same `groupId`; `'status'` → same `statusId`; `'priority'` → same `priority`)
  and lane column (kind `'status'` → same `statusId`; `'priority'` → same `priority`), in current
  `items` order (position asc). Used for end-of-lane drops; independent of search/filters/sort.
- `onCardDragOver(event, targetItem)`: ignore when there is no `dragItemId` or target is the dragged
  item; determine `'before'` when `event.clientY` is above the target card's vertical midpoint,
  else `'after'`; set `dragOverCard = { itemId: targetItem.id, position }` (only when changed, to
  avoid churn on every dragover) and clear `dragOverKey`. Keep existing `onDragOverLane` clearing
  `dragOverCard`.
- `onCardDragLeave(event, targetItem)`: clear `dragOverCard` only when it currently targets that
  card and the pointer truly left the card (`currentTarget.contains(relatedTarget)` guard).
- `onCardDrop(event, targetItem, row, lane)`: resolve dragged item; if missing or target is the
  dragged item → clear drag state, no-op. Determine side from the matching `dragOverCard`, else
  from `event.clientY` vs the target card's midpoint (fallback `'before'` if no geometry available).
  Compute target grouping fields from `row`/`lane` exactly like `onDropLane`
  (`targetGroupId`, `targetStatusId`, `targetPriority`). Build the PATCH body with only the changed
  grouping fields **plus** `beforeId`/`afterId: targetItem.id`. Send `PATCH /api/items/:id`. On
  success: set `sortBy = 'default'` if a non-default sort was active (manual order must be
  visible), clear drag state, `await reloadBoardState()` to pick up the renumbered positions (the
  board payload refresh must keep filters/view/collapsed/sidebar; sort is now default). On error:
  error toast + `reloadBoardState()`. Clear drag state in `finally`.
- `onDropLane(event, row, lane)` (updated):
  - Clear drag state as before.
  - Compute grouping target fields; if any differ from the dragged item, keep the existing append
    behaviour (PATCH only those fields, no `beforeId`/`afterId`; `replaceItem(response.item)`).
  - If no grouping fields differ (same lane/row): this is an end-of-lane reorder. Use
    `itemsInLane(row, lane.column)`; if ≤1 item or the dragged item is already the last item,
    no-op. Otherwise target = last item other than the dragged one; PATCH `{ afterId: target.id }`;
    on success set `sortBy = 'default'` if it was not default and `await reloadBoardState()`; on
    error error toast + `reloadBoardState()`. Clear drag state in `finally`.
  - Out-of-bounds/self cases never send a request.
- Card drop handlers must `.stop` propagation so a card drop does not also trigger the lane drop.
  Card click-to-edit must keep working; do not start a drag when clicking buttons? (Existing
  `draggable="true"` + `@dragstart` remains; normal click opens the editor.)
- Existing `onDragOverLane`/`onDragLeaveLane` blurbs remain; only add `dragOverCard` clearing.
- Reordering is allowed regardless of filters; when a sort other than `default` is active, a
  successful card drop or same-lane end-of-lane reorder switches `sortBy` to `'default'` so the
  manual order is visible. Cross-lane lane-background drags keep the current sort (their position
  is appended, not relative).

### Markup / CSS hooks

- Card (`article.item-card`) gains:
  - `@dragover.stop.prevent="onCardDragOver($event, item)"`
  - `@dragleave="onCardDragLeave($event, item)"`
  - `@drop.stop.prevent="onCardDrop($event, item, row, lane)"`
  - classes `is-drop-before` and `is-drop-after` when `dragOverCard` matches the card and side.
- Design: style `.item-card.is-drop-before` / `.item-card.is-drop-after` with a clear blue
  insertion indicator (e.g. 3px bar inset at top/bottom + a small end dot), without layout shift;
  keep `.item-card.is-dragging` dimmed. Optionally make the card show `cursor: grab` on hover
  (but links/buttons keep pointer). No other markup changes are required. Update the Quick tip
  copy: "Drag a card to move it. Drop it between cards to reorder; drop on a lane to move it to
  the end." (lead updates markup).
- Existing sidebar tip text must mention reorder.

### Tests expected for v1.4

- API (`tests/api.test.js`):
  - `beforeId` / `afterId` in the same lane reorder positions of the whole board (0..N-1),
    only patched item's `updatedAt` changes, response item position correct, GET board order
    reflects; test `beforeId` and `afterId`, first/middle/last positions, and same-lane id
    tiebreak.
  - Relative placement combined with grouping/assignee/field changes moves the item to the
    target lane and inserts before/after the target (renumbered), not appended.
  - Errors: both beforeId+afterId → 400 exact message; with position → 400 exact message; target
    self/unknown/other-board/non-number/float/zero/null/string → 400 target message; validation
    leaves state untouched (positions, fields, updatedAt).
  - Existing append semantics (no placement) and explicit `position` still pass unchanged.
- Client (`src/client/__tests__/app.test.mjs`):
  - `onCardDragOver` state + midpoint logic; clears lane highlight; self/unknown ignored.
  - `onCardDrop` same-lane → PATCH `{ beforeId | afterId }` only; cross-lane → PATCH changed
    grouping fields + beforeId/afterId; response handled via reloadBoardState; sort reset to
    default when active; errors toast + refresh; self-drop no request; drag state cleared.
  - `onDropLane`: cross-lane grouping change still appends via grouping-only PATCH; same-lane
    background drop reorders to end via `{ afterId: lastOther }`; no-op when only/last; sort reset
    on reorder; errors handled.
  - `itemsInLane` row/column combinations (group/status/priority/none) and exclusion of filtered
    state; `dragOverCard` cleared by onDragStart/onDragEnd/onDragOverLane/resetTransientUi.
  - The existing DnD test(s) for lane drops must be updated to the new same-lane end behavior
    (same-lane lane drop is now a reorder-to-end, not a no-op) while keeping cross-lane
    assertions.
- E2E (`tests/e2e.mjs`): after the sort test (before item creation), drag the second Baking card
  ("Apple Cider Doughnuts") above the first ("Savory Puff Pastry Twists") using real mouse drag
  (`dragTo` with a target position near the top of the target card); assert the lane order is now
  Apple, Savory with counts unchanged; reload and assert the order persists; ensure the drag
  indicator doesn't break existing flows. Existing cross-lane drag test (drop onto a lane) must
  remain green (it may land on a card now: whichever lane it lands in, Cinnamon must end in
  Delivered and counts stay consistent). Keep all existing 26 checks green; total e2e becomes 27.

### Docs / screenshots / CI

- README: feature bullet for reordering (within lane by dropping before/after; drop on lane
  background moves to end), remove the "no reorder" limitation, update Quick tip text in README
  if quoted, update test counts, and mention that reordering while a sort is active switches Sort
  to Default.
- CONTRACT test counts updated after suites pass. No new screenshot strictly required; optionally
  add a drag/drop-indicator capture if easy (design QA). Push, run QA + CodeQL, rebuild/restart.
