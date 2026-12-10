import { t } from './i18n.js';
import { fmtResult } from './util.js';
/* ===========================================================
   Tagda Timer — WCA-correct statistics
   A solve is { timeMs, penalty: 'none'|'+2'|'DNF' }.
   Effective time: DNF -> Infinity, +2 -> timeMs + 2000.
   =========================================================== */

export const DNF = Infinity;

/** Does this solve's result count in moves rather than in milliseconds? */
export const isMoveResult = (s) => Number.isFinite(s?.fmcMoves);

export function isVirtualSolve(solve, virtualSessions) {
  // Earlier virtual solves were identified by their session alone.
  return (Number.isInteger(solve.virtualTurns) && solve.virtualTurns > 0) ||
    (virtualSessions.has(solve.sessionId) && !solve.smartCube && !solve.race && !solve.competitionSetId);
}

export function virtualTps(solve) {
  if (!Number.isInteger(solve?.virtualTurns) || solve.virtualTurns <= 0 ||
      !Number.isFinite(solve.timeMs) || solve.timeMs <= 0 || solve.penalty === 'DNF') return null;
  // Inspection and penalties do not change the measured turning time.
  return solve.virtualTurns * 1000 / solve.timeMs;
}

export function virtualTpsStats(solves) {
  let count = 0, sum = 0, best = null;
  for (const solve of solves) {
    const tps = virtualTps(solve);
    if (tps === null) continue;
    count++;
    sum += tps;
    best = Math.max(best ?? 0, tps);
  }
  return { count, mean: count ? sum / count : null, best };
}

/** A session can contain both kinds after changing event; never average their units together. */
export const resultsFor = (solves, moves) => solves.filter(s => isMoveResult(s) === !!moves);

/**
 * Effective (penalty-applied) result. Infinity means DNF.
 *
 * Milliseconds for every event but Fewest Moves, where the result IS the move
 * count (WCA E2d) and the time the attempt took is kept only for reference.
 * Everything downstream — best, mean, mo3, the averages, the charts — is
 * "smaller is better" arithmetic that does not care which unit it is in. What
 * does care is anything that PRINTS the number, which is what fmtResult() in
 * util.js is for.
 */
export function eff(solve) {
  if (!solve) return DNF;
  if (solve.penalty === 'DNF') return DNF;
  if (isMoveResult(solve)) return solve.fmcMoves;
  return solve.timeMs + (solve.penalty === '+2' ? 2000 : 0);
}

/** WCA trim count: 1 for ao5–ao12, 5% of n above that. */
export function trimCount(n) {
  return n < 5 ? 0 : Math.max(1, Math.ceil(n * 0.05));
}

/* Scratch buffers, one per window length, reused by every windowed average.
   averageOf() used to allocate two arrays and run three extra passes per call,
   and it is called once per solve by rollingSeries and once per window by
   bestAvg — so on a long session that was tens of thousands of throwaway
   arrays per render. Only a handful of lengths are ever asked for (5, 12, 50,
   100), and a buffer sized exactly to n can be sorted in place with the
   built-in sort, so there is nothing left to allocate. Nothing here is
   re-entrant, so sharing them is safe. */
const _bufs = new Map();
const scratch = (n) => {
  let b = _bufs.get(n);
  if (!b) { b = new Array(n); _bufs.set(n, b); }
  return b;
};

/**
 * WCA average over effective times `e[from .. to)`.
 * Trims `trimCount(len)` from each end. DNFs sort to the top; if there are
 * more DNFs than the trim count the average itself is a DNF.
 */
export function averageOfRange(e, from, to) {
  const n = to - from;
  if (n < 3) return null;
  const t = n >= 5 ? trimCount(n) : 0;

  const win = scratch(n);
  let dnfs = 0;
  for (let i = 0; i < n; i++) {
    const v = e[from + i];
    if (v === DNF) dnfs++;
    win[i] = v;
  }
  if (dnfs > t) return DNF;

  win.sort((a, b) => a - b);
  return averageOfSorted(win, t);
}

function averageOfSorted(win, trim) {
  const hi = win.length - trim;
  let sum = 0;
  for (let i = trim; i < hi; i++) {
    if (win[i] === DNF) return DNF;
    sum += win[i];
  }
  return sum / (hi - trim);
}

