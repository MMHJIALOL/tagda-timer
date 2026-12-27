/* The shareable card, drawn on-device. Only totals, catalogue labels and the
   cuber's own display name reach the canvas. Never copy strings out of a solve
   or session. */
import { EVENTS } from './events.js';
import { download, fmt } from './util.js';

const W = 1080, H = 1350;
const DISPLAY = 'Inter, system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
const RED = '#f32052', DIM = '#bbbbbb';
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** "3×3", "3×3 One-Handed", "FTO". Ids the catalogue doesn't know become "Other". */
export function eventName(id) {
  const event = Object.hasOwn(EVENTS, id) && EVENTS[id];
  if (!event) return 'Other';
  return (/^\d{3}$/.test(id) ? event.short : event.name).replace(/(\d)x(\d)/g, '$1×$2');
}

function yearOf(m) {
  if (!Number.isInteger(m?.year) || m.year < 1000 || m.year > 9999) {
    throw new Error('No recap year selected.');
  }
  return m.year;
}

function duration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (!minutes) return Math.floor(ms / 1000) + 's';
  if (minutes < 60) return minutes + 'm ' + Math.floor(ms / 1000 % 60) + 's';
  return Math.floor(minutes / 60).toLocaleString('en-US') + 'h ' + minutes % 60 + 'm';
}

const day = iso => Number(iso.slice(8)) + ' ' + MONTHS[Number(iso.slice(5, 7)) - 1];

function cardFields(m, name) {
  const count = m.finishedCount || m.attemptCount;
  const last = m.progress?.points.at(-1);
  return {
    heading: name ? name + '’s year in solves' : 'Your year in solves',
    count: count.toLocaleString('en-US'),
    label: (m.finishedCount ? (count === 1 ? 'finish' : 'finishes') : (count === 1 ? 'attempt' : 'attempts')) +
      ' across ' + m.events.length + (m.events.length === 1 ? ' event' : ' events'),
    stats: [
      [String(m.activeDays), m.activeDays === 1 ? 'Active day' : 'Active days'],
      [String(m.longestStreak), 'Day streak'],
      m.activeMs > 0 ? [duration(m.activeMs), 'Solving time'] : [m.attemptCount.toLocaleString('en-US'), 'Attempts'],
      last ? [fmt(last.medianMs) + (last.medianMs < 60000 ? 's' : ''), MONTHS[last.month] + ' ' + eventName(m.progress.event) + ' median']
        : [m.busiestDay.count.toLocaleString('en-US'), 'Attempts on busiest day'],
    ],
    dates: day(m.firstDay) + (m.lastDay === m.firstDay ? '' : ' – ' + day(m.lastDay)) + ' ' + m.year,
  };
}

// Built from the same fields as the picture, so the text alternative always
// says exactly what an export will contain.
export function describeWrappedCard(m, { demo = false, name = '' } = {}) {
  const { heading, count, label, stats, dates } = cardFields(m, name);
  return (demo ? 'Sample data. ' : '') + heading + ', ' + m.year + '. ' + count + ' ' + label + '. ' +
    stats.map(([value, key]) => key + ': ' + value).join('. ') + '. ' + dates + '.';
}

function paint(ctx, m, { demo, name, logo }) {
  const { heading, count, label, stats, dates } = cardFields(m, name);
  const L = 74, R = 1006;
  function text(value, x, y, size, { color = '#ffffff', mono = false, weight = 700, room = R - x } = {}) {
    const font = px => weight + ' ' + px + 'px ' + (mono ? MONO : DISPLAY);
    ctx.font = font(size);
    const width = ctx.measureText(value).width;
    if (width > room) ctx.font = font(Math.floor(size * room / width));
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, room);
    return Math.min(width, room);
  }
  ctx.fillStyle = '#090909';
  ctx.fillRect(0, 0, W, H);
  if (logo) ctx.drawImage(logo, 60, 56, 88, 88);
  const brand = logo ? 165 : L;
  text('Timer', brand + text('Tagda ', brand, 115, 44, { weight:600 }), 115, 44, { color:RED, weight:800 });
  ctx.textAlign = 'right';
  text((demo ? 'Sample · ' : '') + 'Wrapped ' + m.year, R, 112, 34, { room:480 });
  ctx.textAlign = 'left';
  text(heading, 70, 290, 66);
  text(count, 60, 505, 183, { color:RED, mono:true });
  text(label, L, 575, 45);
  stats.forEach(([value, key], i) => {
    const x = L + i % 2 * 485, y = 761 + Math.floor(i / 2) * 177;
    text(value, x, y, 76, { mono:true, room:445 });
    text(key, x, y + 55, 34, { color:DIM, weight:500, room:445 });
  });
  text('Attempts by month', L, 1090, 30, { color:DIM });
  const most = Math.max(...m.attemptsByMonth, 1);
  ctx.fillStyle = RED;
  m.attemptsByMonth.forEach((n, i) => {
    const h = Math.max(2, 120 * n / most);
    ctx.fillRect(L + i * 79, 1230 - h, 62, h);
  });
  text(dates, L, 1300, 29, { color:DIM });
}

async function loadLogo() {
  const img = new Image();
  img.src = new URL('../assets/logo-96.png', import.meta.url).href;
  try { await img.decode(); return img; } catch { return null; } // the card still works without it
}

export async function createWrappedCard(metrics, { demo = false, name = '' } = {}) {
  yearOf(metrics);
  if (!Number.isSafeInteger(metrics.attemptCount) || metrics.attemptCount < 1) {
    throw new Error('No attempts to share for this year.');
  }
  if (![metrics.finishedCount, metrics.activeDays, metrics.longestStreak].every(Number.isSafeInteger)) {
    throw new Error('Incomplete recap totals.');
  }
  const logo = await loadLogo();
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
  paint(ctx, metrics, { demo, name, logo });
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
