import { t, lang } from './i18n.js';
/* ===========================================================
   Tagda Timer — effects: confetti, shockwave, screen flash, audio
   =========================================================== */

import { $, el } from './util.js';

/* ---------------- screen flash ---------------- */
export function flash(color = '#ffffff') {
  const f = $('#flash');
  if (!f) return;
  f.style.setProperty('--flash-color', color);
  f.classList.remove('pulse');
  void f.offsetWidth;
  f.classList.add('pulse');
}

/* ---------------- PB shockwave ---------------- */
export function shockwave(color) {
  const ring = el('div', { class: 'shockwave' });
  if (color) ring.style.borderColor = color;
  document.body.append(ring);
  setTimeout(() => ring.remove(), 950);
}

/* ---------------- confetti ----------------
   Every flake used to cost a save/translate/rotate/restore, a fillStyle write
   and a globalAlpha write, every frame — six context state changes per flake,
   a thousand of them a frame, on top of a full-resolution canvas. The physics
   is identical; only the drawing has been rewritten.

   What was left after that was not the confetti's own cost at all. It runs on
   the one frame where the page is at its busiest: the times list has just been
   re-rendered, a shockwave is scaling across the whole viewport, and the
   background shader is still painting every pixel behind it. So the loop now
   also (a) throttles that shader while it runs, (b) clears only the rectangle
   it drew into rather than the whole canvas, (c) keeps the backing store inside
   a pixel budget instead of trusting devicePixelRatio on a 4K screen, and
   (d) moves the flakes by elapsed time rather than by frame. On phones the
   first paint can be late (the solve is still being saved and rendered), so
   the visible animation clock starts at that paint, not the stopping tap.
   --------------------------------------------------------- */
let confettiRunning = false;
let cancelConfetti = null;
export function stopConfetti() { cancelConfetti?.(); }

/* Told about the celebration so the things underneath it can get out of the
   way — main.js turns the background shader down while this is true. */
function celebrating(on) {
  document.body.classList.toggle('celebrating', on);
  window.dispatchEvent(new CustomEvent('tt-celebrate', { detail: { on } }));
}

