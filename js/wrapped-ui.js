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
const spreadTitle = (line, ink) => title(line + ' ', el('br'), el('em', {}, ink));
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

// Art is a fixed illustrative net, never generated from a user's scramble.
function cube() {
  const faces = [['U',1,0], ['L',0,1], ['F',1,1], ['R',2,1], ['B',3,1], ['D',1,2]];
  const colors = ['#faf2df','#eb8549','#243d32','#bd3e2a','#23446a','#f2c563'];
  // Legal 3x3 example; opposite centers stay U/D, L/R and F/B.
  const stickers = [[2,1,1,0,0,0,2,4,0], [1,2,5,2,1,5,5,3,4], [3,1,2,1,2,3,0,0,2],
    [3,4,4,5,3,3,5,2,0], [5,2,0,4,4,5,4,5,4], [1,1,1,0,5,3,3,4,3]];
  const net = faces.map(([face,c,r],i) => {
    const x = 48 + c * 111, y = 45 + r * 109;
    const cells = stickers[i].map((col,j) =>
      '<rect x="' + (5 + j % 3 * 31) + '" y="' + (5 + Math.floor(j / 3) * 31) +
      '" width="28" height="28" fill="' + colors[col] + '"/>').join('');
    return '<g transform="translate(' + x + ' ' + y + ')"><rect width="100" height="100" fill="#161510"/>' +
      cells + '<circle cx="50" cy="50" r="9" fill="#faf2df" stroke="#161510"/>' +
      '<text x="50" y="55" fill="#161510" text-anchor="middle" font-size="13">' + face + '</text></g>';
  }).join('');
  const schematic = '<svg viewBox="0 0 529 395" aria-hidden="true">' +
    '<path d="M13 378H518M13 20H518M30 20V378M502 20V378" stroke="#422519" opacity=".6" stroke-dasharray="3 5"/>' +
    net + '<g fill="none" stroke="#24150e"><path d="M214 91h127l24 26h125"/>' +
    '<path d="M159 305h-27l-31 30H48"/><path d="m24 31h12m-6-6v12m466 330h12m-6-6v12"/></g>' +
    '<g fill="#24150e" font-size="14"><text x="375" y="107">U / UP</text><text x="48" y="355">D / DOWN</text></g></svg>';
  return div('art', panelHead('Fig. 01', '3×3 cube net'),
    el('div', { class:'tdw-net', 'aria-hidden':true, html:schematic }),
    panelFoot('Example scramble', 'Flat projection'));
}

function panelHead(left, right) {
  return div('panel-head', el('span', {}, left), el('span', {}, right));
}

function panelFoot(left, right) {
  return div('panel-foot', el('span', {}, left), el('span', {}, right));
}

function dial(m) {
  return div('dial', panelHead('Timing sheet', 'Measured'),
    div('clock', kicker('Recorded solving time'), large(duration(m.activeMs)),
      el('div', { class:'tdw-ruler', 'aria-hidden':true })),
    panelFoot('TAGDA / ' + m.year, 'Timer history'));
}

function months(m) {
  const values = m.attemptsByMonth;
  const maximum = Math.max(...values, 1);
  const names = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const summary = i => names[i] + ' · ' + count(values[i], 'attempt');
  const peak = values.indexOf(maximum);
  const detail = kicker('Peak: ' + summary(peak));
  const chart = div('months', panelHead('Monthly log', 'Jan–Dec'), div('columns', values.map((n,i) =>
    el('div', { class:'tdw-month', 'data-peak': n === maximum,
      onpointerenter: () => { detail.textContent = summary(i); } },
      el('span', { class:'tdw-bar', style:{ height: n ? Math.max(3, n / maximum * 100) + '%' : '0' }}),
      el('span', { class:'tdw-letter', 'aria-hidden':true }, names[i]),
      el('span', { class:'tdw-sr' }, names[i] + ': ' + count(n,'attempt'))
    ))));
  chart.append(div('panel-foot', detail));
  chart.addEventListener('pointerleave', e => {
    if (e.pointerType === 'mouse') detail.textContent = 'Peak: ' + summary(peak);
  });
  return chart;
}

function records(m) {
  const select = el('select', { class:'tdw-event', 'aria-label':'Choose event' },
    m.events.map(e => el('option', { value:e.event }, label(e.event))));
  select.value = m.favoriteEvent;
  const sheet = div('record-sheet');
  const stats = div('results');
  sheet.append(panelHead('Best results', String(m.year)), stats);
  stats.setAttribute('aria-live', 'polite');
  function showEvent() {
    const e = m.events[select.selectedIndex] || m.events[0];
    const single = e.bestSingle;
    const score = result => fmtResult(result.value, result.unit === 'moves') +
      (result.unit === 'moves' ? ' moves' : result.value < 60000 ? 's' : '');
    const average = (n, result) => div('average', kicker('Best Ao' + n),
      el('b', {}, result ? score(result) : '–'));
    const sub = e.event === m.favoriteEvent ? ' · Most attempts' : '';
    const recordDate = single && Number.isFinite(single.createdAt) && new Date(single.createdAt).toLocaleDateString('en-GB', {
      month:'short', day:'numeric', timeZone:m.timeZone
    });
    stats.replaceChildren(kicker(label(e.event) + ' / ' + count(e.attemptCount,'attempt') + sub),
      ...(single ? [large(score(single)), text(m.year + ' best single' + (recordDate ? ' · ' + recordDate : '')),
        ...(e.bestAo5 || e.bestAo12 ? [div('averages', average(5,e.bestAo5), average(12,e.bestAo12))] : [])]
        : [text('No comparable single for this event yet.')]));
  }
  select.addEventListener('change', showEvent);
  showEvent();
  return [div('story', kicker('Event highlights'), spreadTitle('The times', 'worth keeping.'),
    m.events.length > 1 ? select : kicker(label(m.events[0].event))), sheet];
}

