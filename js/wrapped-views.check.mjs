import test from 'node:test';
import assert from 'node:assert/strict';
import { createWrappedViewRecorder, getWrappedViewCount } from './wrapped-views.js';

const google = uid => ({ uid, providerData: [{ providerId: 'google.com' }] });
const recap = (uid = 'alice', extra = {}) => ({ uid, year: 2026, scope: 'signed-in', attemptCount: 2, ...extra });
function fixture(host = 'tagdatimer.me', query = '') {
  const data = new Map(), auth = { currentUser: google('alice') };
  let loads = 0, writes = 0;
  const sdk = {
    auth, db: {}, ref: (_db, path) => path,
    set: async (path, value) => { writes++; data.set(path, value); },
    get: async path => ({ val: () => Object.fromEntries([...data.entries()]
      .filter(([k]) => k.startsWith(path + '/')).map(([k, v]) => [k.slice(path.length + 1), v])) }),
  };
  const make = () => createWrappedViewRecorder({
    hostname: () => host, search: () => query,
    loadAuth: async () => { loads++; return { currentUser: () => auth.currentUser, getDatabaseHandle: async () => sdk }; },
  });
  return { data, auth, sdk, make, loads: () => loads, writes: () => writes };
}

test('reopening, concurrent opens and another device still count one account', async () => {
  const f = fixture(), record = f.make();
  assert.deepEqual(await Promise.all([record(recap()), record(recap()), record(recap())]), [true, true, true]);
  assert.equal(f.writes(), 1);
  assert.equal(await record(recap()), true);
  assert.equal(f.writes(), 1);
  assert.equal(await f.make()(recap()), true);
  assert.equal(await getWrappedViewCount(f.sdk), 1);
  f.auth.currentUser = google('bob');
  assert.equal(await record(recap('bob')), true);
  assert.equal(await getWrappedViewCount(f.sdk), 2);
  assert.deepEqual([...f.data.keys()], ['wrappedViews/2026/alice', 'wrappedViews/2026/bob']);
});

test('local non-emulator, forks, guests, demo and empty recaps do not load auth', async () => {
  for (const host of ['localhost', '127.0.0.1', 'preview.example.com']) {
    const f = fixture(host);
    assert.equal(await f.make()(recap()), false);
    assert.equal(f.loads(), 0);
  }
  const f = fixture(), record = f.make();
  for (const extra of [{ scope: 'guest' }, { scope: 'demo' }, { attemptCount: 0 }, { year: 2027 }, { uid: null }]) {
    assert.equal(await record(recap('alice', extra)), false);
  }
  assert.equal(f.loads(), 0);
  const emu = fixture('localhost', '?emu=1');
  assert.equal(await emu.make()(recap()), true);
});

test('account changes and anonymous sign-in are not counted', async () => {
  const f = fixture(), record = f.make();
  f.auth.currentUser = null;
  assert.equal(await record(recap()), false);
  f.auth.currentUser = google('bob');
  assert.equal(await record(recap()), false);
  f.auth.currentUser = { uid: 'alice', providerData: [] };
  assert.equal(await record(recap()), false);
  assert.equal(f.writes(), 0);
  assert.equal(await getWrappedViewCount(f.sdk), 0);
});

test('failed writes retry; refused dashboard reads throw rather than showing zero', async () => {
  const f = fixture(), record = f.make(), set = f.sdk.set;
  f.sdk.set = async () => { throw new Error('offline'); };
  assert.equal(await record(recap()), false);
  f.sdk.set = set;
  assert.equal(await record(recap()), true);
  f.sdk.get = async () => { throw new Error('permission denied'); };
  await assert.rejects(getWrappedViewCount(f.sdk), /permission denied/);
});
