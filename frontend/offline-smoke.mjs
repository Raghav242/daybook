/* global process, fetch, navigator, console, localStorage */
import { chromium, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'http://127.0.0.1:18563';
const dir = mkdtempSync(join(tmpdir(), 'daybook-offline-'));
const python = process.env.DAYBOOK_PYTHON || resolve('../.venv/Scripts/python.exe');
const options = {
  cwd: '../backend',
  windowsHide: true,
  env: {
    ...process.env,
    DATABASE_URL: 'sqlite:///' + join(dir, 'sample.db').replaceAll('\\', '/'),
    MIGRATION_DATABASE_URL: '',
    FRONTEND_DIST: resolve('dist'),
    CORS_ORIGINS: base,
    SESSION_COOKIE_SECURE: 'false',
  },
};
execFileSync(python, ['-m', 'alembic', 'upgrade', '0007'], options);
const server = spawn(
  python,
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '18563', '--log-level', 'warning'],
  options,
);
server.stderr.pipe(process.stderr);
let browser, page;
try {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw Error('Test server stopped');
    if (await fetch(base + '/api/health').catch(() => null)) break;
    await delay(250);
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(e));
  page.setDefaultTimeout(7000);
  await page.goto(base);
  await page.getByText('Create an account', { exact: true }).click();
  await page.fill('#auth-username', 'offline-test');
  await page.fill('#auth-password', 'isolated-password');
  await page.click('.auth-submit');
  await page.locator('#view-title').waitFor();
  expect(await page.locator('.offline-card, .network-indicator').count()).toBe(0);
  const me = await (await ctx.request.get(base + '/api/auth/me')).json();
  const headers = { 'X-CSRF-Token': me.csrf_token };
  const prior = await (
    await ctx.request.post(base + '/api/groceries', { headers, data: { name: 'Existing grocery' } })
  ).json();
  expect(prior.name).toBe('Existing grocery');
  execFileSync(python, ['-m', 'alembic', 'upgrade', 'head'], options);
  expect(await (await ctx.request.get(base + '/api/groceries/' + prior.id)).json()).toEqual(prior);
  await page.waitForFunction(() => Boolean(localStorage.getItem('daybook.offline.device')));
  await page.goto(base + '/#tasks');
  await page.getByText('All clear.').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await ctx.setOffline(true);
  async function reopen() {
    await page.goto(base + '/#tasks');
    await page.reload();
    await page.locator('.topbar .network-indicator').filter({ hasText: 'Offline' }).waitFor();
  }
  await reopen();
  await page.click('.add-button');
  await page.fill('[name=title]', 'Offline task');
  await page.click('.dialog-actions .primary');
  await page.goto(base + '/#settings');
  await page.getByText(/1 pending/).waitFor();
  await page.close();
  page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await reopen();
  await page.getByText('Offline task', { exact: true }).waitFor();
  await ctx.setOffline(false);
  await page.getByText('Connected', { exact: true }).waitFor();
  await page.locator('.network-indicator').waitFor({ state: 'detached' });
  expect(await page.locator('.offline-card').count()).toBe(0);
  await page.goto(base + '/#settings');
  await page.getByText('Offline access enabled').waitFor();
  const result = await (await ctx.request.get(base + '/api/tasks')).json();
  expect(result.total).toBe(1);
  expect(result.items[0].title).toBe('Offline task');
  await ctx.setOffline(true);
  await page.goto(base + '/#tasks');
  await page.getByLabel('Mark Offline task complete').click();
  await page.goto(base + '/#settings');
  await page.getByText(/1 pending/).waitFor();
  const taskPath = base + '/api/tasks/' + result.items[0].id;
  const edit = await ctx.request.put(taskPath, { headers, data: { title: 'Edited elsewhere' } });
  expect(edit.ok()).toBe(true);
  await ctx.setOffline(false);
  await page.getByText(/Review tasks/).waitFor();
  const other = await (await ctx.request.get(taskPath)).json();
  expect(other.title).toBe('Edited elsewhere');
  expect(other.completed).toBe(false);
  page.on('dialog', (d) => d.accept());
  await page.getByText(/Review tasks/).click();
  await page.getByText('Discard local change').click();
  await page.getByText('Offline access enabled').waitFor();
  await page.goto(base + '/#tasks');
  await page.getByText('Edited elsewhere', { exact: true }).waitFor();
  await ctx.setOffline(true);
  await page.getByLabel('Mark Edited elsewhere complete').click();
  await page.goto(base + '/#settings');
  await page.getByText(/1 pending/).waitFor();
  await ctx.setOffline(false);
  await page.getByText('Offline access enabled').waitFor();
  expect((await (await ctx.request.get(taskPath)).json()).completed).toBe(true);
  console.log('Upgrade, offline reopen, replay, edit and conflict review passed');
} catch (e) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 650));
  throw e;
} finally {
  await browser?.close();
  server.kill();
}
