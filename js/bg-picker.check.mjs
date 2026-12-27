import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { SHADER_NAMES } from './bg.js';
import { es } from '../locales/es.js';
import { ptbr } from '../locales/ptbr.js';

// sheet.js listens for Escape as it loads.
globalThis.document ??= { addEventListener() {} };
const { BG_GROUPS, bgLabel } = await import('./bg-picker.js');

test('every shader is in the picker exactly once', () => {
  assert.deepEqual(BG_GROUPS.flatMap(([, names]) => names).sort(), [...SHADER_NAMES].sort());
});

test('every name and heading is translated', () => {
  for (const s of ['Pattern', ...BG_GROUPS.map(([title]) => title), ...SHADER_NAMES.map(bgLabel)]) {
    assert.ok(es[s], `Spanish: ${s}`);
    assert.ok(ptbr[s], `Portuguese: ${s}`);
  }
});

test('the preview image has one 256x160 tile per shader', () => {
  const b = readFileSync(new URL('../assets/bg-thumbs.webp', import.meta.url));
  assert.equal(b.toString('latin1', 12, 16), 'VP8 ');
  assert.equal(b.readUInt16LE(26) & 0x3fff, 256);
  assert.equal(b.readUInt16LE(28) & 0x3fff, 160 * SHADER_NAMES.length, 'run tools/make-bg-thumbs.py');
});
