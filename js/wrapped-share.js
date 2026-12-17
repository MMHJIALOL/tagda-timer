/* A 9:16 poster, drawn on-device. Only selected numbers and catalogue
   labels reach the canvas. Never copy strings out of a solve or session. */
import { EVENTS } from './events.js';
import { download, fmt } from './util.js';

const W = 1080, H = 1920;
const INK = '#100f20', WHITE = '#f8f7ff', LILAC = '#b9a5ff', MINT = '#35e6c5', GOLD = '#ffd166';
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

function star(ctx, x, y, radius, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -radius);
  for (let i = 0; i < 4; i++) {
    ctx.quadraticCurveTo(0, 0, radius, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.fill();
  ctx.restore();
}

// Three affine projections of the same sticker grid meet at the front corner.
function face(ctx, transform, start, end) {
  ctx.save();
  ctx.transform(...transform);
  const fill = ctx.createLinearGradient(0, 0, 300, 300);
  fill.addColorStop(0, start);
  fill.addColorStop(1, end);
  ctx.fillStyle = fill;
  for (let i = 0; i < 9; i++) {
    const x = (i % 3) * 100 + 6, y = Math.floor(i / 3) * 100 + 6;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, 88, 88, 16);
    else ctx.rect(x, y, 88, 88);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff66';
    ctx.stroke();
  }
  ctx.restore();
}

function artwork(ctx) {
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(515, 503, 100, 515, 503, 705);
  glow.addColorStop(0, '#7349ef');
  glow.addColorStop(0.55, '#36246b');
  glow.addColorStop(1, INK);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Draw the far side of the orbit first so it wraps around the cube.
  function orbit(start, end) {
    ctx.beginPath();
    ctx.ellipse(540, 507, 475, 138, -0.3, start, end);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#d8ceffad';
    ctx.stroke();
  }
  orbit(Math.PI, Math.PI * 2);
  ctx.save();
  ctx.translate(540, 507);
  ctx.rotate(-0.12);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3;
    ctx.lineTo(300 * Math.sin(angle), -300 * Math.cos(angle));
  }
  ctx.closePath();
  ctx.strokeStyle = ctx.fillStyle = INK;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.fill();
  face(ctx, [0.866, 0.5, -0.866, 0.5, 0, -300], WHITE, '#c3b0ff');
  face(ctx, [0.866, 0.5, 0, 1, -259.8, -150], '#9a80ff', '#562bf0');
  face(ctx, [0.866, -0.5, 0, 1, 0, 0], '#19a4ab', '#6dffe0');
  ctx.restore();
  orbit(0, Math.PI);

  star(ctx, 187, 340, 49, GOLD);
  star(ctx, 267, 260, 14, WHITE);
  star(ctx, 875, 700, 34, WHITE);
  star(ctx, 926, 639, 14, MINT);
  star(ctx, 850, 259, 22, LILAC);
  star(ctx, 165, 730, 19, LILAC);
}

function paint(ctx, m, demo) {
  artwork(ctx);
  function text(value, x, y, size, width, color, align = 'center', mono = false) {
    ctx.font = '700 ' + size + 'px ' + (mono ? MONO : DISPLAY);
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, width);
  }
  text('TAGDA', 80, 125, 42, 195, WHITE, 'left');
  text('TIMER', 90 + ctx.measureText('TAGDA').width, 125, 42, 175, MINT, 'left');
  text((demo ? 'DEMO / ' : '') + 'WRAPPED / ' + m.year, 1000, 122, 34, 540, WHITE, 'right', true);

  const { count, label, stats } = cardFields(m);
  text(count.toLocaleString('en-US'), 540, 1037, 245, 930, WHITE);
  text(label.toUpperCase() + ' IN ' + m.year, 540, 1144, 46, 935, MINT, 'center', true);

  ctx.fillStyle = '#423955';
  for (const y of [1215, 1442, 1669]) ctx.fillRect(82, y, 916, 2);
  ctx.fillRect(540, 1215, 2, 454);
  stats.forEach(([key, value], index) => {
    const x = index % 2 ? 769 : 311, y = index < 2 ? 1297 : 1524;
    text(key.toUpperCase(), x, y, 32, 415, LILAC, 'center', true);
    text(value, x, y + 104, 81, 415, index === 3 ? GOLD : WHITE);
  });
  text('tagdatimer.me', 540, 1795, 42, 760, WHITE);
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
