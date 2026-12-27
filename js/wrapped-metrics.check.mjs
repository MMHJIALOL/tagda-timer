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

test('keeps Fewest Moves separate and omits ambiguous FMC elapsed time', () => {
  const samples = [27, 28, 29, 30, 31].map((n, i) =>
    make(n * 1000, start + i, { event: '333fm', fmcMoves: n }));
  const result = recap([...samples, make(10_000, start + 8, { event: '222' })]);
  assert.equal(result.activeMs, 10_000);
  assert.equal(result.finishedCount, 6);
  assert.deepEqual(result.events, [{ event: '333fm', attemptCount: 5 }, { event: '222', attemptCount: 1 }]);
  assert.equal(result.progress, null);
});

const month = (n, times, extra) => times.map((ms, i) => make(ms, Date.UTC(2026, n, 1 + i % 28, 5, i), extra));

test('monthly medians use penalty-adjusted full solves and skip thin months', () => {
  const input = [
    ...month(1, [19_000, 21_000, 20_000, 18_000, 30_000]),
    ...month(2, [1_000, 1_000]), // too few to say anything about March
    ...month(4, [14_000, 16_000, 15_000, 17_000]), make(13_500, '2026-05-20T05:00:00Z', { penalty: '+2' }),
    // None of these is a full 3x3 solve.
    ...month(4, Array(9).fill(2_000), { mode: 'pll' }), ...month(4, Array(9).fill(2_000), { caseId: 'T' }),
    ...month(4, Array(9).fill(2_000), { relay: true }), ...month(4, Array(9).fill(2_000), { penalty: 'DNF' }),
  ];
  assert.deepEqual(recap(input).progress, { event: '333', points: [
    { month: 1, medianMs: 20_000 }, { month: 4, medianMs: 15_500 } ] });
  assert.equal(recap(month(1, Array(50).fill(20_000))).progress, null, 'one month cannot show a change');
});

test('monthly medians prefer 3x3, then the most practised event with enough months', () => {
  const two = extra => [...month(0, Array(6).fill(9_000), extra), ...month(3, Array(6).fill(8_000), extra)];
  const minx = [...two({ event: 'minx' }), ...two({ event: 'minx' })];
  assert.equal(recap([...minx, ...two()]).progress.event, '333');
  assert.equal(recap([...minx, ...month(0, Array(40).fill(9_000))]).progress.event, 'minx');
});

test('counts each local day for the calendar', () => {
  const result = recap([make(9_000, '2026-02-01T18:29:00Z'), make(9_000, '2026-02-01T18:30:00Z'),
    make(9_000, '2026-02-02T09:00:00Z')], { timeZone: 'Asia/Kolkata' });
  assert.deepEqual(result.days, { '2026-02-01': 1, '2026-02-02': 2 });
});

test('reconciled IDs count once, session metadata fills absent events, and inputs are untouched', () => {
  const a = Object.freeze(make(19_000, start, { event: undefined, id: 'a', penaltyUpdatedAt: 1 }));
  const b = Object.freeze({ ...a, penaltyUpdatedAt: 2, penalty: '+2' });
  const input = Object.freeze([b, a]);
  const result = recap(input, { sessions: [{ id: 'main', event: '222' }] });
  assert.equal(result.attemptCount, 1);
  assert.deepEqual(result.events, [{ event: '222', attemptCount: 1 }]);
  assert.deepEqual(input, [b, a]);
});

test('returns a stable empty summary with no dated history', () => {
  const result = recap([{ timeMs: 1000, createdAt: undefined }]);
  assert.deepEqual(result.events, []);
  assert.deepEqual(result.days, {});
  assert.equal(result.busiestDay, null);
  assert.equal(result.attemptCount, 0);
  assert.equal(result.longestStreak, 0);
  assert.equal(result.progress, null);
});
