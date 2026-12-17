import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeWrapped } from './wrapped-metrics.js';

const at = s => Date.parse(s);
const make = (timeMs, t, extra = {}) => ({
  timeMs, createdAt: typeof t === 'number' ? t : at(t), event: '333',
  sessionId: 'main', mode: 'wca', penalty: 'none', ...extra,
});
const recap = (solves, options) => computeWrapped({
  solves, year: 2026, now: at('2027-01-02T00:00:00Z'), timeZone: 'UTC', ...options,
});
const start = at('2026-02-01T00:00:00Z');

test('separates raw elapsed time from penalties and retains recorded DNF duration', () => {
  const summary = recap([
    make(9_000, start, { penalty: '+2', inspectionMs: 500 }),
    make(10_000, start + 1),
    make(5_000, start + 2, { penalty: 'DNF', inspectionMs: 1000 }),
    make(0, start + 3, { penalty: 'DNF' }),
    make(null, start + 4),
  ]);
  assert.equal(summary.activeMs, 24_000);
  assert.equal(summary.inspectionMs, 1500);
  assert.deepEqual([summary.attemptCount, summary.finishedCount, summary.dnfCount, summary.unscoredCount], [5, 2, 2, 1]);
  assert.deepEqual(summary.events[0].bestSingle, { value: 10_000, createdAt: start + 1, unit: 'ms' });
  assert.equal(summary.events[0].bestAo5, null);
});

test('excludes out-of-year and future records using the selected local calendar', () => {
  const input = [
    make(9_000, '2025-12-31T18:29:59Z'),
    make(10_000, '2025-12-31T18:30:00Z'),
    make(11_000, '2026-12-31T18:29:59Z'),
    make(12_000, '2026-12-31T18:30:00Z'),
  ];
  const timezone = 'Asia/Kolkata';
  const result = recap(input, { timeZone: timezone });
  assert.equal(result.attemptCount, 2);
  assert.equal(result.firstDay, '2026-01-01');
  assert.equal(result.lastDay, '2026-12-31');
  assert.equal(result.isPartialYear, false);
  assert.deepEqual(result.attemptsByMonth, [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  const partial = recap(input, { timeZone: timezone, now: new Date('2026-02-01') });
  assert.equal(partial.attemptCount, 1);
  assert.equal(partial.isPartialYear, true);
});

test('counts streaks by days through DST and does not require a completed solve', () => {
  const result = recap([
    make(8_000, '2026-03-10T04:05:00Z'),
    make(8_000, '2026-03-07T05:05:00Z'),
    make(8_000, '2026-03-08T05:05:00Z', { penalty: 'DNF' }),
    make(8_000, '2026-03-09T04:05:00Z'),
    make(8_000, '2026-03-09T11:00:00Z'),
    make(8_000, '2026-03-12T11:00:00Z'),
  ], { timeZone: 'America/New_York' });
  assert.equal(result.activeDays, 5);
  assert.equal(result.longestStreak, 4);
  assert.deepEqual(result.busiestDay, { day: '2026-03-09', count: 2 });
});

test('uses penalty-correct WCA averages within a session and mode', () => {
  const input = [9000, 10000, 11000, 12000, 13000].map((ms, i) =>
    make(ms, start + i, { penalty: i === 4 ? 'DNF' : i === 3 ? '+2' : 'none' }));
  assert.deepEqual(recap(input).events[0].bestAo5, { value: 35000 / 3, unit: 'ms' });
  assert.equal(recap(input.map((s, i) => i === 4 ? { ...s, sessionId: 'other' } : s)).events[0].bestAo5, null);
  assert.equal(recap(input.map((s, i) => i === 4 ? { ...s, mode: 'pll' } : s)).events[0].bestAo5, null);
  assert.equal(recap(input.map((s, i) => i === 2 ? { ...s, timeMs: null } : s)).events[0].bestAo5, null);
  assert.equal(recap(input.map((s, i) => i === 2 ? { ...s, penalty: 'DNF' } : s)).events[0].bestAo5, null);
});

test('keeps Fewest Moves separate and omits ambiguous FMC elapsed time', () => {
  const samples = [27, 28, 29, 30, 31].map((n, i) =>
    make(n * 1000, start + i, { event: '333fm', fmcMoves: n }));
  const result = recap([...samples, make(10_000, start + 8, { event: '222' })]);
  assert.equal(result.activeMs, 10_000);
  assert.equal(result.favoriteEvent, '333fm');
  assert.equal(result.events[0].activeMs, 0);
  assert.deepEqual(result.events[0].bestAo5, { value: 29, unit: 'moves' });
  assert.equal(result.events[0].bestSingle.value, 27);
});

test('compares nonoverlapping comparable solve groups and does not claim small samples improved', () => {
  const input = Array.from({ length: 50 }, (_, i) =>
    make(i < 25 ? 20_000 : 16_000, start + i, { sessionId: i < 21 ? 'main' : 'next' }));
  const result = recap([...input,
    make(7_000, start - 1, { mode: 'pll' }), make(8_000, start + 51, { event: '222' }),
    make(8_000, start + 52, { penalty: 'DNF' }),
  ]);
  assert.deepEqual(result.improvement, {
    event: '333', mode: 'wca', sampleSize: 25, earlyMedianMs: 20_000,
    lateMedianMs: 16_000, percentFaster: 20, direction: 'faster',
  });
  assert.equal(recap(input.slice(1)).improvement, null);
  assert.equal(recap(input.map((s, i) => ({ ...s, timeMs: i < 25 ? 10_000 : 11_000 }))).improvement.direction, 'slower');
});

test('reconciled IDs count once, session metadata fills absent events, and inputs are untouched', () => {
  const a = Object.freeze(make(19_000, start, { event: undefined, id: 'a', penaltyUpdatedAt: 1 }));
  const b = Object.freeze({ ...a, penaltyUpdatedAt: 2, penalty: '+2' });
  const input = Object.freeze([b, a]);
  const result = recap(input, { sessions: [{ id: 'main', event: '222' }] });
  assert.equal(result.attemptCount, 1);
  assert.equal(result.favoriteEvent, '222');
  assert.equal(result.events[0].bestSingle.value, 21_000);
  assert.deepEqual(input, [b, a]);
});

test('returns a stable empty summary with no dated history', () => {
  const result = recap([{ timeMs: 1000, createdAt: undefined }]);
  assert.deepEqual(result.events, []);
  assert.equal(result.favoriteEvent, null);
  assert.equal(result.busiestDay, null);
  assert.equal(result.attemptCount, 0);
  assert.equal(result.longestStreak, 0);
  assert.equal(result.improvement, null);
});
