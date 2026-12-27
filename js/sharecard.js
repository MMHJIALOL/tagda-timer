import { t } from './i18n.js';
/* ===========================================================
   Tagda Timer — shareable solve cards

   Draws a solve (or an average) onto a canvas as a poster you can drop
   straight into a story or a group chat: the time, the scramble, and —
   for a single solve — the cube exactly as the scramble leaves it.

   Everything is painted here rather than screenshotted, because the
   on-page preview lives in a closed shadow root and the rest of the UI
   is full of translucency that reads as mud once it is a flat PNG.
   =========================================================== */

import { fmt, fmtResult, fmtDate } from './util.js';
import { eff, DNF, isMoveResult } from './stats.js';
import { faceletsFor, drawNet, cubeSizeFor } from './cubenet.js';
import { themeColors } from './theme.js';
import { eventOf, modeOf } from './events.js';

export const SITE = 'tagdatimer.me';
export const SITE_URL = 'https://tagdatimer.me/';
export const INSTA = '@cubingngagng';
export const INSTA_URL = 'https://instagram.com/cubingngagng';

/* Exported, with the helpers below, for the webcam replay's Reel export
   (replay-media.js): the same poster, with the solve playing in it. */
export const W = 1080;
export const MONO = "'JetBrains Mono', ui-monospace, monospace";
export const SANS = "'Inter', system-ui, sans-serif";

/* ---------------------------------------------------------
   Small canvas helpers
   --------------------------------------------------------- */

export function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export const hex = (c, a) => {
  const m = /^#?([0-9a-f]{6})$/i.exec((c || '').trim());
  if (!m) return `rgba(255,255,255,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
};

/** Word-wrap `text` to `max` px, returning the lines. */
function wrap(ctx, text, max) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > max && line) { lines.push(line); line = w; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

/** Shrink the font until `text` fits on one line of `max` px. */
function fitOneLine(ctx, text, max, family, weight, start, min = 10) {
  let size = start;
  for (;;) {
    ctx.font = `${weight} ${size}px ${family}`;
    const w = ctx.measureText(text).width;
    if (w <= max || size <= min) return size;
    size = Math.max(min, Math.floor(size * Math.min(0.94, max / w)));
  }
}

/**
 * Fit text on one line, but stop shrinking at `floor` and clip instead.
 * A megaminx scramble squeezed to 9px is not "smaller", it is gone.
 */
function fitOrClip(ctx, text, max, family, weight, start, floor) {
  const size = fitOneLine(ctx, text, max, family, weight, start, floor);
  ctx.font = `${weight} ${size}px ${family}`;
  if (ctx.measureText(text).width <= max) return { text, size };
  let out = text;
  while (out.length > 4 && ctx.measureText(`${out}…`).width > max) {
    out = out.slice(0, Math.max(4, Math.floor(out.length * 0.92)));
  }
  return { text: `${out}…`, size };
}

/* ---------------------------------------------------------
   Shared furniture
   --------------------------------------------------------- */

export function paintBackground(ctx, h, c) {
  const g = ctx.createLinearGradient(0, 0, W, h);
  g.addColorStop(0, c.bg2 || '#12102a');
  g.addColorStop(1, c.bg || '#07070c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, h);

  // Two soft accent blooms, so the poster is not a flat rectangle.
  for (const [cx, cy, r, col, a] of [
    [W * 0.12, h * 0.08, W * 0.62, c.accent, 0.34],
    [W * 0.95, h * 0.86, W * 0.70, c.accent2, 0.24],
  ]) {
    const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, hex(col, a));
    rg.addColorStop(1, hex(col, 0));
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, h);
  }

  // Hairline frame — reads as a card rather than a screenshot.
  ctx.strokeStyle = hex(c.text, 0.10);
  ctx.lineWidth = 2;
  rr(ctx, 22, 22, W - 44, h - 44, 40);
  ctx.stroke();
}

export function paintHeader(ctx, c, logo, kicker) {
  const y = 92;
  const x = logo ? 154 : 74;
  if (logo) ctx.drawImage(logo, 74, y - 34, 64, 64);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `800 34px ${SANS}`;
  ctx.fillStyle = c.text;
  ctx.fillText('TAGDA', x, y);
  ctx.fillStyle = c.accent2;
  ctx.fillText(' TIMER', x + ctx.measureText('TAGDA ').width, y);

  ctx.textAlign = 'right';
  ctx.fillStyle = hex(c.text, 0.62);
  ctx.font = `600 26px ${SANS}`;
  ctx.fillText(kicker, W - 74, y);
  ctx.textAlign = 'left';
}

export function paintFooter(ctx, h, c) {
  const y = h - 78;
  ctx.strokeStyle = hex(c.text, 0.10);
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(74, y - 46); ctx.lineTo(W - 74, y - 46); ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.font = `700 26px ${SANS}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = hex(c.text, 0.78);
  ctx.fillText(SITE, 74, y);

  ctx.textAlign = 'right';
  ctx.fillStyle = c.accent2;
  ctx.fillText(INSTA, W - 74, y);
  ctx.textAlign = 'left';
}

