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
        if (/^\/(js\/[\w-]+\.js|css\/fonts\.css|assets\/fonts\/[\w-]+\.woff2|assets\/logo-96\.png)$/.test(url.pathname)) {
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
      const { createWrappedCard, describeWrappedCard, shareWrappedCard } = await import('/js/wrapped-share.js');
      const metrics = {
        year: 2026, attemptCount: 12301, finishedCount: 12293, activeMs: 281010000,
        activeDays: 241, longestStreak: 38, name: 'PRIVATE', session: 'PRIVATE',
        firstDay: '2026-02-19', lastDay: '2026-12-27', busiestDay: { day: '2026-08-11', count: 302 },
        attemptsByMonth: [0, 90, 800, 900, 1000, 1200, 1400, 1700, 3120, 900, 700, 491],
        events: [{ event: '333', attemptCount: 12301 }],
        progress: { event: '333', points: [{ month: 1, medianMs: 14759 }, { month: 11, medianMs: 13829 }] },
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
      output.named = await render({}, { name: 'Asha' });
      output.dnf = await render({ finishedCount: 0, attemptCount: 1, activeMs: 0, progress: null, events: [{ event: 'PRIVATE' }] });
      output.unknown = await render({ progress: { ...metrics.progress, event: 'PRIVATE' } });
      output.unnamed = describeWrappedCard(metrics);
      output.described = describeWrappedCard(metrics, { name: 'Asha' });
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
    assert.deepEqual(result.size, [1080, 1350]);
    for (const label of ['Your year in solves', '12,293', 'finishes across 1 event', '78h 3m', '13.82s', 'Dec 3×3 median', '19 Feb – 27 Dec 2026'])
      assert(result.labels.includes(label), label);
    assert(result.demo.includes('Sample · Wrapped 2026'));
    assert(result.named.includes('Asha’s year in solves'));
    assert(result.described.startsWith('Asha’s year in solves, 2026. 12,293 finishes'));
    assert(result.unnamed.startsWith('Your year in solves'));
    for (const label of ['attempt across 1 event', 'Attempts', 'Attempts on busiest day']) assert(result.dnf.includes(label), label);
    assert(result.unknown.includes('Dec Other median'));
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
