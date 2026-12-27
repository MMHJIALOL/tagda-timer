import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScrambleQueue } from './scramble.js';
import { CubeView } from './cube.js';
import { JSDOM } from 'jsdom';

const flush = () => new Promise(resolve => setImmediate(resolve));
function controlled() {
  const jobs = [];
  const queue = new ScrambleQueue(1, { generateScramble: (event, mode) => new Promise((resolve, reject) => jobs.push({ event, mode, resolve, reject })) });
  const finish = i => jobs[i].resolve({ scramble: `${jobs[i].event}-${i}`, official: true });
  return { queue, jobs, finish };
}

test('only the active puzzle is generated; switching back reuses its spare', async () => {
  const { queue, jobs, finish } = controlled();
  queue.setContext('333', 'wca');
  const a = queue.next(); finish(0); assert.equal((await a).scramble, '333-0');
  finish(1); await flush();
  assert.deepEqual(jobs.map(j => j.event), ['333', '333']);
  queue.setContext('444', 'wca');
  const b = queue.next(); finish(2); assert.equal((await b).scramble, '444-2');
  finish(3); await flush();
  queue.setContext('333', 'wca');
  assert.equal((await queue.next()).scramble, '333-1');
  assert.deepEqual(jobs.map(j => j.event), ['333', '333', '444', '444', '333']);
  finish(4); await flush();
  assert.equal(queue.items.length, 1);
});

test('rapid switches cancel obsolete waits and serialize generation', async () => {
  const { queue, jobs, finish } = controlled();
  queue.setContext('333', 'wca');
  const a = assert.rejects(queue.next(), /context changed/);
  queue.setContext('222', 'wca');
  const b = assert.rejects(queue.next(), /context changed/);
  queue.setContext('clock', 'wca');
  const c = queue.next();
  await a; await b;
  assert.deepEqual(jobs.map(j => j.event), ['333']);
  finish(0); await flush();
  assert.deepEqual(jobs.map(j => j.event), ['333', 'clock']);
  finish(1); assert.equal((await c).scramble, 'clock-1');
  finish(2); await flush();
  assert.equal(queue.waiters.length, 0);
  assert.equal(queue.items.length, 1);
});

test('restarts abandon the old result and settle waiters; failures are retryable', async () => {
  const { queue, jobs, finish } = controlled();
  queue.setContext('333', 'wca');
  const abandoned = assert.rejects(queue.next(), /restarted/);
  queue.restart(); await abandoned;
  const newer = queue.next(); finish(0); await flush(); assert.equal(queue.ready, false);
  jobs[1].reject(new Error('solver failed')); await assert.rejects(newer, /solver failed/);
  const retry = queue.next(); finish(2); assert.equal((await retry).scramble, '333-2');
  finish(3); await flush();
});

test('multiple simultaneous consumers do not duplicate a scramble or start parallel jobs', async () => {
  const { queue, jobs, finish } = controlled();
  queue.setContext('333', 'wca');
  const a = queue.next(), b = queue.next();
  finish(0); assert.equal((await a).scramble, '333-0');
  assert.equal(jobs.length, 2);
  finish(1); assert.equal((await b).scramble, '333-1');
  finish(2); await flush();
  assert.equal(queue.items.length, 1);
});

test('replaced and released previews disconnect vantages and dispose only private renderers', async t => {
  const dom = new JSDOM('<div id="host"></div>');
  globalThis.document = dom.window.document;
  t.after(() => { delete globalThis.document; dom.window.close(); });
  const host = document.querySelector('#host');
  const cube = new CubeView(host, null);
  let pause = 0, disconnected = 0, disposed = 0, lost = 0;
  function instrument(player) {
    player.pause = () => pause++;
    player.experimentalCurrentVantages = async () => [
      { rendererIsShared:false, disconnect:()=>disconnected++, renderer:async()=>({dispose:()=>disposed++,forceContextLoss:()=>lost++}) },
      { rendererIsShared:true, disconnect:()=>disconnected++, renderer:()=>assert.fail('shared renderer must stay alive') },
    ];
  }
  cube.player = document.createElement('twisty-player');
  cube.player.setAttribute('puzzle', '3x3x3'); host.append(cube.player);
  instrument(cube.player); const previous = cube.player;
  cube.configure('2x2x2', '2D'); await flush();
  assert.notEqual(cube.player, previous); assert.equal(previous.isConnected, false);
  assert.equal(cube.player.getAttribute('puzzle'), '2x2x2');
  instrument(cube.player); cube.refreshColors(); await flush();
  instrument(cube.player); cube.dispose(); await flush();
  assert.deepEqual({pause,disconnected,disposed,lost}, {pause:3,disconnected:6,disposed:3,lost:3});
  assert.equal(host.children.length, 0);
});
