const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  try {
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        viewport: { width: mobile ? 375 : 1366, height: 800 },
        isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block',
      });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', e => { errors.push(e.message); console.error(e); });
      const ready = async () => {
        await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble);
        await page.evaluate(() => document.querySelectorAll('.an-dlg[open]').forEach(d =>
          d.dispatchEvent(new Event('cancel', { cancelable: true }))));
      };
      await page.goto(process.argv[2] || 'http://127.0.0.1:53784/', {waitUntil:'domcontentloaded'});
      await ready();
      const dialog = page.locator('.event-session');
      const menu = page.locator(mobile ? '.ph-ev-sheet' : '#popover');
      const open = () => page.locator(mobile ? '#ph-context' : '#btn-session').click();
      const close = async () => {
        await page.keyboard.press('Escape');
        await menu.waitFor({state:'hidden'});
      };
      const pick = async (id, label) => {
        if (!mobile) await page.locator('#btn-event').click();
        await menu.getByText(id, {exact:true}).first().click();
        await dialog.waitFor();
        if (id === '2x2') assert.equal(await dialog.locator('h3').count(), 0);
        else {
          assert.equal(await dialog.locator('h3').count(), 1);
          assert.equal(await dialog.locator('h3 ~ button').count(), 2);
        }
        await dialog.getByText(label, {exact:true}).click();
        await dialog.waitFor({state:'detached'});
      };
      await page.evaluate(() => tagdatimer.recordSolve({timeMs:12345}));
      if (mobile) await open();
      await pick('2x2', 'Cancel');
      assert.equal(await page.evaluate(() => tagdatimer.settings.event), '333');
      await pick('2x2', 'Create a new 2x2 session');
      await page.waitForFunction(() => tagdatimer.settings.event === '222' && !tagdatimer.solves.length);
      if (!mobile) await open();
      const headings = menu.locator(mobile ? '.sheet-label' : '.pop-title');
      assert.deepEqual((await headings.allTextContents()).slice(-2), ['3x3','2x2']);
      assert.equal(await menu.locator(mobile ? '.sheet-row' : '.pop-item').filter({hasText:/Competition|Session 1/}).first().innerText(), 'Start Competition Mode');
      const pinInPlace = async (locator, pressed) => {
        const button = await locator.elementHandle();
        await button.click();
        assert.equal(await button.evaluate(b => b.isConnected), true);
        assert.equal(await button.getAttribute('aria-pressed'), String(pressed));
      };
      await pinInPlace(menu.locator('.session-pin').last(), true);
      assert.deepEqual((await headings.allTextContents()).slice(-2), ['3x3','2x2']);
      await close();
      await page.reload({waitUntil:'domcontentloaded'});
      await ready();
      await open();
      assert.deepEqual((await headings.allTextContents()).slice(-2), ['Pinned','3x3']);
      await pinInPlace(menu.locator('.session-pin').first(), false);
      if (!mobile) await close();
      await pick('3x3', 'Session 1');
      await page.waitForFunction(() => tagdatimer.settings.event === '333' && tagdatimer.solves.length === 1);
      if (!mobile) await page.locator('#btn-event').click();
      await menu.getByText('4x4', {exact:true}).first().click();
      await dialog.getByText('Continue in Session 1').click();
      await page.waitForFunction(() => tagdatimer.settings.event === '444');
      assert.deepEqual(await page.evaluate(() => tagdatimer.solves.map(s => s.event)), ['333']);
      if (!mobile) await open();
      await menu.getByText(mobile ? 'Manage sessions' : 'Manage…', {exact:true}).click();
      await page.locator('.sess-list').first().waitFor();
      assert.equal(await page.locator('.sess-list .session-pin').count(), 2);
      assert.ok(await page.locator('#drawer-body').evaluate(el => el.scrollWidth <= el.clientWidth));
      await pinInPlace(page.locator('.sess-list .session-pin').first(), true);
      await page.reload({waitUntil:'domcontentloaded'});
      await ready();
      await page.evaluate(async () => {
        const app = tagdatimer;
        const first = app.session;
        if (app.settings.pinnedSessions?.includes(first.id)) app.toggleSessionPin(first.id);
        await app.newSession();
        await app.newSession();
        await app.newSession();
        await app.switchSession(first.id);
      });
      await page.reload({waitUntil:'domcontentloaded'});
      await ready();
      await open();
      const toggle = menu.locator('.session-toggle[data-event="444"]');
      const visibleNames = () => menu.locator('.session-option .session-pin').evaluateAll(
        buttons => buttons.map(b => b.title).filter(name => name.startsWith('Pin ')));
      assert.deepEqual(await visibleNames(), ['Pin Session 1', 'Pin 4x4 · 4']);
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(await visibleNames(), ['Pin Session 1', 'Pin 4x4 · 4', 'Pin 4x4 · 3', 'Pin 4x4 · 2']);
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.equal((await visibleNames()).length, 2);
      assert.deepEqual(errors, []);
      console.log('PASS', mobile ? 'phone' : 'desktop');
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