function lowerBound(sorted, value) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Reuse the sort across consecutive windows. Sum in the usual sorted order
 * so fractional and imported results round the same way as a single window. */
function windowAverages(e, n) {
  if (n < 25 || e.length <= n || !e.every(v => Number.isFinite(v) || v === DNF)) {
    return from => averageOfRange(e, from, from + n);
  }
  const trim = trimCount(n);
  let sorted, last = -2;
  return from => {
    if (from !== last + 1) {
      sorted = e.slice(from, from + n).sort((a, b) => a - b);
    } else {
      const removed = e[last], added = e[from + n - 1];
      if (removed !== added) {
        sorted.splice(lowerBound(sorted, removed), 1);
        sorted.splice(lowerBound(sorted, added), 0, added);
      }
    }
    last = from;
    return averageOfSorted(sorted, trim);
  };
}

/** WCA average of the given effective times. */
export function averageOf(effTimes) {
  return averageOfRange(effTimes, 0, effTimes.length);
}

/** Mean (no trim). Any DNF makes it a DNF. */
export function meanOf(effTimes) {
  if (!effTimes.length) return null;
  if (effTimes.some(x => x === DNF)) return DNF;
  return effTimes.reduce((a, b) => a + b, 0) / effTimes.length;
}

/**
 * Best and worst possible ao5 from the last four solves: what the average
 * becomes if the fifth is perfect (BPA) or a DNF (WPA). The fifth is just one
 * more value through the same WCA trim, so +2 and DNF behave exactly as they
 * do in every other average. null with fewer than four solves.
 */
export function bpaWpa(solves) {
  if (solves.length < 4) return null;
  const e = solves.slice(-4).map(eff);
  return { bpa: averageOf([...e, -Infinity]), wpa: averageOf([...e, DNF]) };
}

/** Current aoN over the most recent N solves (solves given oldest-first). */
export function currentAvg(solves, n) {
  if (solves.length < n) return null;
  return averageOfRange(effFrom(solves, solves.length - n), 0, n);
}

/**
 * Where a session stands against its goal ({ value, stat }, value in eff units).
 * `hit` is the current single/average beating the target; `pct` is the share
 * of all solves (DNFs included) under it.
 */
export function goalProgress(solves, goal) {
  if (!goal) return null;
  const current = goal.stat === 'single'
    ? (solves.length ? eff(solves.at(-1)) : null)
    : currentAvg(solves, goal.stat === 'ao12' ? 12 : 5);
  let under = 0;
  for (const s of solves) if (eff(s) < goal.value) under++;
  return {
    current,
    hit: current !== null && current < goal.value,
    pct: solves.length ? Math.round(100 * under / solves.length) : null,
  };
}

/**
 * The best moN anywhere in the session.
 *
 * A mean of 3 is the round a Fewest Moves competitor actually sits (WCA
 * 9b4a), so "the best three in a row I have had" is the number that means
 * something there — and bestAvg cannot answer it, because a mean trims
 * nothing and one DNF spoils the whole window (9f11).
 */
export function bestMean(solves, n) {
  if (solves.length < n) return null;
  const e = solves.map(eff);
  let best = null;
  for (let i = 0; i + n <= solves.length; i++) {
    const m = meanOfRange(e, i, i + n);
    if (m === null || m === DNF) continue;
    if (best === null || m < best) best = m;
  }
  return best;
}

/** Current moN (mean of N). */
export function currentMean(solves, n) {
  if (solves.length < n) return null;
  return meanOfRange(effFrom(solves, solves.length - n), 0, n);
}

/** Mean of `e[from .. to)`. Any DNF makes it a DNF. */
function meanOfRange(e, from, to) {
  if (to <= from) return null;
  let sum = 0;
  for (let i = from; i < to; i++) {
    if (e[i] === DNF) return DNF;
    sum += e[i];
  }
  return sum / (to - from);
}

/* bestAvg is O(solves x n) — for ao100 on a five-thousand-solve session that
   is half a million element comparisons, and the stats panel asks for it again
   on every single solve. But finishing a solve does not change any of the
   windows that were already there: it only adds the ones ending on the new
   solve. So remember the last answer and, when the list turns out to be that
   same list with a few solves appended, score only the new windows against it.

   The check has to be honest about *which* list, because a penalty toggled on
   solve #12 changes an old window without changing the length. So the cache
   holds a hash over every solve's time and penalty, and the incremental path
   is taken only when the new list's first `len` entries hash to exactly what
   was cached. Anything else — an edit, a deletion, a different session — falls
   through to the full scan. */