export function confetti(colors, { count = 130, power = 1 } = {}) {
  const cv = $('#confetti');
  if (!cv || confettiRunning || !colors?.length) return;
  /* A hidden tab does not run requestAnimationFrame, so a celebration started
     there would never draw a frame and never finish — leaving the page in its
     celebrating state, with the background shader turned down, for as long as
     the tab stayed open. There is also nobody looking at it. */
  if (document.hidden || document.body.classList.contains('timing') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const { width: w, height: h } = cv.getBoundingClientRect();
  if (!w || !h) return;
  const compact = Math.min(w, h) <= 600 || matchMedia('(pointer: coarse)').matches;
  // Prefer normal compositing on touch devices. Low-latency/desynchronized
  // canvases can bypass the regular transparent-overlay compositor path.
  const ctx = cv.getContext('2d', { alpha: true, desynchronized: !compact });
  if (!ctx) return;

  /* Flakes are 5px and moving fast. Rendering them at two device pixels each
     doubles the fill cost for detail nobody can see mid-flight — and on a 4K
     screen even 1.5x is an eight-megapixel surface to clear and fill every
     frame, which is where the stutter came from. Capped by total pixels, so a
     laptop keeps its crisp flakes and a big display stops paying for them. */
  const PIXEL_BUDGET = compact ? 750000 : 1.3e6;
  const dpr = Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 1,
                       Math.sqrt(PIXEL_BUDGET / Math.max(1, w * h)));
  const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(h * dpr));
  // Resizing a canvas reallocates its backing store; same size, same buffer.
  if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
  cv.classList.add('on');
  cv.style.opacity = '1';
  celebrating(true);
  confettiRunning = true;

  // Fewer flakes where there are fewer cores to draw them with. The celebration
  // reads the same; a phone just stops dropping frames during it.
  if ((navigator.hardwareConcurrency || 8) <= 4) count = Math.round(count * 0.6);
  if (compact) count = Math.min(count, 76);
  // Keep the burst in a narrow/short viewport instead of sending desktop-size
  // trajectories straight past the phone's edges (including landscape).
  const sx = compact ? Math.min(1, w / 700) : 1;
  const sy = compact ? Math.min(1, h / 760) : 1;

  // Grouped by colour up front, so the loop sets fillStyle once per colour per
  // frame rather than once per flake.
  const groups = colors.map(c => ({ c, parts: [] }));
  let maxR = 0;
  for (let i = 0; i < count; i++) {
    const pw = 5 + Math.random() * 7;
    const ph = 3 + Math.random() * 6;
    maxR = Math.max(maxR, Math.hypot(pw, ph) / 2);
    groups[i % groups.length].parts.push({
      x: w / 2 + (Math.random() - 0.5) * 220 * sx,
      y: h / 2 + (Math.random() - 0.5) * 90 * sy,
      vx: (Math.random() - 0.5) * 17 * power * sx,
      vy: (Math.random() * -13 - 4) * power * sy,
      w: pw, h: ph, hw: pw / 2, hh: ph / 2,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.34,
    });
  }
  for (const g of groups) for (const p of g.parts) {
    p.x0 = p.x; p.y0 = p.y; p.rot0 = p.rot;
  }

  let over = false;
  let frame = null;
  const finish = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    clearTimeout(watchdog);
    document.removeEventListener('visibilitychange', onVisibility);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    cv.classList.remove('on');
    cv.style.opacity = '';
    celebrating(false);
    confettiRunning = false;
    cancelConfetti = null;
  };
  const onVisibility = () => { if (document.hidden) finish(); };
  document.addEventListener('visibilitychange', onVisibility);
  cancelConfetti = finish;

  /* The rectangle the last frame painted into, in CSS pixels. Clearing that
     instead of the whole viewport is most of a full-screen clear saved on every
     frame — the flakes only ever occupy a band of it. */
  let dirty = null;

  let elapsed = 0;
  let life = 1;
  let last = null;
  let slowFrames = 0;
  let shed = false;
  const step = (now) => {
    if (over) return;
    // A delayed first frame must still show a full burst. Cap later stalls so
    // the flakes do not teleport away after a long layout or a dropped frame.
    const gap = last === null ? 0 : Math.max(0, now - last);
    last = now;
    elapsed += Math.min(gap, 80) / 16.667;
    life = Math.max(0, 1 - Math.max(0, elapsed - 55) * 0.016);
    if (life <= 0) { finish(); return; }
    // Adapt to measured frame delivery, not just the reported CPU core count.
    if (gap > 50) slowFrames++; else slowFrames = 0;
    if (!shed && slowFrames >= 3 && count > 36) {
      // One modest reduction, never repeated halving down to five flakes.
      for (const g of groups) g.parts = g.parts.filter((_, i) => i % 3 !== 2);
      shed = true;
    }

    // Work in CSS pixels; the transform carries the device scale.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (dirty) ctx.clearRect(dirty[0], dirty[1], dirty[2] - dirty[0], dirty[3] - dirty[1]);
    else ctx.clearRect(0, 0, w, h);

    let alive = 0;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const travelX = (1 - Math.pow(0.992, elapsed)) / -Math.log(0.992);
    const fall = 0.21 * sy * elapsed * elapsed;
    for (const g of groups) {
      if (!g.parts.length) continue;
      ctx.fillStyle = g.c;
      let keep = 0;
      for (let i = 0; i < g.parts.length; i++) {
        const p = g.parts[i];
        p.x = p.x0 + p.vx * travelX;
        p.y = p.y0 + p.vy * elapsed + fall;
        p.rot = p.rot0 + p.vr * elapsed;
        if (p.y > h + 60) continue;               // gone; drop it from the array
        g.parts[keep++] = p;
        // A flake above the screen may fall back in; keep its physics, but
        // don't draw it or grow the dirty rectangle until it is visible.
        if (p.x < -maxR || p.x > w + maxR || p.y < -maxR || p.y > h + maxR) continue;
        if (p.x < x0) x0 = p.x;
        if (p.y < y0) y0 = p.y;
        if (p.x > x1) x1 = p.x;
        if (p.y > y1) y1 = p.y;
        // One transform call replaces save + translate + rotate + restore.
        const cos = Math.cos(p.rot), sin = Math.sin(p.rot);
        ctx.setTransform(cos * dpr, sin * dpr, -sin * dpr, cos * dpr, p.x * dpr, p.y * dpr);
        ctx.fillRect(-p.hw, -p.hh, p.w, p.h);
      }
      // Dead flakes stop costing anything from the next frame onwards.
      g.parts.length = keep;
      alive += keep;
    }

    /* Padded by the widest a flake can reach from its centre, and by one frame
       of the fastest fall, so nothing is ever left painted outside the box the
       next frame clears. */
    dirty = x0 !== Infinity
      ? [Math.max(0, x0 - maxR - 4), Math.max(0, y0 - maxR - 4),
         Math.min(w, x1 + maxR + 4), Math.min(h, y1 + maxR + 40)]
      : null;

    // Every flake used to fade on its own clock, but they all started fading on
    // the same frame — so it is the same picture for one composited opacity on
    // the canvas instead of a globalAlpha write per flake.
    if (elapsed > 55) {
      cv.style.opacity = String(Math.max(0, life));
    }

    if (over) return;
    if (alive > 0 && life > 0 && elapsed < 260) frame = requestAnimationFrame(step);
    else finish();
  };
  /* Switching tabs mid-flight stops the frames from coming, and the celebration
     has to end anyway — a second past the longest it can run. */
  const watchdog = setTimeout(finish, 5500);
  frame = requestAnimationFrame(step);
}

