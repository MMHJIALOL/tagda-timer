import test from 'node:test';
import assert from 'node:assert/strict';
import { wrappedFeatured, WRAPPED_ENDS } from './wrapped-week.js';
import { BUILT_IN, allAnnouncements, pick } from './announce.js';

const DAY = 864e5, start = Date.UTC(2026, 11, 28);
const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('featured for a week from the first visit, then not', () => {
  const s = memory();
  assert.equal(wrappedFeatured(start, s), true);
  assert.equal(wrappedFeatured(start + 7 * DAY - 1, s), true);
  assert.equal(wrappedFeatured(start + 7 * DAY, s), false);
});
test('a late first visit gets its own week, but nobody passes January', () => {
  const s = memory();
  assert.equal(wrappedFeatured(start + 20 * DAY, s), true);
  assert.equal(wrappedFeatured(start + 26 * DAY, s), true);
  assert.equal(wrappedFeatured(WRAPPED_ENDS, memory()), false);
});
test('blocked storage keeps it on', () => {
  assert.equal(wrappedFeatured(start, { getItem() { throw new Error('denied'); } }), true);
});
test('its popup comes before the older cards, shows again after the old card, and stops once answered', () => {
  const all = allAnnouncements(null, (_, key) => (key === 'endAt' ? start - DAY : '')), who = { opened: new Set() };
  assert.equal(all['wrapped-2026'].button.target, 'wrapped');
  assert.equal(pick(all, {}, who, start).a.id, 'wrapped-2026');
  const v = BUILT_IN['wrapped-2026'].version;
  assert.notEqual(pick(all, { 'wrapped-2026': { v, answer: 'dismissed' } }, who, start)?.a.id, 'wrapped-2026');
  assert.equal(pick(all, { 'wrapped-2026': { v: 1, answer: 'dismissed' } }, who, start).as, 'popup');
  // Seen once is enough, even if the page was closed without an answer.
  assert.notEqual(pick(all, { 'wrapped-2026': { v, answer: null, shows: 1 } }, who, start)?.a.id, 'wrapped-2026');
});
