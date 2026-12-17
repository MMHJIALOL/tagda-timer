/* Tagda Wrapped. The player consumes a snapshot only: no storage, sync or timers.
   Chapters are manual so the cuber can read, switch events and inspect the
   exact poster before choosing to export it. */
import { el, fmtResult } from './util.js';
import { EVENTS, MODES } from './events.js';
import { describeWrappedCard } from './wrapped-share.js';

const number = n => n.toLocaleString('en-US');
const count = (n, singular, plural = singular + 's') => number(n) + ' ' + (n === 1 ? singular : plural);
const label = id => (EVENTS[id]?.short || id || 'Other').replace(/(\d)x(\d)/g, '$1×$2');
const day = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', {
  month: 'short', day: 'numeric', timeZone: 'UTC'
});
const div = (name, ...kids) => el('div', { class: 'tdw-' + name }, ...kids);
const text = (...kids) => el('p', { class: 'tdw-copy' }, ...kids);
const kicker = s => el('p', { class: 'tdw-kicker' }, s);
const title = (...kids) => el('h2', { class: 'tdw-title' }, ...kids);
const accent = s => el('span', { class: 'tdw-accent' }, s);
const large = s => el('strong', { class: 'tdw-figure', 'data-long': s.length > 7 }, s);
const button = (cls, name, fn, ...kids) => el('button', {
  class: 'tdw-btn tdw-' + cls, type: 'button', 'aria-label': name, onclick: fn
}, ...kids);
const icons = {
  next: 'M4 12h16m-7-7 7 7-7 7', back: 'M20 12H4m7 7-7-7 7-7',
  close: 'M5 5l14 14M19 5 5 19', replay: 'M3 4v6h6M4 10a8 8 0 1 1 1 7',
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4', share: 'M12 15V3m-5 5 5-5 5 5M6 10H4v11h16V10h-2'
};
const icon = name => el('span', { 'aria-hidden': true, html:
  `<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`
});

function duration(ms) {
  if (ms < 60000) return fmtResult(ms) + 's';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return minutes + 'm ' + Math.floor(ms / 1000 % 60) + 's';
  return number(Math.floor(minutes / 60)) + 'h ' + minutes % 60 + 'm';
}

// Illustration strings are static geometry only. All data from the user's
// history goes through el() as plain text.
function cube() {
  const face = (transform, color, stickers) => {
    const tiles = Array.from({ length: 9 }, (_, i) =>
      `<rect x="${i % 3 * 50 + 2}" y="${Math.floor(i / 3) * 50 + 2}" width="46" height="46" rx="8" fill="${stickers[i] || color}"/>`).join('');
    return `<g transform="${transform}"><rect width="150" height="150" fill="#100f20" rx="9"/>${tiles}</g>`;
  };
  const orbits = [-23, -30].map((a, i) =>
    `<ellipse cx="220" cy="220" rx="226" ry="${i ? 78 : 86}" fill="none" stroke="#c9bcff" opacity="${i ? .22 : .54}" transform="rotate(${a} 220 220)"/>`).join('');
  const stars = [[72,101,1], [360,76,.5], [385,306,.85], [101,344,.36], [322,398,.25]].map(([x,y,s]) =>
    `<path transform="translate(${x},${y}) scale(${s})" fill="#f8f7ff" d="M0-22Q1-1 21 0Q1 1 0 22Q-1 1-21 0Q-1-1 0-22Z"/>`).join('');
  return el('div', { class: 'tdw-art', 'aria-hidden': true, html:
    `<svg viewBox="0 0 440 440">
      ${orbits}
      <g class="tdw-cube" transform="rotate(-11 220 220)">
        <path fill="#100f20" d="M220 65 355 140V290L220 365 85 290V140Z"/>
        ${face('matrix(.9 .5 0 1 85 140)', '#825cff', {1:'#926fff',2:'#35e6c5',5:'#bbabff',6:'#ffd166',8:'#9c83ff'})}
        ${face('matrix(.9 -.5 0 1 220 215)', '#35e6c5', {0:'#b9a5ff',1:'#80ffe0',4:'#80ffe0',7:'#885dfd',8:'#1fcbaa'})}
        ${face('matrix(.9 .5 -.9 .5 220 65)', '#c9bdff', {1:'#fff',3:'#825cff',4:'#f8f7ff',5:'#ffd166',8:'#35e6c5'})}
      </g>
      <path transform="rotate(-23 220 220)" d="M-6 220a226 86 0 0 0 452 0" stroke="#f8f7ff" stroke-width="2" fill="none"/>
      <circle cx="43" cy="335" r="7" fill="#ffd166"/>${stars}
    </svg>` });
}