const _bestAvg = new Map();   // n -> { len, hash, value, at }

// A Fewest Moves result is its move count, so an edited count is an edited result too.
const hashStep = (h, s) =>
  (Math.imul(Math.imul(Math.imul(h, 31) + (s.timeMs | 0), 31) + (s.fmcMoves ?? -1), 31) +
   (s.penalty === 'DNF' ? 2 : s.penalty === '+2' ? 1 : 0)) | 0;

/* One pass gives both the hash of the whole list and the hash of its first
   `want` solves (the list a cache was built from), so the two questions cost
   one walk, not two. It only reads: nothing is allocated. */
function hashes(solves, want) {
  let h = 0, prefix = null;
  for (let i = 0; i < solves.length; i++) {
    if (i === want) prefix = h;
    h = hashStep(h, solves[i]);
  }
  if (want === solves.length) prefix = h;
  return { h, prefix };
}

/** Effective times of solves[from..], indexed from 0. */
function effFrom(solves, from) {
  const out = new Array(solves.length - from);
  for (let i = from; i < solves.length; i++) out[i - from] = eff(solves[i]);
  return out;
}

/** Best aoN across the whole session, plus the index where it starts. */
export function bestAvg(solves, n) {
  const N = solves.length;
  if (N < n) return { value: null, at: -1 };

  const prev = _bestAvg.get(n);
  const { h, prefix } = hashes(solves, prev ? prev.len : -1);

  if (prev && prev.hash === h) return { value: prev.value, at: prev.at };

  let best = null, at = -1, from = 0;

  // Same list plus a short tail: keep the old winner and score only the
  // windows that reach into the new solves.
  if (prev && prefix === prev.hash && prev.len >= n && N > prev.len && N - prev.len <= n) {
    best = prev.value;
    at = prev.at;
    from = Math.max(0, prev.len - n + 1);
  }

  // Only the solves those windows cover: an append no longer maps the whole session.
  const e = effFrom(solves, from);
  const averageAt = windowAverages(e, n);
  for (let i = from; i + n <= N; i++) {
    const a = averageAt(i - from);
    if (a === null || a === DNF) continue;
    if (best === null || a < best) { best = a; at = i; }
  }

  _bestAvg.set(n, { len: N, hash: h, value: best, at });
  return { value: best, at };
}

/** Record improvements made by appending one solve of the same result type. */
export function averageRecordImprovements(solves, solve, sizes) {
  const previous = sizes.map(n => bestAvg(solves, n).value);
  const withSolve = [...solves, solve];
  const improved = [];
  for (const [i, n] of sizes.entries()) {
    const value = bestAvg(withSolve, n).value;
    if (previous[i] !== null && value !== null && value < previous[i]) improved.push([`ao${n}`, value]);
  }
  return improved;
}

/** Fastest single (ignoring DNFs). */
export function bestSingle(solves) {
  let best = null;
  for (const s of solves) {
    const v = eff(s);
    if (v === DNF) continue;
    if (best === null || v < best) best = v;
  }
  return best;
}

export function worstSingle(solves) {
  let worst = null;
  for (const s of solves) {
    const v = eff(s);
    if (v === DNF) continue;
    if (worst === null || v > worst) worst = v;
  }
  return worst;
}

/** Population standard deviation of non-DNF solves. */
export function stdev(solves) {
  const v = solves.map(eff).filter(x => x !== DNF);
  if (v.length < 2) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
}

