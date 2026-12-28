const assert = require('node:assert/strict');
const { chromium, firefox, webkit, devices } = require(process.env.TAGDA_PLAYWRIGHT_PATH || '@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Use the real effect module and production stylesheet, without account or
// network dependencies. Frame delivery is deliberately bad in the slow case.
const root = path.resolve(__dirname, '..');
const fixture = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/base.css"><link rel="stylesheet" href="/css/wrapped.css"><button id="under">Tap</button><canvas id="confetti"></canvas>`;
const server = http.createServer((req, res) => {
  if (req.url === '/confetti-fixture') { res.setHeader('Content-Type', 'text/html'); return res.end(fixture); }
  const p = path.join(root, new URL(req.url, 'http://localhost').pathname);
  const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm' }[path.extname(p)];
  if (!p.startsWith(root + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) { res.statusCode = 404; return res.end(); }
  if (type) res.setHeader('Content-Type', type);
  fs.createReadStream(p).pipe(res);
});

const configurations = [
  ['Chromium / Pixel 7', chromium, devices['Pixel 7']],
  ['Chromium / Galaxy S9+', chromium, devices['Galaxy S9+']],
  ['Chromium / Galaxy S9+ landscape', chromium, devices['Galaxy S9+ landscape']],
  ['Chromium / iPad Mini', chromium, devices['iPad Mini']],
  ['Firefox / Android phone', firefox, { viewport: { width: 360, height: 800 }, hasTouch: true, deviceScaleFactor: 3 }],
  ['Firefox / Android landscape', firefox, { viewport: { width: 800, height: 360 }, hasTouch: true, deviceScaleFactor: 2 }],
  ['WebKit / iPhone SE', webkit, devices['iPhone SE']],
  ['WebKit / iPhone 13', webkit, devices['iPhone 13']],
  ['WebKit / iPhone 13 landscape', webkit, devices['iPhone 13 landscape']],
  ['WebKit / iPad Mini', webkit, devices['iPad Mini']],
  ['Chromium / Desktop', chromium, { viewport: { width: 1440, height: 900 } }],
];

async function exercise(browser, config, base) {
  const { defaultBrowserType, ...options } = config;
  const context = await browser.newContext({ ...options, reducedMotion: 'no-preference' });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + '/confetti-fixture');
    const info = await page.evaluate(async () => {
      const { confetti, stopConfetti } = await import('/js/fx.js');
      const canvas = document.querySelector('#confetti');
      const colors = ['#ffc107', '#ef476f', '#22c55e', '#38bdf8', '#ffffff'];
      window.fx = { confetti, stopConfetti, colors };
      window.events = [];
      addEventListener('tt-celebrate', event => events.push(event.detail.on));
      // Stable, reproducible random distribution across all engines.
      let seed = 42;
      Math.random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
      // Force a late first paint and 15fps afterwards. Sample the actual canvas
      // pixels and draw count per frame rather than just checking its CSS class.
      const oldRAF = window.requestAnimationFrame, oldCancel = window.cancelAnimationFrame;
      const origFill = CanvasRenderingContext2D.prototype.fillRect;
      let first = true, draws = 0;
      window.frameSamples = [];
      CanvasRenderingContext2D.prototype.fillRect = function (...args) { draws++; return origFill.apply(this, args); };
      window.requestAnimationFrame = cb => {
        const delay = first ? 2200 : 65;
        first = false;
        return setTimeout(() => {
          draws = 0;
          cb(performance.now());
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let opaque = 0;
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 64) opaque++;
          frameSamples.push({ draws, opaque });
        }, delay);
      };
      window.cancelAnimationFrame = id => clearTimeout(id);
      window.restoreFrames = () => {
        window.requestAnimationFrame = oldRAF;
        window.cancelAnimationFrame = oldCancel;
        CanvasRenderingContext2D.prototype.fillRect = origFill;
      };
      confetti(colors, { count: 120, power: 1.2 });
      const rect = canvas.getBoundingClientRect();
      return { width: rect.width, height: rect.height, pixels: canvas.width * canvas.height,
        pointerEvents: getComputedStyle(canvas).pointerEvents };
    });
    assert.equal(info.pointerEvents, 'none');
    assert.ok(info.pixels <= 1302000, `backing store too large: ${info.pixels}`);
    await page.waitForFunction(() => frameSamples.length >= 11 || !document.body.classList.contains('celebrating'), null, { polling: 100, timeout: 7500 });
    const frames = await page.evaluate(() => frameSamples);
    assert.ok(frames.length >= 11, `burst ended before usable frames: ${JSON.stringify(frames)}`);
    assert.ok(frames[0].opaque > 700 && frames[0].draws >= 30, `first frame lost: ${JSON.stringify(frames[0])}`);
    assert.ok(frames.slice(3, 11).filter(f => f.opaque > 250 && f.draws >= 12).length >= 6, `slow frames shed most particles: ${JSON.stringify(frames)}`);
    await page.evaluate(() => { fx.stopConfetti(); restoreFrames(); });
    assert.deepEqual(await page.evaluate(() => events), [true, false]);
    assert.equal(await page.locator('#confetti').evaluate(c => getComputedStyle(c).opacity), '0');
    // Normal-frame delivery, cleanup, restart, and no animation while timing.
    await page.evaluate(() => fx.confetti(fx.colors, { count: 50 }));
    await page.waitForFunction(() => document.body.classList.contains('celebrating'));
    await page.waitForFunction(() => !document.body.classList.contains('celebrating'), null, { timeout: 6000 });
    assert.deepEqual(await page.evaluate(() => events), [true, false, true, false]);
    await page.evaluate(() => { document.body.classList.add('timing'); fx.confetti(fx.colors); document.body.classList.remove('timing'); });
    assert.equal(await page.evaluate(() => document.body.classList.contains('celebrating')), false);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => fx.confetti(fx.colors));
    assert.equal(await page.evaluate(() => document.body.classList.contains('celebrating')), false);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { fx.confetti(fx.colors); fx.stopConfetti(); fx.confetti(fx.colors); fx.stopConfetti(); });
    assert.deepEqual(await page.evaluate(() => events), [true, false, true, false, true, false, true, false]);
    assert.deepEqual(errors, []);
    return `${info.width}×${info.height}, ${frames[0].draws} particles on delayed first paint, ${frames.slice(3, 11).filter(f => f.draws >= 12).length}/8 slow frames retained visible particles`;
  } finally { await context.close(); }
}