/** Big label + huge number: the block the whole card is built around. */
function paintHero(ctx, c, y, label, value, sub) {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = c.accent2;
  ctx.font = `700 30px ${SANS}`;
  ctx.letterSpacing = '6px';
  ctx.fillText(t(String(label)).toUpperCase(), 74, y);
  ctx.letterSpacing = '0px';

  const size = fitOneLine(ctx, value, W - 148, MONO, 800, 190, 70);
  ctx.fillStyle = c.text;
  ctx.font = `800 ${size}px ${MONO}`;
  const heroY = y + 40 + size * 0.78;
  ctx.fillText(value, 74, heroY);

  let out = heroY + 20;
  if (sub) {
    ctx.fillStyle = hex(c.text, 0.55);
    ctx.font = `500 27px ${SANS}`;
    out += 26;
    ctx.fillText(sub, 74, out);
  }
  return out;
}

/** Boxed scramble block. Returns the y it ends at. */
export function paintScramble(ctx, c, y, scramble, { title = 'SCRAMBLE', maxLines = 4, x = 74, width = W - 148, size: start = 30 } = {}) {
  const pad = 34;
  const boxW = width;
  let size = start;
  ctx.font = `500 ${size}px ${MONO}`;
  let lines = wrap(ctx, scramble, boxW - pad * 2);
  while (lines.length > maxLines && size > 16) {
    size -= 2;
    ctx.font = `500 ${size}px ${MONO}`;
    lines = wrap(ctx, scramble, boxW - pad * 2);
  }
  const lh = size * 1.45;
  const boxH = pad * 2 + 34 + lines.length * lh;

  ctx.fillStyle = hex(c.text, 0.055);
  rr(ctx, x, y, boxW, boxH, 26);
  ctx.fill();
  ctx.strokeStyle = hex(c.text, 0.09);
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.fillStyle = hex(c.text, 0.42);
  ctx.font = `700 20px ${SANS}`;
  ctx.letterSpacing = '4px';
  ctx.fillText(t(title), x + pad, y + pad);
  ctx.letterSpacing = '0px';

  ctx.fillStyle = c.text;
  ctx.font = `500 ${size}px ${MONO}`;
  lines.forEach((ln, i) => ctx.fillText(ln, x + pad, y + pad + 34 + i * lh));
  ctx.textBaseline = 'alphabetic';
  return y + boxH;
}

let _logo;
export async function logoImage() {
  if (_logo !== undefined) return _logo;
  _logo = await new Promise((res) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = new URL('../assets/logo-192.png', import.meta.url).href;
  });
  return _logo;
}

/** Canvas text silently falls back to a system face unless the webfonts are in. */
export async function fontsReady() {
  try { await document.fonts?.ready; } catch { /* not fatal, just less pretty */ }
}

/* ---------------------------------------------------------
   Card 1 — one solve: time, scramble, and the cube it makes
   --------------------------------------------------------- */

