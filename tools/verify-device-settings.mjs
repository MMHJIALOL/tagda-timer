// Open the real app in independent storage contexts. Only the Firebase CDN
// modules are substituted. Every other off-origin request is blocked.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

// With --baseline run from the root of a clean v208 checkout using this script.
const root = resolve('.');
const mime = { '.js':'application/javascript', '.mjs':'application/javascript', '.html':'text/html',
  '.css':'text/css', '.wasm':'application/wasm', '.svg':'image/svg+xml', '.json':'application/json', '.woff2':'font/woff2' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});

const appSdk = 'export const initializeApp = () => ({}), getApp = () => ({});';
const authSdk = `
const auth = { currentUser: { uid: window.testUser, displayName: 'Test' } };
export const getAuth = () => auth, browserLocalPersistence = {}, setPersistence = async () => {};
export const getRedirectResult = async () => null;
export function onAuthStateChanged(a, fn) {
  window.changeUser = uid => { a.currentUser = uid ? { uid, displayName: 'Test' } : null; fn(a.currentUser); };
  queueMicrotask(() => fn(a.currentUser));
}
export const signOut = async () => window.changeUser(null);
`;
const dbSdk = `
export const getDatabase = () => ({}), ref = (db, path = '') => path;
const snap = value => ({ exists: () => value != null, val: () => value });
export const get = async path => snap(await window.readCloud(path));
export const onChildAdded = () => () => {}, onChildChanged = onChildAdded, onChildRemoved = onChildAdded;
const listeners = new Map();
window.receive = (path, value) => listeners.get(path)?.forEach(fn => fn(snap(value)));
window.watching = path => listeners.has(path);
export function onValue(path, fn) {
  if (!listeners.has(path)) listeners.set(path, new Set());
  const callbacks = listeners.get(path);
  callbacks.add(fn);
  get(path).then(s => { if (callbacks.has(fn)) fn(s); });
  return () => callbacks.delete(fn);
}
export const set = (path, value) => window.writeCloud(path, value);
export const remove = path => set(path, null);
export const update = async (path, changes) => {
  for (const [key, value] of Object.entries(changes)) await set(path ? path + '/' + key : key, value);
};
export async function runTransaction(path, change) {
  let before = null;
  for (;;) {
    const next = change(structuredClone(before));
    if (next === undefined) return { committed: false, snapshot: snap(before) };
    const result = await window.writeCloud(path, next, JSON.stringify(before));
    if (result.ok) return { committed: true, snapshot: snap(next) };
    before = result.current;
  }
}
`;
const grid = y => {
  const desktop = { timer: { x: 44, y, w: 90, h: 50 }, scramble: { x: 44, y: 0, w: 90, h: 15 } };
  return { desktop, grids: { desktop: { columns: 178, row: 8 } }, bases: { desktop } };
};
const legacy = { settingsVersion: 10, theme: 'vaporwave', timerSize: 165, showStats: false,
  cubeView: '2D', widgetLayouts: grid(20), reduceEffects: false, bgSat: 1, bgBlur: 11, accent: '#abcdef', inspection: false };
const baseline = process.argv.includes('--baseline');
const read = (data, path) => path.split('/').reduce((v,k) => v?.[k], data) ?? null;
const settings = page => page.evaluate(() => tagdatimer.settings);
const edit = (page, changes) => page.evaluate(async changes => {
  for (const [key, value] of Object.entries(changes)) await tagdatimer.setSetting(key, value);
  await tagdatimer.persist({ immediate: true });
}, changes);
const offline = (page, off) => page.evaluate(off => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: !off });
  dispatchEvent(new Event(off ? 'offline' : 'online'));
}, off);
const idle = page => page.waitForFunction(() => {
  const status = window.sync.getSyncStatus();
  return ['up-to-date', 'unknown'].includes(status.state) && !status.inFlight && status.pending === 0;
});
const waitFor = (page, expected) => page.waitForFunction(obj =>
  Object.entries(obj).every(([key, value]) => tagdatimer.settings[key] === value), expected);
const top = async page => {
  await page.waitForSelector('[data-widget="timer"]');
  return page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() =>
    done(document.querySelector('[data-widget="timer"]').getBoundingClientRect().top)))));
};