function dial(m) {
  const ticks = Array.from({ length: 60 }, (_, i) =>
    `<path transform="rotate(${i * 6} 200 200)" stroke="${i % 5 ? '#7c68bf' : 'currentColor'}" stroke-width="${i % 5 ? 2 : 5}" d="M200 24V${i % 5 ? 38 : 55}"/>`).join('');
  return div('dial', el('div', { 'aria-hidden': true, html:
    `<svg viewBox="0 0 400 400">${ticks}
      <circle cx="200" cy="200" r="133" stroke="#9183ce" opacity=".3" stroke-dasharray="3 6"/>
      <circle cx="200" cy="24" r="8" fill="#35e6c5"/>
    </svg>` }), div('clock', large(duration(m.activeMs)), kicker('Solving time')));
}

function months(m) {
  const values = m.attemptsByMonth;
  const maximum = Math.max(...values, 1);
  const names = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const summary = i => names[i] + ' · ' + count(values[i], 'attempt');
  const peak = values.indexOf(maximum);
  const detail = kicker('Peak: ' + summary(peak));
  const chart = div('months', detail, div('columns', values.map((n,i) =>
    el('div', { class:'tdw-month', 'data-peak': n === maximum,
      onpointerenter: () => { detail.textContent = summary(i); } },
      el('span', { class:'tdw-bar', style:{ height: n ? Math.max(3, n / maximum * 100) + '%' : '0' }}),
      el('span', { class:'tdw-letter', 'aria-hidden':true }, names[i][0]),
      el('span', { class:'tdw-sr' }, names[i] + ': ' + count(n,'attempt'))
    ))));
  chart.addEventListener('pointerleave', e => {
    if (e.pointerType === 'mouse') detail.textContent = 'Peak: ' + summary(peak);
  });
  return chart;
}

function records(m) {
  const select = el('select', { class:'tdw-event', 'aria-label':'Choose event' },
    m.events.map(e => el('option', { value:e.event }, label(e.event))));
  select.value = m.favoriteEvent;
  const stats = div('results');
  stats.setAttribute('aria-live', 'polite');
  function showEvent() {
    const e = m.events[select.selectedIndex] || m.events[0];
    const single = e.bestSingle;
    const score = result => fmtResult(result.value, result.unit === 'moves') +
      (result.unit === 'moves' ? ' moves' : '');
    const average = (n, result) => div('average', kicker('Best Ao' + n),
      el('b', {}, result ? score(result) : '–'));
    const sub = e.event === m.favoriteEvent ? 'Most played' : label(e.event);
    stats.replaceChildren(kicker(sub + ' · ' + count(e.attemptCount,'attempt')),
      ...(single ? [large(score(single)), text('Best single of ' + m.year),
        ...(e.bestAo5 || e.bestAo12 ? [div('averages', average(5,e.bestAo5), average(12,e.bestAo12))] : [])]
        : [text('No comparable single for this event yet.')]));
  }
  select.addEventListener('change', showEvent);
  showEvent();
  return [div('story', kicker('Event highlights'), title('Your best', el('br'), accent('by event.')),
    m.events.length > 1 ? select : kicker(label(m.events[0].event))), stats];
}

function comparison(p) {
  const speed = Math.abs(p.percentFaster);
  const delta = speed && speed < .1 ? '<0.1' : Number(speed.toFixed(1)).toString();
  const headline = p.direction === 'same' ? 'Neck and neck.' :
    delta + '% ' + (p.direction === 'faster' ? 'faster.' : 'slower.');
  // Use one scale and one unit even when only one median exceeds a minute.
  const longest = Math.max(p.earlyMedianMs, p.lateMedianMs);
  const sample = (name, ms) => {
    const value = large((Math.floor(ms / 10) / 100).toFixed(2));
    value.append(el('span', { class:'tdw-seconds' }, 's'));
    return div('window', kicker(name + ' ' + p.sampleSize), value,
      div('scale', el('span', { style:{width:ms / longest * 100 + '%'} })));
  };
  return [div('story', kicker(label(p.event) + ' · ' + (MODES[p.mode]?.name || 'Timed solves')),
    title('You vs. you.'), div('change', headline),
    text('Your median solve time in seconds. Shorter bars mean quicker solves.')),
    div('versus', sample('First', p.earlyMedianMs), sample('Latest', p.lateMedianMs))];
}

