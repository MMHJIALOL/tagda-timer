const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');

// Serve an isolated copy from disk, with no live service, auth, or network calls.
const root = path.join(__dirname, '..');
const base = 'http://127.0.0.1:5187';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      const file = path.join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404, body: 'not found' });
      return route.fulfill({ path: file, ...(/\.m?js$/.test(file) ? { contentType: 'text/javascript' } : {}) });
    });
    await context.addInitScript(() => {
      window.perf = { detachedVantageResize: 0, workerPosts: 0 };
      const OriginalWorker = window.Worker;
      window.Worker = class extends OriginalWorker {
        postMessage(...args) { perf.workerPosts++; return super.postMessage(...args); }
      };
      const OriginalResizeObserver = window.ResizeObserver;
      window.ResizeObserver = class extends OriginalResizeObserver {
        constructor(callback) {
          super((entries, observer) => {
            perf.detachedVantageResize += entries.filter(e => !e.target.isConnected && e.target.getRootNode().host?.localName === 'twisty-3d-vantage').length;
            callback(entries, observer);
          });
        }
      };
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble, null, { timeout: 60000 });
    await page.evaluate(() => {
      document.querySelectorAll('dialog[open]').forEach(d => d.close());
      tagdatimer.setSetting('showCube', true);
    });
    await page.waitForFunction(() => document.querySelector('twisty-player'));
    await page.waitForTimeout(1000);
    const start = await page.evaluate(() => ({ ...perf }));
    for (const [id, puzzle] of [['clock', 'clock'], ['333', '3x3x3'], ['222', '2x2x2'], ['333', '3x3x3'], ['clock', 'clock'], ['333', '3x3x3']]) {
      const previous = await page.evaluate(() => tagdatimer.scramble.scramble);
      // Use the same event/session dialog as the event picker itself.
      await page.evaluate(id => { window.switchResult = tagdatimer.requestEvent(id); }, id);
      await page.locator('.event-session[open] button').first().click();
      assert.equal(await page.evaluate(() => window.switchResult), true);
      await page.waitForFunction(({ id, puzzle, previous }) => tagdatimer.settings.event === id && tagdatimer.scramble?.scramble !== previous && document.querySelector('twisty-player')?.getAttribute('puzzle') === puzzle, { id, puzzle, previous });
      await page.waitForTimeout(400);
      assert.equal(await page.locator('#scramble-text').textContent(), await page.evaluate(() => tagdatimer.scramble.scramble));
    }
    await page.waitForTimeout(1000);
    const end = await page.evaluate(() => ({ ...perf }));
    assert.equal(end.detachedVantageResize - start.detachedVantageResize, 0, 'retired preview vantages must not receive resize callbacks');
    assert.deepEqual(errors, []);
    console.log('PASS: six event-picker switches display the correct scramble and puzzle, with no detached vantage resize callbacks or page errors.');
    console.log({ start, end });
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