export function median(solves) {
  const v = solves.map(eff).filter(x => x !== DNF).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Spread (sd ÷ mean) at which consistency reads 0%. */
export const CONS_SPREAD = 0.45;

/** 0–1, higher is more consistent: 1 − (sd ÷ mean) ÷ CONS_SPREAD, clamped. */
export function consistencyOf(sd, mean) {
  return (sd !== null && mean) ? Math.max(0, Math.min(1, 1 - (sd / mean) / CONS_SPREAD)) : null;
}

/**
 * Consistency after each solve, aligned with `solves`: `session` is the
 * figure the stats panel would have shown right then (every finished solve so
 * far), `recent` the same sum over only the last `n` solves. DNFs are left
 * out of both, as they are from the headline figure.
 */
export function consistencySeries(solves, n = 12) {
  const e = solves.map(eff);
  const session = [], recent = [];
  let k = 0, sum = 0, sq = 0;
  const of = (vals) => {
    if (vals.length < 2) return null;
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    return consistencyOf(Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length), m);
  };
  for (let i = 0; i < e.length; i++) {
    if (e[i] !== DNF) { k++; sum += e[i]; sq += e[i] ** 2; }
    const m = sum / k;
    session.push(k < 2 ? null : consistencyOf(Math.sqrt(Math.max(0, sq / k - m * m)), m));
    recent.push(i + 1 < n ? null : of(e.slice(i + 1 - n, i + 1).filter(v => v !== DNF)));
  }
  return { session, recent };
}

/**
 * Everything the UI needs.
 *
 * It runs on every render, often several times between two solves. So the
 * same list as last time (same length, same hash of every time and penalty)
 * gets last time's answer. Otherwise one walk collects the counts, best,
 * worst and sum; a second takes the variance over the same values in the
 * same order as always, so every figure is bit-for-bit what it was; and the
 * median is sorted in a typed scratch buffer kept between calls. The current
 * averages read only the last 100 solves. Nothing the size of the session is
 * allocated per call.
 */
let _summary = null;           // { len, hash, value }
let _sortBuf = new Float64Array(0);

export function summarize(solves) {
  const n = solves.length;
  const { h } = hashes(solves, -1);
  if (_summary && _summary.len === n && _summary.hash === h) return { ..._summary.value };

  let best = null, worst = null, sum = 0, dnfCount = 0, plus2Count = 0, valid = 0;
  for (let i = 0; i < n; i++) {
    const s = solves[i];
    const v = eff(s);
    if (s.penalty === 'DNF') dnfCount++;
    else if (s.penalty === '+2') plus2Count++;
    if (v === DNF) continue;
    valid++;
    sum += v;
    if (best === null || v < best) best = v;
    if (worst === null || v > worst) worst = v;
  }

  const mean = valid ? sum / valid : null;

  let sd = null;
  if (valid >= 2) {
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const v = eff(solves[i]);
      if (v !== DNF) acc += (v - mean) ** 2;
    }
    sd = Math.sqrt(acc / valid);
  }

  let med = null;
  if (valid) {
    if (_sortBuf.length < valid) _sortBuf = new Float64Array(Math.max(valid, _sortBuf.length * 2));
    let k = 0;
    for (let i = 0; i < n; i++) { const v = eff(solves[i]); if (v !== DNF) _sortBuf[k++] = v; }
    const sorted = _sortBuf.subarray(0, valid).sort();
    const m = valid >> 1;
    med = valid % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
  }

  const off = Math.max(0, n - 100);
  const tail = effFrom(solves, off);
  const ao = (k) => (n < k ? null : averageOfRange(tail, n - k - off, n - off));

  const value = {
    count: n,
    valid,
    dnfCount,
    plus2Count,
    best,
    worst,
    mean,
    median: med,
    stdev: sd,
    consistency: consistencyOf(sd, mean),
    ao5:   ao(5),
    ao12:  ao(12),
    ao50:  ao(50),
    ao100: ao(100),
    mo3:   n < 3 ? null : meanOfRange(tail, n - 3 - off, n - off),
    bestAo5:  bestAvg(solves, 5).value,
    bestAo12: bestAvg(solves, 12).value,
  };
  _summary = { len: n, hash: h, value };
  return { ...value };
}

/** Sample σ of what an average counts: the trimmed ends and any DNFs left out. */
function countedSigma(e, from, to, trim) {
  const w = e.slice(from, to).sort((a, b) => a - b).slice(trim, to - from - trim).filter(v => v !== DNF);
  if (w.length < 2) return null;
  const m = w.reduce((a, b) => a + b, 0) / w.length;
  return Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / (w.length - 1));
}

/**
 * The whole session as plain text, laid out the way csTimer's session export
 * is so it can be pasted anywhere that already reads those: bests, current
 * and best mo3/aoN with the σ of the solves each one counts, the session
 * average and mean, then every time with its scramble. The TXT download can
 * also include each solve's stored date.
 */
