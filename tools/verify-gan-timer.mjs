import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const expected = report.lines.filter(l => l.text.includes('Timer display shows:'))
  .map(l => Math.round(Number(l.text.split(': ').at(-1)) * 1000));
assert.deepEqual(expected, [19248, 23035, 21443, 18192]);
const browser = await chromium.launch();
const server = spawn('python', ['-m','http.server','5189','--bind','127.0.0.1'], {stdio:'ignore'});
try {
  const page = await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => console.error(e));
  await page.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
  await page.addInitScript(() => {
    const device = new EventTarget();
    const channels = new Map();
    const uuid = id => Number.parseInt(id.slice(0,8),16);
    function channel(id) {
      if (!channels.has(id)) channels.set(id,Object.assign(new EventTarget(),{
        async startNotifications() { this.started = true; return this; }
      }));
      return channels.get(id);
    }
    device.name = 'GAN-STv420D';
    device.gatt = {
      async connect() { return this; },
      disconnect() { device.dispatchEvent(new Event('gattserverdisconnected')); },
      async getPrimaryService(id) {
        if (id !== 0xfff0) throw Error('Wrong service');
        return {async getCharacteristic(id) { return channel(id); }};
      }
    };
    Object.defineProperty(navigator,'bluetooth',{configurable:true,value:{async requestDevice(opts) {
      if (!device.name.startsWith(opts.filters[0].namePrefix) || !opts.optionalServices.includes(0xfff0)) throw Error('Filter');
      return device;
    }}});
    window.drop = device.gatt.disconnect;
    window.emitPacket = p => {
      const c = channel(uuid(p.characteristic));
      const data = Uint8Array.from([0,...p.bytes,0]);
      c.value = new DataView(data.buffer,1,p.bytes.length);
      if (p.kind !== 'read' && c.started) c.dispatchEvent(new Event('characteristicvaluechanged'));
    };
  });
  const ready = () => page.waitForFunction(() => window.tagdatimer?.scramble?.scramble);
  const times = () => page.evaluate(() => tagdatimer.solves.map(s => s.timeMs));
  const button = page.locator('#gan-bar button');
  const status = page.locator('#gan-bar [role=status]');
  await page.goto('http://127.0.0.1:5189');
  await ready();
  await page.evaluate(() => document.querySelector('#btn-settings').click());
  await page.locator('#drawer .chip').filter({hasText:'GAN Bluetooth'}).click();
  await page.evaluate(async () => (await import('/js/panels.js')).closeDrawer());
  let count = 0;
  for (const {connectionId} of report.connections) {
    await button.click();
    assert.equal(await status.textContent(),'GAN connected');
    const packets = report.packets.filter(p => p.connectionId === connectionId);
    let batch = [];
    for (const p of packets) {
      batch.push(p);
      if (!p.characteristic.startsWith('0000fff5')) continue;
      await page.evaluate(rows => rows.forEach(emitPacket),batch);
      batch = [];
      const state = p.bytes[3];
      assert.equal(await status.textContent(),{5:'Reset',6:'Hands on',1:'Ready',3:'Running',4:'Stopped',7:'GAN connected'}[state]);
      if (state === 3) assert.match(await page.locator('#timer-display').getAttribute('class'),/running/);
      if (state === 4) {
        await page.waitForFunction(n => tagdatimer.solves.length === n, ++count);
        await ready();
      }
      assert.deepEqual(await times(),expected.slice(0,count));
    }
    await page.evaluate(rows => rows.forEach(emitPacket),batch);
    await page.evaluate(() => drop());
    assert.equal(await status.textContent(),'Connection lost');
    console.log({connectionId,packets:packets.length,times:await times()});
  }
  assert.deepEqual(await times(),expected);
  await page.reload();
  await ready();
  assert.deepEqual(await times(),expected);
  await page.setViewportSize({width:390,height:844});
  await button.click();
  const [reset,hands,armed,start,stop] = report.packets.filter(p => p.characteristic.startsWith('0000fff5'));
  await page.evaluate(rows => rows.forEach(emitPacket),[stop,start,reset,stop,start,{...stop,bytes:stop.bytes.map((v,i)=>i===6?v^1:v)}]);
  assert.equal(await status.textContent(),'Running');
  await page.evaluate(() => drop());
  await page.evaluate(p => emitPacket(p),stop);
  assert.deepEqual(await times(),expected);
  await button.click();
  await page.evaluate(() => tagdatimer.setSetting('inspection',true));
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  await page.evaluate(rows => rows.forEach(emitPacket),[reset,hands,armed,start,stop,stop]);
  await page.waitForFunction(() => tagdatimer.solves.length === 5);
  assert.deepEqual(await times(),[...expected,19248]);
  await button.click();
  assert.equal(await button.textContent(),'Connect');
  assert.ok(await page.evaluate(() => tagdatimer.solves.at(-1).inspectionMs >= 100));
  await button.click();
  await page.evaluate(() => tagdatimer.setSetting('inputMode','timer'));
  await page.evaluate(rows => rows.forEach(emitPacket),[start,stop]);
  assert.deepEqual(await times(),[...expected,19248]);
  await page.evaluate(() => {
    Object.defineProperty(navigator,'bluetooth',{value:undefined});
    tagdatimer.setSetting('inputMode','gan');
  });
  assert.equal(await button.isVisible(),false);
  assert.match(await status.textContent(),/Chrome/);
  console.log('Inspection, mode switch, unsupported browser passed');
  console.log('Reload, mobile, reset, malformed, duplicate and stale stops passed');
} finally {
  server.kill();
  await browser.close();
}
