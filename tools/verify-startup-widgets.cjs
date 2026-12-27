const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.TAGDA_PLAYWRIGHT_PATH || '@playwright/test');

const base = process.argv[2] || 'http://localhost:5173';

function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

async function setup(browser, options) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  await context.route('**/announcements.json*', route => route.fulfill({ body: 'null' }));
  await context.route('**/config.json*', route => route.fulfill({ body: 'null' }));
  await context.addInitScript(() => {
    const dismissed = { v: 1, answer: 'dismissed' };
    localStorage.setItem('tdt-ann', JSON.stringify({ 'webcam-replay': dismissed, feedback: dismissed }));
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return { context, page, errors };
}

async function delayedLanguageBoot(browser) {
  const { context, page, errors } = await setup(browser);
  const language = gate();
  try {
    await page.addInitScript(() => localStorage.setItem('tdt-lang', 'es'));
    await page.route('**/locales/es.js', async route => { await language.wait; await route.continue(); });
    const requested = page.waitForRequest('**/locales/es.js');
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await requested;
    await expect(page.locator('#boot-error')).toBeHidden();
    language.release();
    await page.waitForFunction(() => !!window.tagdatimer?.scramble?.official);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('#boot-error')).toBeHidden();
    assert.deepEqual(errors, []);
    console.log('PASS: the startup guard waits for the saved language before reporting a failure');
  } finally {
    language.release();
    await context.close();
  }
}