/* ---------------- audio ---------------- */
let audioCtx = null;
function ac() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function tone(c, freq, ms, type, gain, t, attack = 0.012) {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type; osc.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
  osc.connect(g); g.connect(c.destination);
  osc.start(t); osc.stop(t + ms / 1000 + 0.02);
}

export function beep(freq = 880, ms = 130, type = 'sine', gain = 0.16) {
  try { const c = ac(); tone(c, freq, ms, type, gain, c.currentTime); }
  catch { /* audio unavailable */ }
}

/**
 * Metronome click at `bpm`; 0 stops it.
 *
 * Clicks are booked on the audio clock a little ahead of time rather than fired
 * from setInterval, so a heavy frame (the 3D cube, a stats redraw) cannot push a
 * beat late — the interval only has to wake often enough to book the next one.
 */
let metro = null;
export function metronome(bpm, onBeat = null) {
  clearInterval(metro); metro = null;
  if (!bpm) return;
  try {
    const c = ac();
    const gap = 60 / bpm;
    let next = c.currentTime;
    let beat = 0;
    const book = () => {
      // A throttled background tab wakes late: skip the missed beats, never burst them.
      if (next < c.currentTime) next = c.currentTime;
      while (next < c.currentTime + 0.1) {
        tone(c, 1600, 35, 'square', 0.1, next, 0.003);
        // The visual beat is booked off the same audio time as the click, so the
        // meter cannot drift away from what you hear even when a frame is late.
        if (onBeat) setTimeout(onBeat, Math.max(0, (next - c.currentTime) * 1000), beat);
        beat++;
        next += gap;
      }
    };
    book();
    metro = setInterval(book, 25);
  } catch { /* audio unavailable */ }
}

/* A context first made outside a user gesture starts suspended, and resuming it
   is async — so the first PB chime of a session used to land late or not at all.
   Made on the first key or tap instead, while the browser still allows it. */
const warm = () => {
  try { ac(); } catch { /* audio unavailable */ }
  removeEventListener('keydown', warm, true);
  removeEventListener('pointerdown', warm, true);
};
addEventListener('keydown', warm, true);
addEventListener('pointerdown', warm, true);

/** Rising four-note chime for a personal best. */
export function chime() {
  // Booked on the audio clock, not setTimeout: the times list re-renders right
  // after a solve, and timers stuck behind that were the lag you could hear.
  try {
    const c = ac();
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      tone(c, f, 260, 'triangle', 0.13, c.currentTime + i * 0.085));
  } catch { /* audio unavailable */ }
}

/* ---------------- spoken callouts ---------------- */
/* The first `speechSynthesis.speak()` of a session can block the main thread
   for hundreds of milliseconds while the platform spins up a voice — which is
   why voice callouts were once removed outright. That cost is paid here instead,
   with a silent utterance as soon as Voice is chosen or the page loads with it
   on, so by the 8-second call the engine is long since awake. Chrome refuses
   speech before a user gesture, so a refused warm-up is retried on the next
   key or tap. */
const synth = globalThis.speechSynthesis || null;
let voiceMode = false;
let voiceWarm = false;

function warmVoice() {
  if (!synth || voiceWarm || !voiceMode) return;
  voiceWarm = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    u.onerror = (e) => { if (e.error === 'not-allowed') voiceWarm = false; };
    synth.speak(u);
  } catch { /* speech unavailable */ }
}
addEventListener('keydown', warmVoice, true);
addEventListener('pointerdown', warmVoice, true);

/** Tell the callouts which mode they are in, and wake the voice if it is Voice. */
export function setCalloutMode(mode) {
  voiceMode = mode === 'voice';
  warmVoice();
}

/** Whether this browser can speak at all — the Voice chip is hidden if not. */
export const canSpeak = () => !!synth;

function speak(words) {
  // No installed voice (some Linux builds) means silence: fall back to the tone.
  if (!synth || !synth.getVoices().length) return false;
  try {
    synth.cancel();
    const u = new SpeechSynthesisUtterance(words);
    u.lang = lang === 'es' ? 'es-ES' : lang === 'ptbr' ? 'pt-BR' : 'en-US';
    u.rate = 1.1;
    synth.speak(u);
    return true;
  } catch { return false; }
}

/**
 * Inspection callout at 8 and 12 seconds: a tone, or a voice calling it the
 * way a WCA judge would. `words` overrides what is said (FMC's time warnings).
 */
export function callout(seconds, mode, words) {
  if (mode === 'off') return;
  if (mode === 'voice' && speak(words || t(seconds === 8 ? '8 seconds' : '12 seconds'))) return;
  if (seconds === 8) beep(660, 110, 'square', 0.13);
  else { beep(880, 90, 'square', 0.14); setTimeout(() => beep(880, 90, 'square', 0.14), 130); }
}
