import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionReport } from './stats.js';

test('sessionReport time list carries each solve date', () => {
  const t = Date.UTC(2026, 11, 2, 8, 30, 0);
  const solves = [
    { timeMs: 11500, penalty: '', scramble: 'R U R\'', createdAt: t },
    { timeMs: 12000, penalty: '', scramble: 'F B', createdAt: t + 60000 },
    { timeMs: 13000, penalty: '', scramble: 'L D' },
  ];
  const lines = sessionReport(solves, new Date(t)).split('\n');
  assert.match(lines.find(l => l.startsWith('1. ')), /@ 2026-12-02T08:30:00\.000Z$/);
  assert.match(lines.find(l => l.startsWith('2. ')), /@ 2026-12-02T08:31:00\.000Z$/);
  assert.doesNotMatch(lines.find(l => l.startsWith('3. ')), /@/);
});
