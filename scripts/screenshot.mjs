#!/usr/bin/env node
/**
 * Capture the Boardly app with the system Chrome via playwright-core.
 *
 * Usage:
 *   node scripts/screenshot.mjs                 # starts a throwaway server and captures the standard set
 *   node scripts/screenshot.mjs --url http://127.0.0.1:3000  # use an already-running server
 *   node scripts/screenshot.mjs --out screenshots/design --only kanban,table,dashboard,states,structure,team,mobile
 *
 * Screenshots land in ./screenshots by default.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function argValue(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index !== -1 ? process.argv[index + 1] : undefined;
}

const args = process.argv.slice(2);
const outDir = path.resolve(root, argValue('out') || 'screenshots');
const only = new Set((argValue('only') || '').split(',').map((v) => v.trim()).filter(Boolean));
const wants = (name) => only.size === 0 || only.has(name);
const externalUrl = argValue('url');
const port = Number(argValue('port') || 4391);
const baseUrl = (externalUrl || `http://127.0.0.1:${port}`).replace(/\/$/, '');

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

async function waitForHealth(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      /* keep waiting */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms.`);
}

let serverProcess = null;

async function startServer() {
  if (externalUrl) return;
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATABASE_PATH: ':memory:' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  serverProcess.stdout.on('data', (chunk) => { log += chunk.toString(); });
  serverProcess.stderr.on('data', (chunk) => { log += chunk.toString(); });
  serverProcess.on('exit', (code) => {
    if (code && code !== 0) console.error(`[screenshot] server exited (${code})\n${log}`);
  });
  await waitForHealth();
}

async function stopServer() {
  if (!serverProcess) return;
  serverProcess.kill();
  serverProcess = null;
}

async function openPage(browser, viewport, options = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'America/Bogota',
    reducedMotion: options.reducedMotion || 'no-preference',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('[screenshot] page error:', error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') console.error('[screenshot] console error:', message.text());
  });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="kanban-view"]', { state: 'visible', timeout: 15000 });
  await page.waitForTimeout(350);
  return { context, page };
}

async function shot(page, name) {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file, animations: 'disabled' });
  console.log(`  ✓ ${path.relative(root, file)}`);
}

async function run() {
  mkdirSync(outDir, { recursive: true });
  await startServer();
  const launchArgs = ['--hide-scrollbars', '--force-color-profile=srgb', '--disable-lcd-text'];
  if (process.env.CI) launchArgs.push('--no-sandbox', '--disable-dev-shm-usage');
  const browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: launchArgs,
  });
  try {
    if (wants('kanban')) {
      const { context, page } = await openPage(browser, { width: 1600, height: 1000 });
      await shot(page, '01-kanban-1600');
      await context.close();

      const hero = await openPage(browser, { width: 1900, height: 913 });
      await shot(hero.page, '02-kanban-1900x913');
      await hero.context.close();

      const mid = await openPage(browser, { width: 1440, height: 900 });
      await shot(mid.page, '03-kanban-1440');
      await mid.context.close();
    }

    if (wants('table')) {
      const { context, page } = await openPage(browser, { width: 1600, height: 1000 });
      await page.click('[data-testid="view-tab-main"]');
      await page.waitForTimeout(300);
      await shot(page, '04-main-table');
      await page.click('[data-testid="view-tab-by-status"]');
      await page.waitForTimeout(300);
      await shot(page, '05-group-by-status');
      await page.click('[data-testid="view-tab-by-date"]');
      await page.waitForTimeout(300);
      await shot(page, '06-grouped-by-date');
      await context.close();
    }

    if (wants('dashboard')) {
      const { context, page } = await openPage(browser, { width: 1600, height: 1000 });
      await page.click('[data-testid="view-tab-dashboard"]');
      await page.waitForTimeout(400);
      await shot(page, '07-dashboard');
      await context.close();
    }

    if (wants('states')) {
      const { context, page } = await openPage(browser, { width: 1600, height: 1000 });
      await page.click('[data-testid="divide-by-btn"]');
      await page.waitForTimeout(250);
      await shot(page, '08-divide-by-menu');
      await page.keyboard.press('Escape');
      await page.click('[data-testid="new-item-btn"]');
      await page.waitForTimeout(300);
      await shot(page, '09-new-item-modal');
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout: 10000 });
      await page.waitForTimeout(200);

      // Activity shortcut on the first card: opens the editor scrolled to Activity.
      await page.locator('[data-testid="item-card"]').first().locator('.card-action').nth(1).click();
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(600);
      await shot(page, '20-item-activity');
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="item-modal"]').waitFor({ state: 'hidden', timeout: 10000 });
      await context.close();
    }

    if (wants('structure')) {
      const { context, page } = await openPage(browser, { width: 1600, height: 1000 });
      await page.locator('[data-testid="board-title"]').click();
      await page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('[data-testid="board-menu-structure"]').click();
      await page.locator('[data-testid="structure-modal"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(400);
      await shot(page, '21-structure-modal');

      // Inline edit of the first phase.
      const phaseRows = page.locator('[data-testid="structure-row"][data-kind="group"]');
      await phaseRows.first().locator('[data-testid="structure-edit-btn"]').click();
      await page.locator('[data-testid="structure-edit-name"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(300);
      await shot(page, '22-structure-edit');
      await page.locator('.structure-edit-form').getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.waitForTimeout(200);

      // Delete confirmation for a column that has items (do not confirm).
      const packingRow = page.locator('[data-testid="structure-row"][data-kind="status"]').filter({ hasText: 'Packing' });
      await packingRow.locator('[data-testid="structure-delete-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(300);
      await shot(page, '23-structure-delete-confirm');
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout: 10000 });
      await context.close();

      const mobile = await openPage(browser, { width: 390, height: 844 });
      await mobile.page.locator('[data-testid="board-title"]').click();
      await mobile.page.locator('[data-testid="board-menu"]').waitFor({ state: 'visible', timeout: 10000 });
      await mobile.page.locator('[data-testid="board-menu-structure"]').click();
      await mobile.page.locator('[data-testid="structure-modal"]').waitFor({ state: 'visible', timeout: 10000 });
      await mobile.page.waitForTimeout(400);
      await shot(mobile.page, '24-structure-mobile');
      await mobile.context.close();
    }

    if (wants('team')) {
      const { context, page } = await openPage(browser, { width: 1600, height: 1000 });
      await page.locator('.invite-btn').click();
      await page.locator('[data-testid="invite-modal"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(350);
      await shot(page, '17-team-modal');

      const rubyRow = page.locator('.invite-person').filter({ hasText: 'Ruby Lancaster' });
      await rubyRow.locator('[data-testid="edit-person-btn"]').click();
      await rubyRow.locator('[data-testid="edit-person-name"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(250);
      await shot(page, '18-team-edit-inline');
      await rubyRow.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.waitForTimeout(250);

      const milesRow = page.locator('.invite-person').filter({ hasText: 'Miles Whitaker' });
      await milesRow.locator('[data-testid="remove-person-btn"]').click();
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(250);
      await shot(page, '19-remove-teammate-confirm');
      await page.keyboard.press('Escape');
      await page.locator('[data-testid="confirm-dialog"]').waitFor({ state: 'hidden', timeout: 10000 });
      await context.close();
    }

    if (wants('mobile')) {
      const mobile = await openPage(browser, { width: 390, height: 844 });
      await shot(mobile.page, '10-mobile-kanban');
      await mobile.context.close();
    }
  } finally {
    await browser.close();
    await stopServer();
  }
}

process.on('SIGINT', async () => {
  await stopServer();
  process.exit(130);
});

run().catch(async (error) => {
  console.error('[screenshot] failed:', error.message);
  await stopServer();
  process.exit(1);
});
