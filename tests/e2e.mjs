#!/usr/bin/env node
/**
 * End-to-end browser checks for Boardly (Playwright + system Chrome).
 *
 * Starts a throwaway server with an in-memory SQLite database, drives the real UI
 * through the core user journeys, asserts DOM + persistence, then verifies the
 * mobile layout. Run with: pnpm test:e2e
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.E2E_PORT || 4392);
const baseUrl = `http://127.0.0.1:${port}`;
const timeout = 10000;

const passed = [];
let failed = null;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('No Chrome/Edge executable found. Set CHROME_PATH to your browser binary.');
  return found;
}

let serverProcess = null;

async function startServer() {
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATABASE_PATH: ':memory:' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  serverProcess.stdout.on('data', (chunk) => { log += chunk.toString(); });
  serverProcess.stderr.on('data', (chunk) => { log += chunk.toString(); });
  serverProcess.on('exit', (code) => {
    if (code && code !== 0) console.error(`[e2e] server exited (${code})\n${log}`);
  });
  const started = Date.now();
  while (Date.now() - started < 25000) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not become healthy.\n${log}`);
}

async function stopServer() {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
}

async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    passed.push(name);
    console.log(`  ✓ ${name} (${Date.now() - started}ms)`);
  } catch (error) {
    failed = { name, error };
    throw error;
  }
}

function attachErrorCollectors(page, errors) {
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
}

async function gotoApp(page) {
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="kanban-view"]', { state: 'visible', timeout: 15000 });
  await page.waitForSelector('[data-testid="item-card"]', { state: 'visible', timeout: 15000 });
  await page.waitForTimeout(250);
}

async function cardTitles(page) {
  return page.locator('[data-testid="item-card"]:visible .item-title-btn').allInnerTexts();
}

async function visibleGroupTitles(page) {
  return page.locator('[data-testid="group-row"] .group-title:visible').allInnerTexts();
}

async function waitForCards(page, expected) {
  await page.waitForFunction(
    (count) => document.querySelectorAll('[data-testid="item-card"]').length === count,
    expected,
    { timeout },
  );
  await page.waitForTimeout(120);
}

async function waitForVisibleGroupTitles(page, expected) {
  await page.waitForFunction(
    (labels) => {
      const actual = Array.from(document.querySelectorAll('[data-testid="group-row"] .group-title'))
        .filter((el) => el.offsetParent !== null)
        .map((el) => el.textContent.trim());
      return actual.join('|') === labels.join('|');
    },
    expected,
    { timeout },
  );
}

async function openPopover(page, buttonTestId, popoverSelector) {
  await page.locator(`[data-testid="${buttonTestId}"]`).click();
  await page.locator(popoverSelector).waitFor({ state: 'visible', timeout });
}

async function closePopover(page, popoverSelector, closeButtonText = 'Done') {
  const popover = page.locator(popoverSelector);
  if (await popover.isVisible()) {
    const button = popover.getByRole('button', { name: closeButtonText, exact: true }).first();
    if (await button.isVisible()) {
      await button.click();
      return;
    }
  }
  await page.keyboard.press('Escape');
}

async function waitForItemInGroupLane(page, groupIndex, laneIndex, title) {
  await page.waitForFunction(
    ({ g, l, text }) => {
      const group = document.querySelectorAll('[data-testid="group-row"]')[g];
      const lane = group?.querySelectorAll('[data-testid="lane"]')[l];
      return lane?.textContent.includes(text) ?? false;
    },
    { g: groupIndex, l: laneIndex, text: title },
    { timeout },
  );
}

async function moveCardByDrag(page, title, fromGroupIndex, fromLaneIndex, toGroupIndex, toLaneIndex) {
  const row = page.locator('[data-testid="group-row"]').nth(fromGroupIndex);
  const lane = row.locator('[data-testid="lane"]').nth(fromLaneIndex);
  const card = lane.locator('[data-testid="item-card"]').filter({ hasText: title });
  const targetRow = page.locator('[data-testid="group-row"]').nth(toGroupIndex);
  const targetLane = targetRow.locator('[data-testid="lane"]').nth(toLaneIndex);
  await card.scrollIntoViewIfNeeded();
  await targetLane.scrollIntoViewIfNeeded();

  try {
    await card.dragTo(targetLane, { timeout: 4000 });
    await waitForItemInGroupLane(page, toGroupIndex, toLaneIndex, title);
    return;
  } catch {
    /* fall through to a direct DragEvent dispatch for headless Chromium flakiness */
  }

  const itemId = await card.getAttribute('data-item-id');
  await page.evaluate(
    ({ id, g, l }) => {
      const cardEl = document.querySelector(`[data-testid="item-card"][data-item-id="${id}"]`);
      const laneEl = document.querySelectorAll('[data-testid="group-row"]')[g]?.querySelectorAll('[data-testid="lane"]')[l];
      if (!cardEl || !laneEl) throw new Error('drag targets not found');
      const dataTransfer = new DataTransfer();
      const fire = (type) => {
        const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
        if (type === 'dragstart') cardEl.dispatchEvent(event);
        else if (type === 'dragend') cardEl.dispatchEvent(event);
        else laneEl.dispatchEvent(event);
      };
      fire('dragstart');
      fire('dragover');
      fire('drop');
      fire('dragend');
    },
    { id: itemId, g: fromGroupIndex, l: toLaneIndex },
  );
  await waitForItemInGroupLane(page, toGroupIndex, toLaneIndex, title);
  await page.waitForTimeout(250);
}