function comparison(p) {
  const speed = Math.abs(p.percentFaster);
  const delta = speed && speed < .1 ? '<0.1' : Number(speed.toFixed(1)).toString();
  const headline = p.direction === 'same' ? 'Neck and neck.' :
    delta + '% ' + (p.direction === 'faster' ? 'less time.' : 'more time.');
  // Use one scale and one unit even when only one median exceeds a minute.
  const longest = Math.max(p.earlyMedianMs, p.lateMedianMs);
  const sample = (name, ms) => {
    const value = large((Math.floor(ms / 10) / 100).toFixed(2));
    value.append(el('span', { class:'tdw-seconds' }, 's'));
    return div('window', kicker(name + ' ' + p.sampleSize), value,
      div('scale', el('span', { style:{width:ms / longest * 100 + '%'} })));
  };
  return [div('story', kicker(label(p.event) + ' · ' + (MODES[p.mode]?.name || 'Timed solves')),
    spreadTitle('You vs.', 'you.'), div('change', headline),
    text('Your median solve time in seconds. Shorter bars mean quicker solves.')),
    div('versus', panelHead('Median times', label(p.event)), div('split-body',
      sample('First', p.earlyMedianMs), sample('Latest', p.lateMedianMs)))];
}

function chapters(m, scope, card) {
  const source = scope === 'demo' ? 'Sample data' : scope === 'guest' ? 'This browser' : 'Available history';
  if (!m.attemptCount) {
    const hint = scope === 'guest' ? 'When signed out, only solves saved in this browser are available.' :
      'Solves on other devices appear here after syncing.';
    return [{ id:'empty', show:() => [div('story', kicker(source),
      spreadTitle('Your first', 'turn awaits.'), text('No ' + m.year + ' attempts found here. ' + hint)), cube()] }];
  }
  const tally = (n, singular, plural = singular + 's') =>
    div('tally-cell', el('strong', {}, number(n)), ' ', el('span', {}, n === 1 ? singular : plural));
  return [
    { id:'cover', show:() => [div('story', kicker(source + (m.isPartialYear ? ' · Year to date' : '')),
      spreadTitle('A year', 'in solves.'),
      div('tally',
        tally(m.finishedCount || m.attemptCount, m.finishedCount ? 'Solve' : 'Attempt'),
        tally(m.activeDays, 'Active day'),
        tally(m.events.length, 'Event')),
      el('p', { class:'tdw-date' }, day(m.firstDay) + (m.lastDay !== m.firstDay ? ' – ' + day(m.lastDay) : '') + ' ' + m.year)), cube()] },
    m.activeMs > 0 && { id:'time', show:() => [div('story', kicker('Total timer time'),
      spreadTitle('Time', 'on the clock.'), text(count(m.attemptCount, 'attempt') + ' · ' + number(m.finishedCount) +
        ' finished' + (m.dnfCount ? ' · ' + number(m.dnfCount) + ' DNF' : '') +
        (m.unscoredCount ? ' · ' + number(m.unscoredCount) + ' unscored' : '')),
      text('Timed attempts include DNFs, but not inspection, penalties or breaks.'),
      m.inspectionMs > 0 && text('Plus ' + duration(m.inspectionMs) + ' in inspection.')), dial(m)] },
    { id:'rhythm', show:() => [div('story', kicker('Your rhythm'),
      spreadTitle(number(m.activeDays) + (m.activeDays === 1 ? ' day' : ' days'), 'at the timer.'),
      text('Longest streak: ' + count(m.longestStreak, 'day') + '. Busiest day: ' + count(m.busiestDay.count, 'attempt') + ' on ' + day(m.busiestDay.day) + '.')), months(m)] },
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
  const brand = div('brand', el('span', { 'aria-hidden':true, html:
    '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m12 2 8.7 5v10l-8.7 5-8.7-5V7zM3.3 7 12 12l8.7-5M12 12v10"/></svg>' }),
    el('span', {}, 'Tagda Timer'));
  const status = el('span', { class:'tdw-sr', role:'status', 'aria-atomic':true });
  dialog.append(div('head', brand, div('head-end', badge, exit)), body,
    div('nav', div('chapter-meter', position, track), previous, next), status);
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
    return [div('story', kicker('Your timing slip'), spreadTitle('A year', 'to keep.'),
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
