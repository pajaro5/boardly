// Deterministic reference data for Boardly.
// This file is the single place where seed content lives; db.js turns it into rows.

/** The signed-in demo user shown in the top bar (matched by exact name). */
export const CURRENT_USER_NAME = 'Alex Morgan';

/** Priorities are global (not per board) and never change at runtime. */
export const PRIORITIES = [
  { value: 'High', label: 'High', color: '#e2445c', position: 0 },
  { value: 'Medium', label: 'Medium', color: '#fdab3d', position: 1 },
  { value: 'Low', label: 'Low', color: '#579bfc', position: 2 },
];

export const PRIORITY_VALUES = PRIORITIES.map((priority) => priority.value);

export const DEFAULT_PRIORITY = 'Medium';
export const DEFAULT_BOARD_ICON = '📋';
export const DEFAULT_ROLE = 'Team member';

/**
 * Colours handed to invited teammates, picked by position in the people table.
 * The first six match the seeded people so every person gets a distinct colour.
 */
export const PEOPLE_COLOR_PALETTE = [
  '#e8827c',
  '#5b8def',
  '#a25ddc',
  '#00a884',
  '#fdab3d',
  '#0073ea',
  '#e2445c',
  '#0086c0',
  '#00c875',
  '#ffcb00',
];

/**
 * Shared 10-colour palette for board structure entries (phases and columns), in
 * preference order (v1.3). A new entry without an explicit colour takes the first
 * colour not already used by an entry of the same kind on that board; once every
 * colour is taken it falls back to `palette[count % palette.length]`.
 */
export const STRUCTURE_COLORS = [
  '#579bfc',
  '#00c875',
  '#fdab3d',
  '#a25ddc',
  '#e2445c',
  '#c4c4c4',
  '#0086c0',
  '#ffcb00',
  '#9cd326',
  '#ff7575',
];

/** Maximum trimmed length of a phase/column name (v1.3). */
export const MAX_STRUCTURE_NAME_LENGTH = 60;

/**
 * Defaults applied to every board created through POST /api/boards. Colours come
 * from the same palette as the structure manager so both stay in sync.
 */
export const NEW_BOARD_DEFAULTS = {
  icon: DEFAULT_BOARD_ICON,
  kanbanColumn: 'status',
  divideEnabled: true,
  divideBy: 'group',
  groups: [
    { name: 'Phase 1', color: STRUCTURE_COLORS[0] }, // #579bfc
    { name: 'Phase 2', color: STRUCTURE_COLORS[3] }, // #a25ddc
  ],
  statuses: [
    { name: 'Not started', color: STRUCTURE_COLORS[5] }, // #c4c4c4
    { name: 'In progress', color: STRUCTURE_COLORS[2] }, // #fdab3d
    { name: 'In review', color: STRUCTURE_COLORS[3] }, // #a25ddc
    { name: 'Done', color: STRUCTURE_COLORS[1] }, // #00c875
    { name: 'Stuck', color: STRUCTURE_COLORS[4] }, // #e2445c
  ],
};

/** Seeded people, in id order. */
export const SEED_PEOPLE = [
  { name: 'Ruby Lancaster', role: 'Lead baker', color: '#e8827c', avatarUrl: '/assets/avatars/ruby.jpg' },
  { name: 'Miles Whitaker', role: 'Pastry chef', color: '#5b8def', avatarUrl: '/assets/avatars/miles.jpg' },
  { name: 'Grace Holloway', role: 'Operations lead', color: '#a25ddc', avatarUrl: '/assets/avatars/grace.jpg' },
  { name: 'Finn Wallace', role: 'Logistics', color: '#00a884', avatarUrl: '/assets/avatars/finn.jpg' },
  { name: 'Nora Winslow', role: 'Packaging', color: '#fdab3d', avatarUrl: '/assets/avatars/nora.jpg' },
  { name: 'Alex Morgan', role: 'Project manager', color: '#0073ea', avatarUrl: '/assets/avatars/alex.jpg' },
];

