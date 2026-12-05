import { t } from './i18n.js';
/* ===========================================================
   Tagda Timer — scramble generation

   Official WCA scrambles come from cubing.js, which wraps the same
   random-state solvers TNoodle (the WCA's own scrambler) uses.
   Generation is async and slow on first run, so we keep a warm queue
   and hand out pre-made scrambles — the user never waits.
   =========================================================== */

import { EVENTS, EVENT_ORDER, MODES } from './events.js';
import { PLL, OLL, OLL_EO, OCLL, PLL_CP, PLL_EP, CROSS_SAFE_TRIGGERS, U_MOVES, POOLS, faceOf } from './algs.js';
import { F2L } from './f2l.js';
import { OLL_222, PBL_222, CLL_222, EG1_222, EG2_222 } from './algs2.js';
import { ZBLL_SET } from './zbll.js';
import { invert, tidy, pick } from './util.js';
import { faceTurns } from './faceturns.js';
import { SOLVED, FACES, applyAlg } from './cube3.js';
import { preferredAlg, loadSet } from './alglibrary.js';
import { clockScramble } from './sidescramble.js';
import { slideScramble } from './slide.js';

// Local copy first (works offline — see tools/mirror_cubing.py), CDN as backup.
const SOURCES = [
  new URL('../vendor/cubing/cubing/scramble.js', import.meta.url).href,
  'https://cdn.cubing.net/v0/js/cubing/scramble',
];

let _randomScramble = null;
let _cubingFailed = false;

/** Lazy-load cubing.js. Resolves to null if neither source can be reached. */
async function cubing() {
  if (_randomScramble || _cubingFailed) return _randomScramble;
  for (const src of SOURCES) {
    try {
      const mod = await import(/* @vite-ignore */ src);
      if (mod?.randomScrambleForEvent) {
        _randomScramble = mod.randomScrambleForEvent;
        return _randomScramble;
      }
    } catch (err) {
      console.warn('[scramble] could not load', src, err.message);
    }
  }
  console.warn('[scramble] cubing.js unavailable — using fallback generator');
  _cubingFailed = true;
  return null;
}

export const cubingAvailable = () => !_cubingFailed;

// Loading cubing.js and compiling its solver is the entire reason the first
// scramble ever feels slow. Start it the moment this module is evaluated —
// before settings, sessions and IndexedDB have been read — so the work happens
// while the rest of the app is still booting instead of after it.
cubing().catch(() => { /* the fallback generator covers this */ });
/* The square-1 tables take a couple of seconds to build. They build on their
   own thread, so start now: by the time anyone picks square-1 they are there.
   Every visit pays ~2 s of one background core for this; the ~11 MB goes
   again once the worker has sat idle for SQ1_IDLE_MS. */
setTimeout(() => sq1(true), 0);

/* ---------------------------------------------------------
   Square-1 and clock: made here, not in cubing.js
   --------------------------------------------------------- */

/* See js/sidescramble.js for why. Square-1 builds ~11 MB of tables the first
   time and then searches, so it runs in a worker of its own: never on the
   page, where it would stall the timer, and never in cubing.js's worker,
   where it would hold up every other puzzle. */
const OWN = { clock: () => clockScramble(), sq1: () => sq1(), '8puzzle': () => slideScramble() };

let sq1Worker = null;
const sq1Waiting = new Map();
let sq1Seq = 0;
/* A worker that never starts says nothing: no message, no error. Firefox did
   exactly that under the old sw.js, and the scramble warm-up waited on it for
   good. The table build is ~2 s, so a request unanswered for this long means
   the worker is not coming. */
const SQ1_SILENT_MS = 10000;
/* Its ~11 MB of tables are let go after this long with nothing asked of it.
   Long, because a cold start is the slow part, and the queue's stash already
   holds one square-1 made while warming (WARM below), so the first scramble
   after a switch back is instant while a fresh worker builds behind it. */
const SQ1_IDLE_MS = 5 * 60000;
let sq1Idle = 0;

function restSq1() {
  clearTimeout(sq1Idle);
  sq1Idle = setTimeout(() => {
    if (!sq1Worker || sq1Waiting.size) return;
    sq1Worker.terminate();
    sq1Worker = null;               // the next square-1 starts a fresh one
  }, SQ1_IDLE_MS);
}

