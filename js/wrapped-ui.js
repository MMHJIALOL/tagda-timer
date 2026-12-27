/* Tagda Wrapped. The player consumes a snapshot only: no storage, sync or timers.
   Chapters are manual so the cuber can read, switch events and inspect the
   exact poster before choosing to export it. Each one is a face of a solved
   cube, and moving on turns the cube to the next face (wrapped-cube.js). */
import { el, fmt } from './util.js';
import { eventName, describeWrappedCard } from './wrapped-share.js';
import { FACES, blend, createCube, confetti } from './wrapped-cube.js';
import { createMusic } from './wrapped-music.js';

// Consecutive chapters sit on neighbouring faces, so each step is one turn. That
// still holds when a year has no timed solves or too few to compare.
const FACE_OF = { empty:'white', cover:'white', time:'green', calendar:'red', events:'blue', progress:'orange', card:'yellow' };
const MONTHS = 'January February March April May June July August September October November December'.split(' ');

const number = n => n.toLocaleString('en-US');
const plural = (n, word) => word + (n === 1 ? '' : word.endsWith('sh') ? 'es' : 's');
const count = (n, word) => number(n) + ' ' + plural(n, word);
const pad = n => String(n).padStart(2, '0');
const day = (iso, month = 'short') => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', {
  month, day: 'numeric', timeZone: 'UTC'
});
const div = (name, ...kids) => el('div', { class: 'tdw-' + name }, ...kids);
const text = (...kids) => el('p', { class: 'tdw-copy' }, ...kids);
const kicker = s => el('p', { class: 'tdw-kicker' }, s);
const title = (...kids) => el('h2', { class: 'tdw-title' }, ...kids);
const hot = s => el('em', {}, s);
const stats = (...items) => div('stats', items.map(([value, name]) =>
  div('stat', el('strong', {}, value), ' ', el('span', {}, name))));
const row = (name, value) => div('row', el('span', {}, name), el('strong', {}, value));
const bar = share => div('bar', el('span', { style:{ width:100 * share + '%' } }));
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

function cube() {
  return div('art', el('img', { src:new URL('../assets/logo-512.png', import.meta.url).href, alt:'', width:512, height:512 }));
}

const clock = ms => [ms / 3600000, ms / 60000 % 60, ms / 1000 % 60].map(n => pad(Math.floor(n))).join(':');