/**
 * Seeded boards, in id order. `status` / `group` on items refer to the board's
 * status and group by name; `assignees` lists people by name in display order.
 * Timestamps are fixed so a reset produces an identical payload.
 */
export const SEED_BOARDS = [
  {
    name: 'ABC February Catering',
    icon: '🧁',
    kanbanColumn: 'status',
    divideEnabled: true,
    divideBy: 'group',
    createdAt: '2027-01-12T09:00:00.000Z',
    updatedAt: '2027-02-01T08:00:00.000Z',
    groups: [
      { name: 'Feb Week 1', color: '#579bfc' },
      { name: 'Feb Week 2', color: '#00c875' },
    ],
    statuses: [
      { name: 'Gathering ingredients', color: '#0086c0' },
      { name: 'Baking', color: '#fdab3d' },
      { name: 'Packing', color: '#a25ddc' },
      { name: 'Delivered', color: '#00c875' },
      { name: 'Stuck', color: '#e2445c' },
    ],
    items: [
      {
        title: 'Cinnamon-Maple Morning Buns',
        quantity: '2 dozen',
        dueDate: '2027-02-03',
        status: 'Gathering ingredients',
        group: 'Feb Week 1',
        priority: 'High',
        assignees: ['Ruby Lancaster'],
        description: 'Warm spiced buns with maple glaze',
      },
      {
        title: 'Savory Puff Pastry Twists',
        quantity: '2 dozen',
        dueDate: '2027-02-01',
        status: 'Baking',
        group: 'Feb Week 1',
        priority: 'High',
        assignees: ['Miles Whitaker', 'Grace Holloway'],
        description: 'Flaky twists with herbs and parmesan',
      },
      {
        title: 'Apple Cider Doughnuts',
        quantity: '5 dozen',
        dueDate: '2027-02-01',
        status: 'Baking',
        group: 'Feb Week 1',
        priority: 'Medium',
        assignees: ['Miles Whitaker', 'Nora Winslow'],
        description: 'Cider-glazed cake doughnuts',
      },
      {
        title: 'Pistachio-Orange Danishes',
        quantity: '3 dozen',
        dueDate: '2027-02-03',
        status: 'Packing',
        group: 'Feb Week 1',
        priority: 'Medium',
        assignees: ['Ruby Lancaster'],
        description: 'Pistachio cream and orange zest',
      },
      {
        title: 'Cheddar-Chive Scones',
        quantity: '5 dozen',
        dueDate: '2027-02-05',
        status: 'Delivered',
        group: 'Feb Week 1',
        priority: 'Low',
        assignees: ['Grace Holloway', 'Finn Wallace'],
        description: 'Sharp cheddar and fresh chive',
      },
      {
        title: 'Mini Quiches',
        quantity: '4 dozen',
        dueDate: '2027-02-05',
        status: 'Delivered',
        group: 'Feb Week 1',
        priority: 'Medium',
        assignees: ['Ruby Lancaster'],
        description: 'Three-cheese mini quiches',
      },
      {
        title: 'Sourdough Country Loaves',
        quantity: '4 dozen',
        dueDate: '2027-02-08',
        status: 'Gathering ingredients',
        group: 'Feb Week 2',
        priority: 'Medium',
        assignees: ['Ruby Lancaster'],
        description: 'Long-fermented country loaves',
      },
      {
        title: 'Sourdough English Muffins',
        quantity: '2 dozen',
        dueDate: '2027-02-08',
        status: 'Baking',
        group: 'Feb Week 2',
        priority: 'Medium',
        assignees: ['Miles Whitaker'],
        description: 'Griddled sourdough muffins',
      },
      {
        title: 'Blueberry Streusel Muffins',
        quantity: '3 dozen',
        dueDate: '2027-02-09',
        status: 'Baking',
        group: 'Feb Week 2',
        priority: 'Low',
        assignees: ['Grace Holloway'],
        description: 'Buttermilk muffins with oat streusel',
      },
      {
        title: 'Seeded Rye Loaf',
        quantity: '12 mini loafs',
        dueDate: '2027-02-09',
        status: 'Packing',
        group: 'Feb Week 2',
        priority: 'Medium',
        assignees: ['Nora Winslow'],
        description: 'Dense rye with toasted seeds',
      },
      {
        title: 'Rosemary Focaccia',
        quantity: '6 trays',
        dueDate: '2027-02-10',
        status: 'Packing',
        group: 'Feb Week 2',
        priority: 'Low',
        assignees: ['Ruby Lancaster'],
        description: 'Olive-oil focaccia with rosemary',
      },
    ],
  },
  {
    name: 'Spring Product Launch',
    icon: '🚀',
    kanbanColumn: 'status',
    divideEnabled: true,
    divideBy: 'group',
    createdAt: '2027-01-20T10:00:00.000Z',
    updatedAt: '2027-02-15T09:30:00.000Z',
    groups: [
      { name: 'Sprint 1', color: '#579bfc' },
      { name: 'Sprint 2', color: '#a25ddc' },
    ],
    statuses: [
      { name: 'Not started', color: '#c4c4c4' },
      { name: 'In progress', color: '#fdab3d' },
      { name: 'In review', color: '#a25ddc' },
      { name: 'Done', color: '#00c875' },
      { name: 'Stuck', color: '#e2445c' },
    ],
    items: [
      {
        title: 'Finalize launch messaging',
        quantity: '1 brief',
        dueDate: '2027-03-01',
        status: 'Not started',
        group: 'Sprint 1',
        priority: 'High',
        assignees: ['Alex Morgan', 'Grace Holloway'],
        description: 'Align the launch story, key dates and messaging across channels',
      },
      {
        title: 'Design landing page hero',
        quantity: '3 concepts',
        dueDate: '2027-03-03',
        status: 'In progress',
        group: 'Sprint 1',
        priority: 'High',
        assignees: ['Grace Holloway'],
        description: 'Explore three hero concepts for the spring launch page',
      },
      {
        title: 'Set up analytics events',
        quantity: '12 events',
        dueDate: '2027-03-04',
        status: 'In progress',
        group: 'Sprint 1',
        priority: 'Medium',
        assignees: ['Finn Wallace'],
        description: 'Instrument the twelve key actions in the product funnel',
      },
      {
        title: 'Beta tester feedback round',
        quantity: '8 testers',
        dueDate: '2027-03-02',
        status: 'In review',
        group: 'Sprint 1',
        priority: 'Medium',
        assignees: ['Nora Winslow', 'Miles Whitaker'],
        description: 'Collect and triage feedback from the beta tester group',
      },
      {
        title: 'Publish press kit',
        quantity: '1 kit',
        dueDate: '2027-02-26',
        status: 'Done',
        group: 'Sprint 1',
        priority: 'Low',
        assignees: ['Ruby Lancaster'],
        description: 'Finalize and publish the press kit for launch week',
      },
      {
        title: 'Record product demo video',
        quantity: '1 video',
        dueDate: '2027-03-10',
        status: 'Not started',
        group: 'Sprint 2',
        priority: 'Medium',
        assignees: ['Miles Whitaker'],
        description: 'Film a short walkthrough of the product demo flow',
      },
      {
        title: 'QA checkout flow',
        quantity: '6 flows',
        dueDate: '2027-03-08',
        status: 'Stuck',
        group: 'Sprint 2',
        priority: 'High',
        assignees: ['Finn Wallace'],
        description: 'Verify the checkout flow across six core scenarios',
      },
      {
        title: 'Schedule launch email',
        quantity: '3 sends',
        dueDate: '2027-03-12',
        status: 'Not started',
        group: 'Sprint 2',
        priority: 'Low',
        assignees: ['Nora Winslow', 'Alex Morgan'],
        description: 'Draft and schedule three launch announcement emails',
      },
    ],
  },
];