function chapters(m, scope, card) {
  const source = scope === 'demo' ? 'Sample data' : scope === 'guest' ? 'This browser' : 'Browser + synced history';
  if (!m.attemptCount) {
    const hint = scope === 'guest' ? 'When signed out, only solves saved in this browser are available.' :
      'Solves on other devices appear here after syncing.';
    return [{ id:'empty', show:() => [div('story', kicker(source),
      title('Your first turn ', accent('awaits.')), text('No ' + m.year + ' attempts found here. ' + hint)), cube()] }];
  }
  const results = m.finishedCount ? count(m.finishedCount, 'solve') : count(m.attemptCount, 'attempt');
  return [
    { id:'cover', show:() => [div('story', kicker(source + (m.isPartialYear ? ' · Year to date' : '')),
      title('Your ', accent(String(m.year)), el('br'), 'in cubing.'),
      text(results + ' across ' + count(m.events.length, 'event') + '.'),
      kicker(day(m.firstDay) + (m.lastDay !== m.firstDay ? ' → ' + day(m.lastDay) : ''))), cube()] },
    m.activeMs > 0 && { id:'time', show:() => [div('story', kicker('Recorded solving time'),
      title('On the ', accent('timer.')), text(count(m.attemptCount, 'attempt') + ' · ' + number(m.finishedCount) +
        ' finished' + (m.dnfCount ? ' · ' + number(m.dnfCount) + ' DNF' : '') +
        (m.unscoredCount ? ' · ' + number(m.unscoredCount) + ' unscored' : '')),
      text('Recorded times only, without penalties or breaks.'),
      m.inspectionMs > 0 && text('Plus ' + duration(m.inspectionMs) + ' in inspection.')), dial(m)] },
    { id:'rhythm', show:() => [div('story', kicker('Your rhythm'),
      title(accent(number(m.activeDays)), ' active ', m.activeDays === 1 ? 'day.' : 'days.'),
      text('Longest streak: ' + count(m.longestStreak, 'day') + '.'),
      text('Busiest day: ' + count(m.busiestDay.count, 'attempt') + ' on ' + day(m.busiestDay.day) + '.')), months(m)] },
    { id:'records', show:() => records(m) },
    m.improvement && { id:'progress', show:() => comparison(m.improvement) },
    { id:'card', show:card }
  ].filter(Boolean);
}