// The two largest units: ['84 hours', '49 minutes'].
function inWords(ms) {
  const seconds = Math.floor(ms / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  if (hours) return [count(hours, 'hour'), minutes % 60 && count(minutes % 60, 'minute')].filter(Boolean);
  if (minutes) return [count(minutes, 'minute'), seconds % 60 && count(seconds % 60, 'second')].filter(Boolean);
  return [seconds ? count(seconds, 'second') : 'Under a second'];
}

function time(m) {
  const [most, rest] = inWords(m.activeMs);
  const perDay = m.activeMs / m.activeDays;
  const halves = Math.floor(m.activeMs / 43200000), whole = Math.floor(halves / 2);
  const scale = whole ? 'That’s more than ' + (halves % 2 ? whole + ' and a half days' : whole === 1 ? 'a full day' : whole + ' days') + ' of recorded solving time.'
    : m.activeDays > 1 ? 'That’s about ' + inWords(perDay < 60000 ? perDay : Math.round(perDay / 60000) * 60000).join(' and ') + ' on each day you practised.' : '';
  return [div('story', kicker('Time on the timer'), title(hot(most), ' ', el('br'), rest ? 'and ' + rest : 'on the clock'),
    text(scale, m.inspectionMs >= 1000 && ' Inspection adds another ' + inWords(m.inspectionMs).join(' and ') + '.')),
  div('panel', el('span', {}, 'Solving time'), div('timer', clock(m.activeMs)),
    m.inspectionMs >= 1000 && [bar(m.activeMs / (m.activeMs + m.inspectionMs)),
      row('Recorded inspection', clock(m.inspectionMs)), row('Combined time', clock(m.activeMs + m.inspectionMs))])];
}

function calendar(m) {
  const busiest = m.busiestDay.count, top = m.attemptsByMonth.indexOf(Math.max(...m.attemptsByMonth));
  let k = 0;
  const months = MONTHS.map((name, i) => {
    const offset = (new Date(Date.UTC(m.year, i, 1)).getUTCDay() + 6) % 7; // weeks start on Monday
    const cells = Array.from({ length:new Date(Date.UTC(m.year, i + 1, 0)).getUTCDate() }, (_, j) => {
      const n = m.days[m.year + '-' + pad(i + 1) + '-' + pad(j + 1)] || 0;
      return el('i', { title:j + 1 + ' ' + name + ' · ' + count(n, 'attempt'), style:'--k:' + k++ + (j ? '' : ';grid-column:' + (offset + 1)) +
        ';background:' + (n ? blend('#1c1c1f', FACES.red.glow, .24 + .76 * Math.sqrt(n / busiest)) : '#2a2a2e') });
    });
    return div('month', el('small', {}, name.slice(0, 3) + ' · ' + number(m.attemptsByMonth[i])), div('days', cells));
  });
  const chart = div('panel', div('year', months));
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', 'Attempts each month. ' + MONTHS.map((name, i) => name + ': ' + number(m.attemptsByMonth[i])).join(', '));
  return [div('story', kicker('Practice calendar'), m.longestStreak > 1
    ? title(hot(count(m.longestStreak, 'day')), ' ', el('br'), 'in a row')
    : title(hot(count(m.activeDays, 'day')), ' ', el('br'), 'at the timer'),
  text('Your busiest day was ' + day(m.busiestDay.day, 'long') + ' with ' + count(busiest, 'attempt') + '. ' +
    MONTHS[top] + ' was your busiest month.'),
  stats([number(m.activeDays), plural(m.activeDays, 'Active day')],
    [number(m.attemptsByMonth[top]), MONTHS[top] + ' ' + plural(m.attemptsByMonth[top], 'attempt')])), chart];
}

function events(m) {
  const [first, ...others] = m.events, name = eventName(first.event), rest = m.attemptCount - first.attemptCount;
  // Rounded down, so a year with other events in it never claims 100%.
  const share = Math.floor(1000 * first.attemptCount / m.attemptCount) / 10;
  const named = others.slice(0, others.length > 3 ? 2 : 3).map(e => eventName(e.event));
  if (others.length > named.length) named.push(others.length - named.length + ' more events');
  const list = named.length > 1 ? named.slice(0, -1).join(', ') + ' and ' + named.at(-1) : named[0];
  const shown = m.events.slice(0, m.events.length > 5 ? 4 : 5);
  const lines = shown.map(e => [eventName(e.event), e.attemptCount]);
  if (m.events.length > shown.length) lines.push(['Other events', m.events.slice(shown.length).reduce((n, e) => n + e.attemptCount, 0)]);
  return [div('story', kicker('Your events'), others.length
    ? title(hot(share + '%'), ' of your attempts were ' + name) : title(hot('Every'), ' attempt was ' + name),
  others.length > 0 && text('You also picked up ' + list + '. ' + (others.length > 1
    ? 'Together they accounted for ' : 'That accounted for ') + count(rest, 'attempt') + '.'),
  stats([number(m.attemptCount), plural(m.attemptCount, 'Attempt')], [number(m.finishedCount), plural(m.finishedCount, 'Finish')],
    [number(m.dnfCount), plural(m.dnfCount, 'DNF')])),
  div('panel', lines.flatMap(([label, n]) => [row(label, number(n)), bar(n / m.attemptCount)]), el('small', {}, 'Share of all attempts'))];
}

const seconds = ms => fmt(ms) + (ms < 60000 ? 's' : '');

function lineChart(points) {
  const values = points.map(p => p.medianMs), low = Math.min(...values), high = Math.max(...values);
  const range = high - low || 1000, step = [100, 200, 500, 1000, 2000, 5000, 10000, 30000, 60000, 300000].find(s => range / s <= 4) || 600000;
  // Quicker months sit higher, so improving reads as a climb.
  const y = ms => Math.round(38 + (ms - low) / range * 176);
  const x = month => 24 + (month - points[0].month) * 380 / (points.at(-1).month - points[0].month);
  let grid = '';
  for (let ms = Math.ceil(low / step) * step; ms <= high; ms += step) grid += `<path stroke="#3c3c42" d="M16 ${y(ms)}h396"/>`;
  const spots = points.map((p, i) => {
    const at = x(p.month).toFixed(1), value = p.medianMs < 60000 ? fmt(p.medianMs) : clock(p.medianMs).replace(/^00:0?/, '');
    return `<g class="tdw-spot" style="--k:${i}"><circle cx="${at}" cy="${y(p.medianMs)}" r="5" fill="#fff"/>` +
      `<text x="${at}" y="${y(p.medianMs) - 13}" fill="#fff">${value}</text><text x="${at}" y="255" fill="#b9b7b2">${MONTHS[p.month].slice(0, 3)}</text></g>`;
  }).join('');
  return el('div', { class:'tdw-chart', role:'img', 'aria-label':'Monthly median. ' +
    points.map(p => MONTHS[p.month] + ': ' + seconds(p.medianMs)).join(', '), html:
    `<svg viewBox="0 0 428 264" font-size="12" text-anchor="middle">${grid}<polyline pathLength="1" fill="none" stroke="var(--tdw-pop)" stroke-width="4" stroke-linejoin="round" points="${points.map(p => x(p.month).toFixed(1) + ',' + y(p.medianMs)).join(' ')}"/>${spots}</svg>` });
}

function progress({ event, points }) {
  const first = points[0], last = points.at(-1), best = points.reduce((a, b) => b.medianMs < a.medianMs ? b : a);
  const gap = Math.floor(Math.abs(first.medianMs - last.medianMs) / 10) * 10;
  return [div('story', kicker(eventName(event) + ' · Monthly median'), gap
    ? title(hot(gap < 60000 ? (gap / 1000).toFixed(2) + ' seconds' : inWords(gap).join(' ')), ' ', el('br'), last.medianMs < first.medianMs ? 'faster' : 'slower')
    : title(hot('Steady'), ' ', el('br'), 'all year'),
  text('Your quickest month was ' + MONTHS[best.month] + ', with a median of ' + seconds(best.medianMs) + '.'),
  stats([seconds(first.medianMs), MONTHS[first.month]], [seconds(last.medianMs), MONTHS[last.month]])),
  div('panel', row('Median finish', 'Up is faster'), lineChart(points),
    el('small', {}, 'Full solves only, +2 included. DNFs and drills are left out.'))];
}

const improved = p => !!p && p.points.at(-1).medianMs < p.points[0].medianMs;

function chapters(m, scope, name, card) {
  if (!m.attemptCount) {
    const hint = scope === 'guest' ? 'When signed out, only solves saved in this browser are available.' :
      'Solves on other devices appear here after syncing.';
    return [{ id:'empty', show:() => [div('story', kicker(scope === 'guest' ? 'This browser' : 'Your account'),
      title('Your first ', el('br'), hot('turn awaits')), text('No ' + m.year + ' attempts found here. ' + hint)), cube()] }];
  }
  const source = scope === 'demo' ? ' · Sample data' : scope === 'guest' ? ' · This browser' : '';
  return [
    { id:'cover', show:() => [div('story',
      kicker(day(m.firstDay) + (m.lastDay !== m.firstDay ? ' – ' + day(m.lastDay) : '') + ' ' + m.year + source),
      title(name ? name + ', your year ' : 'Your year ', el('br'), hot('in solves')),
      stats(m.finishedCount ? [number(m.finishedCount), plural(m.finishedCount, 'Finish')] : [number(m.attemptCount), plural(m.attemptCount, 'Attempt')],
        [number(m.activeDays), plural(m.activeDays, 'Active day')], [number(m.events.length), plural(m.events.length, 'Event')])), cube()] },
    m.activeMs > 0 && { id:'time', show:() => time(m) },
    { id:'calendar', show:() => calendar(m) },
    { id:'events', show:() => events(m) },
    m.progress && { id:'progress', show:() => progress(m.progress) },
    { id:'card', show:card }
  ].filter(Boolean);
}

/* Tick the figures up from zero. Each keeps its final width so nothing reflows. */
function countUp(scene, done) {
  const items = [];
  for (const node of scene.querySelectorAll('.tdw-stat strong, .tdw-timer, .tdw-title em, .tdw-row strong')) {
    const first = node.firstChild, raw = first?.nodeType === 3 && /^\d[\d,.:]*/.exec(first.data)?.[0];
    if (!raw) continue;
    const isClock = /^\d+:\d\d:\d\d$/.test(raw);
    if (raw.includes(':') && !isClock) continue;
    const places = (raw.split('.')[1] || '').length;
    const end = isClock ? raw.split(':').reduce((sum, n) => sum * 60 + Number(n), 0) * 1000 : Number(raw.replaceAll(',', ''));
    const box = el('span', { class:'tdw-count' }, raw);
    first.data = first.data.slice(raw.length);
    node.prepend(box);
    box.style.width = box.offsetWidth + 1 + 'px';
    items.push(x => { box.textContent = x === 1 ? raw : isClock ? clock(end * x) : (end * x).toLocaleString('en-US',
      { minimumFractionDigits:places, maximumFractionDigits:places }); });
  }
  const start = performance.now() + 120;
  let frame;
  const step = now => {
    const t = Math.min(1, Math.max(0, (now - start) / 1200)), x = 1 - (1 - t) ** 4;
    items.forEach(set => set(x));
    if (t < 1) frame = requestAnimationFrame(step);
    else done();
  };
  step(performance.now());
  return () => cancelAnimationFrame(frame);
}

export function openWrapped({ metrics, scope, name = '', onClose, createCard, onShare, onDownload }) {
  const dialog = el('dialog', { class:'tdw-dialog', 'aria-label':'Tagda Timer Wrapped' });
  const body = div('content');
  const track = div('track');
  const position = div('position');
  const previous = button('prev', 'Previous chapter', () => go(target - 1), icon('back'));
  const next = button('next', 'Next chapter', () => {
    if (slides.length === 1) close();
    else go((target + 1) % slides.length);
  });
  const exit = button('close', 'Close recap', close, icon('close'));
  const badge = div('badge');
  const brand = div('brand', el('span', { 'aria-hidden':true, html:
    '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m12 2 8.7 5v10l-8.7 5-8.7-5V7zM3.3 7 12 12l8.7-5M12 12v10"/></svg>' }),
    el('span', {}, 'Tagda Timer'));
  const music = createMusic();
  const stage = el('canvas', { class:'tdw-stage', 'aria-hidden':true, hidden:true });
  const party = el('canvas', { class:'tdw-party', 'aria-hidden':true });
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const turner = createCube(stage);
  const status = el('span', { class:'tdw-sr', role:'status', 'aria-atomic':true });
  dialog.append(div('head', brand, div('head-end', badge, exit)), body, music.root,
    div('nav', div('chapter-meter', position, track), previous, next), stage, party, status);
  const slidesFor = () => chapters(metrics, scope, name, card);
  let slides = slidesFor(), index = -1, target = 0, flying = false, closed = false, releaseCard = null;
  let stopCount = null, stopParty = null;

  function card() {
    // Render the poster once, in memory, before the user's gesture. Never
    // reuse it when the year, account or available history changes.
    const snapshot = metrics;
    const options = { demo:scope === 'demo', name };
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
    return [div('story', kicker((name ? name + ' · ' : '') + 'Wrapped ' + snapshot.year), title('Your year ', el('br'), hot('in one card')),
      text('Private until you share it. It includes ' + (name ? 'your name and ' : '') + 'the stats shown here.'),
      div('actions', share, save, retry), info), div('preview', poster)];
  }

  // The target moves at once. Pressing again mid-turn speeds the cube up, then
  // it goes straight on to the latest chapter asked for.
  function go(i) {
    if (closed || !slides[i]) return;
    target = i;
    music.nudge();
    if (flying) return;
    if (calm.matches) paint(i);
    else turn(i);
  }

  function turn(i, opening = false) {
    flying = true;
    dialog.classList.add('tdw-flying', 'tdw-moving');
    stage.hidden = false;
    let scene;
    // Scale about the middle of the screen, where the centre sticker is.
    const pin = () => {
      scene = body.firstChild;
      scene.style.transform = '';
      const box = scene.getBoundingClientRect();
      scene.style.transformOrigin = innerWidth / 2 - box.left + 'px ' + (innerHeight / 2 - box.top) + 'px';
    };
    pin();
    turner.fly({
      face:FACE_OF[slides[i].id], opening, hurry:() => target !== i,
      scale(k) {
        scene.style.transform = 'scale(' + k + ')';
        scene.style.opacity = Math.min(1, Math.max(0, (k - .1) / .3));
      },
      onLand() {
        if (!opening) paint(i);
        reveal();
        pin();
      },
      onEnd() {
        settle();
        if (target !== i) go(target);
        else if (slides[i].id === 'card' || (slides[i].id === 'progress' && improved(metrics.progress))) {
          stopParty = confetti(party);
        }
      },
    });
  }

  function settle() {
    turner.stop();
    flying = false;
    stage.hidden = true;
    dialog.classList.remove('tdw-flying');
    if (!stopCount) dialog.classList.remove('tdw-moving');
    const scene = body.firstChild;
    if (scene) scene.style.transform = scene.style.transformOrigin = scene.style.opacity = '';
  }

  function reveal() {
    body.firstChild.classList.add('tdw-live');
    stopCount = countUp(body.firstChild, () => {
      stopCount = null;
      if (!flying) dialog.classList.remove('tdw-moving');
    });
  }

  function paint(i) {
    stopCount?.();
    stopParty?.();
    stopCount = stopParty = null;
    releaseCard?.();
    releaseCard = null;
    const { id, show } = slides[i];
    const last = i === slides.length - 1;
    const moved = index !== -1;
    const autoFocus = body.contains(document.activeElement) || (i === 0 && document.activeElement === previous);
    dialog.dataset.chapter = id;
    const { page, ink, pop, glow } = FACES[FACE_OF[id]];
    for (const [name, value] of Object.entries({ paper:page, ink, pop, glow,
      muted:blend(ink, page, .12), line:blend(ink, page, .68) })) dialog.style.setProperty('--tdw-' + name, value);
    const scene = div('scene', ...show());
    scene.dataset.slide = id;
    scene.dataset.direction = i < index ? 'back' : 'forward';
    body.replaceChildren(scene);
    body.scrollTop = dialog.scrollTop = 0;
    index = i;
    track.replaceChildren(...slides.map((s, j) => el('span', { class:j <= i ? 'tdw-filled' : '',
      style:{ background:j <= i ? FACES[FACE_OF[s.id]].page : '' } })));
    badge.textContent = 'Wrapped ' + metrics.year + (scope === 'demo' ? ' / Demo' : '');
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
    turner.stop();
    stopCount?.();
    stopParty?.();
    music.close();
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
    // WebKit doesn't consistently dispatch dialog cancel for Escape.
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    const keys = { ArrowLeft:target - 1, ArrowRight:target + 1, Home:0, End:slides.length - 1 };
    if (Object.hasOwn(keys,e.key)) {
      e.preventDefault();
      if (keys[e.key] !== target) go(keys[e.key]);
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
    if (Math.abs(dx) > Math.max(55,2 * Math.abs(dy))) go(target + (dx < 0 ? 1 : -1));
  }, { passive:true });
  paint(0);
  next.autofocus = true;
  document.body.append(dialog);
  dialog.showModal();
  music.start();
  if (!calm.matches) turn(0, true);
  return { close, update(nextData) {
    if (closed) return;
    metrics = nextData.metrics;
    scope = nextData.scope ?? scope;
    name = nextData.name ?? name;
    // Refresh in place: a sync is not a reason to turn the cube.
    const id = slides[target].id;
    slides = slidesFor();
    if (flying) settle();
    target = Math.max(0, slides.findIndex(s => s.id === id));
    paint(target);
    dialog.classList.remove('tdw-moving');
  } };
}