/** Stop using the worker; everything it owes, and every later square-1, is made on the page. */
function abandonSq1(why) {
  console.warn('[scramble] square-1 worker', why, '— making them on the page');
  if (sq1Worker) sq1Worker.terminate();
  sq1Worker = false;
  for (const w of sq1Waiting.values()) sq1().then(w.resolve);
  sq1Waiting.clear();
}

function sq1(warmOnly = false) {
  if (sq1Worker === null) {
    try {
      sq1Worker = new Worker(new URL('./sidescramble.worker.js', import.meta.url), { type: 'module' });
      sq1Worker.onmessage = ({ data }) => {
        clearTimeout(sq1Waiting.get(data.id)?.timer);
        sq1Waiting.get(data.id)?.resolve(data.scramble);
        sq1Waiting.delete(data.id);
        if (!sq1Waiting.size) restSq1();
      };
      sq1Worker.onerror = (err) => abandonSq1(`failed (${err.message})`);
    } catch {
      sq1Worker = false;          // no module workers: the page makes them
    }
  }
  if (warmOnly) { if (sq1Worker) { sq1Worker.postMessage({ warm: true }); restSq1(); } return null; }
  if (!sq1Worker) return import('./sidescramble.js').then(m => m.sq1Scramble());
  clearTimeout(sq1Idle);
  return new Promise((resolve) => {
    const id = ++sq1Seq;
    const timer = setTimeout(() => { if (sq1Waiting.has(id)) abandonSq1('never answered'); }, SQ1_SILENT_MS);
    sq1Waiting.set(id, { resolve, timer });
    sq1Worker.postMessage({ id });
  });
}

/** A square-1 worker that stopped answering: replace it and re-ask for whatever it was sitting on. */
function restartSq1() {
  if (!sq1Worker) return;
  sq1Worker.terminate();
  sq1Worker = null;
  const waiting = [...sq1Waiting.values()];
  sq1Waiting.clear();
  for (const w of waiting) sq1().then(w.resolve);
}

/* ---------------------------------------------------------
   Fallback generator — only used when the CDN cannot be reached.
   Not random-state, so it is NOT competition legal; the UI says so.
   --------------------------------------------------------- */
const FALLBACK_MOVES = {
  '333': [['R','L'],['U','D'],['F','B']],
  '222': [['R'],['U'],['F']],
  '444': [['R','Rw','L'],['U','Uw','D'],['F','Fw','B']],
  '555': [['R','Rw','L','Lw'],['U','Uw','D','Dw'],['F','Fw','B','Bw']],
  '666': [['R','Rw','3Rw','L'],['U','Uw','3Uw','D'],['F','Fw','3Fw','B']],
  '777': [['R','Rw','3Rw','L','Lw'],['U','Uw','3Uw','D','Dw'],['F','Fw','3Fw','B','Bw']],
  'pyram':[['R'],['L'],['U'],['B']],
  'skewb':[['R'],['U'],['L'],['B']],
};
const FALLBACK_LEN = { '333':21,'222':11,'444':45,'555':60,'666':80,'777':100,'pyram':11,'skewb':11 };

function fallbackScramble(eventId) {
  const base = eventId.replace('bf','').replace('oh','').replace('fm','').replace('mbf','');
  const key = FALLBACK_MOVES[base] ? base : '333';
  const axes = FALLBACK_MOVES[key];
  const len = FALLBACK_LEN[key] || 21;
  const sufs = ['', "'", '2'];
  const out = [];
  let lastAxis = -1;
  while (out.length < len) {
    let a = Math.floor(Math.random() * axes.length);
    if (a === lastAxis) continue;
    lastAxis = a;
    out.push(pick(axes[a]) + pick(sufs));
  }
  return out.join(' ');
}

/* ---------------------------------------------------------
   Trainer generators
   --------------------------------------------------------- */

const SETS = {
  PLL,
  OLL,
  OLL2: [...OLL_EO, ...OCLL],
  PLL2: [...PLL_CP, ...PLL_EP],
  OCLL,
  ZBLL: ZBLL_SET,
  F2L,
  /* 2x2. Small enough to sit beside the rest — 135 cases of short strings,
     against the 472 ZBLL cases already here. */
  OLL222: OLL_222,
  PBL222: PBL_222,
  CLL222: CLL_222,
  EG1222: EG1_222,
  EG2222: EG2_222,
};

export function setFor(modeId) {
  const m = MODES[modeId];
  return m && m.set ? SETS[m.set] || null : null;
}

