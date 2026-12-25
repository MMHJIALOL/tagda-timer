import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from './theme.js';
import { SHARED, PROFILE, DEVICE, validSetting, formFactor, scopeOf, portable, valuesOf, applyPatch } from './settings-schema.js';

const op = (value, id = 'a', base = 0, parents = []) => ({ id, base, value, parents });
const prefs = doc => valuesOf(doc, 'shared', DEFAULTS);

test('each default has one scope and is valid in it', () => {
  const keys = [...DEVICE, ...SHARED, ...PROFILE];
  assert.equal(new Set(keys).size, keys.length);
  for (const [key, value] of Object.entries(DEFAULTS)) {
    assert.ok(keys.includes(key), key);
    if (scopeOf(key, 'desktop')) assert.ok(validSetting(key, value, DEFAULTS), key);
  }
  assert.equal(scopeOf('timerSize', 'mobile'), 'mobile');
  assert.equal(scopeOf('widgetLayouts', 'desktop'), 'desktop');
  assert.equal(scopeOf('reduceEffects', 'mobile'), null);
  assert.equal(scopeOf('futureKey', 'mobile'), null);
});

test('form factor ignores viewport and orientation, including tablets and touch laptops', () => {
  const touch = { maxTouchPoints: 5 };
  for (const [width, height] of [[390,844],[844,390],[768,1024],[1024,768]]) {
    assert.equal(formFactor(touch, { width, height }), 'mobile');
    assert.equal(formFactor({}, { width, height }), 'desktop');
    assert.equal(formFactor({ maxTouchPoints: 0 }, { width, height }, true), 'mobile');
  }
  const wide = { width: 1440, height: 900 };
  assert.equal(formFactor(touch, wide), 'desktop');
  assert.equal(formFactor({ ...touch, platform: 'MacIntel' }, wide), 'mobile');
  assert.equal(formFactor({ userAgent: 'Android' }, wide), 'mobile');
});

test('portable migration keeps intentional falsy values and rejects invalid keys and shapes', () => {
  const raw = { theme: 'ice', bgSat: 0, bgBlur: -1, accent: '', inspection: false,
    unknown: 'x', timerSize: '185', showStats: false, widgetLayouts: { desktop: { timer: { x: 2 } } },
    histAvgCols: [], albumThemes: [null], cubeColors: null, metronomeBpm: Infinity };
  assert.deepEqual(portable(raw, 'shared', DEFAULTS), { theme: 'ice', bgSat: 0, accent: '', inspection: false, cubeColors: null });
  assert.deepEqual(portable(raw, 'desktop', DEFAULTS), { showStats: false, histAvgCols: [] });
});

test('phone legacy adaptation never imports desktop geometry, including nested snapshots', () => {
  const box = { x: 1, y: 2, w: 3, h: 4 };
  const widgetLayouts = { tablet: { timer: box }, desktop: { timer: box }, manual: { desktop: [] } };
  const raw = { widgetLayouts, timerSize: 115, reduceEffects: true, webcamDevice: 'test', theme: 'ice' };
  const input = { ...raw, settingsPresets: { one: { name: 'One', settings: raw } } };
  const adapted = portable(input, 'mobile', DEFAULTS, true);
  assert.deepEqual(adapted, { timerSize: 115, settingsPresets: { one: { name: 'One', settings: { timerSize: 115, theme: 'ice' } } } });
  const desktop = portable(input, 'desktop', DEFAULTS);
  assert.deepEqual(desktop.widgetLayouts, widgetLayouts);
  assert.equal('webcamDevice' in desktop.settingsPresets.one.settings, false);
});

test('first field commit wins even if a stale offline tab has a later clock', () => {
  const original = applyPatch(null, { theme: op('ice') }, { bgSat: 0, inspection: false });
  const current = applyPatch(original, { theme: op('paper', 'b', 1) }, {});
  const merged = applyPatch(current, { theme: { ...op('carbon', 'c', 1), at: 9999999999999 }, bgBlur: op(0, 'd') }, {});
  assert.deepEqual(prefs(merged), { theme: 'paper', bgBlur: 0, bgSat: 0, inspection: false });
  assert.deepEqual(merged.fields.theme, current.fields.theme);
  assert.equal(merged.fields.bgBlur.rev, 3);
  assert.equal(applyPatch(merged, { theme: op('carbon', 'c', 1) }, {}), undefined);
});

test('lost acknowledgement retries are idempotent and later explicit edits can follow their predecessor', () => {
  const first = applyPatch(null, { bgSat: op(1) }, {});
  assert.equal(applyPatch(first, { bgSat: op(1) }, {}), undefined);
  const next = applyPatch(first, { bgSat: op(0, 'c', 0, ['a', 'b']) }, {});
  assert.equal(prefs(next).bgSat, 0);
  assert.equal(next.revision, 2);
  assert.equal(applyPatch(next, { bgSat: op(1, 'd', 0, ['a']) }, {}), undefined);
});

test('partial migrations survive, malformed values cannot hide siblings and unknown versions fail closed', () => {
  const doc = { version: 2, revision: 4, fields: { bgBlur: { json: 'invalid' }, accent: { json: '""' },
    bgMode: { json: '"bogus"' }, showStats: { json: 'true' } } };
  assert.deepEqual(prefs(doc), { accent: '' });
  const changed = applyPatch(doc, { bgBlur: op(0) }, { theme: 'paper' });
  assert.deepEqual(prefs(changed), { accent: '', bgBlur: 0, theme: 'paper' });
  assert.equal(changed.initialized, true);
  assert.throws(() => applyPatch({ ...doc, version: 3 }, { theme: op('ice') }, {}));
});

test('reset values survive RTDB omission of empty objects, arrays and null', () => {
  const doc = applyPatch(null, { widgetLayouts: op(null), histAvgCols: op([]), settingsPresets: op({}) }, {});
  assert.deepEqual(valuesOf(JSON.parse(JSON.stringify(doc)), 'desktop', DEFAULTS),
    { widgetLayouts: null, histAvgCols: [], settingsPresets: {} });
});
