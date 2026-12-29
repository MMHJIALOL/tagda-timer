// node tools/verify-phone-dock.cjs [screenshot-prefix]
// Uses the real timer entry point in disposable, local-only browser contexts.
const assert = require('node:assert/strict');
const { chromium, webkit, devices } = require(process.env.TAGDA_PLAYWRIGHT_PATH || '@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const server = http.createServer((req, res) => {
  const p = path.join(root, new URL(req.url, 'http://localhost').pathname.replace(/^\/$/, '/index.html'));
  const type = {
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.html': 'text/html',
    '.json': 'application/json',
    '.wasm': 'application/wasm',
  }[path.extname(p)];
  if (!p.startsWith(root + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) {
    res.statusCode = 404;
    return res.end();
  }
  if (type) res.setHeader('Content-Type', type);
  fs.createReadStream(p).pipe(res);
});
async function run(engine, base) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({
      ...devices['iPhone 13'],
      viewport: { width: 390, height: 740 },
      deviceScaleFactor: 1,
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (e) => {
      if (!e.message.startsWith('ResizeObserver loop completed')) errors.push(e.message);
    });
    await page.route('**/*', (r) => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    await page.routeWebSocket(/.*/, (ws) => ws.close());
    // First visit outside the holiday campaign, with unrelated announcements dismissed.
    await page.clock.setFixedTime(new Date('2027-01-15T12:00:00Z'));
    await page.addInitScript(() => {
      localStorage.setItem(
        'tdt-ann',
        JSON.stringify({
          'wrapped-2026': { v: 2, answer: 'dismissed', shows: 3 },
          'random-1v1': { v: 2, answer: 'dismissed', shows: 3 },
          'webcam-replay': { v: 1, answer: 'dismissed', shows: 3 },
          feedback: { v: 1, answer: 'dismissed', shows: 1 },
        }),
      );
    });
    await page.goto(base + '/');
    await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble);
    await page.waitForTimeout(1500);
    // Use the real entry form and save pipeline to get an exact two-solve PB.
    await page.evaluate(() => tagdatimer.setSetting('inputMode', 'manual'));
    for (const [i, time] of ['1.47', '0.52'].entries()) {
      await page.waitForFunction(() => !!tagdatimer.scramble?.scramble);
      await page.fill('#manual-input', time);
      await page.press('#manual-input', 'Enter');
      await page.waitForFunction((n) => tagdatimer.solves.length === n, i + 1);
      await page.waitForTimeout(250);
    }
    await page.evaluate(() => {
      document.activeElement.blur();
      tagdatimer.setSetting('inputMode', 'timer');
    });
    const shot = async (label) =>
      page.screenshot({
        path: 'audit-qa/' + (process.argv[2] || 'after') + '-' + engine.name() + '-' + label + '.png',
      });
    await page.waitForTimeout(600);
    await shot('timer');
    await page.waitForSelector('.coffee-nudge');
    await page.waitForTimeout(520);
    const bounds = (s) => page.locator(s).boundingBox();
    const checkTarget = async (selector) => {
      assert(
        await page.locator(selector).evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }),
        selector,
      );
    };
    assert.match(await page.innerText('#toasts'), /New personal best!/);
    assert.deepEqual(await page.evaluate(() => tagdatimer.solves.map((s) => s.timeMs)), [1470, 520]);
    await shot('card');
    const verify = async (label, inset = 0) => {
      const dock = await bounds('#ph-dock'),
        card = await bounds('.coffee-nudge');
      const toast = await bounds('#toasts'),
        recent = await bounds('.ph-recent');
      console.log(engine.name(), label, 'gap', Math.round(dock.y - card.y - card.height));
      assert(Math.abs(dock.y + dock.height - page.viewportSize().height) < 1);
      assert(card.y + card.height <= dock.y - 10);
      assert(recent.y + recent.height <= card.y - 10);
      assert(toast.height === 0 || toast.y + toast.height <= card.y - 8);
      assert.equal(await page.locator('.ph-metric').count(), 4);
      for (const tab of ['timer', 'times', 'train', 'more']) await checkTarget('.ph-tab[data-tab="' + tab + '"]');
      const tab = await bounds('.ph-tab.on');
      assert(tab.height >= 44 && tab.y + tab.height <= page.viewportSize().height - inset);
      for (const selector of ['.cam-hint-x', '.btn.primary', '.ghost-btn'])
        await checkTarget('.coffee-nudge ' + selector);
      await page.locator('.ph-edit-metrics').scrollIntoViewIfNeeded();
      await checkTarget('.ph-edit-metrics');
    };
    await verify('initial');
    await checkTarget('#timer-display');
    for (const [width, height] of [
      [390, 660],
      [320, 568],
      [375, 667],
      [568, 320],
      [844, 390],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(420);
      await page.evaluate(() => (document.querySelector('#app').scrollTop = 0));
      await page.waitForTimeout(100);
      await shot(width + 'x' + height + '-top');
      await checkTarget('#timer-display');
      if (width > 640) {
        assert(!(await page.isVisible('#ph-dock')));
        await page.evaluate(async () => {
          (await import('/js/toast.js')).toast('Solve saved', { hold: true });
          document.querySelector('#app').scrollTop = 1e5;
        });
        await page.waitForTimeout(450);
        await shot('landscape-card');
        const t = await bounds('#toasts'),
          c = await bounds('.coffee-nudge');
        assert(t.height > 0 && t.y + t.height < c.y);
        await checkTarget('.coffee-nudge .btn.primary');
        continue;
      }
      const root = await bounds('#app'),
        dock = await bounds('#ph-dock');
      assert(root.y + root.height <= dock.y - 10);
      await page.evaluate(() => (document.querySelector('#app').scrollTop = 1e5));
      await page.waitForTimeout(120);
      await shot(width + 'x' + height);
      await verify(width + 'x' + height);
    }
    // Simulate standalone geometry. Playwright does not expose iOS safe-area env values.
    const simulatedInsets = await page.addStyleTag({
      content: fs
        .readFileSync(path.join(root, 'css/phone.css'), 'utf8')
        .replaceAll('env(safe-area-inset-top)', '47px')
        .replaceAll('env(safe-area-inset-bottom)', '34px'),
    });
    await page.waitForTimeout(450);
    await page.evaluate(() => (document.querySelector('#app').scrollTop = 1e5));
    await verify('insets', 34);
    await shot('insets');
    await page.tap('.ph-tab[data-tab="times"]');
    await page.waitForSelector('.coffee-nudge', { state: 'hidden' });
    await page.tap('.ph-tab[data-tab="timer"]');
    await page.evaluate(() => (document.querySelector('#app').scrollTop = 1e5));
    await page.tap('.coffee-nudge .ghost-btn');
    await page.waitForSelector('.coffee-nudge', { state: 'detached' });
    await page.tap('.ph-edit-metrics');
    await page.waitForSelector('.ph-metric-form');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      tagdatimer.setSetting('holdTime', 0);
      tagdatimer.setSetting('inspection', false);
    });
    await page.tap('#timer-display');
    await page.waitForSelector('body.timing');
    await page.setViewportSize({ width: 375, height: 670 });
    await page.waitForTimeout(400);
    await checkTarget('#timer-display');
    await page.tap('#timer-display');
    await page.waitForFunction(() => tagdatimer.solves.length === 3);
    await simulatedInsets.evaluate((style) => style.remove());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(600);
    assert(!(await page.isVisible('#ph-dock')));
    await checkTarget('#timer-display');
    await shot('desktop');
    assert.deepEqual(errors, []);
    console.log('PASS', engine.name());
  } finally {
    await browser.close();
  }
}
server.listen(0, '127.0.0.1', async () => {
  try {
    const results = await Promise.allSettled(
      [webkit, chromium].map((e) => run(e, 'http://127.0.0.1:' + server.address().port)),
    );
    for (const result of results)
      if (result.status === 'rejected') {
        console.error(result.reason);
        process.exitCode = 1;
      }
  } finally {
    server.close();
  }
});