export function sessionReport(solves, date = new Date(), averageSizes = [5, 12, 50, 100, 1000],
  { includeSolveDates = false } = {}) {
  const moves = solves.some(isMoveResult);
  const f = v => fmtResult(v, moves);
  const e = solves.map(eff);
  const N = e.length;
  const st = summarize(solves);
  const withSigma = (v, from, to, trim) =>
    v === DNF ? 'DNF' : `${f(v)} (σ = ${f(countedSigma(e, from, to, trim))})`;

  const out = [
    `Generated by Tagda Timer on ${date.toLocaleDateString('en-CA')}`,
    `solves/total: ${st.valid}/${N}`,
    '',
    'single',
    `    best: ${f(st.best)}`,
    `    worst: ${f(st.worst)}`,
    '',
  ];

  for (const n of [...new Set([3, ...averageSizes])].sort((a, b) => a - b)) {
    if (N < n) break;
    const mean = n === 3, trim = mean ? 0 : trimCount(n);
    const at = (i) => mean ? meanOfRange(e, i, i + n) : averageOfRange(e, i, i + n);
    let best = null, bi = -1;
    for (let i = 0; i + n <= N; i++) {
      const v = at(i);
      if (v !== null && v !== DNF && (best === null || v < best)) { best = v; bi = i; }
    }
    out.push(mean ? 'mean of 3' : `avg of ${n}`,
      `    current: ${withSigma(at(N - n), N - n, N, trim)}`,
      `    best: ${bi < 0 ? 'DNF' : withSigma(best, bi, bi + n, trim)}`,
      '');
  }

  if (N) {
    const trim = trimCount(N);
    out.push(`Average: ${N < 3 ? f(null) : withSigma(averageOfRange(e, 0, N), 0, N, trim)}`);
  }
  out.push(`Mean: ${f(st.mean)}`);
  const tps = virtualTpsStats(solves);
  if (tps.count) {
    out.push('', 'Virtual cube TPS',
      `    average: ${tps.mean.toFixed(2)}`, `    best: ${tps.best.toFixed(2)}`, `    measured solves: ${tps.count}`);
    solves.forEach((solve, i) => {
      const speed = virtualTps(solve);
      if (speed !== null) out.push(`    solve #${i + 1}: ${solve.virtualTurns} turns, ${speed.toFixed(2)} TPS`);
    });
  }
  out.push('', 'Time List:');

  solves.forEach((s, i) => {
    const raw = moves ? s.fmcMoves : s.timeMs;
    const time = s.penalty === 'DNF' ? `DNF(${f(raw)})`
      : s.penalty === '+2' ? `${f(e[i])}+` : f(e[i]);
    const note = s.comment ? `[${s.comment}]` : '';
    const scramble = (s.scramble || '').replace(/\s*\n\s*/g, ' / ');
    const solveDate = includeSolveDates && Number.isFinite(s.createdAt) ? new Date(s.createdAt) : null;
    const timestamp = solveDate && Number.isFinite(solveDate.getTime()) ? `   @ ${solveDate.toISOString()}` : '';
    out.push(`${i + 1}. ${time}${note}   ${scramble}${timestamp}`);
  });
  return out.join('\n') + '\n';
}

/**
 * Best-ever average of each length in this session.
 *
 * Kept out of summarize() on purpose: bestAvg is O(n x len) and summarize runs
 * on every single solve, whereas these are only ever read by the expanded
 * stats panel.
 */
export function sessionBests(solves, averageSizes = [5, 12, 50, 100]) {
  const out = {};
  for (const n of averageSizes) {
    out['ao' + n] = solves.length >= n ? bestAvg(solves, n).value : null;
  }
  out.single = bestSingle(solves);
  out.mo3 = bestMean(solves, 3);
  return out;
}

/**
 * Which indices in the last-N window are the trimmed best/worst — used to
 * underline the counting solves in the history strip.
 */
