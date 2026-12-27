const assert = require('node:assert/strict');
const playwright = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5196';
const engine = process.argv[3] || 'chromium';
const notation = "L U' R U2 B2 U' B D L B L2 D2 L' U2 F2 R2 F2 D' F2 B2 U";

// A saved 112px-high scramble and large clock on a 2560px screen. The
// grid scales the columns on a laptop, but the rows keep their height.
const desktop = {
  scramble: { x: 80, y: 0, w: 159, h: 15 }, timer: { x: 80, y: 30, w: 159, h: 51 },
  times: { x: 1, y: 1, w: 66, h: 117 }, stats: { x: 251, y: 1, w: 66, h: 33 },
  cube: { x: 251, y: 118, w: 66, h: 27 },
};

(async () => {
  const browser = await playwright[engine].launch();
  try {
    const page = await browser.newPage({ viewport: { width: 2560, height: 1392 }, serviceWorkers: 'block',
      hasTouch: process.argv.includes('--touch') });
    const errors = [];
    // WebKit can defer resize notifications by one frame during a viewport
    // switch. A continuing loop after layout settles is a failure.
    let deferred = 0;
    page.on('pageerror', e => {
      if (engine === 'webkit' && e.message === 'ResizeObserver loop completed with undelivered notifications.') deferred++;
      else errors.push(e.message);
    });
    await page.route('**/*', r => new URL(r.request().url()).origin === new URL(base).origin ? r.continue() : r.abort());
    const ready = async () => {
      await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble && tagdatimer.layoutStatsReady);
      await page.evaluate(async () => {
        await document.fonts.ready;
        document.querySelector('.an-x')?.click();
      });
    };
    await page.goto(base);
    await ready();
    await page.evaluate(async desktop => {
      for (const [key, value] of Object.entries({
        timerSize: 160, scrambleSize: 130, motion: 'off', cubeView: '2D',
        widgetLayouts: { desktop, grids: { desktop: { columns: 318, row: 8 } }, bases: { desktop } },
      })) await tagdatimer.setSetting(key, value);
      await tagdatimer.recordSolve({ timeMs: 11650 });
      await tagdatimer.persist({ immediate: true });
    }, desktop);
    for (const [width, height] of [[2560, 1392], [1440, 900], [1280, 720], [1221, 768], [1101, 700],
      [1024, 768], [861, 640], [768, 1024], [390, 844], [320, 568], [640, 360], [844, 390], [2560, 1392]]) {
      await page.setViewportSize({ width, height });
      if (width === 390 || width === 2560) {
        await page.reload();
        await ready();
        await page.evaluate(scramble => tagdatimer.setCustomScrambles([scramble]), notation);
      }
      await page.waitForFunction(text => document.querySelector('#scramble-text').textContent === text
        && document.querySelector('#time-main').textContent === '11.65'
        && tagdatimer.layoutEditor.active === (innerWidth > 1100 && innerHeight > 560), notation);
      // Allow the viewport resize, grid projection and container queries to settle.
      const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await settle();
      for (const scale of [130, 220]) {
        await page.evaluate(value => tagdatimer.setSetting('scrambleSize', value), scale);
        await settle();
        const before = deferred;
        await settle();
        assert.equal(deferred, before, 'resize notifications settle');
        const result = await page.evaluate(() => {
          const el = id => document.getElementById(id);
          const rect = id => el(id).getBoundingClientRect();
          const text = el('scramble-text'), zone = rect('scramble-zone'), tools = rect('scramble-tools');
          const range = document.createRange();
          range.selectNodeContents(text);
          const lines = [...range.getClientRects()].filter(r => r.width > 0);
          const clock = rect('time-main'), core = rect('timer-core');
          const time = document.querySelector('.solve-chip .t');
          return {
            historyFits: !time?.clientWidth || time.scrollWidth <= time.clientWidth + 1,
            visible: lines.length > 0 && lines.every(r => r.top >= tools.bottom - 1 && r.bottom <= zone.bottom + 1
              && r.left >= zone.left - 1 && r.right <= zone.right + 1),
            overflow: text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1,
            clockFits: clock.left >= core.left - 1 && clock.right <= core.right + 1
              && clock.top >= zone.bottom - 1 && clock.bottom <= innerHeight + 1,
            desktop: tagdatimer.settings.widgetLayouts.desktop,
            tablet: !!tagdatimer.settings.widgetLayouts.tablet,
            timerSize: tagdatimer.settings.timerSize, scrambleSize: tagdatimer.settings.scrambleSize,
          };
        });
        assert.deepEqual(result, { visible: true, overflow: false, clockFits: true, historyFits: true, desktop, tablet: false,
          timerSize: 160, scrambleSize: scale }, `${engine} ${width}x${height} at ${scale}%`);
      }
      console.log(`PASS ${engine} ${width}x${height} at 130% and 220%`);
    }
    if (deferred) console.warn(`WebKit deferred ${deferred} resize notifications during transitions`);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