// End-to-end: drive the shipped timer's touch input, not just the effect API.
async function realPersonalBest(browser, config, base) {
  const { defaultBrowserType, ...options } = config;
  const context = await browser.newContext({ ...options, serviceWorkers: 'block', reducedMotion: 'no-preference' });
  try {
    await context.route('**/announcements.json*', route => route.fulfill({ body: 'null' }));
    await context.route('**/config.json*', route => route.fulfill({ body: 'null' }));
    const page = await context.newPage();
    await page.goto(base + '/index.html');
    await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble, null, { timeout: 60000 });
    await page.evaluate(async () => {
      document.querySelectorAll('.an-dlg[open]').forEach(dialog => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
      for (const [key, value] of Object.entries({ inspection: false, holdTime: 0, confirmShortSolves: false, swipeEdit: false, soundOnPB: false, motion: 'full', reduceEffects: true, inputMode: 'timer' })) await tagdatimer.setSetting(key, value);
      await tagdatimer.recordSolve({ timeMs: 12000 });
    });
    const tapClock = async () => {
      const r = await page.locator('#timer-display').boundingBox();
      await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
    };
    await tapClock();
    await page.waitForFunction(() => document.body.classList.contains('timing'));
    await page.waitForTimeout(1500);
    await tapClock();
    await page.waitForFunction(() => !document.body.classList.contains('timing') && document.body.classList.contains('celebrating'));
    // Wait for an actual opaque particle, not simply the PB toast or .on.
    await page.waitForFunction(() => {
      const c = document.querySelector('#confetti');
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 100) return true;
      return false;
    }, null, { timeout: 3000, polling: 100 });
    await page.waitForFunction(() => tagdatimer.solves.length === 2);
    assert.ok(await page.evaluate(() => tagdatimer.solves.at(-1).timeMs < 12000));
    // The result and burst must finish without holding the background throttle.
    await page.waitForFunction(() => !document.body.classList.contains('celebrating'), null, { timeout: 6000 });
    assert.equal(await page.locator('#confetti').evaluate(c => getComputedStyle(c).opacity), '0');
  } finally { await context.close(); }
}

async function wrappedBurst(browser, config, base) {
  const { defaultBrowserType, ...options } = config;
  const context = await browser.newContext({ ...options, reducedMotion: 'no-preference' });
  try {
    const page = await context.newPage();
    await page.goto(base + '/confetti-fixture');
    await page.evaluate(async () => {
      const { confetti } = await import('/js/wrapped-cube.js');
      const canvas = document.createElement('canvas');
      canvas.className = 'tdw-party';
      document.body.append(canvas);
      let first = true;
      window.wrappedSamples = [];
      window.requestAnimationFrame = cb => setTimeout(() => {
        cb(performance.now());
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let opaque = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 64) opaque++;
        wrappedSamples.push(opaque);
      }, first ? (first = false, 3200) : 65);
      window.cancelAnimationFrame = id => clearTimeout(id);
      window.stopWrapped = confetti(canvas);
    });
    await page.waitForFunction(() => wrappedSamples.length >= 5, null, { polling: 100, timeout: 6500 });
    const samples = await page.evaluate(() => wrappedSamples);
    // At t=0 the edge launchers overlap their flakes; they spread on the
    // following frames. Both the first paint and the actual burst must exist.
    assert.ok(samples[0] > 20 && samples.slice(1, 5).every(pixels => pixels > 500), `Wrapped burst survives late first frame: ${JSON.stringify(samples)}`);
    assert.ok(await page.locator('.tdw-party').evaluate(c => c.width * c.height <= 1302000));
    await page.evaluate(() => stopWrapped());
    assert.equal(await page.locator('.tdw-party').evaluate(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(n => n !== 0)), false);
  } finally { await context.close(); }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browsers = new Map();
  try {
    const filter = process.env.TAGDA_CONFETTI_CASE;
    for (const [name, engine, config] of configurations) {
      if (filter && !filter.split(',').some(part => name.includes(part))) continue;
      if (!browsers.has(engine)) browsers.set(engine, await engine.launch({ headless: true }));
      if (process.env.TAGDA_CONFETTI_E2E !== 'only') {
        const result = await exercise(browsers.get(engine), config, base);
        console.log(`PASS ${name}: ${result}`);
      }
      if ((process.env.TAGDA_CONFETTI_E2E === 'only' || ['Chromium / Pixel 7', 'Firefox / Android phone', 'WebKit / iPhone 13'].includes(name)) && config.hasTouch) {
        await wrappedBurst(browsers.get(engine), config, base);
        console.log(`PASS ${name}: Wrapped burst and cleanup`);
        await realPersonalBest(browsers.get(engine), config, base);
        console.log(`PASS ${name}: real touch PB, visible flakes and cleanup`);
      }
    }
  } finally {
    for (const b of browsers.values()) await b.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
