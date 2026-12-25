import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from './theme.js';
import { KV, LocalMetadata } from './db.js';
import { applyPatch } from './settings-schema.js';
import { useSettingsAccount, hydrateSettings, saveAccountSettings, flushSettings, settingsEntries } from './settings-sync.js';

globalThis.screen = { width: 1440, height: 900 };
globalThis.dispatchEvent = () => {};
Object.defineProperty(navigator, 'onLine', { value: true });

const snapshot = data => ({ val: () => structuredClone(data) });
async function account(uid, docs = {}, legacy = {}) {
  const session = useSettingsAccount(uid, DEFAULTS);
  const sdk = {
    auth: { currentUser: { uid } }, ref: (_, path) => path,
    get: async path => snapshot(path.endsWith('/settings') ? legacy :
      path.endsWith('/settingsV2') ? docs : docs[path.split('/').at(-1)] ?? null),
    onValue: (_, fn) => { sdk.receive = fn; return () => {}; },
    runTransaction: async (path, update, options) => {
      assert.equal(options.applyLocally, false);
      assert.ok(path.startsWith('users/' + uid + '/settingsV2/'));
      const scope = path.split('/').at(-1);
      const value = update(docs[scope] || null);
      if (value) docs[scope] = value;
      return { snapshot: snapshot(docs[scope]), committed: !!value };
    },
  };
  await hydrateSettings(session, sdk, () => false);
  return { session, sdk, docs };
}
const edit = patch => saveAccountSettings(patch, Object.keys(patch));
const stop = () => useSettingsAccount(null);
const field = (value, id) => ({ base: 0, id, value, parents: [] });

test('a second edit during acknowledgement remains durable and visible', async () => {
  const { sdk, docs } = await account('one');
  const send = sdk.runTransaction;
  sdk.runTransaction = async (...args) => {
    const result = await send(...args);
    await edit({ bgBlur: 0 });
    return result;
  };
  await edit({ bgBlur: 12 });
  await flushSettings();
  assert.equal(settingsEntries().length, 1);
  assert.equal((await KV.get('settings')).bgBlur, 0);
  sdk.runTransaction = send;
  await flushSettings();
  assert.equal(docs.shared.fields.bgBlur.json, '0');
  assert.equal(docs.shared.revision, 2);
  assert.equal(settingsEntries().length, 0);
  stop();
});

test('lost acknowledgements and permission errors survive sign-out and a retry without duplicated writes', async () => {
  const { sdk, docs } = await account('two');
  const send = sdk.runTransaction;
  sdk.runTransaction = async (...args) => { await send(...args); throw new Error('connection lost'); };
  await edit({ inspection: false });
  await flushSettings();
  assert.equal(settingsEntries().length, 1);
  assert.equal(docs.shared.revision, 1);
  stop();
  await account('other');
  assert.equal(settingsEntries().length, 0);
  assert.equal((await KV.get('settings')).inspection, DEFAULTS.inspection);
  const restored = await account('two', docs);
  restored.sdk.runTransaction = async () => { throw { code: 'PERMISSION_DENIED' }; };
  await flushSettings();
  assert.equal(restored.session.error, 'permission');
  assert.equal(settingsEntries().length, 1);
  restored.sdk.runTransaction = send;
  await flushSettings();
  assert.equal(settingsEntries().length, 0);
  assert.equal(docs.shared.revision, 1);
  stop();
});

test('offline conflict quarantines exactly the losing field and accepts later disjoint changes', async () => {
  const { session, docs } = await account('three', {}, { theme: 'vaporwave' });
  await edit({ theme: 'paper', bgDim: 0, reduceEffects: true });
  stop();
  docs.shared = applyPatch(null, { theme: field('ice', 'another') }, {});
  await account('three', docs);
  assert.equal((await KV.get('settings')).theme, 'paper');
  await flushSettings();
  const local = await KV.get('settings');
  assert.equal(local.theme, 'ice');
  assert.equal(local.bgDim, 0);
  assert.equal(local.reduceEffects, true);
  assert.equal('reduceEffects' in docs.shared.fields, false);
  const recovered = await LocalMetadata.get(session.key);
  assert.deepEqual(Object.values(recovered.conflicts).map(e => e.key), ['theme']);
  assert.deepEqual(recovered.pending, {});
  stop();
});

test('a device edit alone leaves the account empty and nested camera choices stay on this device', async () => {
  const { docs } = await account('four');
  await edit({ reduceEffects: false, webcamDevice: 'synthetic' });
  await flushSettings();
  assert.deepEqual(docs, {});
  await edit({ settingsPresets: { practice: { name: 'Practice', settings: { webcamDevice: 'synthetic', timerSize: 120 } } } });
  await flushSettings();
  assert.equal(JSON.stringify(docs).includes('synthetic'), false);
  assert.equal((await KV.get('settings')).settingsPresets.practice.settings.webcamDevice, 'synthetic');
  stop();
});

test('a partial migration fills only missing fields, then freezes the legacy baseline', async () => {
  const docs = { shared: { version: 2, revision: 1, fields: {
    accent: { rev: 1, op: 'first', json: '""' },
  } } };
  await account('partial', docs, { accent: '#112233', bgBlur: 6 });
  assert.equal((await KV.get('settings')).bgBlur, 6);
  assert.equal((await KV.get('settings')).accent, '');
  assert.equal(docs.shared.revision, 1);
  await edit({ bgSat: 0 });
  await flushSettings();
  assert.equal(docs.shared.revision, 2);
  assert.equal(docs.shared.fields.accent.op, 'first');
  stop();
  await account('partial', docs, { accent: '#abcdef', bgBlur: 22 });
  assert.equal((await KV.get('settings')).bgBlur, 6);
  assert.equal((await KV.get('settings')).bgSat, 0);
  assert.equal(docs.shared.revision, 2);
  stop();
});