async function verify(name, browser, url) {
  const data = { users: { alpha: { settings: structuredClone(legacy) } } };
  const pages = new Set(), writes = [], errors = [];
  async function profile(width, height, touch = false, user = 'alpha') {
    const context = await browser.newContext({ viewport: {width, height}, screen: {width, height},
      hasTouch: touch, serviceWorkers: 'block' });
    await context.addInitScript(user => {
      window.testUser = user;
      localStorage.setItem('tdt-ann', JSON.stringify({
        feedback: { v: 1, answer: 'dismissed', shows: 1 },
        'webcam-replay': { v: 1, answer: 'dismissed', shows: 1 },
        'random-1v1': { v: 2, answer: 'dismissed', shows: 3 },
      }));
      sessionStorage.setItem('tagda:auth:pendingRedirect', '1');
      localStorage.setItem('sync:merged:' + user, '1');
    }, user);
    await context.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === url) return route.continue();
      if (target.origin === 'https://www.gstatic.com' && target.pathname.startsWith('/firebasejs/')) {
        const body = target.pathname.endsWith('firebase-app.js') ? appSdk
          : target.pathname.endsWith('firebase-auth.js') ? authSdk : dbSdk;
        return route.fulfill({ contentType: 'application/javascript', body });
      }
      return route.abort();
    });
    await context.exposeFunction('readCloud', path => read(data, path));
    await context.exposeBinding('writeCloud', async ({page}, path, value, cas) => {
      const current = read(data, path);
      if (cas !== undefined && JSON.stringify(current) !== cas) return { ok: false, current };
      const keys = path.split('/'), key = keys.pop();
      const parent = keys.reduce((v,k) => v[k] ??= {}, data);
      parent[key] = value;
      if (/\/settings/.test(path)) {
        writes.push({ page, path });
        const node = path.split('/').slice(0, 3).join('/');
        await Promise.all([...pages].map(p => p.evaluate(([path, value]) => {
          if (navigator.onLine) window.receive?.(path, value);
        }, [node, read(data, node)]).catch(() => {})));
      }
      return { ok: true };
    });
    return context;
  }
  async function open(context) {
    const page = await context.newPage();
    pages.add(page);
    page.on('close', () => pages.delete(page));
    page.on('pageerror', e => { if (!/ResizeObserver loop/.test(e.message)) errors.push(e.message); });
    page.on('console', m => { if (m.text().startsWith('[sync]')) console.log(name, m.text()); });
    page.setDefaultTimeout(30000);
    await page.goto(url);
    await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble && tagdatimer.layoutStatsReady);
    await page.waitForFunction(() => window.watching?.('users/' + testUser + '/learn'));
    await page.evaluate(async () => { window.sync = await import('/js/sync.js'); });
    await idle(page);
    return page;
  }
  const desktop = await profile(1440, 900), mobile = await profile(390, 844, true);
  const d = await open(desktop);
  await waitFor(d, { theme: 'vaporwave' });
  const p = await open(mobile);
  await waitFor(p, { theme: 'vaporwave' });
  if (!baseline) assert.equal((await settings(p)).widgetLayouts, null, 'first phone launch ignores desktop geometry');
  if (!baseline) assert.equal(writes.length, 0, 'no settings writes on clean sign-in');
  await offline(p, true);
  await edit(p, { reduceEffects: true });
  await p.waitForTimeout(350);
  const pending = await p.evaluate(async () => (await import('/js/sync.js')).getSyncStatus().pending);
  if (baseline) assert.ok(pending > 0);
  else assert.equal(pending, 0);
  await p.close();
  await edit(d, { theme: 'ice', timerSize: 185, showStats: true, widgetLayouts: grid(40) });
  await idle(d);
  const before = await top(d);
  const count = writes.length;
  const phone = await open(mobile);
  await waitFor(phone, { theme: baseline ? 'vaporwave' : 'ice', reduceEffects: true });
  await waitFor(d, { theme: baseline ? 'vaporwave' : 'ice', timerSize: baseline ? 165 : 185, showStats: !baseline });
  const after = await top(d);
  assert.equal((await settings(d)).widgetLayouts.desktop.timer.y, baseline ? 20 : 40);
  assert.equal(before - after, baseline ? 160 : 0);
  if (!baseline) assert.equal(writes.length, count);
  await mkdir('audit-qa', { recursive: true });
  await d.evaluate(() => document.querySelector('.an-x')?.click());
  await d.screenshot({ path: 'audit-qa/' + name + (baseline ? '-before.png' : '-after.png') });
  console.log(name, { pending, before, after, phoneWrites: writes.length - count });
  assert.deepEqual(errors, []);
  if (baseline || process.argv.includes('--repro-only')) return;
  assert.equal((await settings(phone)).widgetLayouts, null);
  assert.notEqual((await settings(d)).reduceEffects, true);
  const alpha = data.users.alpha;
  assert.deepEqual(alpha.settings, legacy);
  const desktopDoc = structuredClone(alpha.settingsV2.desktop);
  await edit(phone, { timerSize: 85, showHistory: false, swipeEdit: false, showStats: false });
  await idle(phone);
  assert.deepEqual(alpha.settingsV2.desktop, desktopDoc);
  const mobileDoc = structuredClone(alpha.settingsV2.mobile);
  const laptop = await open(await profile(1920, 1080));
  const second = await open(await profile(360, 800, true));
  await waitFor(laptop, { theme: 'ice', timerSize: 185, showStats: true });
  await waitFor(second, { timerSize: 85, swipeEdit: false, showHistory: false, accent: '#abcdef' });
  assert.equal((await settings(second)).widgetLayouts, null);
  assert.equal((await settings(laptop)).widgetLayouts.desktop.timer.y, 40);
  assert.equal(await top(laptop), before);

  const openAppearance = async page => {
    await page.evaluate(() => document.getElementById('btn-theme').click());
    await page.waitForSelector('#drawer:not([hidden]) .settings-search-input');
  };
  await openAppearance(phone);
  await edit(d, { bgShader: 'cells', bgSat: 0, bgBlur: 0, bgSpeed: 0, bgDim: 0, accent2: '#ff3355' });
  await waitFor(phone, { bgSat: 0, bgBlur: 0, bgSpeed: 0, bgDim: 0, accent2: '#ff3355', timerSize: 85 });
  const label = (page, key) => page.locator('#drawer [data-search-label="' + key + '"] .range-val').textContent();
  assert.equal(await label(phone, 'Saturation'), '0.00');
  assert.equal(await label(phone, 'Blur'), '0px');
  assert.deepEqual(alpha.settingsV2.mobile, mobileDoc);
  await openAppearance(d);
  await phone.evaluate(() => {
    const slider = document.querySelector('[data-search-label="Saturation"] input');
    slider.value = '0.65';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await edit(phone, { bgBlur: 4, accent: '', autoContrast: false });
  await waitFor(d, { bgSat: 0.65, bgBlur: 4, accent: '', autoContrast: false });
  assert.equal(await label(d, 'Saturation'), '0.65');
  assert.equal(await label(d, 'Blur'), '4px');
  assert.deepEqual(alpha.settingsV2.desktop, desktopDoc);
  await phone.keyboard.press('Escape');
  await d.keyboard.press('Escape');
  await idle(d);
  await idle(phone);
  console.log(name, 'PASS second desktop/phone and both directions of Appearance');

  const steady = writes.length;
  for (const [page, sizes] of [[d, [[1101,760],[1100,760],[861,720],[860,720],[640,800],[1440,900]]],
    [phone, [[844,390],[390,844]]]]) {
    for (const [width,height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h, [width,height]);
      assert.equal((await settings(page)).timerSize, page === d ? 185 : 85);
    }
  }
  await d.waitForTimeout(350);
  assert.equal(await top(d), before);
  assert.equal(writes.length, steady, 'resize never edits a profile');
  await edit(laptop, { widgetLayouts: grid(35) });
  await d.waitForFunction(() => tagdatimer.settings.widgetLayouts.desktop.timer.y === 35);
  assert.equal(await top(d), before - 40);
  assert.deepEqual(alpha.settingsV2.mobile, mobileDoc);
  await laptop.close();
  await second.close();

  // Two overlapping offline edits, and a disjoint field on each side.
  const old = structuredClone(alpha.settingsV2);
  for (const [first,last,theme] of [[d,phone,'paper'],[phone,d,'terminal']]) {
    await offline(d, true);
    await offline(phone, true);
    await edit(d, { theme: 'paper', bgSpeed: 1.5, timerSize: 150 });
    await edit(phone, { theme: 'terminal', bgDim: 0.2, timerSize: 95 });
    await offline(first, false);
    await idle(first);
    await offline(last, false);
    await idle(last);
    // A resumed subscription delivers current state followed by a delayed duplicate.
    for (const page of [d,phone]) {
      await page.evaluate(([now, old]) => {
        for (const snapshot of [now, now, old]) receive('users/alpha/settingsV2', snapshot);
      }, [alpha.settingsV2, old]);
      await waitFor(page, { theme, bgSpeed: 1.5, bgDim: 0.2, timerSize: page === d ? 150 : 95 });
    }
  }
  const tab = await open(desktop);
  await waitFor(tab, { timerSize: 150, theme: 'terminal' });
  await edit(tab, { showStats: false });
  await waitFor(d, { showStats: false });
  await idle(tab);
  await tab.close();
  console.log(name, 'PASS rotation, breakpoints, layout propagation, both reconnect orders and tabs');

  // Legacy multi-location updates must retain unrelated records on recovery.
  const checkpoint = structuredClone(alpha.settingsV2);
  await phone.evaluate(async () => {
    const { LocalMetadata } = await import('/js/db.js');
    await LocalMetadata.updateQueue(entries => [...entries,
      { id: 'stale', kind: 'set', path: 'users/alpha/settings', value: { theme: 'carbon', timerSize: 75 } },
      { id: 'mixed', kind: 'update', updates: { 'users/alpha/settings/inspection': true,
        'users/alpha/kv/xp1Settings': { view: 'net' } } }]);
  });
  await phone.close();
  alpha.settings = { theme: 'carbon', timerSize: 75, bgBlur: 19 }; // old tab
  const relaunched = await open(mobile);
  await waitFor(relaunched, { theme: 'terminal', bgBlur: 4, timerSize: 95, reduceEffects: true });
  assert.deepEqual(alpha.settingsV2, checkpoint);
  assert.equal(alpha.kv.xp1Settings.view, 'net');
  assert.equal(await relaunched.evaluate(async () =>
    (await (await import('/js/db.js')).KV.get('_legacySettings:alpha:stale')).value.theme), 'carbon');
  await relaunched.close();
  await d.reload();
  await d.waitForFunction(() => window.watching?.('users/alpha/learn') && tagdatimer.layoutStatsReady);
  await d.evaluate(async () => { window.sync = await import('/js/sync.js'); });
  await waitFor(d, { theme: 'terminal', timerSize: 150, inspection: false });
  assert.equal((await settings(d)).widgetLayouts.desktop.timer.y, 35);
  await idle(d);
  assert.deepEqual(alpha.settingsV2, checkpoint);

  // Use a fresh phone-first account with no migrated scopes.
  const tablet = await open(await profile(768, 1024, true, 'beta'));
  await edit(tablet, { theme: 'ice', timerSize: 80, showHint: false });
  await idle(tablet);
  assert.equal(data.users.beta.settingsV2.desktop, undefined);
  const pc = await open(await profile(1440, 900, false, 'beta'));
  await waitFor(pc, { theme: 'ice', timerSize: 100, showHint: true });
  await edit(pc, { timerSize: 130 });
  await idle(pc);
  await tablet.setViewportSize({width:1024,height:768});
  assert.equal((await settings(tablet)).timerSize, 80);
  await offline(tablet, true);
  await edit(tablet, { theme: 'paper' });
  await tablet.evaluate(() => { changeUser(null); changeUser('alpha'); });
  await tablet.waitForFunction(() => window.watching?.('users/alpha/learn'));
  await offline(tablet, false);
  await waitFor(tablet, { theme: 'terminal', timerSize: 95 });
  assert.deepEqual(alpha.settingsV2, checkpoint);
  await tablet.evaluate(() => changeUser('beta'));
  await waitFor(pc, { theme: 'paper' });
  await tablet.close();
  await pc.close();

  // Exercise the running app and compare full local backup records byte for byte.
  await d.bringToFront();
  await d.keyboard.press('Space');
  await d.waitForTimeout(750);
  await d.keyboard.press('Space');
  await d.waitForFunction(() => tagdatimer.solves.length > 0);
  await d.waitForTimeout(500); // the timer ignores stray stop keys for 400ms
  await d.keyboard.press('2');
  await d.waitForFunction(() => tagdatimer.solves.at(-1)?.penalty === '+2');
  await d.keyboard.press('d');
  await d.waitForFunction(() => tagdatimer.solves.at(-1)?.penalty === 'DNF');
  await d.evaluate(async () => {
    const id = tagdatimer.session.id;
    await tagdatimer.newSession();
    await tagdatimer.switchSession(id);
  });
  await idle(d);
  const history = () => d.evaluate(async () => {
    const { solves, sessions } = await (await import('/js/db.js')).exportAll();
    return { solves: solves.length, sessions: sessions.length, records: JSON.stringify([solves,sessions]) };
  });
  const prior = await history();
  assert.ok(prior.solves > 0 && prior.sessions > 1);
  const cloud = JSON.stringify([alpha.solves,alpha.sessions]);
  await edit(d, { bgSat: 1, timerSize: 125 });
  await idle(d);
  assert.deepEqual(await history(), prior);
  assert.equal(JSON.stringify([alpha.solves,alpha.sessions]), cloud);
  assert.deepEqual(errors, []);
  console.log(name, 'PASS legacy recovery, phone-first, account switch, timer, penalties, sessions and backup');
}
// PWA-like cold launches through the manifest's start_url. No Firebase
// credentials are needed to verify local journaling while the SDK is offline.
async function offlineLaunch(browser, url) {
  const context = await browser.newContext();
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === url
      ? route.continue() : route.abort());
    const launch = async () => {
      const page = await context.newPage();
      await page.goto(url + '/');
      await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble);
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      return page;
    };
    const guest = await launch();
    await edit(guest, { timerSize: 115, theme: 'paper' });
    await guest.waitForFunction(() => window.tagdatimer.settings.theme === 'paper');
    await guest.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const { KV } = await import('/js/db.js');
      if ((await KV.get('settings')).timerSize !== 115) throw new Error('guest save failed');
    });
    await context.setOffline(true);
    await guest.close();
    const cached = await launch();
    await waitFor(cached, { timerSize: 115, theme: 'paper' });
    await cached.evaluate(async () => {
      const { FIREBASE_CONFIG } = await import('/js/raceapp.js');
      localStorage.setItem('firebase:authUser:' + FIREBASE_CONFIG.apiKey + ':tagda-sync', JSON.stringify({ uid: 'offline' }));
    });
    await cached.close();
    const signed = await launch();
    await edit(signed, { timerSize: 120, bgBlur: 0, reduceEffects: true });
    await signed.close();
    const reopened = await launch();
    await waitFor(reopened, { timerSize: 120, bgBlur: 0, reduceEffects: true });
    const keys = await reopened.evaluate(async () => {
      const { KV } = await import('/js/db.js');
      return Object.keys((await KV.get('_settingsV2:offline:desktop')).pending).sort();
    });
    assert.deepEqual(keys, ['bgBlur', 'timerSize']);
    console.log('PASS Chromium service worker guest and persisted-account cold launches offline');
  } finally { await context.close(); }
}

await new Promise(done => server.listen(0, '127.0.0.1', done));
try {
  for (const name of (process.env.TAGDA_BROWSER_CHANNELS || 'chromium,firefox,webkit').split(',')) {
    const engine = {chromium, firefox, webkit}[name];
    const browser = await (engine || chromium).launch(engine ? {} : { channel: name });
    const url = 'http://127.0.0.1:' + server.address().port;
    try {
      if (!process.argv.includes('--offline-only')) await verify(name, browser, url);
      if (name === 'chromium' && !baseline && !process.argv.includes('--repro-only')) await offlineLaunch(browser, url);
    }
    finally { await browser.close(); }
  }
} finally { server.close(); }
