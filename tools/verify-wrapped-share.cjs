// No server, network, device gallery or real share target needed.
// node tools/verify-wrapped-share.cjs [chromium|webkit|firefox] [optional-preview.png]
const assert = require('node:assert/strict');
const path = require('node:path');
const runner = require(process.env.TAGDA_PLAYWRIGHT_PATH || '@playwright/test');
const engine = process.argv[2] || 'chromium';

(async () => {
  const browser = await runner[engine].launch();
  try {
    const page = await browser.newPage({ acceptDownloads: true, serviceWorkers: 'block' });
    const unexpected = [];
    await page.route(/^https?:/, route => {
      const url = new URL(route.request().url());
      if (url.origin === 'https://wrapped.test') {
        if (url.pathname === '/') {
          return route.fulfill({ contentType: 'text/html', body: '<link rel="stylesheet" href="/css/fonts.css">' });
        }
        if (/^\/(js\/[\w-]+\.js|css\/fonts\.css|assets\/fonts\/[\w-]+\.woff2)$/.test(url.pathname)) {
          return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
        }
      }
      unexpected.push(url.href);
      return route.abort();
    });
    await page.goto('https://wrapped.test/');
    const downloads = [];
    page.on('download', file => downloads.push(file.suggestedFilename()));
    const result = await page.evaluate(async () => {
      const { createWrappedCard, shareWrappedCard } = await import('/js/wrapped-share.js');
      const metrics = {
        year: 2026, attemptCount: 12301, finishedCount: 12293, activeMs: 281010000,
        activeDays: 241, longestStreak: 38, name: 'PRIVATE', session: 'PRIVATE',
        events: [{ event: '333', bestSingle: { value: 7829, unit: 'ms', createdAt: 14844444 } }],
      };
      let labels = [];
      const paint = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (label, ...args) {
        labels.push(label);
        return paint.call(this, label, ...args);
      };
      const blob = await createWrappedCard(metrics);
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await img.decode();
      URL.revokeObjectURL(img.src);
      const output = { labels, type: blob.type, size: [img.naturalWidth, img.naturalHeight] };
      async function render(changes, options) {
        labels = [];
        await createWrappedCard({ ...metrics, ...changes }, options);
        return labels;
      }
      output.demo = await render({}, { demo: true });
      output.dnf = await render({ finishedCount: 0, attemptCount: 1, events: [{ event: 'PRIVATE' }] });
      output.moves = await render({ events: [{ event: '333fm', bestSingle: { value: 27, unit: 'moves' } }] });
      output.empty = await render({ attemptCount: 0 }).then(() => false, () => true);

      let payload;
      Object.defineProperties(navigator, {
        canShare: { value: () => true, writable: true },
        share: { value: data => { payload = data; }, writable: true },
      });
      output.shared = await shareWrappedCard(metrics, { blob });
      output.url = payload.url;
      output.sharedFields = Object.keys(payload);
      navigator.canShare = data => !data.url;
      output.fileOnly = await shareWrappedCard(metrics, { blob });
      output.fileFields = Object.keys(payload);
      output.file = payload.files[0].name;
      navigator.share = () => { throw new DOMException('Cancelled', 'AbortError'); };
      output.cancelled = await shareWrappedCard(metrics, { blob });
      navigator.canShare = () => false;
      window.saveCard = () => shareWrappedCard(metrics, { blob });
      return output;
    });
    assert.equal(result.type, 'image/png');
    assert.deepEqual(result.size, [1080, 1920]);
    assert(result.labels.includes('12,293') && result.labels.includes('7.82'));
    assert(result.demo.includes('DEMO / WRAPPED / 2026'));
    assert(result.dnf.includes('ATTEMPT IN 2026'));
    assert(result.moves.includes('27 moves'));
    assert(result.empty);
    assert(!JSON.stringify(result).includes('PRIVATE'));
    assert.equal(result.shared, 'shared');
    assert.deepEqual(result.sharedFields, ['files', 'text', 'url']);
    assert.equal(result.url, 'https://tagdatimer.me/?utm_source=wrapped&utm_medium=share&utm_campaign=wrapped_2026');
    assert.equal(result.fileOnly, 'shared');
    assert.deepEqual(result.fileFields, ['files']);
    assert.equal(result.file, 'tagda-wrapped-2026.png');
    assert.equal(result.cancelled, 'cancelled');
    const [file, fallback] = await Promise.all([
      page.waitForEvent('download'), page.evaluate(() => window.saveCard()),
    ]);
    assert.equal(fallback, 'downloaded');
    assert.deepEqual(downloads, [result.file]);
    if (process.argv[3]) await file.saveAs(process.argv[3]);
    assert.deepEqual(unexpected, []);
    console.log(engine, 'Wrapped share: PNG, privacy, DNF, FMC, native share, cancellation and download passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