// A cross-origin cover without CORS would make the entire PNG unexportable.
function songCover(url) {
  if (!url) return null;
  return new Promise(resolve => {
    const img = new Image();
    const timer = setTimeout(() => finish(null), 2000);
    function finish(value) {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      resolve(value);
    }
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function paintSong(ctx, y, song, cover) {
  ctx.save();
  ctx.translate(74, y);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const green = '#1ed760';
  ctx.fillStyle = 'rgba(7,9,24,0.84)';
  rr(ctx, 0, 0, W - 148, 118, 26);
  ctx.fill();
  if (cover) {
    ctx.save();
    rr(ctx, 15, 15, 88, 88, 9);
    ctx.clip();
    ctx.drawImage(cover, 15, 15, 88, 88);
    ctx.restore();
  }
  const x = cover ? 126 : 30;
  const line = (text, baseline, weight, size, color) => {
    const fitted = fitOrClip(ctx, text, 660 - x, SANS, weight, size, 23);
    ctx.fillStyle = color;
    ctx.fillText(fitted.text, x, baseline);
  };
  line(song.title, song.artist ? 52 : 71, 750, 33, '#fff');
  if (song.artist) line(song.artist, 89, 500, 26, '#c3c0d2');

  ctx.fillStyle = green;
  [12, 25, 40, 21, 32, 15].forEach((h, i) => {
    rr(ctx, 684 + i * 9, 59 - h / 2, 5, h, 3);
    ctx.fill();
  });
  ctx.font = `750 26px ${SANS}`;
  ctx.fillText('Spotify', 813, 68);
  ctx.translate(785, 59);
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#101217';
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    ctx.lineWidth = 3 - i * 0.4;
    ctx.beginPath();
    ctx.moveTo(-12 + i * 1.4, -6 + i * 5);
    ctx.quadraticCurveTo(1, -10 + i * 5, 12 - i * 1.4, -3 + i * 5);
    ctx.stroke();
  }
  ctx.restore();
}

/** The scrambled puzzle for events that are not cubes, or null when it cannot be drawn. */
async function puzzlePicture(puzzle, scramble) {
  if (!scramble || puzzle === '8puzzle') return null;   // not a twisty puzzle
  try {
    return await (await import('./puzzle-net.js')).puzzleImage(puzzle, scramble);
  } catch (err) {
    console.warn('[card] no picture for', puzzle, err);   // a card without one still shares
    return null;
  }
}

export async function drawSolveCard(solve, { index = null, song = null } = {}) {
  await fontsReady();
  const c = themeColors();
  const logo = await logoImage();

  /* A relay reads like an average card: one row per puzzle with its split and
     scramble. No cube preview — a net for one leg of five says nothing. */
  const relay = Array.isArray(solve.relay) && solve.relay.length ? solve.relay : null;
  const rowH = relay && relay.length > 8 ? 74 : 92;
  // Relay rows have a fixed height. Give the strip its own space, including
  // clearance below the last row or the second line of a comment.
  const H = relay
    ? Math.max(1080, 470 + relay.length * rowH + (solve.comment ? 280 : 190) + (song ? 188 : 0))
    : 1350;
  const songY = H - 124 - 30 - 118; // footer, gap, strip
  const cover = song ? await songCover(song.artUrl) : null;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  const ev = eventOf(solve.event);
  const mode = modeOf(solve.mode);
  paintBackground(ctx, H, c);
  paintHeader(ctx, c, logo, index ? t('SOLVE #{n}', { n: index }) : ev.short);

  // A Fewest Moves card says 28, and says what 28 is — a card with a bare
  // number on it goes somewhere this app's conventions are not known.
  const moves = isMoveResult(solve);
  const value = fmtResult(eff(solve), moves) + (moves && eff(solve) !== DNF ? t(' moves') : '');
  const bits = [relay ? t('Relay · {n} puzzles', { n: relay.length }) : ev.name];
  if (mode && mode.kind !== 'wca') bits.push(mode.name);
  bits.push(fmtDate(solve.createdAt));
  if (solve.penalty === '+2') bits.push(t('+2 penalty'));

  let y = paintHero(ctx, c, 250, solve.caseName || t(relay ? 'total' : 'single'), value, bits.join('  ·  '));

  if (relay) {
    y = paintRows(ctx, c, y + 56, relay.map(p => ({
      tag: eventOf(p.event).short,
      time: Number.isFinite(p.splitMs) ? fmt(p.splitMs) : '—',
      scramble: p.scramble,
    })), { rowH, tagW: 110 });
  } else {
    const n = cubeSizeFor(solve.event);
    const picture = n ? null : await puzzlePicture(ev.puzzle, solve.scramble);
    const maxLines = n || (picture && song) ? 3 : picture ? 6 : song && solve.comment ? 7 : 9;
    y = paintScramble(ctx, c, y + 46, (solve.scramble || '—').replace(/\n/g, ' '), { maxLines });
    if (n || picture) {
      const top = y + 44;
      // Square-1 is drawn as a column, so it gets more of the empty height.
      const tall = picture && picture.height > picture.width;
      const netH = song ? Math.min(260, songY - top - (solve.comment ? 118 : 30))
        : n ? 300 : Math.min(tall ? 400 : 300, H - 160 - top - (solve.comment ? 100 : 0));
      if (n) drawNet(ctx, faceletsFor(solve.scramble, n), n, 74, top, W - 148, netH);
      else {
        const k = Math.min((W - 148) / picture.width, netH / picture.height);
        const w = picture.width * k, h = picture.height * k;
        ctx.drawImage(picture, (W - w) / 2, top + (netH - h) / 2, w, h);
      }
      y = top + netH;
    }
  }

  if (solve.comment) {
    ctx.fillStyle = hex(c.text, 0.5);
    ctx.font = `italic 500 26px ${SANS}`;
    wrap(ctx, `"${solve.comment}"`, W - 148).slice(0, 2)
      .forEach((ln, i) => ctx.fillText(ln, 74, y + 56 + i * 34));
  }

  if (song) paintSong(ctx, songY, song, cover);
  paintFooter(ctx, H, c);
  return cv;
}

/** Striped table rows: a small tag, a time, and a one-line scramble. Returns the y it ends at. */
function paintRows(ctx, c, y, rows, { rowH = 92, tagW = 54 } = {}) {
  ctx.textBaseline = 'middle';
  const timeW = 210;
  const scrX = 74 + tagW + timeW;
  const scrMax = W - 74 - scrX - 22;

  rows.forEach((r, i) => {
    const cy = y + rowH / 2;
    if (i % 2 === 0) {
      ctx.fillStyle = hex(c.text, 0.04);
      rr(ctx, 74, y, W - 148, rowH - 8, 18);
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = hex(c.text, 0.34);
    ctx.font = `600 24px ${MONO}`;
    ctx.fillText(r.tag, 74 + 22, cy);

    ctx.fillStyle = r.dim ? hex(c.text, 0.42) : c.text;
    ctx.font = `${r.dim ? 600 : 800} ${rowH > 80 ? 40 : 34}px ${MONO}`;
    ctx.fillText(r.time, 74 + tagW + 12, cy);

    const raw = (r.scramble || '—').replace(/\n/g, ' ');
    const fitted = fitOrClip(ctx, raw, scrMax, MONO, 500, rowH > 80 ? 22 : 19, 14);
    ctx.fillStyle = hex(c.text, 0.5);
    ctx.font = `500 ${fitted.size}px ${MONO}`;
    ctx.fillText(fitted.text, scrX, cy);

    y += rowH;
  });

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  return y;
}

/* ---------------------------------------------------------
   Card 3 — a reconstruction: the scramble, the cube it makes,
   and the solution written out phase by phase
   --------------------------------------------------------- */

export async function drawReconCard({ scramble = '', title = 'Reconstruction', steps = [], moves = 0 } = {}) {
  await fontsReady();
  const c = themeColors();
  const logo = await logoImage();

  const shown = steps.slice(0, 18);
  const spare = steps.length - shown.length;

  const paint = (ctx, H) => {
    paintBackground(ctx, H, c);
    paintHeader(ctx, c, logo, t('RECONSTRUCTION'));

    /* The time is the headline and the move count is the footnote — it is the
       solve being shared, and the count is how it was done. The step count was
       a number about the card's own layout, so it is gone. The scramble shares
       the band rather than sitting under it, which is what keeps the cube and
       the solution above the fold. */
    const top = 214;
    const scrX = 420;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    const heroSize = fitOneLine(ctx, String(title), scrX - 74 - 30, MONO, 800, 104, 40);
    ctx.fillStyle = c.text;
    ctx.font = `800 ${heroSize}px ${MONO}`;
    const heroBase = top + 26 + heroSize * 0.76;
    ctx.fillText(String(title), 74, heroBase);

    const zbUsed = steps.some(st => st.zb);
    ctx.fillStyle = hex(c.text, 0.55);
    ctx.font = `500 26px ${SANS}`;
    ctx.fillText(`${moves} ${t(moves === 1 ? 'move' : 'moves')}`, 74, heroBase + 44);
    if (zbUsed) {
      // The one thing about this solve worth calling out from across a feed.
      ctx.fillStyle = c.accent2;
      ctx.font = `700 24px ${SANS}`;
      ctx.fillText(t('ZBLL finish'), 74, heroBase + 80);
    }
    const leftBottom = heroBase + (zbUsed ? 100 : 64);

    const scrBottom = paintScramble(ctx, c, top, (scramble || '—').replace(/\s+/g, ' '),
      { x: scrX, width: W - 74 - scrX, maxLines: 7, size: 25 });

    let y = Math.max(leftBottom, scrBottom);

    // The cube the scramble actually leaves you — the thing the solution
    // below is a solution to.
    const netH = 270;
    drawNet(ctx, faceletsFor(scramble, 3), 3, 74, y + 34, W - 148, netH);
    y = y + 34 + netH;

    /* One row per phase, and a row wraps rather than shrinking to nothing:
       all four pairs on one F2L line is thirty moves, and 12px type is not a
       smaller reconstruction, it is an unreadable one. */
    const pad = 34;
    const boxW = W - 148;
    const boxTop = y + 40;
    const labelW = 150;
    const algMax = boxW - pad * 2 - labelW;
    const algSize = shown.length > 8 ? 24 : 27;
    const lh = algSize * 1.42;

    ctx.font = `500 ${algSize}px ${MONO}`;
    const rows = shown.map(st => ({ ...st, lines: wrap(ctx, st.alg, algMax) }));
    const rowGap = 14;
    const rowsH = rows.reduce((n, r) => n + r.lines.length * lh + rowGap, 0);
    const boxH = pad * 2 + 40 + rowsH + (spare ? 40 : 0);

    ctx.fillStyle = hex(c.text, 0.055);
    rr(ctx, 74, boxTop, boxW, boxH, 26);
    ctx.fill();
    ctx.strokeStyle = hex(c.text, 0.09);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textBaseline = 'top';
    ctx.fillStyle = hex(c.text, 0.42);
    ctx.font = `700 20px ${SANS}`;
    ctx.letterSpacing = '4px';
    ctx.fillText(t('SOLUTION'), 74 + pad, boxTop + pad);
    ctx.letterSpacing = '0px';

    let ry = boxTop + pad + 40;
    rows.forEach((r, i) => {
      const heading = String(r.phase || '').toUpperCase();
      ctx.font = `700 21px ${SANS}`;
      ctx.letterSpacing = '2px';
      /* A ZBLL row gets its label boxed. One alg for the whole last layer is
         the thing somebody scrolling past should notice, and an accent-coloured
         word in a column of accent-coloured words is not noticeable. */
      if (r.zb && heading) {
        const w = ctx.measureText(heading).width + 22;
        ctx.fillStyle = hex(c.accent2, 0.18);
        rr(ctx, 74 + pad - 11, ry - 3, w, 32, 9);
        ctx.fill();
      }
      ctx.fillStyle = c.accent2;
      ctx.fillText(heading, 74 + pad, ry + 4);
      ctx.letterSpacing = '0px';

      ctx.fillStyle = c.text;
      ctx.font = `500 ${algSize}px ${MONO}`;
      r.lines.forEach((ln, k) => ctx.fillText(ln, 74 + pad + labelW, ry + k * lh));

      ry += r.lines.length * lh + rowGap;
      /* A rule only where the heading changes. The four F2L lines are one
         thing with four goes at it, so they read as a block rather than as
         four unrelated rows. */
      if (i < rows.length - 1 && rows[i + 1].phase) {
        ctx.strokeStyle = hex(c.text, 0.07);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(74 + pad, ry - rowGap / 2);
        ctx.lineTo(74 + boxW - pad, ry - rowGap / 2);
        ctx.stroke();
      }
    });
    if (spare) {
      ctx.fillStyle = hex(c.text, 0.45);
      ctx.font = `500 22px ${SANS}`;
      ctx.fillText(t(spare === 1 ? '+ {n} more step' : '+ {n} more steps', { n: spare }), 74 + pad, ry);
    }
    ctx.textBaseline = 'alphabetic';

    paintFooter(ctx, H, c);
    return boxTop + boxH;
  };

  /* A reconstruction is as long as it is, so the card is painted once on a
     scratch canvas to find out where it ends, then painted again at exactly
     that height. Guessing put the footer on top of the last row. */
  const scratch = document.createElement('canvas');
  scratch.width = W; scratch.height = 4200;
  const bottom = paint(scratch.getContext('2d'), 4200);

  const H = Math.max(1200, Math.round(bottom + 150));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  paint(cv.getContext('2d'), H);
  return cv;
}

/* ---------------------------------------------------------
   Card 2 — an average: the counting times and their scrambles
   --------------------------------------------------------- */

export async function drawAverageCard(solves, { label = t('average of 5'), value = '—', trimmed = null, first = 1, sub = null } = {}) {
  await fontsReady();
  const c = themeColors();
  const logo = await logoImage();

  // Height follows the row count, so an ao12 is not an ao5 card with a hole in it.
  const rowH = solves.length > 8 ? 74 : 92;
  const H = Math.max(1080, 470 + solves.length * rowH + 190);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  const ev = eventOf(solves[0]?.event);
  paintBackground(ctx, H, c);
  paintHeader(ctx, c, logo, ev.short);

  const y0 = paintHero(ctx, c, 250, label, value,
    (sub ?? t('{n} solves', { n: solves.length })) + `  ·  ${fmtDate(solves.at(-1).createdAt)}`);

  // Trimmed solves are parenthesised, exactly as results are written up —
  // the number is there, it just did not count.
  paintRows(ctx, c, y0 + 56, solves.map((s, i) => {
    const v = eff(s);
    const t = v === DNF ? 'DNF' : fmtResult(v, isMoveResult(s)) + (s.penalty === '+2' ? '+' : '');
    const dim = !!trimmed?.has(i);
    return { tag: String(first + i).padStart(2, '0'), time: dim ? `(${t})` : t, dim, scramble: s.scramble };
  }), { rowH });

  paintFooter(ctx, H, c);
  return cv;
}

/* ---------------------------------------------------------
   Export helpers
   --------------------------------------------------------- */

export function canvasBlob(canvas) {
  return new Promise((res) => canvas.toBlob(res, 'image/png'));
}

export function shareText(kind, value) {
  return t('{kind} — {value} on Tagda Timer', { kind, value });
}

/** Social links that work from a plain <a>: no SDKs, no tracking. */
export function socialLinks(text) {
  const t = encodeURIComponent(`${text} ${SITE_URL}`);
  const u = encodeURIComponent(SITE_URL);
  return [
    { name: 'X', href: `https://twitter.com/intent/tweet?text=${t}` },
    { name: 'WhatsApp', href: `https://wa.me/?text=${t}` },
    { name: 'Telegram', href: `https://t.me/share/url?url=${u}&text=${encodeURIComponent(text)}` },
    { name: 'Reddit', href: `https://www.reddit.com/submit?url=${u}&title=${encodeURIComponent(text)}` },
  ];
}
