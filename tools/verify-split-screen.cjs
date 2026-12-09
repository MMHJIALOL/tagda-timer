const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = process.argv[2] || 'http://127.0.0.1:5196';
const solveCount = 1890;
const overlaps = (a, b) => a.left < b.right && a.right > b.left
  && a.top < b.bottom && a.bottom > b.top;

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const name of ['announcements', 'config']) {
      await page.route(`**/${name}.json*`, route => route.fulfill({ body: 'null' }));
    }
    await page.goto(base);
    await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble && tagdatimer.layoutStatsReady);
    await page.evaluate(async solveCount => {
      await document.fonts.ready;
      for (const [key, value] of Object.entries({
        timerSize: 160, sidebarWidth: 420, cubeSize: 200, cubeView: '2D', scrambleSize: 150,
        inspection: false, holdTime: 0, confirmShortSolves: false, soundOnPB: false,
      })) await tagdatimer.setSetting(key, value);
      const { Solves } = await import('/js/db.js');
      await Solves.putMany(Array.from({ length: solveCount }, (_, i) => ({
        id: `split-screen-${i}`, sessionId: tagdatimer.session.id, event: '333', mode: 'wca',
        timeMs: i === solveCount - 1 ? 620012 : 12000 + i % 12 * 617,
        penalty: i === solveCount - 1 ? '+2' : 'none',
        scramble: 'R U', createdAt: Date.now() + i,
      })));
      await tagdatimer.persist({ immediate: true });
    }, solveCount);
    await page.reload();
    await page.waitForFunction(count => window.tagdatimer?.solves?.length === count
      && document.querySelector('#time-main').textContent.includes(':')
      && document.querySelector('#time-penalty').textContent === '+2', solveCount);

    const resize = async (width, height) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    const layout = () => page.evaluate(() => {
      const rect = id => document.getElementById(id).getBoundingClientRect().toJSON();
      const app = document.getElementById('app');
      return {
        clock: rect('timer-display'), core: rect('timer-core'), timerZone: rect('timer-zone'), scramble: rect('scramble-zone'),
        preview: rect('panel-cube'), stats: rect('panel-stats'), times: rect('panel-times'),
        scrambleFont: getComputedStyle(document.getElementById('scramble-text')).fontSize,
        scrollWidth: app.scrollWidth, clientWidth: app.clientWidth,
      };
    });

    for (const [width, height] of [
      [1280, 720], [1220, 720], [1194, 944], [1101, 680], [976, 1220], [960, 900], [900, 620],
      [861, 640], [860, 640], [760, 800], [641, 440], [880, 400], [1300, 420],
    ]) {
      await resize(width, height);
      const boxes = await layout();
      const size = `${width}×${height}`;
      assert.ok(boxes.clock.top >= boxes.scramble.bottom - 1, `${size}: scramble clears the digits`);
      assert.ok(boxes.clock.bottom <= height, `${size}: digits fit above the fold`);
      assert.ok(boxes.clock.left >= boxes.timerZone.left - 1 && boxes.clock.right <= boxes.timerZone.right + 1,
        `${size}: long time and penalty fit the timer column`);
      assert.ok(Math.abs((boxes.clock.left + boxes.clock.right) / 2 - boxes.clientWidth / 2) <= 2,
        `${size}: digits are horizontally centered in the page`);
      if (height > 900 && width <= 1220) {
        assert.ok(Math.abs((boxes.clock.top + boxes.clock.bottom) / 2 - height / 2) <= 2,
          `${size}: digits are vertically centered when there is enough room`);
      }
      for (const [name, box] of Object.entries({ preview: boxes.preview, stats: boxes.stats, times: boxes.times })) {
        assert.ok(box.width > 0 && box.height > 0, `${size}: ${name} is present`);
        assert.ok(!overlaps(box, boxes.clock), `${size}: ${name} clears the clock`);
      }
      assert.ok(boxes.preview.right <= width && boxes.preview.bottom <= height, `${size}: the preview is on screen`);
      assert.ok(!overlaps(boxes.stats, boxes.times), `${size}: stats and history have separate tiles`);
      assert.ok(boxes.scrollWidth <= boxes.clientWidth + 1, `${size}: no sideways page scroll`);
    }
    console.log('PASS: centered digits, long times, scramble, preview, stats and history fit at 13 resized viewports');

    for (const width of [1160, 1100, 1030, 950, 880, 804, 727, 650]) {
      await resize(width, 790);
      const boxes = await layout();
      assert.ok(Math.abs((boxes.clock.left + boxes.clock.right) / 2 - boxes.clientWidth / 2) <= 2,
        `${width}px: the timer centers while resizing`);
    }
    const painted = await layout();
    await page.waitForTimeout(170);
    const settled = await layout();
    assert.deepEqual(settled.clock, painted.clock, 'the timer stays where it appeared during resizing');
    assert.deepEqual(settled.scramble, painted.scramble, 'the scramble does not snap again after resizing stops');
    assert.equal(settled.scrambleFont, painted.scrambleFont, 'the scramble font fits during resizing');
    console.log('PASS: rapid resizing centers the timer and fits the scramble without a trailing snap');

    await resize(641, 440);
    await page.locator('#stats-toggle').click();
    assert.ok(!overlaps((await layout()).stats, (await layout()).times), 'expanding stats keeps the times panel available');
    await page.locator('#hist-list').scrollIntoViewIfNeeded();
    assert.ok(await page.locator('#app').evaluate(app => app.scrollTop > 0), 'history is reachable below a short viewport');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.body.classList.contains('timing'));
    await resize(760, 670);
    await page.waitForTimeout(250);
    await page.keyboard.press('Space');
    await page.waitForFunction(count => tagdatimer.solves.length === count + 1, solveCount);
    console.log('PASS: short-window history and expanded stats are reachable, and resizing keeps an active solve running');

    await resize(1440, 900);
    await page.evaluate(() => tagdatimer.layoutEditor.start());
    await page.waitForFunction(() => tagdatimer.layoutEditor.editing);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    const saved = await page.evaluate(() => structuredClone(tagdatimer.settings.widgetLayouts));
    await resize(960, 420);
    await page.waitForFunction(() => !tagdatimer.layoutEditor.active);
    assert.equal(await page.locator('#timer-zone #timer-core').count(), 1);
    assert.deepEqual(await page.evaluate(() => tagdatimer.settings.widgetLayouts), saved);
    await resize(1440, 900);
    await page.waitForFunction(() => tagdatimer.layoutEditor.active);
    assert.deepEqual(await page.evaluate(() => tagdatimer.settings.widgetLayouts), saved);
    assert.deepEqual(errors, []);
    console.log('PASS: short-window fallback restores the saved desktop layout when enlarged');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
