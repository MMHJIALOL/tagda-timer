// node tools/verify-wrapped.cjs http://127.0.0.1:8765 [chromium|firefox|webkit]
// Add --large for module-worker, fallback, cancellation and 100k/offline checks.
// No saved browser profiles or live accounts. Use an isolated local checkout.
const assert = require('node:assert/strict');
const runner = require(process.env.TAGDA_PLAYWRIGHT_PATH || '@playwright/test');
const base = (process.argv[2] || 'http://127.0.0.1:8765').replace(/\/$/, '');
// The song is the one thing the recap fetches from outside. Match both addresses
// whole, so anything extra in them (a name, a time, an id) still fails.
const isSong = href => href === 'https://www.youtube.com/iframe_api' ||
  href.replace(/&mute=1$/, '') === 'https://www.youtube-nocookie.com/embed/SWOUqPpYDT8?autoplay=1&start=100&playsinline=1&rel=0&enablejsapi=1&origin=' + encodeURIComponent(new URL(base).origin);
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw Error('Local QA only');
const engine = process.argv.slice(3).find(arg => !arg.startsWith('--')) || 'chromium';
const large = process.argv.includes('--large');
const dialog = 'dialog.tdw-dialog[open]';
const slide = name => dialog + ' [data-slide="' + name + '"]';
const start = async page => {
  await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble && tagdatimer.layoutStatsReady);
  await page.evaluate(async () => {
    document.querySelectorAll('.an-dlg[open]').forEach(d => d.dispatchEvent(new Event('cancel', { cancelable: true })));
    await document.fonts.ready;
  });
};

// 50 solves over two sessions and two months: 20 s in January, 15 s in
// February. The current session also has a solve from 2025.
async function seed(page, count) {
  await page.evaluate(async n => {
    const { Sessions, Solves } = await import('/js/db.js');
    const app = tagdatimer;
    if (!n) return;
    const other = { ...app.session, id: 'fixture-other', name: 'private-session-qa' };
    if (n > 25) await Sessions.put(other);
    const rows = Array.from({ length: n }, (_, i) => ({
      id: 'fixture-' + i, sessionId: i < 25 ? app.session.id : other.id, event: '333', mode: 'wca',
      timeMs: i < 31 ? 20000 : 15000, penalty: 'none', scramble: 'R U F', comment: 'private-comment-qa',
      createdAt: Date.UTC(2026, 0, 1 + i, 5),
    }));
    await Solves.putMany([...rows, { ...rows[0], id: 'old', createdAt: Date.UTC(2025, 11, 31, 18, 29), timeMs: 1234 }]);
    await app.reload();
  }, count);
}

const snapshot = page => page.evaluate(async () => ({
  solves: await tagdatimer.allSolves(), sessions: tagdatimer.sessions,
  settings: tagdatimer.settings, scramble: tagdatimer.scramble.scramble,
}));

async function openStats(page) {
  if (await page.locator('#ph-dock').isVisible()) {
    await page.locator('.ph-tab[data-tab="times"]').tap();
    await page.locator('.ph-charts:visible').first().tap();
  } else {
    if (await page.locator('#btn-menu').isVisible()) await page.locator('#btn-menu').click();
    await page.locator('#btn-stats').click();
  }
  await page.locator('#btn-wrapped').waitFor();
}

async function openPalette(page) {
  await page.keyboard.press('Control+k');
  await page.locator('#pal-input').fill('wrapped');
  await page.locator('#pal-list .cursor').filter({ hasText: /wrapped/i }).waitFor();
  await page.locator('#pal-input').press('Enter');
}

