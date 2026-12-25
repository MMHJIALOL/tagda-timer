// Run against a local static server. Uses an isolated browser profile and a
// simulated Firebase SDK; it never signs into or changes a real account.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAGDA_RUNTIME_MODULES
  ? join(process.env.TAGDA_RUNTIME_MODULES, 'playwright') : 'playwright');
const base = process.env.TAGDA_TEST_URL || 'http://127.0.0.1:5177';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
await context.addInitScript(() => {
  localStorage.setItem('tdt-ann', JSON.stringify({
    feedback: { v: 1, answer: 'dismissed', shows: 1 },
    'webcam-replay': { v: 1, answer: 'dismissed', shows: 1 },
  }));
});
await context.route('**/announcements.json*', route => route.fulfill({ contentType: 'application/json', body: 'null' }));
await context.route('**/config.json*', route => route.fulfill({ contentType: 'application/json', body: 'null' }));
const errors = [];
const page = await context.newPage();
page.on('pageerror', e => errors.push(e.message));
const appSdk = `export const initializeApp = () => ({}); export const getApp = () => ({});`;
const authSdk = `
const auth = { currentUser: null };
export const getAuth = () => auth;
export const browserLocalPersistence = {};
export const setPersistence = async () => {};
export function onAuthStateChanged(a, fn) { window.__changeAuth = u => { a.currentUser = u; fn(u); }; queueMicrotask(() => fn(a.currentUser)); }
export class GoogleAuthProvider {}
export const signInWithPopup = async () => { const user = { uid: 'health-test-user', email: 'health@example.test', displayName: 'Health tester' }; window.__changeAuth(user); return { user }; };
export const signOut = async () => window.__changeAuth(null);
export const getRedirectResult = async () => null;
`;
const dbSdk = `
window.__cloud = { data: {}, sends: [], gate: false, fail: false, waiting: [] };
const cloud = window.__cloud;
export const getDatabase = () => ({});
export const ref = (db, path = '') => ({ path });
const snapshot = value => ({ exists: () => value != null, val: () => value });
export const get = async target => snapshot(cloud.data[target.path] || null);
const send = async (path, value) => {
  cloud.sends.push({ path, value });
  if (cloud.fail) throw { code: 'network/unavailable' };
  if (cloud.gate) await new Promise(resolve => cloud.waiting.push(resolve));
  cloud.data[path] = value;
};
export const set = (target, value) => send(target.path, value);
export const remove = target => send(target.path, null);
export const update = (target, values) => send(target.path, values);
export const runTransaction = async (target, change) => {
  const next = change(cloud.data[target.path] ?? null);
  if (next !== undefined) await send(target.path, next);
  return { committed: next !== undefined, snapshot: snapshot(cloud.data[target.path]) };
};
export const onChildAdded = () => () => {};
export const onChildChanged = () => () => {};
export const onChildRemoved = () => () => {};
export const onValue = (target, fn) => { cloud.listeners ||= {}; cloud.listeners[target.path] = fn; queueMicrotask(() => fn(snapshot(null))); return () => { delete cloud.listeners[target.path]; }; };
`;
await context.route('https://www.gstatic.com/firebasejs/**', async route => {
  const url = route.request().url();
  const body = url.endsWith('firebase-app.js') ? appSdk : url.endsWith('firebase-auth.js') ? authSdk : dbSdk;
  await route.fulfill({ contentType: 'application/javascript', body });
});
try {
  await page.goto(base);
  await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble);
  await page.evaluate(async () => (await import('/js/sync.js')).initSync());
  await page.evaluate(async () => (await import('/js/sync-auth.js')).signIn());
  await page.waitForFunction(() => !!window.__cloud?.listeners?.['users/health-test-user/learn']);
  await page.evaluate(async () => { window.sync = await import('/js/sync.js'); });
  await page.waitForFunction(() => sync.getSyncStatus().state === 'up-to-date');
  await page.evaluate(async () => {
    __cloud.sends.length = 0;
    await tagdatimer.setSetting('inspection', false);
  });
  await page.waitForFunction(() => sync.getSyncStatus().pending === 0);
  const local = await page.evaluate(() => ({ event: tagdatimer.settings.event,
    sends: __cloud.sends.filter(s => s.path.includes('/settings')) }));
  assert.equal(local.sends.length, 1);
  assert.equal(local.sends[0].path, 'users/health-test-user/settingsV2/shared');
  assert.equal(local.sends[0].value.fields.inspection.json, 'false');
  await page.evaluate(() => {
    __cloud.sends.length = 0;
    window.deliver = (revision, theme, inspection, rev) => {
      const shared = { version: 2, revision, fields: {
        theme: { json: JSON.stringify(theme), rev: revision, op: 'theme' + revision },
        inspection: { json: JSON.stringify(inspection), rev, op: 'inspection' + rev },
        event: { json: '"222"', rev, op: 'event' },
      } };
      __cloud.listeners['users/health-test-user/settingsV2']({ val: () => ({ shared }) });
    };
    deliver(2, 'vaporwave', false, 1);
  });
  await page.waitForFunction(() => tagdatimer.settings.theme === 'vaporwave');
  await page.evaluate(() => deliver(1, 'paper', true, 1));
  assert.equal(await page.evaluate(() => tagdatimer.settings.inspection), false);
  assert.equal(await page.evaluate(() => tagdatimer.settings.event), local.event);
  assert.deepEqual(await page.evaluate(() => __cloud.sends), []);
  console.log('PASS real sync listener rejects stale inspection without writing back a snapshot');
  await page.evaluate(() => deliver(3, 'ice', true, 3));
  await page.waitForFunction(() => tagdatimer.settings.theme === 'ice');
  assert.equal(await page.evaluate(() => tagdatimer.settings.inspection), true);
  assert.equal(await page.evaluate(() => tagdatimer.settings.event), local.event);
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => __cloud.sends), []);
  await page.keyboard.press('Space');
  assert.equal(await page.evaluate(() => document.body.classList.contains('inspecting')), true);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log('PASS newer remote inspection reaches the timer without an upload loop');
} finally { await browser.close(); }
