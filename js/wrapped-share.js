/* A 9:16 poster, drawn on-device. Only selected numbers and catalogue
   labels reach the canvas. Never copy strings out of a solve or session. */
import { EVENTS } from './events.js';
import { download, fmt } from './util.js';

const W = 1080, H = 1920;
const DISPLAY = '"Space Grotesk", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function yearOf(m) {
  if (!Number.isInteger(m?.year) || m.year < 1000 || m.year > 9999) {
    throw new Error('No recap year selected.');
  }
  return m.year;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  if (ms < 1000) return '<1s';
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  if (!minutes) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function highlight(events) {
  const known = events.filter(e => Object.prototype.hasOwnProperty.call(EVENTS, e.event));
  const best = known.find(e => Number.isFinite(e.bestSingle?.value) && e.bestSingle.value >= 0);
  if (best) {
    const { value, unit } = best.bestSingle;
    return [EVENTS[best.event].short.replace('x', '\u00d7') + ' BEST', unit === 'moves' ? `${value} moves` : fmt(value)];
  }
  if (known.length) return ['TOP EVENT', EVENTS[known[0].event].short];
  return ['EVENTS', String(events.length)];
}

function cardFields(m) {
  const count = m.finishedCount || m.attemptCount;
  const label = m.finishedCount ? 'solve' : 'attempt';
  const stats = [
    m.activeMs > 0 ? ['Solving time', duration(m.activeMs)] : ['Attempts', String(m.attemptCount)],
    ['Active days', String(m.activeDays)],
    ['Longest streak', m.longestStreak + (m.longestStreak === 1 ? ' day' : ' days')],
    highlight(m.events),
  ];
  return { count, label: label + (count === 1 ? '' : 's'), stats };
}

// Use the same data selection as the poster so its textual preview always
// tells the viewer exactly which aggregate values an export will contain.
export function describeWrappedCard(m, { demo = false } = {}) {
  const { count, label, stats } = cardFields(m);
  const description = stats.map(([key, value]) =>
    key.toLowerCase().endsWith(' best') && !value.endsWith(' moves')
      ? key + ': ' + value + (value.includes(':') ? '' : ' seconds')
      : key + ': ' + value).join('. ');
  return (demo ? 'Sample data. ' : '') + 'Tagda Wrapped. ' +
    count.toLocaleString('en-US') + ' ' + label + ' in ' + m.year + '. ' + description + '.';
}