async function verifySlide(page, name, reduced, count) {
  const current = page.locator(slide(name));
  await current.waitFor();
  await page.waitForFunction(() => !document.querySelector('dialog.tdw-moving'));
  const state = await page.locator(dialog).evaluate(async d => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = d.getBoundingClientRect();
    return {
      text: d.innerText,
      overflow: d.scrollWidth - d.clientWidth,
      inside: box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1,
      focused: d.contains(document.activeElement),
      moving: d.getAnimations({ subtree: true }).some(a =>
        a.playState === 'running' && a.effect.getComputedTiming().duration > 100),
    };
  });
  assert.ok(state.inside && state.overflow <= 1, name + ' fits viewport');
  assert.ok(state.focused, name + ' keeps keyboard focus inside the dialog');
  if (reduced) assert.equal(state.moving, false, name + ' respects reduced motion');
  assert.doesNotMatch(state.text, /private-\w+-qa|NaN|undefined|Infinity/);
  if (name === 'cover') assert.match(state.text, /2026/);
  if (name === 'progress' && !large) assert.match(state.text, /5\.00 seconds\s+faster[\s\S]*20\.00s[\s\S]*15\.00s/i);
  if (name === 'calendar') assert.equal(await page.locator(dialog + ' .tdw-days i').count(), 365);
  if (name === 'events') assert.match(state.text, /every attempt was 3×3/i);
  if (name === 'card') await page.locator(dialog + ' .tdw-save:enabled').waitFor();
}