async function phoneWidgets(browser) {
  const { context, page, errors } = await setup(browser, {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  try {
    await page.route('**/firebase-*.js*', route => route.abort());
    await page.goto(base, { waitUntil: 'commit' });
    await page.waitForFunction(() => !!window.tagdatimer?.scramble?.scramble);
    const train = page.locator('#ph-dock [data-tab="train"]');
    for (const [name, panel] of [
      [/Cross \+ 1/, '#xp1'], [/^Reconstruct/, '#recon'], [/Scramble of the Day/, 'body.sotd #sotd-board'],
    ]) {
      await train.tap();
      await page.locator('#ph-train').getByRole('button', { name }).tap();
      await page.locator(panel).waitFor({ state: 'visible' });
      if (panel === '#xp1' || panel === '#recon') {
        await page.locator(panel).getByRole('button', { name: 'Back', exact: true }).tap();
        await page.locator(panel).waitFor({ state: 'hidden' });
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS: all three widgets open on the first tap from the phone’s Train tab');
  } finally { await context.close(); }
}

async function earlyClick(browser, buttonId, panelSelector) {
  const { page, context, errors } = await setup(browser);
  const app = gate();
  const preview = gate();
  const cloud = gate();
  let cloudRequested = false;
  await page.route('**/js/main.js?*', async route => { await app.wait; await route.continue(); });
  await page.route('**/cubing/twisty-preview-lifecycle-v1.js', async route => { await preview.wait; await route.continue(); });
  await page.route('**/firebase-*.js*', async route => {
    cloudRequested = true;
    await cloud.wait;
    await route.abort();
  });

  try {
    await page.goto(base, { waitUntil: 'commit' });
    const button = page.locator('#' + buttonId);
    await button.click();
    assert.equal(await button.getAttribute('aria-busy'), 'true');
    assert.equal(await page.evaluate(() => window.__tdtBooted), undefined);
    const clickAt = Date.now();
    app.release();
    await page.locator(panelSelector).waitFor({ state: 'visible' });
    const openedMs = Date.now() - clickAt;
    assert.equal(await button.getAttribute('aria-busy'), null);
    if (buttonId === 'btn-daily') {
      assert.match(await page.locator('#scramble-text').textContent(), /Loading/);
      assert.equal(await page.locator('.sotd-intro').count(), 0);
      await page.keyboard.press('Space');
      assert.equal(await page.locator('body.timing').count(), 0);
      await page.locator('#sotd-exit').click();
      await page.locator('body.sotd').waitFor({ state: 'detached' });
      await page.waitForFunction(() => !!window.tagdatimer?.scramble?.scramble);
      await button.click();
      await page.locator(panelSelector).waitFor({ state: 'visible' });
      cloud.release();
      await page.getByRole('button', { name: 'Try again', exact: true }).waitFor();
      assert.ok(cloudRequested);
    } else {
      assert.equal(await page.locator(panelSelector + ' twisty-player').count(), 0);
      await page.locator(panelSelector).getByRole('button', { name: 'back to timer', exact: true }).click();
      await page.locator(panelSelector).waitFor({ state: 'hidden' });
      await button.click();
      await page.locator(panelSelector).waitFor({ state: 'visible' });
      preview.release();
      await page.locator(panelSelector + ' twisty-player').first().waitFor({ state: 'attached' });
      assert.equal(await page.locator(panelSelector + ' twisty-player').count(), 1);
    }
    assert.deepEqual(errors, []);
    console.log(`PASS: ${buttonId} opens on the first pre-boot click (${openedMs} ms after releasing the app script) and can close and reopen with dependencies pending`);
  } finally {
    app.release();
    preview.release();
    cloud.release();
    await context.close();
  }
}

async function reloadScramble(browser) {
  const { page, context, errors } = await setup(browser);
  try {
    await page.goto(base, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.tagdatimer?.scramble?.official);
    const initial = await page.locator('#scramble-text').textContent();
    const coldMs = await page.evaluate(() => Math.round(performance.now()));
    const readReserve = () => page.evaluate(() => {
      const ready = JSON.parse(localStorage.getItem('tagda.readyScrambles') || 'null')?.ready || [];
      return ready.find(([key]) => key.startsWith('333|wca|'))?.[1]?.[0]?.scramble || null;
    });
    await expect.poll(readReserve, { timeout: 15000 }).toBeTruthy();
    const reserve = await readReserve();
    assert.notEqual(reserve, initial);

    const solver = gate();
    await page.route('**/cubing/scramble.js', async route => { await solver.wait; await route.continue(); });
    try {
      await page.reload({ waitUntil: 'commit' });
      await page.waitForFunction(() => window.tagdatimer?.scramble?.official);
      const reloadMs = await page.evaluate(() => Math.round(performance.now()));
      assert.equal(await page.locator('#scramble-text').textContent(), reserve);
      await expect.poll(readReserve).not.toBe(reserve);
      assert.deepEqual(errors, []);
      console.log(`PASS: reload displays a fresh random-state scramble before the solver loads (cold ${coldMs} ms, reload ${reloadMs} ms)`);
    } finally { solver.release(); }
  } finally { await context.close(); }
}

async function sotdIntro(browser, { submitted = false, reducedMotion = 'no-preference', leaveEarly = false, retry = false } = {}) {
  const { context, page, errors } = await setup(browser, { reducedMotion });
  try {
    await page.goto(base);
    await page.waitForFunction(() => !!window.tagdatimer?.scramble?.scramble);
    await page.evaluate(async retry => {
      const { Daily, dayIdFromServerMs } = await tagdatimer.dailyModule();
      let answer;
      const result = new Promise(resolve => { answer = resolve; });
      window.answerDailyResult = answer;
      window.introSeen = false;
      new MutationObserver(records => {
        for (const record of records) {
          if ([...record.addedNodes].some(node => node.matches?.('.sotd-intro'))) window.introSeen = true;
        }
      }).observe(document.body, { childList: true });

      // Keep the controller's actual result and attempt checks, with no live account or writes.
      Daily.prototype.connect = async function () {
        if (this.net) return;
        if (retry && !this.connectionError) {
          this.connectionError = true;
          this._changed();
          throw new Error('Test connection failure');
        }
        this.connectionError = false;
        this.net = {
          watch() {}, unlockResults() {}, async writeCount() {},
          hasOwnResult: () => result, serverNow: Date.now,
        };
        this._onDay({
          signedIn: true, uid: 'intro-test', dayId: dayIdFromServerMs(Date.now()),
          event: '333', scramble: "R U R' U'", scrambleLoaded: true, progress: {}, results: {},
        });
      };
    }, retry);
    await page.locator('#btn-daily').click();
    const board = page.locator('body.sotd #sotd-board');
    const intro = page.locator('.sotd-intro');
    await board.waitFor({ state: 'visible' });
    assert.equal(await intro.count(), 0);
    if (retry) await page.getByRole('button', { name: 'Try again', exact: true }).click();
    if (leaveEarly) await page.locator('#sotd-exit').click();
    await page.evaluate(hasResult => window.answerDailyResult(hasResult), submitted);

    if (submitted || leaveEarly || reducedMotion === 'reduce') {
      if (leaveEarly) await expect(board).toBeHidden();
      else await expect(board).toBeVisible();
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => window.introSeen), false);
    } else {
      await intro.waitFor({ state: 'visible' });
      await page.keyboard.press('Space');
      await intro.waitFor({ state: 'detached' });
      assert.equal(await page.locator('body.timing, body.inspecting').count(), 0);
      await board.waitFor({ state: 'visible' });
      await page.locator('#sotd-exit').click();
      await page.locator('#btn-daily').click();
      await intro.getByRole('button', { name: /skip/i }).click();
      await intro.waitFor({ state: 'detached' });
      await board.waitFor({ state: 'visible' });
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    await delayedLanguageBoot(browser);
    await earlyClick(browser, 'btn-recon', '#recon');
    await earlyClick(browser, 'btn-xp1', '#xp1');
    await earlyClick(browser, 'btn-daily', 'body.sotd #sotd-board');
    await reloadScramble(browser);
    await phoneWidgets(browser);
    await sotdIntro(browser, { retry: true });
    await sotdIntro(browser, { submitted: true });
    await sotdIntro(browser, { reducedMotion: 'reduce' });
    await sotdIntro(browser, { leaveEarly: true });
    console.log('PASS: SOTD shows the board while checking the result, plays the original intro, skips without starting the timer, and respects submission, reduced motion and exit');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
