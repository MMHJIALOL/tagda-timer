import test from 'node:test';
import assert from 'node:assert/strict';
import { noteBackgroundEdit, backgroundEdits, protectBackgroundEdits, commitBackgroundEdits, backgroundSettingsChanged } from './appearance-sync.js';

test('older cloud snapshot cannot undo pending appearance choices, but unrelated fields still arrive', () => {
  const settings = { accent: '#ff0000', bgSat: 1, bgBlur: 0, username: 'local' };
  noteBackgroundEdit(settings, 'accent');
  noteBackgroundEdit(settings, 'bgSat');
  noteBackgroundEdit(settings, 'bgBlur');
  const incoming = { accent: '#777777', bgSat: 0, bgBlur: 20, username: 'remote' };
  const snapshot = backgroundEdits(settings);
  Object.assign(settings, protectBackgroundEdits(settings, incoming));
  assert.deepEqual(settings, { accent: '#ff0000', bgSat: 1, bgBlur: 0, username: 'remote' });
  commitBackgroundEdits(settings, snapshot);
  assert.deepEqual(protectBackgroundEdits(settings, incoming), incoming, 'later remote choices remain live');
});

test('a newer edit during a write survives the earlier commit', () => {
  const settings = { bgShader: 'cells', accent: '#ff0000' };
  noteBackgroundEdit(settings, 'bgShader');
  noteBackgroundEdit(settings, 'accent');
  const writing = backgroundEdits(settings);
  settings.accent = '#00ffff';
  noteBackgroundEdit(settings, 'accent');
  commitBackgroundEdits(settings, writing);
  assert.deepEqual(protectBackgroundEdits(settings, { bgShader: 'plasma', accent: '#777777' }),
    { bgShader: 'plasma', accent: '#00ffff' });
});

test('tracker is per settings object, only background keys participate, zero itself is valid', () => {
  const settings = { bgSat: 0, sessionId: 'local' };
  noteBackgroundEdit(settings, 'bgSat');
  noteBackgroundEdit(settings, 'sessionId');
  const incoming = { bgSat: 1, sessionId: 'remote' };
  assert.deepEqual(protectBackgroundEdits(settings, incoming), { bgSat: 0, sessionId: 'remote' });
  assert.deepEqual(protectBackgroundEdits({ ...settings }, incoming), incoming);
  assert.equal(backgroundSettingsChanged(settings, { ...settings, bgBlur: 10 }), true);
  assert.equal(backgroundSettingsChanged(settings, { ...settings, sessionId: 'other' }), false);
});
