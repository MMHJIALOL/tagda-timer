// Local recap art-direction checks. No production URL or browser profile.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.TAGDA_PLAYWRIGHT_PATH || '@playwright/test');
const base = new URL(process.argv[2] || 'http://127.0.0.1:8765/tools/wrapped-preview/?demo=1');
// The song is the one thing the recap fetches from outside. Match both addresses
// whole, so anything extra in them (a name, a time, an id) still fails.
const isSong = href => href === 'https://www.youtube.com/iframe_api' ||
  href.replace(/&mute=1$/, '') === 'https://www.youtube-nocookie.com/embed/SWOUqPpYDT8?autoplay=1&start=100&playsinline=1&rel=0&enablejsapi=1&origin=' + encodeURIComponent(new URL(base).origin);
assert.ok(base.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(base.hostname));
const output = path.resolve('audit-qa', 'wrapped-revision');
const scenes = ['cover','time','calendar','events','progress','card'];

async function visual(browser, [width,height], motion) {
  const context = await browser.newContext({
    viewport: { width,height }, deviceScaleFactor: 1, hasTouch: width < 500,
    reducedMotion: motion, serviceWorkers: 'block', acceptDownloads: false,
  });
  const errors = [], foreign = [], dataAccess = [];
  try {
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route(/^https?:/, r => {
      const u = new URL(r.request().url());
      if (u.origin === base.origin) {
        if (/^\/js\/(?:db|main|sync-auth|sync)\.js$/.test(u.pathname)) {
          dataAccess.push(u.pathname); return r.abort();
        }
        return r.continue();
      }
      if (!isSong(r.request().url())) foreign.push(r.request().url());
      return r.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.previewDatabaseOpens = 0;
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (...args) {
        window.previewDatabaseOpens++;
        return Reflect.apply(open, this, args);
      };
    });
    page.on('download', () => errors.push('Unexpected download during passive preview'));
    page.setDefaultTimeout(12000);
    await page.goto(base.href);
    const dialog = page.locator('dialog.tdw-dialog[open]');
    await dialog.waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const [i, scene] of scenes.entries()) {
      if (i) await page.keyboard.press('ArrowRight');
      const active = dialog.locator('[data-slide="' + scene + '"]');
      await active.waitFor();
      if (scene === 'card') await dialog.locator('button.tdw-save:enabled').waitFor();
      const samples = await dialog.evaluate(async d => {
        const visible = n => getComputedStyle(n).visibility === 'visible' && n.getClientRects().length;
        const bounds = n => {
          const r = n.getBoundingClientRect();
          return { x:r.left, y:r.top, w:r.width, h:r.height, right:r.right, bottom:r.bottom };
        };
        const nodes = d.querySelectorAll('.tdw-btn');
        const frames = [];
        for (let i = 0; i < 16; i++) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const scene = d.querySelector('[data-slide]');
          const scroll = d.querySelector('.tdw-content');
          // Chapter buttons are scaled with the sticker until it lands; checked below.
          const flying = d.classList.contains('tdw-flying');
          frames.push({
            dialog: bounds(d), dialogOverflow: d.scrollWidth - d.clientWidth,
            horizontalOverflow: scroll.scrollWidth - scroll.clientWidth,
            visibleControls: Array.from(nodes).filter(visible).filter(n => !(flying && scene.contains(n))).map(n => ({ title:n.getAttribute('aria-label'), ...bounds(n) })),
            focus: d.contains(document.activeElement),
            heading: scene.querySelector('h2')?.innerText,
            moving: d.getAnimations({subtree:true}).some(a => a.playState === 'running' && a.effect.getComputedTiming().duration > 100),
          });
        }
        return frames;
      });
      for (const f of samples) {
        const why = width + 'x' + height + ': ' + scene;
        assert.ok(f.heading, why + ' chapter heading');
        assert.ok(f.dialog.x >= -1 && f.dialog.y >= -1 && f.dialog.right <= width + 1 && f.dialog.bottom <= height + 1, why + ' dialog fits the viewport');
        assert.ok(f.dialogOverflow <= 1 && f.horizontalOverflow <= 1, why + ' no horizontal overflow');
        assert.ok(f.focus, why + ' focus stays in the story');
        if (motion === 'reduce') assert.ok(!f.moving, why + ' no lingering chapter movement under reduced motion');
        for (const btn of f.visibleControls) {
          assert.ok(btn.h >= 43.9 && btn.w >= 43.9, why + ' ' + btn.title + ' touch target >=44px');
          // In-chapter buttons may be deliberately scrolled and are not navigation chrome.
          if (!/next|start recap|previous|close recap|replay/i.test(btn.title)) continue;
          assert.ok(btn.x >= -1 && btn.y >= -1 && btn.right <= width + 1 && btn.bottom <= height + 1, why + ' ' + btn.title + ' remains on-screen');
        }
      }
      await page.waitForFunction(() => !document.querySelector('dialog.tdw-moving'));
      const small = await active.locator('button').evaluateAll(all => all.filter(n => n.getClientRects().length)
        .map(n => n.getBoundingClientRect()).filter(r => r.width < 43.9 || r.height < 43.9).length);
      assert.equal(small, 0, width + 'x' + height + ': ' + scene + ' landed touch targets >=44px');
      await page.waitForTimeout(220);
      await page.screenshot({ path: path.join(output, width + 'x' + height + '-' + motion + '-' + scene + '.png') });
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(errors, []);
    assert.deepEqual(foreign, []);
    assert.deepEqual(dataAccess, []);
    assert.equal(await page.evaluate(() => window.previewDatabaseOpens), 0, 'demo must not open storage');
    console.log('PASS: ' + width + '×' + height + ' ' + motion + '; six captured chapters');
  } finally { await context.close(); }
}

(async () => {
  await fs.mkdir(output, { recursive:true });
  const browser = await chromium.launch({headless:true});
  try {
    const failures = [];
    // Optional second argument runs one width, so sizes can be checked side by side.
    for (const size of [[320,568],[390,844],[1366,768]].filter(([w]) => !process.argv[3] || w === +process.argv[3])) {
      for (const motion of ['reduce','no-preference']) {
        try { await visual(browser, size, motion); }
        catch (e) { failures.push(size.join('×') + ' ' + motion); console.error(e); }
      }
    }
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode = 1;});