// The printed year record uses the visual language of a timing slip: a
// calibrated rule, perforated edge, readout, and a line per result. Nothing
// in the ornament is presented as a chart or a record.
function paint(ctx, m, demo) {
  const PAPER = '#f4ebde';
  const INK = '#12100f';
  const MUTED = '#58554d';
  const RED = '#ae311a';
  const RULE = '#b9aa94';
  const EDGE = '#d6cbb9';
  const { count, label, stats } = cardFields(m);
  const L = 114, R = 966, WIDTH = R - L;

  ctx.fillStyle = '#24201d';
  ctx.fillRect(0, 0, W, H);
  // Paper grain is confined to the ticket and deterministic (no assets).
  const top = 79, bottom = 1841;
  ctx.fillStyle = PAPER;
  ctx.fillRect(53, top, 974, bottom - top);
  ctx.beginPath();
  for (let x = 53; x < 1027; x += 22) {
    const to = Math.min(1027, x + 22), mid = (x + to) / 2;
    ctx.moveTo(x, top); ctx.lineTo(mid, top - 8); ctx.lineTo(to, top);
    ctx.moveTo(x, bottom); ctx.lineTo(mid, bottom + 8); ctx.lineTo(to, bottom);
  }
  ctx.fill();
  // A sparse dot texture keeps the warm paper from reading as simple white.
  let seed = 7433;
  const rand = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  ctx.fillStyle = '#67553d11';
  for (let i = 0; i < 6200; i++) ctx.fillRect(54 + rand() * 970, 80 + rand() * 1760, 1, 1);

  function text(value, x, y, size, maxWidth, color, { mono = false, align = 'left', weight = 700 } = {}) {
    ctx.font = weight + ' ' + size + 'px ' + (mono ? MONO : DISPLAY);
    ctx.textAlign = align;
    ctx.fillStyle = color;
    const measured = ctx.measureText(value).width;
    if (measured > maxWidth) {
      const fitted = Math.floor(size * maxWidth / measured);
      ctx.font = weight + ' ' + fitted + 'px ' + (mono ? MONO : DISPLAY);
    }
    ctx.fillText(value, x, y, maxWidth);
  }
  function line(y, color = RULE, width = 2, dash = []) {
    ctx.beginPath();
    ctx.setLineDash(dash);
    ctx.moveTo(L, y); ctx.lineTo(R, y);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function mark(y) {
    line(y, EDGE, 3);
    ctx.fillStyle = RULE;
    for (let i = 0; i <= 60; i++) {
      const h = i % 10 === 0 ? 22 : i % 5 === 0 ? 14 : 6;
      ctx.fillRect(L + i * WIDTH / 60, y - h, 2, h);
    }
  }

  text('TAGDA TIMER', L, 169, 46, 415, INK);
  text((demo ? 'DEMO / ' : '') + 'WRAPPED / ' + m.year, R, 167, 28, 430, MUTED, { mono:true, align:'right' });
  line(207, INK, 4);

  text('YEAR RECORD', L, 281, 36, 440, RED, { mono:true });
  text(m.isPartialYear ? 'YEAR TO DATE' : 'FULL YEAR', R, 281, 27, 340, MUTED, { mono:true, align:'right' });

  const readout = count.toLocaleString('en-US');
  text(readout, 105, 557, 247, 865, INK, { mono:true });
  text(label.toUpperCase() + ' IN ' + m.year, L, 640, 48, 695, INK);
  // Registration mark echoes the printed timing ruler.
  ctx.fillStyle = '#de4728';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(914 + i * 13, 616 - i * 6, 9, 25 + i * 6);
  }

  mark(715);
  const rows = [stats[3], ...stats.slice(0, 3)];
  const jump = 193;
  rows.forEach(([key, value], index) => {
    const y = 756 + index * jump;
    ctx.fillStyle = index === 0 ? INK : (index % 2 === 1 ? '#e9e2d5' : PAPER);
    ctx.fillRect(L, y, WIDTH, jump - 8);
    text('0' + (index + 1), L + 24, y + 49, 28, 75, index === 0 ? '#ffc1ae' : RED, { mono:true });
    text(key.toUpperCase(), L + 100, y + 60, 40, 705, index === 0 ? PAPER : INK);
    text(value, R - 24, y + 150, 86, 755, index === 0 ? PAPER : INK, { mono:true, align:'right' });
  });

  const perforation = 1579;
  line(perforation, MUTED, 3, [4, 9]);
  ctx.fillStyle = '#252728';
  for (const x of [53, 1027]) {
    ctx.beginPath();
    ctx.arc(x, perforation, 22, 0, Math.PI * 2);
    ctx.fill();
  }

  text('TIME YOUR NEXT SOLVE', L, 1654, 32, 852, RED, { mono:true });
  text('tagdatimer.me', L, 1745, 64, 830, INK);
}

export async function createWrappedCard(metrics, { demo = false } = {}) {
  yearOf(metrics);
  if (!Number.isSafeInteger(metrics.attemptCount) || metrics.attemptCount < 1) {
    throw new Error('No attempts to share for this year.');
  }
  if (![metrics.finishedCount, metrics.activeDays, metrics.longestStreak].every(Number.isSafeInteger)) {
    throw new Error('Incomplete recap totals.');
  }
  // Use the app's bundled fonts. Slow or unavailable fonts must not block export.
  if (document.fonts?.load) {
    const faces = [DISPLAY, MONO].map(font => document.fonts.load('700 40px ' + font));
    await Promise.race([Promise.allSettled(faces), new Promise(r => setTimeout(r, 1500))]);
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.toBlob) throw new Error('This browser cannot export an image.');
  paint(ctx, metrics, demo);
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Could not save the recap image.'));
  }, 'image/png'));
}

function filename(m) {
  return 'tagda-wrapped-' + yearOf(m) + '.png';
}

export async function downloadWrappedCard(metrics, { blob } = {}) {
  download(filename(metrics), blob || await createWrappedCard(metrics), 'image/png');
  return 'downloaded';
}

// Supply the preview blob from the button handler so native share runs in
// the original user gesture, even on Safari. Never download after Cancel.
export async function shareWrappedCard(metrics, { blob } = {}) {
  if (!blob) blob = await createWrappedCard(metrics);
  if (navigator.share && navigator.canShare && typeof File === 'function') {
    try {
      const files = [new File([blob], filename(metrics), { type: 'image/png' })];
      if (navigator.canShare({ files })) {
        // Generic landing page only. Never pass location.href (it can
        // contain a private race link), an account ID, or any solve data.
        const invitation = {
          files,
          text: 'My year in cubing on Tagda Timer.',
          url: 'https://tagdatimer.me/?utm_source=wrapped&utm_medium=share&utm_campaign=wrapped_' + yearOf(metrics),
        };
        await navigator.share(navigator.canShare(invitation) ? invitation : { files });
        return 'shared';
      }
    } catch (error) {
      if (error.name === 'AbortError') return 'cancelled';
      if (error.name !== 'NotAllowedError' && error.name !== 'TypeError') throw error;
    }
  }
  return downloadWrappedCard(metrics, { blob });
}