/* Library sets the timer has fetched, by set id, and puzzles.js once a
   pyraminx, skewb or square-1 set has needed it. */
const LIBRARY = {};
let PUZ = null;

/**
 * Make sure a mode's case list is here, fetching it from the algorithm library
 * the first time. The sets above are always loaded; the library's COLL, CMLL,
 * square-1 and the rest are not, because nobody should pay for 500 square-1
 * cases to time a 3x3. Resolves to the case list, or null if it cannot be had.
 */
export async function loadSetFor(modeId) {
  const name = MODES[modeId]?.set;
  if (!name) return null;
  if (SETS[name]) return SETS[name];
  try {
    const set = await loadSet(name);
    if (!set) return null;
    if (set.puzzle !== 'cube' && !PUZ) PUZ = await import('./puzzles.js');
    LIBRARY[name] = set;
    SETS[name] = set.cases;
    return SETS[name];
  } catch (err) {
    console.warn('[scramble] could not load the case list for', modeId, err.message);
    return null;
  }
}

/* cubing.js reads a 4x4 in SiGN, where a slice letter or a lowercase face does
   not mean what these algorithms mean by it. Spell those out as the layers they
   actually turn, so the scramble and its preview agree with the simulator the
   algorithms were checked on. */
const BIG_SLICE = { M: ['2L', '2R'], E: ['2D', '2U'], S: ['2F', '2B'] };
function forBigCube(seq) {
  return seq.split(' ').filter(Boolean).flatMap(t => {
    const m = /^([MESudfblr])(2?'?)$/.exec(t);
    if (!m) return [t];
    const [, letter, s] = m;
    if (!BIG_SLICE[letter]) return [`${letter.toUpperCase()}w${s}`];
    const back = s === "'" ? '' : s === '' ? "'" : s;
    return [BIG_SLICE[letter][0] + s, BIG_SLICE[letter][1] + back];
  }).join(' ');
}

/**
 * A scramble for a library case: the set's own filler before it, the case's
 * setup, the algorithm backwards, and the filler after — the same recipe as
 * every other case scramble, with the set saying what "AUF" means on its puzzle.
 *
 * A skewb scramble is written in the notation of its algorithms, which
 * cubing.js does not share, so it carries a `preview` for the cube on screen.
 */
function libraryScramble(set, c, alg) {
  const fill = set.scramble || {};
  const pre = Array.from({ length: fill.preRepeat || 1 }, () => pick(fill.pre || [''])).join(' ');
  const post = pick(fill.post || ['']);
  if (set.puzzle === 'cube') {
    /* tidy() reads `R2'` as three quarter turns; it is the same half turn. */
    const seq = tidy([pre, c.setup, backwards(alg, set.n || 3), post].filter(Boolean).join(' ').replace(/2'/g, '2'));
    return { scramble: set.n === 4 ? forBigCube(seq) : seq };
  }
  const seq = PUZ.joinMoves(set.puzzle, [pre, c.setup, PUZ.invertMoves(set.puzzle, alg), post]);
  return set.puzzle === 'skewb' ? { scramble: seq, preview: PUZ.skewbForCubing(seq) } : { scramble: seq };
}

/** What the preview should play for a scramble recorded in `modeId`, when that differs from the text. */
export function previewOf(modeId, scramble) {
  const set = LIBRARY[MODES[modeId]?.set];
  return set?.puzzle === 'skewb' && PUZ ? PUZ.skewbForCubing(scramble) : null;
}

const auf = () => pick(U_MOVES);

/**
 * An algorithm backwards, as a scramble for the case it solves.
 *
 * Reversing the letters is right only when the algorithm ends held the way it
 * started. `y U' L' U L` read backwards is `L' U' L U y'`, and nobody performs
 * the y' at the end of a scramble: held the usual way, that opened the
 * front-left slot for an algorithm that solves the front-right one. `d` hides
 * the same y' inside a wide turn. So an algorithm that ends rotated is
 * reversed by its face turns instead — slices kept if that is exact, outer
 * faces only if not — and the result is checked on the cube model: it has to
 * leave the centres home and the cube one algorithm from solved. An
 * algorithm that ends turned only by its M slices (LSE) keeps its letters:
 * that offset is part of those cases, and their fillers count on it. Big cubes keep theirs too: their wide
 * turns are not cube3's.
 */
const sameFrame = (frame) => FACES.every(f => frame[f] === f);
const ROTATES = /(^|\s)([xyzurfdlb]|[URFDLB]w)/;      // a rotation, or a wide turn with one inside
function backwards(alg, n = 3) {
  const plain = invert(alg);
  if (n !== 3) return plain;
  const P = applyAlg(SOLVED, alg);
  if (!P || sameFrame(P.frame) || !ROTATES.test(alg)) return plain;
  const exact = (x) => {
    const r = x && applyAlg(SOLVED, x);
    if (!r || !sameFrame(r.frame)) return false;
    return applyAlg(r.state, alg).state.every((v, i) => v === SOLVED[i]);
  };
  for (const turns of [faceTurns(alg), faceTurns(alg, { slices: false })]) {
    const x = turns && invert(turns);
    if (exact(x)) return x;
  }
  return plain;
}

/**
 * Case-based scramble: AUF + inverse(solution) + AUF.
 *
 * The solution inverted is whichever alg you put first in the algorithm
 * library for that case, and the one in algs.js when you never touched it.
 * That is the whole point of being able to drag the list: the case you are
 * handed is built from the alg you actually drill, so the scramble undoes
 * your execution rather than someone else's. Verified equivalent before it
 * could ever be stored, so the case is unchanged either way.
 */
function caseScramble(setName, allowed) {
  const set = SETS[setName] || PLL;
  const pool = (allowed && allowed.length) ? set.filter(c => allowed.includes(c.id)) : set;
  const c = pick(pool.length ? pool : set);
  const alg = preferredAlg(c.id) || c.alg;
  if (LIBRARY[setName]) return { ...libraryScramble(LIBRARY[setName], c, alg), caseId: c.id, caseName: c.name };
  const seq = tidy([auf(), backwards(alg), auf()].filter(Boolean).join(' '));
  return { scramble: seq, caseId: c.id, caseName: c.label ? `${c.name} · ${c.label}` : c.name };
}

/** Last layer = a random orientation case stacked on a random permutation case. */
function composeLL() {
  const o = pick(OLL), p = pick(PLL);
  const seq = tidy([auf(), backwards(p.alg), auf(), backwards(o.alg), auf()].join(' '));
  return { scramble: seq, caseId: `${o.id}+${p.id}`, caseName: `OLL ${o.name} + ${p.name}` };
}

/* ---------------------------------------------------------
   Random-state subsets: cross solved, last slot, 2-gen, LSE, L10P
   --------------------------------------------------------- */

/* js/subsets.js picks a random position the subset allows and finds a way
   there. It builds tables the first time (min2phase's, ~0.2 s; LSE and
   2-gen their own), so it runs on a thread of its own, like square-1. */
let subsetWorker = null;
const subsetWaiting = new Map();
let subsetSeq = 0;

function subsetOnPage(kind) {
  return import('./subsets.js').then(m => m.subsetScramble(kind));
}

function subset(kind) {
  if (subsetWorker === null) {
    try {
      subsetWorker = new Worker(new URL('./subsets.worker.js', import.meta.url), { type: 'module' });
      subsetWorker.onmessage = ({ data }) => {
        const w = subsetWaiting.get(data.id);
        subsetWaiting.delete(data.id);
        if (!w) return;
        if (data.error) w.reject(new Error(data.error)); else w.resolve(data.scramble);
      };
      subsetWorker.onerror = (err) => {
        console.warn('[scramble] subset worker failed — making them on the page', err.message);
        subsetWorker = false;
        for (const w of subsetWaiting.values()) subsetOnPage(w.kind).then(w.resolve, w.reject);
        subsetWaiting.clear();
      };
    } catch {
      subsetWorker = false;          // no module workers: the page makes them
    }
  }
  if (!subsetWorker) return subsetOnPage(kind);
  return new Promise((resolve, reject) => {
    const id = ++subsetSeq;
    subsetWaiting.set(id, { kind, resolve, reject });
    subsetWorker.postMessage({ id, kind });
    /* A worker that never answers (Firefox once held one at startup behind
       the service worker, see sw.js) must not hold the queue forever: give
       up on it and make this one, and every later one, on the page. */
    setTimeout(() => {
      if (!subsetWaiting.has(id)) return;
      console.warn('[scramble] subset worker did not answer — making them on the page');
      subsetWorker?.terminate?.();
      subsetWorker = false;
      for (const w of subsetWaiting.values()) subsetOnPage(w.kind).then(w.resolve, w.reject);
      subsetWaiting.clear();
    }, 15000);
  });
}

/**
 * Only if the solver cannot load at all: compositions of triggers that keep
 * what the mode promises. Not random-state — whole slots can survive them —
 * but never a scramble that breaks the subset.
 */
function triggerScramble(triggers, [lo, hi]) {
  const n = lo + Math.floor(Math.random() * (hi - lo + 1));
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(pick(triggers), auf());
  return tidy(invert(parts.filter(Boolean).join(' ')));
}
/* Triggers that only touch the front-right slot and the top layer. */
const FR_TRIGGERS = ["R U R'", "R U' R'", "R U2 R'", "F' U F", "F' U' F", "F' U2 F", "R U R' U' R' F R F'", "F R U R' U' F'"];
/* Triggers that keep both Roux blocks: M and U, and the two-block-safe R U R' U' conjugates of CMLL. */
const L10P_TRIGGERS = ["M", "M'", "M2", "R U R' U R U2 R'", "R' U' R U' R' U2 R", "F R U R' U' F'", "M' U M", "M U M'"];
const FALLBACK = {
  cross: () => triggerScramble(CROSS_SAFE_TRIGGERS, [6, 8]),
  lastslot: () => triggerScramble(FR_TRIGGERS, [3, 5]),
  l10p: () => triggerScramble(L10P_TRIGGERS, [6, 9]),
  '2gen': () => subgroupScramble('2gen', [20, 25]),
  lse: () => subgroupScramble('lse', [14, 18]),
};

async function subsetScramble(kind) {
  try {
    return await subset(kind);
  } catch (err) {
    console.warn('[scramble] random-state subset failed for', kind, err.message);
    return FALLBACK[kind]();
  }
}

/** Random moves from a restricted pool (2-gen, LSE) — the fallback only. */
function subgroupScramble(poolName, [lo, hi]) {
  const pool = POOLS[poolName] || POOLS['2gen'];
  const n = lo + Math.floor(Math.random() * (hi - lo + 1));
  const out = [];
  let last = '';
  while (out.length < n) {
    const m = pick(pool);
    if (faceOf(m) === last) continue;
    last = faceOf(m);
    out.push(m);
  }
  return out.join(' ');
}

/* 4x4 with every centre solved, for practising edge pairing and the 3x3 stage.
   Practice, not random-state. Each round is a wide turn, a quarter turn of a
   face it disturbed, a turn of the wide turn's own axis, then both undone:
   Rw U R U' Rw'. Outer turns only ever spin a face's centres in place, and the
   one face whose centres the wide turn mixed is turned back before it is
   undone, so every centre comes home while the edge pairs it split do not.
   A random-state 3x3 on the outer layers then mixes corners and edges. */
const WIDE_AXES = [['R', 'L', 'UFDB'], ['U', 'D', 'FRBL'], ['F', 'B', 'URDL']];
const INV = { '': "'", "'": '', '2': '2' };
export function centresSolved444(threeByThree, rounds = 5) {
  const out = [];
  let last = -1;
  for (let i = 0; i < rounds; i++) {
    let a;
    do a = Math.floor(Math.random() * 3); while (a === last);
    last = a;
    const [f1, f2, sides] = WIDE_AXES[a];
    const w = pick([f1, f2]) + 'w', wa = pick(['', "'", '2']);
    const x = pick([...sides]), xa = pick(['', "'"]);
    out.push(`${w}${wa} ${x}${xa} ${pick([f1, f2])}${pick(['', "'", '2'])} ${x}${INV[xa]} ${w}${INV[wa]}`);
  }
  return `${out.join(' ')} ${threeByThree}`.trim();
}

/* ---------------------------------------------------------
   Public API
   --------------------------------------------------------- */

/**
 * Generate one scramble.
 * @returns {Promise<{scramble:string, caseId?:string, caseName?:string, official:boolean, parts?:string[]}>}
 */
/* How long each event's official scramble takes to make, the last SPEED_KEEP
   of them, for the admin console's Health tab (js/health.js sends the p95 in
   its heartbeat). The sq1 deadlock in Firefox (#162) was a 15 s scramble that
   only somebody watching the screen noticed. */
const SPEED_KEEP = 20;
const speeds = new Map();

/** { event: p95 ms } over the official scrambles made on this page, events with none left out. */
export function scrambleSpeeds() {
  const out = {};
  for (const [ev, list] of speeds) {
    if (!list.length) continue;
    const sorted = [...list].sort((a, b) => a - b);
    out[ev] = Math.round(sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)]);
  }
  return out;
}

export async function generate(eventId, modeId = 'wca', opts = {}) {
  const t0 = performance.now();
  const out = await makeScramble(eventId, modeId, opts);
  if (out?.official && EVENTS[eventId]) {
    const list = speeds.get(eventId) || [];
    list.push(performance.now() - t0);
    if (list.length > SPEED_KEEP) list.shift();
    speeds.set(eventId, list);
  }
  return out;
}

async function makeScramble(eventId, modeId = 'wca', opts = {}) {
  const mode = MODES[modeId] || MODES.wca;

  /* A case set that cannot be fetched falls through to a random-state
     scramble for the event, rather than a case from some other puzzle's list —
     and rather than the offline generator, which knows no square-1. */
  if (mode.kind === 'case' && await loadSetFor(modeId)) {
    return { ...caseScramble(mode.set, opts.allowedCases), official: false };
  }
  if (mode.kind === 'compose')  return { ...composeLL(), official: false };
  if (mode.kind === 'subset')   return { scramble: await subsetScramble(mode.subset), official: false };
  if (mode.kind === 'centres444') return { scramble: centresSolved444((await one(await cubing(), '333')).scramble), official: false };

  // wca + wca-goal: official random-state scramble
  const ev = EVENTS[eventId] || EVENTS['333'];
  // Nothing to wait for: these never touch cubing.js.
  if (OWN[eventId]) return { scramble: await OWN[eventId](), official: true };
  const gen = await cubing();

  if (ev.multi) {
    const count = opts.multiCount || 3;
    const parts = [];
    for (let i = 0; i < count; i++) parts.push(await one(gen, eventId));
    return { scramble: parts.map((p, i) => `${i + 1}) ${p.scramble}`).join('\n'),
      parts: parts.map(p => p.scramble), official: parts.every(p => p.official) };
  }

  /* A relay: one scramble per puzzle in the session's list, generated in order.
     `scramble` is the numbered join of all of them, exactly as multi-blind
     writes its own, so every existing reader of solve.scramble -- CSV, the
     csTimer-style export, the history, the share text -- keeps working without
     knowing relays exist. `parts` is what the relay UI and the solve record
     read instead.

     Big-cube random-state generation is seconds per puzzle, so onProgress
     reports each leg as it lands: the queue is what keeps this off the timer's
     path, and that progress line is what the first fill shows instead of an
     empty box. */
  if (ev.relay) {
    const list = (opts.relay || []).filter(id => EVENTS[id]);
    if (!list.length) return { scramble: '', parts: [], official: false };
    const parts = [];
    let official = true;
    for (const id of list) {
      const result = await one(gen, id);
      parts.push({ event: id, scramble: result.scramble });
      official &&= result.official;
      opts.onProgress?.(parts.length, list.length);
    }
    return {
      scramble: parts.map((part, i) => `${i + 1}) ${part.scramble}`).join('\n'),
      parts,
      official,
    };
  }


  return one(gen, eventId);
}

/* FMC the way csTimer writes it: a random-state 3x3 between two R' U' F.
   cubing.js's own 333fm goes through its WASM search, which spends ~11 s
   building tables the first time on every page (longer in Firefox), while
   its 3x3 solver answers in milliseconds. The middle may not start on the
   F/B axis or end on the R/L axis, or a turn would cancel into the padding
   -- cubing.js's own FMC scrambles keep the same rule -- so those are drawn
   again; a bit under half are kept. */
async function fmcScramble(gen) {
  for (let i = 0; i < 30; i++) {
    const mid = (await gen('333')).toString().trim();
    const moves = mid.split(/\s+/);
    if (/^[FB]/.test(moves[0]) || /^[RL]/.test(moves[moves.length - 1])) continue;
    return `R' U' F ${mid} R' U' F`;
  }
  return (await gen('333fm')).toString();
}

async function one(gen, eventId) {
  if (OWN[eventId]) return { scramble: await OWN[eventId](), official: true };
  if (!gen) return { scramble: fallbackScramble(eventId), official: false };
  try {
    if (eventId === '333fm') return { scramble: await fmcScramble(gen), official: true };
    const alg = await gen(eventId);
    return { scramble: alg.toString(), official: true };
  } catch (err) {
    console.warn('[scramble] generation failed for', eventId, err);
    return { scramble: fallbackScramble(eventId), official: false };
  }
}

/* ---------------------------------------------------------
   Queue — always keeps N scrambles ready for the active mode
   --------------------------------------------------------- */
const WARM_QUICK = ['pyram', 'skewb', '222', 'sq1', 'clock'];
/* Every event, for the timer's own queue: one scramble each, so picking any of
   them hands one out at once. 4x4 first -- its random-state solver is the
   slowest to start (~5 s on a cold page, more in Firefox) and it is the event
   people most often switch to. A relay has no fixed puzzle list to warm. */
export const WARM_ALL = [...new Set(['444', ...EVENT_ORDER])].filter(id => EVENTS[id] && !EVENTS[id].relay);

/* Kept across reloads the way csTimer keeps its next scramble: unused ready
   scrambles go to localStorage and come back as the stash, so even the first
   pick after opening the site is instant. Only modes whose scramble depends on
   nothing but the key are kept -- a case trainer's scramble is built from
   whichever alg you rank first, which can change, and it is instant anyway --
   and never an offline fallback in place of an official one. */
const SAVE_VERSION = 1;
const SAVE_KEYS = 40;
const SAVE_KINDS = new Set(['wca', 'subset']);

function keepable(key, s) {
  const mode = MODES[key.split('|')[1]];
  if (!mode || !SAVE_KINDS.has(mode.kind)) return false;
  return typeof s?.scramble === 'string' && s.scramble !== '' && (mode.kind !== 'wca' || s.official === true);
}

export class ScrambleQueue {
  /**
   * @param {number} depth  scrambles kept ready for the active event
   * @param {{ persist?: string, warm?: string[] }} [o]
   *   persist: localStorage key to keep ready scrambles under across reloads.
   *   warm: events to make one scramble for in the background.
   */
  constructor(depth = 3, { persist = '', warm = WARM_QUICK } = {}) {
    this.depth = depth;
    this.key = '';
    this.items = [];
    this.filling = false;
    this.opts = {};
    this.onReady = null;
    this.waiters = [];
    this.warmList = warm;
    this.persist = persist;
    this._saveTimer = 0;
    /* Scrambles already made for contexts that are not active: the rest of a
       queue you switched away from, and the one-each warm-up below. Switching
       back to an event hands them straight out instead of starting cold. */
    this.stash = new Map();
    this._load();
    if (persist && typeof addEventListener === 'function') {
      // A scramble handed out in the last moments before closing must not come back.
      addEventListener('pagehide', () => this._write());
    }
  }

  _load() {
    if (!this.persist) return;
    try {
      const saved = JSON.parse(localStorage.getItem(this.persist) || 'null');
      if (saved?.v !== SAVE_VERSION || !Array.isArray(saved.ready)) return;
      for (const entry of saved.ready) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Array.isArray(entry[1])) continue;
        const list = entry[1].filter(s => keepable(entry[0], s)).slice(0, this.depth);
        if (list.length) this.stash.set(entry[0], list);
      }
    } catch { /* storage blocked or unreadable: start cold, as before */ }
  }

  /** Write soon: a scramble taken or made changes the list, and several come at once. */
  _save() {
    if (!this.persist || this._saveTimer) return;
    this._saveTimer = setTimeout(() => this._write(), 250);
  }

  _write() {
    clearTimeout(this._saveTimer);
    this._saveTimer = 0;
    if (!this.persist) return;
    const ready = [];
    const add = (key, list) => {
      const keep = (list || []).filter(s => keepable(key, s)).slice(0, this.depth);
      if (keep.length) ready.push([key, keep]);
    };
    for (const [key, list] of this.stash) add(key, list);
    if (this.key) add(this.key, this.items);
    try {
      localStorage.setItem(this.persist, JSON.stringify({ v: SAVE_VERSION, ready: ready.slice(-SAVE_KEYS) }));
    } catch { /* full or blocked: they still live in memory for this visit */ }
  }

  static keyOf(eventId, modeId, opts = {}) {
    /* The relay list is part of the context: two relay sessions are the same
       event and the same mode, and a queue warmed for a 2-4 relay must never
       hand its scramble set to a session racing five 2x2s. The relay list and
       the multi-blind count only mean anything to those events, so nothing
       else carries them -- or a pyraminx warmed up from a 3x3 session would
       never match the key pyraminx asks for. */
    const ev = EVENTS[eventId] || {};
    return `${eventId}|${modeId}|${JSON.stringify(opts.allowedCases || '')}|${ev.multi ? opts.multiCount || '' : ''}|${ev.relay ? (opts.relay || []).join(',') : ''}`;
  }

  /** Switch event/mode. Drops the old queue and starts warming the new one. */
  setContext(eventId, modeId, opts = {}) {
    const key = ScrambleQueue.keyOf(eventId, modeId, opts);
    if (key === this.key) return;
    if (this.key) this.stash.set(this.key, this.items);
    this.key = key;
    this.eventId = eventId;
    this.modeId = modeId;
    this.opts = opts;
    this.items = this.stash.get(key) || [];
    this.stash.delete(key);
    this._save();
    this._release();          // let anyone mid-wait fall through to a fresh one
    this.fill();
  }

  async fill() {
    if (this.filling) return;
    this.filling = true;
    const key = this.key;
    try {
      while (this.items.length < this.depth && key === this.key) {
        const s = await generate(this.eventId, this.modeId, this.opts);
        // Context changed mid-flight: keep it for when that context comes back.
        if (key !== this.key) { this.stash.get(key)?.push(s); this._save(); break; }
        this.items.push(s);
        this._save();
        this._release();
        if (this.items.length === 1 && this.onReady) this.onReady();
        /* One in hand is enough to be going on with: warm the other puzzles
           now rather than after two more of this one, so a switch in the
           first seconds after loading does not wait behind them. */
        if (this.items.length === 1) await this.warm(key);
      }
      if (key === this.key) await this.warm(key);
    } finally {
      this.filling = false;
      this._release();
    }
    /* The context switched while that fill was in flight. setContext's own
       fill() returned straight away because this one still held the flag, so
       nothing has started on the new event -- and next() is parked waiting
       for it. Start it now, or the new event never gets a scramble at all. */
    if (key !== this.key) this.fill();
  }

  /**
   * Once the active queue has one ready, make one scramble for each event in
   * the warm list that has none waiting. cubing.js builds each puzzle's solver
   * the first time it is asked -- seconds for 4x4, more in Firefox, and behind
   * whatever the worker is already doing -- which is what made switching sit on
   * "generating scramble…". Paid here, while you are solving, it is gone by
   * the time you switch. With `persist` the made ones outlive the page, so
   * after the first visit this only replaces what was used.
   */
  async warm(active) {
    for (const id of this.warmList) {
      if (this.key !== active) return;          // switched: that event goes first
      const key = ScrambleQueue.keyOf(id, 'wca', this.opts);
      if (this.stash.get(key)?.length || key === this.key) continue;
      const s = await generate(id, 'wca', this.opts);
      if (key === this.key) { this.items.push(s); this._save(); continue; }  // switched to it meanwhile
      this.stash.set(key, [...(this.stash.get(key) || []), s]);
      this._save();
      if (!this.items.length) return;           // the active queue comes first
    }
  }

  /**
   * Give up on a fill that never came back. A generation that hangs (a worker
   * the browser killed or that stopped answering) held `filling` forever, so
   * every later next() queued behind it and the scramble said "generating…"
   * until a reload. The hung promise is simply abandoned: if it ever does
   * resolve, its scramble lands in the queue like any other.
   * ponytail: cubing.js keeps its worker private, so only our own square-1
   * worker is replaced; a dead cubing.js worker still needs the reload.
   */
  restart() {
    restartSq1();
    this.filling = false;
    this.fill();
  }

  /** Wake anyone waiting on next() as soon as there is something to hand out. */
  _release() {
    if (!this.items.length || !this.waiters.length) return;
    const w = this.waiters;
    this.waiters = [];
    for (const resolve of w) resolve();
  }

  /**
   * Take the next scramble.
   * If the queue is still warming, wait for the in-flight fill rather than
   * kicking off a second generation of the same thing — on the very first
   * scramble that doubled the solver's start-up cost for no benefit.
   */
  async next() {
    if (!this.items.length) {
      if (!this.filling) this.fill();
      if (!this.items.length) await new Promise(r => this.waiters.push(r));
      // The fill can end empty (generation threw). Make one ourselves rather
      // than handing back undefined. A context switch while waiting is fine:
      // items and eventId are both the new context's by now.
      if (!this.items.length) {
        return generate(this.eventId, this.modeId, this.opts);
      }
    }
    const s = this.items.shift();
    this._save();
    this.fill();
    return s;
  }

  get ready() { return this.items.length > 0; }
}