async function main() {
  await startServer();
  const launchArgs = ['--hide-scrollbars', '--force-color-profile=srgb', '--disable-lcd-text'];
  // GitHub-hosted runners run headless Chrome without user namespaces; no-sandbox is
  // the standard flag for Chrome in CI containers. Local runs keep the sandbox.
  if (process.env.CI) launchArgs.push('--no-sandbox', '--disable-dev-shm-usage');
  const browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: launchArgs,
  });
  const errors = [];
  let context = null;
  let mobileContext = null;
  try {
    context = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      acceptDownloads: true,
      locale: 'en-US',
      timezoneId: 'America/Bogota',
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    attachErrorCollectors(page, errors);

    await step('loads the reference board with 2 swimlanes, 5 lanes each and 11 items', async () => {
      await gotoApp(page);
      assert.match(await page.locator('[data-testid="board-title"]').innerText(), /ABC February Catering/);
      assert.deepEqual(await visibleGroupTitles(page), ['Feb Week 1', 'Feb Week 2']);
      assert.equal(await page.locator('[data-testid="lane"]:visible').count(), 10);
      assert.equal(await page.locator('[data-testid="item-card"]:visible').count(), 11);
      const titles = await cardTitles(page);
      assert.ok(titles.includes('Cinnamon-Maple Morning Buns'));
      assert.ok(titles.includes('Seeded Rye Loaf'));
      // Reference lane counts on Feb Week 1: 1 / 2 / 1 / 2 / 0
      const weekOne = page.locator('[data-testid="group-row"]').first();
      assert.deepEqual(await weekOne.locator('.lane-count').allInnerTexts(), ['1', '2', '1', '2', '0']);
      assert.deepEqual(
        await weekOne.locator('.lane-title').allInnerTexts(),
        ['Gathering ingredients', 'Baking', 'Packing', 'Delivered', 'Stuck'],
      );
      assert.match(await page.locator('.invite-btn').innerText(), /Invite\s*\/\s*6/);
    });

    await step('collapses/expands a swimlane and toggles the widget settings sidebar', async () => {
      const firstGroup = page.locator('[data-testid="group-row"]').first();
      await firstGroup.locator('.group-title-btn').click();
      await firstGroup.locator('.lanes-grid').waitFor({ state: 'hidden', timeout });
      assert.equal(await firstGroup.locator('.lane-column:visible').count(), 0);
      await firstGroup.locator('.group-title-btn').click();
      await firstGroup.locator('.lanes-grid').waitFor({ state: 'visible', timeout });
      assert.equal(await page.locator('[data-testid="lane"]:visible').count(), 10);

      await page.locator('[data-testid="settings-toggle"]').click();
      await page.locator('.widget-sidebar').waitFor({ state: 'hidden', timeout });
      await page.locator('[data-testid="settings-toggle"]').click();
      await page.locator('.widget-sidebar').waitFor({ state: 'visible', timeout });

      // The "Kanban" settings card is a real accordion, not a decorative chevron.
      await page.locator('.settings-card-head').click();
      await page.locator('#kanban-settings-body').waitFor({ state: 'hidden', timeout });
      assert.equal(await page.locator('.settings-card-head').getAttribute('aria-expanded'), 'false');
      assert.equal(await page.locator('[data-testid="divide-by-btn"]').isVisible(), false);
      await page.locator('.settings-card-head').click();
      await page.locator('#kanban-settings-body').waitFor({ state: 'visible', timeout });
      assert.equal(await page.locator('.settings-card-head').getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('[data-testid="divide-by-btn"]').isVisible(), true);
    });

    await step('card notes and activity shortcuts open the editor at the matching section', async () => {
      const card = page.locator('[data-testid="item-card"]').filter({ hasText: 'Cinnamon-Maple Morning Buns' });
      const actions = card.locator('.card-action');
      assert.equal(await actions.count(), 2);

      await actions.nth(0).click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      await page.locator('#item-notes').waitFor({ state: 'visible', timeout });
      assert.equal(await page.locator('#item-description').isVisible(), true);
      assert.match(await page.locator('#item-description').inputValue(), /Warm spiced buns/);
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });

      await actions.nth(1).click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      await page.locator('#item-activity').waitFor({ state: 'visible', timeout });
      const activityText = await page.locator('#item-activity').innerText();
      assert.match(activityText, /activity/i);
      assert.match(activityText, /Item created/);
      assert.match(activityText, /Last updated/);
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });
    });

    await step('copies the board link and confirms with a toast', async () => {
      await page.locator('.topbar-icon-btn[aria-label="Copy board link"]').click();
      await page.locator('[data-testid="toast"]').waitFor({ state: 'visible', timeout });
      assert.match(await page.locator('[data-testid="toast"]').innerText(), /Board link copied/i);
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(copied.startsWith(baseUrl), `clipboard should contain the board URL, got: ${copied}`);
      assert.match(copied, /#board-1$/, 'the shared link should target the active board');
    });

    await step('search narrows cards and clearing restores the board', async () => {
      await page.fill('[data-testid="search-input"]', 'sourdough');
      await waitForCards(page, 2);
      const titles = await cardTitles(page);
      assert.deepEqual([...titles].sort(), ['Sourdough Country Loaves', 'Sourdough English Muffins']);
      await page.fill('[data-testid="search-input"]', '');
      await waitForCards(page, 11);
    });

    await step('person filter shows only Grace Holloway assignments', async () => {
      await openPopover(page, 'person-filter-btn', '.person-popover');
      await page.locator('.person-popover .popover-check-row').filter({ hasText: 'Grace Holloway' }).click();
      await closePopover(page, '.person-popover');
      await waitForCards(page, 3);
      const titles = await cardTitles(page);
      assert.deepEqual([...titles].sort(), ['Blueberry Streusel Muffins', 'Cheddar-Chive Scones', 'Savory Puff Pastry Twists']);
      await openPopover(page, 'person-filter-btn', '.person-popover');
      await page.locator('.person-popover').getByRole('button', { name: 'Clear all' }).click();
      await closePopover(page, '.person-popover');
      await waitForCards(page, 11);
    });

    await step('status filter shows the four Baking items and clears cleanly', async () => {
      await openPopover(page, 'filter-btn', '.filter-popover-wide');
      await page.locator('.filter-popover-wide').getByRole('button', { name: 'Baking', exact: true }).click();
      await closePopover(page, '.filter-popover-wide');
      await waitForCards(page, 4);
      const titles = await cardTitles(page);
      assert.deepEqual([...titles].sort(), ['Apple Cider Doughnuts', 'Blueberry Streusel Muffins', 'Savory Puff Pastry Twists', 'Sourdough English Muffins']);
      await openPopover(page, 'filter-btn', '.filter-popover-wide');
      await page.locator('.filter-popover-wide').getByRole('button', { name: 'Clear all' }).click();
      await closePopover(page, '.filter-popover-wide');
      await waitForCards(page, 11);
    });

    await step('sort by name reorders items inside a lane and Default restores order', async () => {
      await openPopover(page, 'sort-btn', '.sort-popover');
      await page.locator('.sort-popover .popover-option-row').filter({ hasText: 'Name A' }).click();
      const bakingLane = page.locator('[data-testid="group-row"]').first().locator('[data-testid="lane"]').nth(1);
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="group-row"]')[0]?.querySelectorAll('[data-testid="lane"]')[1]?.querySelector('.item-title-btn')?.textContent.trim() === 'Apple Cider Doughnuts',
        null,
        { timeout },
      );
      assert.match(await bakingLane.locator('.item-title-btn').first().innerText(), /Apple Cider Doughnuts/);
      await openPopover(page, 'sort-btn', '.sort-popover');
      await page.locator('.sort-popover .popover-option-row').filter({ hasText: 'Default' }).click();
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="group-row"]')[0]?.querySelectorAll('[data-testid="lane"]')[1]?.querySelector('.item-title-btn')?.textContent.trim() === 'Savory Puff Pastry Twists',
        null,
        { timeout },
      );
    });

    await step('reorders cards within a lane by dropping above a card and persists across reload', async () => {
      const firstGroup = page.locator('[data-testid="group-row"]').first();
      const bakingLane = firstGroup.locator('[data-testid="lane"]').nth(1);
      const apple = bakingLane.locator('[data-testid="item-card"]').filter({ hasText: 'Apple Cider Doughnuts' });
      const savory = bakingLane.locator('[data-testid="item-card"]').filter({ hasText: 'Savory Puff Pastry Twists' });
      const orderInBaking = () => page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="group-row"]')[0]?.querySelectorAll('[data-testid="lane"]')[1]?.querySelectorAll('.item-title-btn') || []).map((el) => el.textContent.trim()).join('|') === 'Apple Cider Doughnuts|Savory Puff Pastry Twists',
        null,
        { timeout },
      );

      // Real drag: drop near the top edge of Savory to insert Apple before it.
      let movedWithMouse = false;
      try {
        await apple.dragTo(savory, { targetPosition: { x: 48, y: 8 }, timeout: 5000 });
        await orderInBaking();
        movedWithMouse = true;
      } catch {
        /* fall through to synthetic drag events below */
      }

      if (!movedWithMouse) {
        const sourceId = await apple.getAttribute('data-item-id');
        await page.evaluate(({ id }) => {
          const card = document.querySelector(`[data-testid="item-card"][data-item-id="${id}"]`);
          const target = Array.from(document.querySelectorAll('[data-testid="item-card"]'))
            .find((el) => el.textContent.includes('Savory Puff Pastry Twists'));
          if (!card || !target) throw new Error('Reorder drag targets not found');
          const rect = target.getBoundingClientRect();
          const dataTransfer = new DataTransfer();
          const options = {
            bubbles: true,
            cancelable: true,
            dataTransfer,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + Math.max(2, rect.height * 0.12),
          };
          card.dispatchEvent(new DragEvent('dragstart', options));
          target.dispatchEvent(new DragEvent('dragover', options));
          target.dispatchEvent(new DragEvent('drop', options));
          card.dispatchEvent(new DragEvent('dragend', options));
        }, { id: sourceId });
        await orderInBaking();
      }

      // Counts did not change and the new order survives a full reload.
      assert.equal((await firstGroup.locator('.lane-count').allInnerTexts())[1], '2');
      assert.equal(await page.locator('[data-testid="item-card"]:visible').count(), 11);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="kanban-view"]', { state: 'visible', timeout: 15000 });
      await page.waitForSelector('[data-testid="item-card"]', { state: 'visible', timeout: 15000 });
      await orderInBaking();
      await waitForCards(page, 11);
    });

    await step('creates a new item with group, status, priority, quantity, due date, assignee and notes', async () => {
      await page.locator('[data-testid="new-item-btn"]').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      await page.fill('#item-title', 'E2E Croissant Box');
      await page.selectOption('#item-group', { label: 'Feb Week 2' });
      await page.selectOption('#item-status', { label: 'Baking' });
      await page.selectOption('#item-priority', { label: 'High' });
      await page.fill('#item-quantity', '1 dozen');
      await page.fill('#item-due-date', '2027-02-11');
      await page.locator('.item-modal .assignee-option').filter({ hasText: 'Grace Holloway' }).click();
      await page.fill('#item-description', 'Created by the end-to-end test.');
      await page.locator('[data-testid="item-save-btn"]').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });
      await waitForCards(page, 12);
      const created = page.locator('[data-testid="item-card"]').filter({ hasText: 'E2E Croissant Box' });
      await created.waitFor({ state: 'visible', timeout });
      const text = await created.innerText();
      assert.match(text, /1 dozen/);
      assert.match(text, /Feb 11/);
      assert.match(text, /Baking/);
      assert.match(text, /Grace Holloway/);
      const weekTwo = page.locator('[data-testid="group-row"]').nth(1);
      assert.equal((await weekTwo.locator('.lane-count').allInnerTexts())[1], '3'); // Baking: 2 -> 3
      assert.equal((await weekTwo.locator('.lane-count').allInnerTexts())[0], '1');
    });

    await step('edits an item, moves it to Delivered and updates lane counts', async () => {
      const created = page.locator('[data-testid="item-card"]').filter({ hasText: 'E2E Croissant Box' });
      await created.locator('.item-title-btn').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      assert.equal(await page.inputValue('#item-title'), 'E2E Croissant Box');
      assert.equal(await page.inputValue('#item-quantity'), '1 dozen');
      assert.equal(await page.inputValue('#item-due-date'), '2027-02-11');
      await page.fill('#item-title', 'E2E Croissant Box (edited)');
      await page.selectOption('#item-status', { label: 'Delivered' });
      await page.locator('[data-testid="item-save-btn"]').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });
      const edited = page.locator('[data-testid="item-card"]').filter({ hasText: 'E2E Croissant Box (edited)' });
      await edited.waitFor({ state: 'visible', timeout });
      await waitForCards(page, 12);
      // Feb Week 2 Delivered lane is now populated (it was 0 before).
      const weekTwo = page.locator('[data-testid="group-row"]').nth(1);
      assert.equal((await weekTwo.locator('.lane-count').allInnerTexts())[3], '1');
      assert.equal((await weekTwo.locator('.lane-count').allInnerTexts())[1], '2');
    });

    await step('drags a card from Gathering ingredients to Delivered and persists the move', async () => {
      await moveCardByDrag(page, 'Cinnamon-Maple Morning Buns', 0, 0, 0, 3);
      const weekOne = page.locator('[data-testid="group-row"]').first();
      const counts = await weekOne.locator('.lane-count').allInnerTexts();
      assert.equal(counts[0], '0');
      assert.equal(counts[3], '3');
      const delivered = weekOne.locator('[data-testid="lane"]').nth(3);
      assert.match(await delivered.innerText(), /Cinnamon-Maple Morning Buns/);
      // Give the PATCH a moment to settle before later reloads.
      await page.waitForTimeout(300);
    });

    await step('adds an item from a lane\'s Add item button with that lane prefilled', async () => {
      const weekTwo = page.locator('[data-testid="group-row"]').nth(1);
      const deliveredLane = weekTwo.locator('[data-testid="lane"]').nth(3);
      await deliveredLane.locator('.lane-add-btn').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      assert.equal(await page.inputValue('#item-title'), '');
      assert.equal(await page.locator('#item-group').evaluate((el) => el.selectedOptions[0]?.textContent.trim()), 'Feb Week 2');
      assert.equal(await page.locator('#item-status').evaluate((el) => el.selectedOptions[0]?.textContent.trim()), 'Delivered');
      await page.fill('#item-title', 'Lane-added Lemon Tart');
      await page.locator('[data-testid="item-save-btn"]').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });
      await waitForCards(page, 13);
      assert.match(await weekTwo.locator('[data-testid="lane"]').nth(3).innerText(), /Lane-added Lemon Tart/);
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="group-row"]'))[1]?.querySelectorAll('.lane-count')[3]?.textContent.trim() === '2',
        null,
        { timeout },
      );
    });

    await step('deletes an item through the edit modal and confirm dialog', async () => {
      const card = page.locator('[data-testid="item-card"]').filter({ hasText: 'Lane-added Lemon Tart' });
      await card.locator('.item-title-btn').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      await page.locator('[data-testid="item-modal"]').getByRole('button', { name: 'Delete item' }).click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout });
      assert.match(await page.locator('#confirm-title').innerText(), /Delete item/);
      assert.match(await page.locator('#confirm-message').innerText(), /Lane-added Lemon Tart/);
      await page.locator('[data-testid="confirm-action-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout });
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });
      await waitForCards(page, 12);
      assert.equal(await page.locator('[data-testid="item-card"]').filter({ hasText: 'Lane-added Lemon Tart' }).count(), 0);
    });

    await step('changes Divide by to Priority, survives a reload and restores Group', async () => {
      await openPopover(page, 'divide-by-btn', '[data-testid="divide-by-menu"]');
      await page.locator('[data-testid="divide-by-menu"] .select-option').filter({ hasText: 'Priority' }).click();
      await waitForVisibleGroupTitles(page, ['High', 'Medium', 'Low']);

      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="kanban-view"]', { state: 'visible', timeout: 15000 });
      await page.waitForSelector('[data-testid="item-card"]', { state: 'visible', timeout: 15000 });
      await waitForCards(page, 12);
      await waitForVisibleGroupTitles(page, ['High', 'Medium', 'Low']);
      assert.ok((await cardTitles(page)).includes('E2E Croissant Box (edited)'));
      assert.ok((await cardTitles(page)).includes('Cinnamon-Maple Morning Buns'));

      await openPopover(page, 'divide-by-btn', '[data-testid="divide-by-menu"]');
      await page.locator('[data-testid="divide-by-menu"] .select-option').filter({ hasText: 'Group' }).click();
      await waitForVisibleGroupTitles(page, ['Feb Week 1', 'Feb Week 2']);
    });

    await step('switches the Kanban column to Priority and back to Status', async () => {
      await openPopover(page, 'kanban-column-btn', '[data-testid="kanban-column-menu"]');
      await page.locator('[data-testid="kanban-column-menu"] .select-option').filter({ hasText: 'Priority' }).click();
      await page.waitForFunction(
        () => {
          const lane = document.querySelectorAll('[data-testid="group-row"]')[0]?.querySelectorAll('[data-testid="lane"]');
          return Array.from(lane || []).slice(0, 3).map((el) => el.querySelector('.lane-title')?.textContent.trim()).join('|') === 'High|Medium|Low';
        },
        null,
        { timeout },
      );
      assert.equal(await page.locator('[data-testid="group-row"] .group-title:visible').count(), 2);
      assert.ok((await page.locator('[data-testid="item-card"] .priority-chip:visible').count()) > 0);

      await openPopover(page, 'kanban-column-btn', '[data-testid="kanban-column-menu"]');
      await page.locator('[data-testid="kanban-column-menu"] .select-option').filter({ hasText: 'Status' }).click();
      await page.waitForFunction(
        () => {
          const lane = document.querySelectorAll('[data-testid="group-row"]')[0]?.querySelectorAll('[data-testid="lane"]');
          return Array.from(lane || []).slice(0, 5).map((el) => el.querySelector('.lane-title')?.textContent.trim()).join('|') === 'Gathering ingredients|Baking|Packing|Delivered|Stuck';
        },
        null,
        { timeout },
      );
      await waitForCards(page, 12);
    });

    await step('toggles Divide by off and on', async () => {
      const divideRow = page.locator('.checkbox-row').first();
      await divideRow.click();
      await page.waitForFunction(
        () => {
          const rows = document.querySelectorAll('[data-testid="group-row"]');
          if (rows.length !== 1 || rows[0].getAttribute('data-row-key') !== 'all') return false;
          const header = rows[0].querySelector('.group-header');
          return !header || header.offsetParent === null;
        },
        null,
        { timeout },
      );
      assert.equal(await page.locator('[data-testid="lane"]:visible').count(), 5);
      assert.equal(await page.locator('[data-testid="item-card"]:visible').count(), 12);
      assert.equal(await page.locator('[data-testid="divide-by-btn"]').isVisible(), false);

      await divideRow.click();
      await waitForVisibleGroupTitles(page, ['Feb Week 1', 'Feb Week 2']);
      assert.equal(await page.locator('[data-testid="lane"]:visible').count(), 10);
      await page.locator('[data-testid="divide-by-btn"]').waitFor({ state: 'visible', timeout });
    });

    await step('switches to the Spring Product Launch board and back', async () => {
      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout });
      await page.locator('.board-menu-item').filter({ hasText: 'Spring Product Launch' }).click();
      await page.waitForFunction(
        () => document.querySelector('[data-testid="board-title"]')?.textContent.includes('Spring Product Launch'),
        null,
        { timeout },
      );
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="item-card"]').length === 8,
        null,
        { timeout },
      );
      assert.deepEqual(await visibleGroupTitles(page), ['Sprint 1', 'Sprint 2']);
      assert.equal(await page.locator('[data-testid="lane"]:visible').count(), 10);
      assert.equal(new URL(page.url()).hash, '#board-2', 'switching boards updates the deep link hash');

      // The hash wins over the browser's last-used board, so a shared link opens
      // the right project even on another machine/profile.
      await page.evaluate(() => localStorage.setItem('boardly.lastBoardId', '1'));
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="kanban-view"]', { state: 'visible', timeout: 15000 });
      await page.waitForFunction(
        () => document.querySelector('[data-testid="board-title"]')?.textContent.includes('Spring Product Launch')
          && document.querySelectorAll('[data-testid="item-card"]').length === 8,
        null,
        { timeout },
      );
      assert.equal(new URL(page.url()).hash, '#board-2');

      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout });
      await page.locator('.board-menu-item').filter({ hasText: 'ABC February Catering' }).click();
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="item-card"]').length === 12
          && document.querySelector('[data-testid="board-title"]')?.textContent.includes('ABC February Catering'),
        null,
        { timeout },
      );
      assert.deepEqual(await visibleGroupTitles(page), ['Feb Week 1', 'Feb Week 2']);
      assert.equal(new URL(page.url()).hash, '#board-1');
    });

    await step('uses Main Table, Group By Status, Grouped by Date and Dashboard views', async () => {
      await page.click('[data-testid="view-tab-main"]');
      await page.locator('[data-testid="table-view"]').waitFor({ state: 'visible', timeout });
      assert.equal(await page.locator('[data-testid="table-row"]:visible').count(), 12);
      const tableText = await page.locator('[data-testid="table-view"]').innerText();
      assert.match(tableText, /Cinnamon-Maple Morning Buns/);
      assert.match(tableText, /Delivered/);

      await page.click('[data-testid="view-tab-by-status"]');
      await page.waitForFunction(
        () => document.querySelectorAll('.table-group-row').length >= 4,
        null,
        { timeout },
      );
      assert.equal(await page.locator('[data-testid="table-row"]:visible').count(), 12);

      await page.click('[data-testid="view-tab-by-date"]');
      await page.waitForFunction(
        () => {
          const first = document.querySelector('.table-group-row .table-group-title');
          return first?.textContent.includes('Feb 1, 2027');
        },
        null,
        { timeout },
      );

      await page.click('[data-testid="view-tab-dashboard"]');
      await page.locator('[data-testid="dashboard-view"]').waitFor({ state: 'visible', timeout });
      await page.waitForTimeout(300);
      const dashboardText = await page.locator('[data-testid="dashboard-view"]').innerText();
      assert.match(dashboardText, /Total items/);
      assert.match(dashboardText, /Items by status/);
      assert.match(dashboardText, /Team workload/);
      assert.match(dashboardText, /Upcoming due dates/);
      assert.equal((await page.locator('.kpi-card').first().locator('.kpi-value').innerText()).trim(), '12');

      await page.click('[data-testid="view-tab-kanban"]');
      await page.waitForSelector('[data-testid="kanban-view"]', { state: 'visible', timeout });
      await waitForCards(page, 12);
    });

    await step('exports the filtered items as a CSV download', async () => {
      await page.locator('.toolbar-more-btn').click();
      await page.locator('.more-menu').waitFor({ state: 'visible', timeout });
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout }),
        page.locator('.more-menu').getByRole('menuitem', { name: 'Export CSV' }).click(),
      ]);
      assert.match(download.suggestedFilename(), /ABC February Catering.*\.csv$/);
      const filePath = await download.path();
      const csv = readFileSync(filePath, 'utf8');
      assert.match(csv.split(/\r?\n/)[0], /^Item,Quantity,Due date,Status,Priority,Group,Assignees$/);
      assert.match(csv, /E2E Croissant Box \(edited\)/);
      assert.match(csv, /Grace Holloway/);
      await page.waitForTimeout(200);
    });

    await step('invites a teammate and makes them available as an assignee', async () => {
      await page.locator('.invite-btn').click();
      await page.locator('[data-testid="invite-modal"]').waitFor({ state: 'visible', timeout });
      await page.fill('#invite-name', 'Jamie Rivera');
      await page.fill('#invite-role', 'QA baker');
      await page.locator('[data-testid="invite-submit-btn"]').click();
      await page.locator('[data-testid="invite-modal"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => /Invite\s*\/\s*7/.test(document.querySelector('.invite-btn')?.textContent || ''),
        null,
        { timeout },
      );
      await page.locator('[data-testid="new-item-btn"]').click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('.item-modal .assignee-option')).some((el) => el.textContent.includes('Jamie Rivera')),
        null,
        { timeout },
      );
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });
    });

    await step('edits teammates inline (including the current user) and removes a teammate with confirmation', async () => {
      await page.locator('.invite-btn').click();
      await page.locator('[data-testid="invite-modal"]').waitFor({ state: 'visible', timeout });

      // Edit Ruby: rename + role, reflected in the team list and on cards.
      let row = page.locator('.invite-person').filter({ hasText: 'Ruby Lancaster' });
      await row.locator('[data-testid="edit-person-btn"]').click();
      await row.locator('[data-testid="edit-person-name"]').waitFor({ state: 'visible', timeout });
      await row.locator('[data-testid="edit-person-name"]').fill('Ruby Stone');
      await row.locator('[data-testid="edit-person-role"]').fill('Head baker');
      await row.locator('[data-testid="edit-person-save"]').click();
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('.invite-person-name')).some((el) => el.textContent === 'Ruby Stone'),
        null,
        { timeout },
      );
      await page.waitForTimeout(350);
      const rubyRow = page.locator('.invite-person').filter({ hasText: 'Ruby Stone' });
      assert.match(await rubyRow.innerText(), /Head baker/);
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="item-card"]')).some((card) => card.textContent.includes('Ruby Stone')),
        null,
        { timeout },
      );
      assert.equal(await page.locator('[data-testid="item-card"]').filter({ hasText: 'Ruby Lancaster' }).count(), 0);

      // The current user cannot be removed (no remove button), but can be renamed.
      let alexRow = page.locator('.invite-person').filter({ hasText: 'Alex Morgan' });
      assert.equal(await alexRow.locator('[data-testid="remove-person-btn"]').isVisible(), false);
      await alexRow.locator('[data-testid="edit-person-btn"]').click();
      await alexRow.locator('[data-testid="edit-person-name"]').fill('Alex Rivera');
      await alexRow.locator('[data-testid="edit-person-save"]').click();
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('.invite-person-name')).some((el) => el.textContent === 'Alex Rivera'),
        null,
        { timeout },
      );
      await page.waitForTimeout(350);
      assert.match(await page.locator('.topbar-avatar').getAttribute('title'), /Alex Rivera/);
      const alexRiveraRow = page.locator('.invite-person').filter({ hasText: 'Alex Rivera' });
      assert.equal(await alexRiveraRow.locator('[data-testid="remove-person-btn"]').isVisible(), false);
      assert.match(await alexRiveraRow.innerText(), /you/i);

      // Remove Miles: confirmation mentions assignments; chips and counts update.
      const milesRow = page.locator('.invite-person').filter({ hasText: 'Miles Whitaker' });
      await milesRow.locator('[data-testid="remove-person-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout });
      assert.match(await page.locator('#confirm-title').innerText(), /Remove teammate/);
      assert.match(await page.locator('#confirm-message').innerText(), /Miles Whitaker/);
      assert.match(await page.locator('#confirm-message').innerText(), /unassigned from 3 items/);
      await page.locator('[data-testid="confirm-action-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('.invite-person-name')).every((el) => el.textContent !== 'Miles Whitaker'),
        null,
        { timeout },
      );
      await page.waitForTimeout(350);
      await page.waitForFunction(
        () => /Invite\s*\/\s*6/.test(document.querySelector('.invite-btn')?.textContent || ''),
        null,
        { timeout },
      );
      assert.equal(await page.locator('[data-testid="invite-modal"]').isVisible(), true);
      const savory = page.locator('[data-testid="item-card"]').filter({ hasText: 'Savory Puff Pastry Twists' });
      assert.ok(!(await savory.innerText()).includes('Miles Whitaker'));
      assert.match(await savory.innerText(), /Grace Holloway/);

      await page.locator('[data-testid="invite-modal"]').getByRole('button', { name: 'Close', exact: true }).click();
      await page.locator('[data-testid="invite-modal"]').waitFor({ state: 'hidden', timeout });
    });

    await step('creates a board, sees its empty template, then deletes it and returns to ABC', async () => {
      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout });
      await page.locator('[data-testid="board-menu"]').getByRole('menuitem', { name: 'New board' }).click();
      await page.locator('[data-testid="board-modal"]').waitFor({ state: 'visible', timeout });
      await page.fill('#board-name', 'E2E Launch');
      await page.locator('.board-modal .emoji-option').filter({ hasText: '🚀' }).click();
      await page.locator('[data-testid="board-save-btn"]').click();
      await page.locator('[data-testid="board-modal"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => document.querySelector('[data-testid="board-title"]')?.textContent.includes('E2E Launch'),
        null,
        { timeout },
      );
      await page.waitForFunction(
        () => document.querySelector('[data-testid="kanban-view"]')?.textContent.includes('This board is ready for its first item'),
        null,
        { timeout },
      );
      assert.equal(await page.locator('[data-testid="item-card"]').count(), 0);
      assert.deepEqual(await visibleGroupTitles(page), ['Phase 1', 'Phase 2']);
      assert.equal(await page.locator('[data-testid="lane"]:visible').count(), 10);

      // Board settings -> rename + icon -> save
      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout });
      await page.locator('[data-testid="board-menu"]').getByRole('menuitem', { name: 'Board settings' }).click();
      await page.locator('[data-testid="board-modal"]').waitFor({ state: 'visible', timeout });
      assert.equal(await page.inputValue('#board-name'), 'E2E Launch');
      await page.fill('#board-name', 'E2E Launch Updated');
      await page.locator('.board-modal .emoji-option').filter({ hasText: '🎨' }).click();
      await page.locator('[data-testid="board-save-btn"]').click();
      await page.locator('[data-testid="board-modal"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => document.querySelector('[data-testid="board-title"]')?.textContent.includes('E2E Launch Updated'),
        null,
        { timeout },
      );
      assert.match(await page.locator('[data-testid="board-title"]').innerText(), /🎨/);

      // Board settings -> delete -> confirmation
      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout });
      await page.locator('[data-testid="board-menu"]').getByRole('menuitem', { name: 'Board settings' }).click();
      await page.locator('[data-testid="board-modal"]').waitFor({ state: 'visible', timeout });
      assert.equal(await page.inputValue('#board-name'), 'E2E Launch Updated');
      await page.locator('[data-testid="board-modal"]').getByRole('button', { name: 'Delete board' }).click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout });
      await page.locator('[data-testid="confirm-action-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => document.querySelector('[data-testid="board-title"]')?.textContent.includes('ABC February Catering'),
        null,
        { timeout },
      );
      await waitForCards(page, 12);
      assert.deepEqual(await visibleGroupTitles(page), ['Feb Week 1', 'Feb Week 2']);
      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout });
      assert.equal(await page.locator('.board-menu-item').count(), 2);
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'hidden', timeout });
    });

    await step('manages phases and columns: add, edit/recolor, reorder and delete with item reassignment', async () => {
      const modal = page.locator('[data-testid="structure-modal"]');
      const phaseRows = () => modal.locator('[data-testid="structure-row"][data-kind="group"]');
      const statusRows = () => modal.locator('[data-testid="structure-row"][data-kind="status"]');
      const visibleRowNames = async (kind) =>
        modal.locator(`[data-testid="structure-row"][data-kind="${kind}"] .structure-name`).allInnerTexts();

      // Open from the board menu.
      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout });
      await page.locator('[data-testid="board-menu-structure"]').click();
      await modal.waitFor({ state: 'visible', timeout });
      assert.equal(await phaseRows().count(), 2);
      assert.equal(await statusRows().count(), 5);
      assert.deepEqual(await visibleRowNames('group'), ['Feb Week 1', 'Feb Week 2']);
      assert.deepEqual(await visibleRowNames('status'), ['Gathering ingredients', 'Baking', 'Packing', 'Delivered', 'Stuck']);

      // Add a phase.
      await modal.locator('[data-testid="new-phase-name"]').fill('Phase 3');
      await modal.locator('[data-testid="add-phase-btn"]').click();
      await phaseRows().filter({ hasText: 'Phase 3' }).waitFor({ state: 'visible', timeout });
      assert.deepEqual(await visibleRowNames('group'), ['Feb Week 1', 'Feb Week 2', 'Phase 3']);

      // Rename + recolor "Feb Week 1" → "Week One".
      let row = phaseRows().filter({ hasText: 'Feb Week 1' });
      await row.locator('[data-testid="structure-edit-btn"]').click();
      // While editing, the row no longer contains the `.structure-name` text, so
      // target the row that hosts the inline edit form instead.
      const editRow = modal.locator('[data-testid="structure-row"][data-kind="group"]').filter({ has: page.locator('.structure-edit-form') });
      await editRow.locator('[data-testid="structure-edit-name"]').waitFor({ state: 'visible', timeout });
      await editRow.locator('[data-testid="structure-edit-name"]').fill('Week One');
      await editRow.locator('.structure-edit-form .color-choice').nth(4).click(); // #e2445c
      await editRow.locator('[data-testid="structure-edit-save"]').click();
      await phaseRows().filter({ hasText: 'Week One' }).waitFor({ state: 'visible', timeout });
      assert.match(await phaseRows().filter({ hasText: 'Week One' }).locator('.structure-swatch').getAttribute('style'), /226|e2445c/i);

      // Reorder: move Phase 3 up, then delete it (empty).
      row = phaseRows().filter({ hasText: 'Phase 3' });
      await row.locator('[data-testid="structure-move-up"]').click();
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="structure-row"][data-kind="group"] .structure-name')).map((el) => el.textContent).join('|') === 'Week One|Phase 3|Feb Week 2',
        null,
        { timeout },
      );
      row = phaseRows().filter({ hasText: 'Phase 3' });
      await row.locator('[data-testid="structure-delete-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout });
      assert.match(await page.locator('#confirm-title').innerText(), /Delete phase/);
      assert.match(await page.locator('#confirm-message').innerText(), /"Phase 3" will be deleted/);
      await page.locator('[data-testid="confirm-action-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="structure-row"][data-kind="group"] .structure-name')).map((el) => el.textContent).join('|') === 'Week One|Feb Week 2',
        null,
        { timeout },
      );
      assert.equal(await modal.isVisible(), true);

      // Add a column and move it up once (above Stuck).
      await modal.locator('[data-testid="new-column-name"]').fill('Blocked');
      await modal.locator('[data-testid="add-column-btn"]').click();
      await statusRows().filter({ hasText: 'Blocked' }).waitFor({ state: 'visible', timeout });
      assert.deepEqual(await visibleRowNames('status'), ['Gathering ingredients', 'Baking', 'Packing', 'Delivered', 'Stuck', 'Blocked']);
      row = statusRows().filter({ hasText: 'Blocked' });
      await row.locator('[data-testid="structure-move-up"]').click();
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="structure-row"][data-kind="status"] .structure-name')).map((el) => el.textContent).join('|') === 'Gathering ingredients|Baking|Packing|Delivered|Blocked|Stuck',
        null,
        { timeout },
      );

      // Delete "Packing" (3 items): confirm mentions moving them to the first remaining column.
      row = statusRows().filter({ hasText: 'Packing' });
      await row.locator('[data-testid="structure-delete-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout });
      assert.match(await page.locator('#confirm-title').innerText(), /Delete column/);
      const message = await page.locator('#confirm-message').innerText();
      assert.match(message, /"Packing" will be deleted/);
      assert.match(message, /3 items will move to "Gathering ingredients"/);
      await page.locator('[data-testid="confirm-action-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="structure-row"][data-kind="status"] .structure-name')).map((el) => el.textContent).join('|') === 'Gathering ingredients|Baking|Delivered|Blocked|Stuck',
        null,
        { timeout },
      );
      assert.equal(await modal.isVisible(), true);
      await modal.locator('[data-testid="structure-done-btn"]').click();
      await modal.waitFor({ state: 'hidden', timeout });

      // The board reflects the changes: renamed phase, new column order and reassigned items.
      await waitForVisibleGroupTitles(page, ['Week One', 'Feb Week 2']);
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('[data-testid="group-row"]')[0]?.querySelectorAll('.lane-title') || []).map((el) => el.textContent.trim()).join('|') === 'Gathering ingredients|Baking|Delivered|Blocked|Stuck',
        null,
        { timeout },
      );
      const weekOne = page.locator('[data-testid="group-row"]').first();
      assert.deepEqual(await weekOne.locator('.lane-count').allInnerTexts(), ['1', '2', '3', '0', '0']);
      const weekTwo = page.locator('[data-testid="group-row"]').nth(1);
      assert.deepEqual(await weekTwo.locator('.lane-title').allInnerTexts(), ['Gathering ingredients', 'Baking', 'Delivered', 'Blocked', 'Stuck']);
      assert.deepEqual(await weekTwo.locator('.lane-count').allInnerTexts(), ['3', '2', '1', '0', '0']);
      assert.match(await weekOne.locator('[data-testid="lane"]').first().innerText(), /Pistachio-Orange Danishes/);
      assert.match(await weekTwo.locator('[data-testid="lane"]').first().innerText(), /Seeded Rye Loaf/);
      assert.match(await weekTwo.locator('[data-testid="lane"]').first().innerText(), /Rosemary Focaccia/);
      await waitForCards(page, 12);

      // Re-open from the sidebar entry point and close it.
      await page.locator('[data-testid="open-structure-btn"]').click();
      await modal.waitFor({ state: 'visible', timeout });
      await modal.locator('[data-testid="structure-done-btn"]').click();
      await modal.waitFor({ state: 'hidden', timeout });
    });

    await step('resets the demo data and restores the original board, team and settings', async () => {
      await page.locator('.toolbar-more-btn').click();
      await page.locator('.more-menu').waitFor({ state: 'visible', timeout });
      await page.locator('.more-menu').getByRole('menuitem', { name: 'Reset demo data' }).click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout });
      await page.locator('[data-testid="confirm-action-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout });
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="item-card"]').length === 11 && !document.querySelector('[data-testid="toast"]')?.textContent.includes('Resetting'),
        null,
        { timeout },
      );
      await page.waitForTimeout(350);
      assert.match(await page.locator('[data-testid="board-title"]').innerText(), /ABC February Catering/);
      assert.deepEqual(await visibleGroupTitles(page), ['Feb Week 1', 'Feb Week 2']);
      assert.match(await page.locator('.invite-btn').innerText(), /Invite\s*\/\s*6/);
      assert.ok(!(await cardTitles(page)).includes('E2E Croissant Box (edited)'));
      assert.equal(await page.locator('[data-testid="divide-by-btn"] .select-value').innerText(), 'Group');
      assert.equal(await page.locator('[data-testid="kanban-column-btn"] .select-value').innerText(), 'Status');
      assert.equal(await page.locator('[data-testid="item-card"] .priority-chip:visible').count(), 0);
    });

    await step('mobile layout starts with the settings drawer closed and opens/closes it on demand', async () => {
      mobileContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
        locale: 'en-US',
        timezoneId: 'America/Bogota',
        isMobile: true,
        hasTouch: true,
      });
      const mobile = await mobileContext.newPage();
      attachErrorCollectors(mobile, errors);
      await mobile.goto(baseUrl, { waitUntil: 'networkidle' });
      await mobile.waitForSelector('[data-testid="kanban-view"]', { state: 'visible', timeout: 15000 });
      await mobile.waitForSelector('[data-testid="item-card"]', { state: 'visible', timeout: 15000 });
      await mobile.waitForTimeout(300);
      assert.equal(await mobile.locator('.widget-sidebar').isVisible(), false);
      const overflow = await mobile.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        win: window.innerWidth,
      }));
      assert.ok(overflow.doc <= overflow.win + 1, `page should not overflow horizontally: ${JSON.stringify(overflow)}`);
      // The active view tab (Kanban) must be scrolled into view on a phone.
      const activeTab = mobile.locator('.view-tab.is-active');
      assert.equal((await activeTab.innerText()).trim(), 'Kanban');
      await activeTab.waitFor({ state: 'visible', timeout });
      const activeBox = await activeTab.boundingBox();
      assert.ok(activeBox && activeBox.x >= -1 && activeBox.x + activeBox.width <= 391, `active tab should be visible: ${JSON.stringify(activeBox)}`);

      await mobile.locator('[data-testid="settings-toggle"]').click();
      await mobile.locator('.widget-sidebar').waitFor({ state: 'visible', timeout });
      await mobile.locator('.sidebar-close').click();
      await mobile.locator('.widget-sidebar').waitFor({ state: 'hidden', timeout });

      await mobile.locator('[data-testid="new-item-btn"]').click();
      await mobile.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout });
      await mobile.keyboard.press('Escape');
      await mobile.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout });
      await mobileContext.close();
      mobileContext = null;
    });

    await step('browser console and page errors stayed empty', async () => {
      assert.deepEqual(errors, []);
    });
  } catch (error) {
    failed = { name: failed?.name || 'uncaught', error };
    try {
      const pages = browser.contexts().flatMap((ctx) => ctx.pages());
      if (pages[0]) {
        mkdirSync(path.join(root, 'test-results'), { recursive: true });
        await pages[0].screenshot({ path: path.join(root, 'test-results', 'e2e-failure.png') }).catch(() => {});
      }
    } catch {
      /* best effort */
    }
    throw error;
  } finally {
    if (mobileContext) await mobileContext.close().catch(() => {});
    if (context) await context.close().catch(() => {});
    await browser.close().catch(() => {});
    await stopServer();
  }

  console.log(`\n${passed.length} end-to-end checks passed.`);
}

main().catch((error) => {
  console.error(`\n✗ E2E failed${failed ? ` at "${failed.name}"` : ''}: ${error.message}`);
  if (error.stack && process.env.E2E_DEBUG) console.error(error.stack);
  process.exit(1);
});