export function openWrapped({ metrics, scope, onClose, createCard, onShare, onDownload }) {
  const dialog = el('dialog', { class:'tdw-dialog', 'aria-label':'Tagda Timer Wrapped' });
  const body = div('content');
  const track = div('track');
  const position = div('position');
  const previous = button('prev', 'Previous chapter', () => go(index - 1), icon('back'));
  const next = button('next', 'Next chapter', () => {
    if (slides.length === 1) close();
    else go((index + 1) % slides.length);
  });
  const exit = button('close', 'Close recap', close, icon('close'));
  const badge = div('badge');
  const brand = div('brand', el('img', { src:new URL('../assets/logo-96.png', import.meta.url), width:32, height:32, alt:'' }),
    el('span', {}, 'Tagda Timer'), badge);
  const status = el('span', { class:'tdw-sr', role:'status', 'aria-atomic':true });
  dialog.append(div('head', brand, exit), track, body, div('nav', position, previous, next), status);
  const slidesFor = () => chapters(metrics, scope, card);
  let slides = slidesFor(), index = -1, closed = false, releaseCard = null;

  function card() {
    // Render the poster once, in memory, before the user's gesture. Never
    // reuse it when the year, account or available history changes.
    const snapshot = metrics;
    const options = { demo:scope === 'demo' };
    const info = el('p', { class:'tdw-info', role:'status' }, 'Preparing your card…');
    const poster = el('img', { class:'tdw-poster', alt:describeWrappedCard(snapshot, options), hidden:true });
    const share = button('share','Share card', () => exportCard(onShare), icon('share'), 'Share');
    const save = button('save','Save PNG', () => exportCard(onDownload), icon('save'), 'Save PNG');
    const retry = button('retry','Retry', prepare, 'Retry');
    share.hidden = !navigator.share || !onShare;
    let blob, url, disposed = false;
    releaseCard = () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
    async function prepare() {
      retry.hidden = true;
      save.disabled = share.disabled = true;
      try {
        blob = await createCard(snapshot, options);
        if (disposed) return;
        url = URL.createObjectURL(blob);
        poster.src = url;
        poster.hidden = false;
        info.textContent = '';
        save.disabled = share.disabled = false;
      } catch {
        info.textContent = 'Couldn’t prepare the image. Try again.';
        retry.hidden = false;
      }
    }
    async function exportCard(action) {
      if (!blob || disposed) return;
      save.disabled = share.disabled = true;
      try {
        const result = await action(snapshot, { blob });
        info.textContent = result === 'downloaded' ? 'Download started.' : result === 'shared' ? 'Shared.' : '';
      } catch {
        info.textContent = 'Couldn’t export the card. Try again.';
      } finally {
        save.disabled = share.disabled = false;
      }
    }
    prepare();
    return [div('story', kicker('Tagda Wrapped · ' + snapshot.year), title('Your ', accent('card.')),
      text('Private until you share it. No name or account details.'),
      div('actions', share, save, retry), info), div('preview', poster)];
  }

  function go(i) {
    if (closed || !slides[i]) return;
    releaseCard?.();
    releaseCard = null;
    const { id, show } = slides[i];
    const last = i === slides.length - 1;
    const moved = index !== -1;
    const autoFocus = body.contains(document.activeElement) || (i === 0 && document.activeElement === previous);
    dialog.dataset.chapter = id;
    const scene = div('scene', ...show());
    scene.dataset.slide = id;
    scene.dataset.direction = i < index ? 'back' : 'forward';
    body.replaceChildren(scene);
    body.scrollTop = 0;
    index = i;
    track.replaceChildren(...slides.map((_, j) => el('span', { class:j <= i ? 'tdw-filled' : '' })));
    badge.textContent = scope === 'demo' ? 'Demo' : 'Wrapped';
    position.textContent = [i+1,slides.length].map(n => String(n).padStart(2,'0')).join(' / ');
    position.hidden = track.hidden = slides.length === 1;
    previous.hidden = !i;
    const action = id === 'empty' ? 'Done' : !i ? 'Start recap' : last ? 'Replay' : 'Next';
    next.setAttribute('aria-label', action);
    next.replaceChildren(action, icon(id === 'empty' ? 'back' : last ? 'replay' : 'next'));
    if (moved) status.textContent = 'Chapter ' + (i+1) + ' of ' + slides.length + '. ' + scene.querySelector('h2').innerText;
    if (autoFocus) next.focus({ preventScroll:true });
  }
  function close() {
    if (closed) return;
    closed = true;
    releaseCard?.();
    if (dialog.open) dialog.close();
    dialog.remove();
    onClose?.();
  }
  dialog.addEventListener('close', close);
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('keyup', e => e.stopPropagation());
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('select')) return;
    const keys = { ArrowLeft:index - 1, ArrowRight:index + 1, Home:0, End:slides.length - 1 };
    if (Object.hasOwn(keys,e.key)) {
      e.preventDefault();
      if (keys[e.key] !== index) go(keys[e.key]);
    }
  });
  let start;
  body.addEventListener('touchstart', e => {
    start = e.touches.length === 1 && !e.target.closest('button,select') ? e.touches[0] : null;
  }, { passive:true });
  body.addEventListener('touchend', e => {
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.clientX;
    const dy = e.changedTouches[0].clientY - start.clientY;
    start = null;
    if (Math.abs(dx) > Math.max(55,2 * Math.abs(dy))) go(index + (dx < 0 ? 1 : -1));
  }, { passive:true });
  go(0);
  next.autofocus = true;
  document.body.append(dialog);
  dialog.showModal();
  return { close, update(nextData) {
    if (closed) return;
    metrics = nextData.metrics;
    scope = nextData.scope ?? scope;
    const id = slides[index].id;
    slides = slidesFor();
    go(Math.max(0, slides.findIndex(s => s.id === id)));
  } };
}