async function run(browser, { label, width, height, count, signed = false, offline = false, reduced = false, keyboard = false }) {
  const context = await browser.newContext({
    // Service workers can bypass request interception. The offline case also
    // blocks all non-loopback traffic at the browser proxy boundary.
    ...(offline ? { proxy: { server: 'http://127.0.0.1:1', bypass: 'localhost,127.0.0.1' } } : {}),
    viewport: { width, height }, hasTouch: width < 1024, timezoneId: 'Asia/Kolkata',
    reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: offline ? 'allow' : 'block',
  });
  const errors = [], violations = [];
  let auditing = false;
  // Existing idle reads from wireConfig(), wireAnnouncements(), startNews().
  const backgroundRead = /^\/(?:announcements|config|changelog)\.json$/;
  try {
    // Make outside services unreachable, including Firebase. For the signed-in
    // path only, override the auth boundary, not the app's recap/read logic.
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route(/^https?:/, async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== base) {
        if (backgroundRead.test(url.pathname)) return route.fulfill({ body: 'null' });
        return route.abort();
      }
      if (signed && url.pathname === '/js/sync-auth.js') {
        const response = await route.fetch({ maxRedirects: 0 });
        const source = await response.text();
        const body = source.replace('export function currentUser() {', '$& return { uid: "private-user-qa", displayName: "Asha private-surname-qa", email: "private-email-qa" };');
        assert.notEqual(body, source, 'auth test seam still exists');
        return route.fulfill({ response, body });
      }
      return route.continue();
    });
    context.on('request', req => {
      if (!auditing) return;
      const url = new URL(req.url());
      // The timer itself preloads the public Firebase SDK on the first key/pointer.
      // These requests remain blocked. Ignore only the static SDK load or its numbered retry.
      if (req.method() === 'GET' && /^https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-(?:database|app|auth)\.js(?:\?retry=\d+)?$/.test(req.url())) return;
      if (req.method() === 'GET' && isSong(req.url())) return;
      if (req.method() !== 'GET' || /private-|fixture-/.test(req.url()) ||
          (url.origin !== base && !backgroundRead.test(url.pathname))) {
        violations.push(req.method() + ' ' + url.pathname);
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-12-17T10:00:00Z'));
    // The built-in webcam announcement otherwise sits over the tablet Stats menu.
    await page.addInitScript(() => {
      if (window !== top) return; // the song's frame has no storage here
      const dismissed = { v: 1, answer: 'dismissed', shows: 1 };
      localStorage.setItem('tdt-ann', JSON.stringify({ 'webcam-replay': dismissed, feedback: dismissed }));
    });
    await page.goto(base);
    await start(page);
    await seed(page, count);
    if (offline) {
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.waitForFunction(async () => {
        const { APP_VERSION } = await import('/js/version.js');
        const names = ['/js/wrapped.js', '/js/wrapped-ui.js', '/js/wrapped-metrics.js',
          '/js/wrapped-share.js', '/js/wrapped-cube.js', '/js/wrapped-music.js', '/css/wrapped.css?v=' + APP_VERSION];
        return (await Promise.all(names.map(u => caches.match(u)))).every(Boolean);
      }, null, { timeout: 30000 });
      await context.setOffline(true);
      await page.reload();
      await start(page);
      assert.equal(await page.evaluate(() => navigator.onLine), false);
    } else {
      await openStats(page);
    }
    assert.equal(await page.evaluate(async () => (await import('/js/sync-auth.js')).currentUser()?.uid ?? null),
      signed ? 'private-user-qa' : null);
    const before = await snapshot(page);
    await page.evaluate(() => {
      window.qaWrites = [];
      for (const [proto, methods] of [
        [IDBObjectStore.prototype, ['add', 'put', 'delete', 'clear']],
        [Storage.prototype, ['setItem', 'removeItem', 'clear']],
      ]) for (const method of methods) {
        const original = proto[method];
        proto[method] = function (...args) {
          // The pre-existing ScrambleQueue warms other puzzles in the background.
          // tdt-opened only notes that Wrapped was seen, so its popup stops.
          if (!(method === 'setItem' && ['tagda.readyScrambles', 'tdt-opened'].includes(args[0])))
            window.qaWrites.push([method, this.name || String(args[0]).split(':')[0]]);
          return original.apply(this, args);
        };
      }
    });
    auditing = true;
    if (offline) await openPalette(page);
    else if (keyboard) await page.locator('#btn-wrapped').press('Enter');
    else if (width < 1024) await page.locator('#btn-wrapped').tap();
    else await page.locator('#btn-wrapped').click();
    const slides = !count ? ['empty'] : ['cover', 'time', 'calendar', 'events', ...(count >= 50 ? ['progress'] : []), 'card'];
    await verifySlide(page, slides[0], reduced, count);
    const intro = await page.locator(dialog).innerText();
    if (signed) assert.doesNotMatch(intro, /This browser/i);
    else assert.match(intro, /This browser/i);
    // First name only when signed in. A guest without a username stays nameless.
    if (count) assert.match(intro, signed ? /Asha, your year/ : /(^|\n)Your year/);
    if (count) assert.match(intro, new RegExp(count + '\\s+finish', 'i'));
    if (keyboard) {
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('d');
      await page.keyboard.press('Delete');
      await page.keyboard.press('Control+k');
      assert.equal(await page.locator('#palette').isVisible(), false);
      await page.locator(dialog + ' .tdw-next').press('Space');
      await verifySlide(page, 'time', reduced, count);
      await page.keyboard.press('ArrowLeft');
      await verifySlide(page, 'cover', reduced, count);
      await page.keyboard.press('End');
      await verifySlide(page, 'card', reduced, count);
      await page.keyboard.press('Home');
      await verifySlide(page, 'cover', reduced, count);
    }
    for (const name of slides.slice(1)) {
      if (keyboard) await page.keyboard.press('ArrowRight');
      else if (width < 1024) await page.locator(dialog + ' .tdw-next').tap();
      else await page.locator(dialog + ' .tdw-next').click();
      await verifySlide(page, name, reduced, count);
    }
    if (!reduced && slides.length > 4) {
      // Quick presses during a turn must still end on the last chapter asked for.
      await page.keyboard.press('Home');
      await verifySlide(page, slides[0], reduced, count);
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
      await verifySlide(page, slides[3], reduced, count);
    }
    if (keyboard) await page.keyboard.press('Escape');
    else if (signed) await page.evaluate(() => window.dispatchEvent(new Event('sync:identity-changed')));
    else await page.locator(dialog + ' .tdw-close').click();
    await page.locator(dialog).waitFor({ state: 'hidden' });
    auditing = false;
    if (keyboard) assert.equal(await page.evaluate(() => document.activeElement.id), 'btn-wrapped');
    assert.deepEqual(await snapshot(page), before, 'opening/closing must not change history, settings or scramble');
    assert.deepEqual(await page.evaluate(() => window.qaWrites), [], 'no persistent writes');
    assert.deepEqual(violations, [], 'no network disclosure');
    if (keyboard) {
      if (await page.locator('#drawer').isVisible()) await page.locator('#drawer-close').click();
      // Only customize the disposable timer after the read-only audit: settings
      // persist on a debounce and must not overlap the recap's write detector.
      const initial = await page.evaluate(async () => {
        for (const [key, value] of Object.entries({ holdTime: 0, confirmShortSolves: false, soundOnPB: false, inspection: false })) {
          await tagdatimer.setSetting(key, value);
        }
        return tagdatimer.solves.length;
      });
      await page.keyboard.press('Space');
      await page.waitForFunction(() => document.body.classList.contains('timing'));
      await page.waitForTimeout(200);
      await page.keyboard.press('Space');
      await page.waitForFunction(n => tagdatimer.solves.length === n + 1, initial);
      assert.equal(await page.evaluate(() => tagdatimer.solves.at(-1).scramble), before.scramble);
    }
    assert.deepEqual(errors, []);
    console.log('PASS ' + engine + ': ' + label + ' ' + width + 'x' + height + ' (' + slides.length + (slides.length === 1 ? ' chapter)' : ' chapters)'));
  } finally {
    await context.close();
  }
}


const WORKER_THRESHOLD = 5000;
async function runLarge(browser, { label, count = 15000, offline = false, mode = 'pass' }) {
  const context = await browser.newContext({
    ...(offline ? { proxy: { server: 'http://127.0.0.1:1', bypass: 'localhost,127.0.0.1' } } : {}),
    viewport: { width: 1366, height: 768 }, timezoneId: 'Asia/Kolkata', reducedMotion: 'reduce',
    serviceWorkers: offline ? 'allow' : 'block',
  });
  try {
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route(/^https?:/, route => new URL(route.request().url()).origin === base
      ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    await page.clock.setFixedTime(new Date('2026-12-17T10:00:00Z'));
    await page.addInitScript(() => {
      if (window !== top) return; // the song's frame has no storage here
      const dismissed = { v: 1, answer: 'dismissed', shows: 1 };
      localStorage.setItem('tdt-ann', JSON.stringify({ 'webcam-replay': dismissed, feedback: dismissed }));
    });
    await page.goto(base);
    await start(page);
    if (offline) {
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.waitForFunction(async () => {
        const { APP_VERSION } = await import('/js/version.js');
        const names = ['/js/wrapped.js', '/js/wrapped-ui.js', '/js/wrapped-metrics.js', '/js/wrapped-share.js',
          '/js/wrapped-worker.js', '/js/wrapped-cube.js', '/js/wrapped-music.js', '/css/wrapped.css?v=' + APP_VERSION];
        return (await Promise.all(names.map(u => caches.match(u)))).every(Boolean);
      });
      await context.setOffline(true);
      await page.reload();
      await start(page);
      assert.equal(await page.evaluate(() => navigator.onLine), false);
    }

    await page.evaluate(async ({ count, mode }) => {
      const { Solves, Sessions } = await import('/js/db.js');
      // No profile import or real data. The read adapters return controlled synthetic
      // results only, so we don't time database seeding or load 100k into the timer UI.
      const rows = Array.from({ length: count - 1 }, (_, i) => ({
        id: 'synthetic-' + i, sessionId: 'synthetic-session', event: '333', mode: 'wca',
        timeMs: i % 2 ? 15000 : 20000, penalty: 'none',
        createdAt: Date.UTC(2026, i % 2, 1) + i * 1000, inspectionMs: 4000,
        scramble: 'private-worker-poison', comment: 'private-worker-poison',
        ownerUid: 'private-worker-poison', smartCube: ['private-worker-poison'],
        caseId: i === 100 ? 'private-worker-poison' : undefined,
      }));
      rows.push({ ...rows[0], id: 'old-2025', timeMs: 1111, createdAt: Date.UTC(2025, 11, 31, 18, 29) });
      const sessions = [{ id: 'synthetic-session', event: '333', name: 'private-worker-poison' }];
      Solves.all = async () => rows;
      Sessions.all = async () => sessions;

      const NativeWorker = Worker;
      window.workerAudit = { workers: [], mode };
      const isWrapped = url => new URL(url, location.href).pathname === '/js/wrapped-worker.js';
      const guarded = new Proxy(NativeWorker, { construct(Target, args) {
        if (!isWrapped(args[0])) return new Target(...args);
        const stats = { type: args[1]?.type, sent: 0, received: 0, failures: 0, terminations: 0,
          batches: [], finals: 0, afterFinal: 0, privateContent: false, inputCount: 0, solveKeys: [], sessionKeys: [] };
        workerAudit.workers.push(stats);
        // Real module worker for computation; controllably stalled handle for
        // cancellation cases, with the same event interface as a platform Worker.
        const behavior = workerAudit.mode;
        if (behavior === 'no-worker') throw new Error('Synthetic Worker construction failure');
        const worker = behavior === 'hold' ? new EventTarget() : new Target(...args);
        worker.addEventListener('message', e => {
          stats.received++;
          stats.summary = e.data.metrics ? {
            attempts: e.data.metrics.attemptCount,
            medians: e.data.metrics.progress.points.map(p => p.medianMs),
          } : null;
        });
        worker.addEventListener('error', () => stats.failures++);
        const postMessage = worker.postMessage?.bind(worker);
        const terminate = worker.terminate?.bind(worker);
        worker.postMessage = (message, ...rest) => {
          stats.sent++;
          if (stats.finals) stats.afterFinal++;
          if (message.done) {
            stats.finals++;
            stats.sessionKeys = [...new Set(message.sessions.flatMap(s => Object.keys(s)))].sort();
            stats.finalKeys = Object.keys(message).sort();
          } else {
            stats.batches.push(message.solves.length);
            stats.inputCount += message.solves.length;
            stats.solveKeys = [...new Set([...stats.solveKeys, ...message.solves.flatMap(s => Object.keys(s))])].sort();
            stats.batchKeys = [...new Set([...(stats.batchKeys || []), ...Object.keys(message)])].sort();
          }
          stats.privateContent ||= JSON.stringify(message).includes('private-worker-poison');
          if (behavior === 'reject-message') throw new Error('Synthetic delivery failure');
          return postMessage?.(message, ...rest);
        };
        worker.terminate = () => { stats.terminations++; return terminate?.(); };
        return worker;
      } });
      window.Worker = guarded;
    }, { count, mode });

    if (mode === 'script-error') await page.route('**/js/wrapped-worker.js', route => route.abort());
    const waitWorker = ({ index = 0, field = 'sent' } = {}) =>
      page.waitForFunction(({ index, field }) => (workerAudit.workers[index]?.[field] ?? 0) > 0, { index, field });
    const audit = () => page.evaluate(() => workerAudit.workers);
    const expectCover = async () => {
      const cover = page.locator(slide('cover'));
      await cover.waitFor();
      await page.waitForFunction(() => !document.querySelector('dialog.tdw-moving'));
      assert.match(await cover.innerText(), new RegExp((count - 1).toLocaleString('en-US') + '\\s+finishes', 'i'));
    };

    await openPalette(page);
    if (mode === 'hold') {
      await waitWorker();
      await page.evaluate(() => window.dispatchEvent(new Event('sync:identity-changed')));
      await waitWorker({ field: 'terminations' });
      assert.equal(await page.locator(dialog).isVisible(), false, 'pending work must not open across accounts');
      await page.evaluate(() => { workerAudit.mode = 'pass'; });
      await openPalette(page);
      await expectCover();
      await page.evaluate(() => {
        workerAudit.mode = 'hold';
        window.dispatchEvent(new Event('sync:remote'));
      });
      await waitWorker({ index: 2 });
      await page.keyboard.press('Escape');
      await page.locator(dialog).waitFor({ state: 'hidden' });
      await waitWorker({ index: 2, field: 'terminations' });
    } else {
      await expectCover();
      await page.keyboard.press('End');
      await verifySlide(page, 'card', true, count - 1);
      await page.keyboard.press('Escape');
    }

    const workers = await audit();
    if (count < WORKER_THRESHOLD) assert.equal(workers.length, 0, 'small history stays on the main path');
    else assert.ok(workers.length >= 1, 'large history chooses the worker');
    for (const worker of workers) {
      assert.equal(worker.type, 'module');
      if (mode === 'no-worker') continue;
      assert.equal(worker.afterFinal, 0, 'final envelope is last');
      assert.ok(worker.batches.length > 0);
      assert.ok(worker.batches.every(size => size > 0 && size <= 2000), 'bounded solve batches');
      assert.deepEqual(worker.batchKeys, ['solves']);
      assert.equal(worker.sent, worker.batches.length + worker.finals);
      if (worker.finals) assert.deepEqual(worker.finalKeys, ['done', 'now', 'sessions', 'timeZone', 'year']);
      if (worker.received) {
        assert.equal(worker.finals, 1);
        assert.ok(worker.inputCount === count || worker.inputCount === count - 1);
      } else {
        assert.ok(worker.inputCount <= count, 'aborted send cannot duplicate input');
      }
      assert.equal(worker.privateContent, false);
      assert.ok(worker.solveKeys.every(k => ['id', 'sessionId', 'event', 'mode', 'createdAt',
        'timeMs', 'penalty', 'penaltyUpdatedAt', 'fmcMoves', 'inspectionMs', 'caseId', 'relay'].includes(k)));
      assert.ok(worker.sessionKeys.every(k => ['id', 'event', 'relay'].includes(k)));
      assert.equal(worker.terminations, 1);
      if (worker.received) assert.deepEqual(worker.summary, { attempts: count - 1, medians: [20000, 15000] });
      if (mode === 'script-error') assert.equal(worker.failures, 1);
    }
    if ((mode === 'pass' && count >= WORKER_THRESHOLD) || mode === 'hold') {
      assert.equal(workers.filter(w => w.received === 1).length, 1, 'worker actually delivered the aggregate');
    }
    console.log('PASS ' + engine + ': ' + label + ' (' + count + ' synthetic rows)');
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await runner[engine].launch({ headless: true });
  try {
    const cases = [
      { label: 'guest, empty', width: 320, height: 568, count: 0, reduced: true },
      { label: 'guest, short history', width: 390, height: 844, count: 1 },
      { label: 'account fixture, multi-session, identity switch', width: 820, height: 1024, count: 50, signed: true, reduced: true },
      { label: 'keyboard, shortcut isolation, next solve', width: 1366, height: 768, count: 50, keyboard: true, reduced: true },
    ];
    if (engine === 'chromium') cases.unshift({ label: 'offline reload, first open via palette', width: 1200, height: 700, count: 50, offline: true });
    if (large) {
      cases.length = 0;
      cases.push(
        { label: 'large history module worker', count: 15000 },
        { label: 'exact worker threshold', count: WORKER_THRESHOLD },
        { label: 'below threshold', count: WORKER_THRESHOLD - 1 },
        { label: 'worker unavailable fallback', count: WORKER_THRESHOLD, mode: 'no-worker' },
        { label: 'worker script failed fallback', count: WORKER_THRESHOLD, mode: 'script-error' },
        { label: 'postMessage failed fallback', count: WORKER_THRESHOLD, mode: 'reject-message' },
        { label: 'cancel on account change and close', count: 15000, mode: 'hold' },
      );
      if (engine === 'chromium') cases.unshift({ label: 'cold-offline worker', count: 100000, offline: true });
    }
    const failures = [];
    for (const test of cases) {
      try { await (large ? runLarge : run)(browser, test); }
      catch (err) { failures.push(test.label); console.error(test.label, err); }
    }
    assert.deepEqual(failures, []);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