export function trimmedIndices(solves, n) {
  if (solves.length < n) return { best: new Set(), worst: new Set() };
  const start = solves.length - n;
  if (solves.slice(start).some(s => isMoveResult(s) !== isMoveResult(solves[start]))) {
    return { best: new Set(), worst: new Set() };
  }
  const window = solves.slice(start).map((s, i) => ({ i: start + i, v: eff(s) }));
  const t = trimCount(n);
  const sorted = [...window].sort((a, b) => a.v - b.v);
  return {
    best:  new Set(sorted.slice(0, t).map(x => x.i)),
    worst: new Set(sorted.slice(-t).map(x => x.i)),
  };
}

/** Rolling aoN series aligned with `solves` (null before enough data). */
/* Like bestAvg: a solve added at the end leaves every earlier value as it
   was, so the last series for each length is kept and only the new solves
   are scored. An edit or a different list starts over. Callers get a copy;
   the cached array is never handed out. */
const _rolling = new Map();   // n -> { len, hash, out, sameUnitFrom }

export function rollingSeries(solves, n) {
  const N = solves.length;
  const prev = _rolling.get(n);
  const { h, prefix } = hashes(solves, prev ? prev.len : -1);
  if (prev && prev.hash === h) return prev.out.slice();

  let start = 0, sameUnitFrom = 0, out;
  if (prev && prefix === prev.hash && N > prev.len) {
    start = prev.len;
    sameUnitFrom = prev.sameUnitFrom;
    out = prev.out;
    out.length = N;
  } else out = new Array(N);

  const from = Math.max(0, start - n + 1);
  const e = effFrom(solves, from);
  const averageAt = windowAverages(e, n);
  for (let i = start; i < N; i++) {
    if (i && isMoveResult(solves[i]) !== isMoveResult(solves[i - 1])) sameUnitFrom = i;
    if (i + 1 - sameUnitFrom < n) { out[i] = null; continue; }
    const a = averageAt(i + 1 - n - from);
    out[i] = (a === null || a === DNF) ? null : a;
  }
  _rolling.set(n, { len: N, hash: h, out, sameUnitFrom });
  return out.slice();
}

/** Per-case aggregation for trainer modes. */
export function byCase(solves) {
  const map = new Map();
  for (const s of solves) {
    if (!s.caseId) continue;
    if (!map.has(s.caseId)) map.set(s.caseId, []);
    map.get(s.caseId).push(s);
  }
  const out = [];
  for (const [caseId, list] of map) {
    const valid = list.map(eff).filter(x => x !== DNF);
    out.push({
      caseId,
      name: list.at(-1).caseName || caseId,
      count: list.length,
      best: valid.length ? Math.min(...valid) : null,
      avg: valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null,
      ao5: currentAvg(list, 5),
      last: list.at(-1).createdAt,
      dnf: list.filter(s => s.penalty === 'DNF').length,
    });
  }
  return out;
}

