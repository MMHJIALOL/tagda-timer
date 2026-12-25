// Fresh localhost browser contexts only; cloud delivery simulated via a local KV write.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const pw = require('playwright');
const root = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(await fs.readFile(file));
  } catch { res.end(); }
});
async function verify(name, type, options) {
  const browser = await type.launch(options);
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, serviceWorkers: 'block' });
    await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
    await page.goto(url);
    await page.waitForFunction(() => window.tagdatimer?.scramble?.scramble);
    await page.evaluate(() => document.getElementById('btn-theme').click());
    await page.waitForSelector('#drawer:not([hidden]) .settings-search-input');
    const blurRow = page.locator('#drawer [data-search-label="Blur"]');
    const satRow = page.locator('#drawer [data-search-label="Saturation"]');
    await page.evaluate(async () => {
      const { KV } = await import('/js/db.js');
      await KV.update('settings', v => ({ ...v, bgMode: 'shader', bgShader: 'cells', bgSat: 0, bgBlur: 17 }));
    });
    await assert.equal(await blurRow.locator('.range-val').textContent(), '17px');
    await assert.equal(await satRow.locator('.range-val').textContent(), '0.00');
    await page.locator('#drawer .settings-search-input').fill('background');
    await page.evaluate(async () => {
      const { KV } = await import('/js/db.js');
      // Actual control input and the stale incoming value arrive in the same task
      // before the 220ms deferred save. No real account or cloud requests.
      const slider = document.querySelector('[data-search-label="Saturation"] input');
      slider.value = '1';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      const blur = document.querySelector('[data-search-label="Blur"] input');
      blur.value = '0';
      blur.dispatchEvent(new Event('input', { bubbles: true }));
      await KV.update('settings', v => ({ ...v, bgSat: 0, bgBlur: 17, bgDim: 0.1 }));
    });
    await page.waitForFunction(async () => {
      const { KV } = await import('/js/db.js');
      const s = await KV.get('settings', {});
      return s.bgSat === 1 && s.bgBlur === 0 && s.bgDim === 0.1;
    });
    assert.equal(await blurRow.locator('.range-val').textContent(), '0px');
    assert.equal(await satRow.locator('.range-val').textContent(), '1.00');
    assert.equal(await page.locator('#drawer .settings-search-input').inputValue(), 'background');
    assert.equal(await page.locator('html').evaluate(e => e.style.getPropertyValue('--bg-shader-fx')), 'none');
    await page.evaluate(async () => {
      const { KV } = await import('/js/db.js');
      await KV.update('settings', v => ({ ...v, bgSat: 0.65, bgBlur: 4 }));
    });
    await assert.equal(await satRow.locator('.range-val').textContent(), '0.65');
    await assert.equal(await blurRow.locator('.range-val').textContent(), '4px');
    console.log('PASS', name, 'mobile appearance, stale cloud race, durable save, subsequent remote edit, search preserved');
  } finally { await browser.close(); }
}
let url;
server.listen(0, '127.0.0.1', async () => {
  url = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const channel of (process.env.TAGDA_BROWSER_CHANNELS || 'chrome,msedge').split(',')) {
      await verify(channel, channel === 'firefox' || channel === 'webkit' ? pw[channel] : pw.chromium,
        channel === 'firefox' || channel === 'webkit' || channel === 'chromium' ? {} : { channel });
    }
  } catch (e) { console.error(e); process.exitCode = 1; } finally { server.close(); }
});