/** Solve counts per calendar day, for the heatmap. */
export function dailyCounts(solves, keyOf) {
  const m = new Map();
  for (const s of solves) {
    const k = keyOf(s.createdAt);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

/* =========================================================
   Stat windows — which solves are behind one number

   Shared by the stat-detail drawer and the share card, so the picture and
   the panel can never disagree about which solves counted. `trimmed` holds
   indices into `solves`, not into `list`, exactly like trimmedIndices().
   ========================================================= */

/**
 * Memo and execution across a session's blindfolded solves.
 *
 * The comparison is always the solver against themselves: a sub-20 blind
 * solver and a sub-2-minute one both learn something from their own ratio
 * drifting, and nothing from being measured against a number off a forum.
 * The 30/70 figure appears in the UI copy as a reference point and is
 * deliberately not a threshold anything here branches on.
 */
export function bldSummary(solves) {
  const list = (solves || []).filter(s =>
    s?.bld && Number.isFinite(s.bld.memoMs) && Number.isFinite(s.bld.execMs) && s.penalty !== 'DNF');
  if (!list.length) return null;

  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const ratios = list.map(s => s.bld.memoMs / Math.max(1, s.bld.memoMs + s.bld.execMs));
  const memo = mean(list.map(s => s.bld.memoMs));
  const exec = mean(list.map(s => s.bld.execMs));

  /* Drift is the recent window against everything before it. Under six solves
     there is no "before", so it stays null rather than reporting noise. */
  let drift = null;
  const w = Math.min(12, Math.floor(list.length / 2));
  if (w >= 3) drift = mean(ratios.slice(-w)) - mean(ratios.slice(0, -w));

  return { count: list.length, memo, exec, ratio: mean(ratios), ratios, drift, window: w };
}

/**
 * Per-puzzle numbers across a relay session.
 *
 * Deliberately by position rather than by event: a relay can hold the same
 * puzzle twice (2x3x3, five 2x2s) and the second one is not the first — it is
 * solved tired, or warm, and folding them together would hide exactly that.
 *
 * Only solves whose relay has the same shape as the session's newest one are
 * counted. A session is supposed to hold one relay, but an imported backup or
 * a synced device can put a differently-shaped solve in front of you, and
 * averaging position 3 of a four-puzzle relay with position 3 of a seven-puzzle
 * one would mean nothing. DNFs are left out for the same reason they are left
 * out of a best single: the attempt produced no time.
 */
export function relaySummary(solves) {
  const list = (solves || []).filter(s =>
    Array.isArray(s?.relay) && s.relay.length && s.penalty !== 'DNF' &&
    s.relay.every(p => Number.isFinite(p?.splitMs)));
  if (!list.length) return null;

  const shape = list.at(-1).relay.map(p => p.event);
  const same = list.filter(s =>
    s.relay.length === shape.length && s.relay.every((p, i) => p.event === shape[i]));
  if (!same.length) return null;

  const total = same.reduce((sum, s) => sum + s.relay.reduce((a, p) => a + p.splitMs, 0), 0);
  const legs = shape.map((event, i) => {
    const times = same.map(s => s.relay[i].splitMs);
    const sum = times.reduce((a, b) => a + b, 0);
    return {
      event,
      index: i,
      mean: sum / times.length,
      best: Math.min(...times),
      worst: Math.max(...times),
      /* Share of the whole relay, taken across every solve at once rather than
         averaged per solve, so one disastrous 5x5 cannot own the percentage. */
      share: total ? sum / total : 0,
    };
  });
  return { count: same.length, legs, shape };
}

export const STAT_LABELS = {
  best: t('Best single'), mean: t('Session mean'),
  ao5: t('Average of 5'), ao12: t('Average of 12'),
  ao50: t('Average of 50'), ao100: t('Average of 100'),
  'best-single': t('Best single'),
  'best-ao5': t('Best average of 5'), 'best-ao12': t('Best average of 12'),
  'best-ao50': t('Best average of 50'), 'best-ao100': t('Best average of 100'),
};

/** The trimmed best/worst of an arbitrary window, as indices into `solves`. */
function trimSetAt(solves, start, n) {
  const window = solves.slice(start, start + n).map((s, i) => ({ i: start + i, v: eff(s) }));
  if (window.length < n) return new Set();
  const t = trimCount(n);
  const sorted = [...window].sort((a, b) => a.v - b.v);
  return new Set([...sorted.slice(0, t), ...sorted.slice(-t)].map(x => x.i));
}

/**
 * The solves behind one statistic.
 *
 * `kind` is a stat key — best | mean | aoN — or its `best-` prefixed form,
 * which asks for the fastest such average anywhere in the session rather than
 * the one ending on the last solve. `aoN@i` asks for the one ending on solve
 * `i` (0-based), which is how any average in the times list — not just the
 * current one and the session best — can be opened and shared.
 */
export function statWindow(solves, kind) {
  const base = { kind, label: STAT_LABELS[kind] || kind, value: null, list: [], trimmed: new Set(), start: 0 };

  // aoN@i — an average that ended somewhere in the middle of the session.
  const at = /^ao(\d+)@(\d+)$/.exec(kind);
  if (at) {
    const n = Number(at[1]), end = Number(at[2]);
    const label = t('Average of {n} · to solve #{i}', { n, i: end + 1 });
    const start = end - n + 1;
    if (start < 0 || end >= solves.length
        || solves.slice(start, end + 1).some(s => isMoveResult(s) !== isMoveResult(solves[end]))) return { ...base, label };
    return {
      ...base,
      label,
      value: averageOfRange(solves.map(eff), start, end + 1),
      list: solves.slice(start, end + 1),
      trimmed: trimSetAt(solves, start, n),
      start,
    };
  }

  if (kind === 'best' || kind === 'best-single') {
    const v = bestSingle(solves);
    const i = v === null ? -1 : solves.findIndex(x => eff(x) === v);
    return { ...base, value: v, list: i === -1 ? [] : [solves[i]], start: i === -1 ? 0 : i };
  }
  if (kind === 'mean') {
    return { ...base, value: summarize(solves).mean, list: solves, start: 0 };
  }

  // best-aoN: the fastest window in the session. aoN: the one ending now.
  const best = kind.startsWith('best-');
  const n = Number((best ? kind.slice(7) : kind.slice(2)));
  if (!n || solves.length < n) {
    return { ...base, label: STAT_LABELS[kind] || t('Average of {n}', { n: n || '?' }) };
  }

  if (best) {
    const { value, at } = bestAvg(solves, n);
    if (at < 0 || value === null) return base;
    return { ...base, value, list: solves.slice(at, at + n), trimmed: trimSetAt(solves, at, n), start: at };
  }

  const start = solves.length - n;
  const tr = trimmedIndices(solves, n);
  return {
    ...base,
    value: currentAvg(solves, n),
    list: solves.slice(start),
    trimmed: new Set([...tr.best, ...tr.worst]),
    start,
  };
}

/* =========================================================
   Groups of solves — a brushed range on the trend, an hour of
   the day, a stretch of a sitting
   ========================================================= */

/** Fewer finished solves than this and a group's mean is noise, not a finding. */
export const MIN_GROUP = 5;

/**
 * Count, DNFs, mean and best of any list of solves.
 *
 * DNFs are left out of the mean and counted on their own, the way the session
 * mean treats them. A WCA mean would turn a forty-solve range into "DNF" over
 * one pop, which says nothing about the forty.
 */
export function groupStats(list) {
  let sum = 0, valid = 0, dnf = 0, best = null;
  for (const s of list) {
    const v = eff(s);
    if (v === DNF) { dnf++; continue; }
    valid++;
    sum += v;
    if (best === null || v < best) best = v;
  }
  return { list, count: list.length, valid, dnf, mean: valid ? sum / valid : null, best };
}

/**
 * The session by local hour of day, one group per hour (0–23). `best` is the
 * fastest hour with at least MIN_GROUP finished solves, or null.
 */
export function byHourOfDay(solves) {
  const lists = Array.from({ length: 24 }, () => []);
  for (const s of solves) lists[new Date(s.createdAt).getHours()].push(s);
  const hours = lists.map((list, hour) => ({ hour, ...groupStats(list) }));
  let best = null;
  for (const h of hours) {
    if (h.valid >= MIN_GROUP && (best === null || h.mean < best.mean)) best = h;
  }
  return { hours, best };
}

/** A new sitting starts after a break of this long or more. */
export const SITTING_GAP_MS = 30 * 60 * 1000;
/** Positions within a sitting, 1-based and inclusive. */
export const SITTING_BUCKETS = [[1, 10], [11, 25], [26, 50], [51, Infinity]];

/**
 * Every solve by how deep into its sitting it was, pooled across sittings.
 *
 * `first` and `last` are the earliest and latest buckets with MIN_GROUP
 * finished solves; a bucket short of that is left out of the comparison rather
 * than guessed at. `delta` is last minus first — negative means later solves
 * are faster — or null when fewer than two buckets qualify.
 */
export function bySittingPosition(solves, gapMs = SITTING_GAP_MS) {
  const lists = SITTING_BUCKETS.map(() => []);
  // Sorted by time, not trusted to be: an import or a sync can interleave.
  const sorted = [...solves].sort((a, b) => a.createdAt - b.createdAt);
  let pos = 0, prev = -Infinity;
  for (const s of sorted) {
    pos = s.createdAt - prev < gapMs ? pos + 1 : 1;
    prev = s.createdAt;
    lists[SITTING_BUCKETS.findIndex(([, hi]) => pos <= hi)].push(s);
  }
  const buckets = SITTING_BUCKETS.map(([lo, hi], i) => ({ lo, hi, ...groupStats(lists[i]) }));
  const usable = buckets.filter(b => b.valid >= MIN_GROUP);
  const first = usable[0] || null;
  const last = usable.length > 1 ? usable.at(-1) : null;
  return { buckets, first, last, delta: last ? last.mean - first.mean : null };
}
