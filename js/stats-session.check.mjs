import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import * as stats from './stats.js';
import * as charts from './charts.js';
import * as util from './util.js';
import { t } from './i18n.js';
import { filterByCube } from './gear.js';
import { statisticsAverages } from './average-settings.js';
import { averageHeading, editAverage, averageEditToggle, setAverageEditing } from './average-editor.js';
import { searchSolves } from './solve-search.js';
import { eventOf } from './events.js';

// Exercise the drawer with real statistics, DOM controls and SVG charts,
// without loading unrelated camera, audio and account integrations.
const source = readFileSync(new URL('./panels.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const buildSource = source.slice(source.indexOf('export function buildStats(app)'),
  source.indexOf('\n\n\n/*', source.indexOf('export function buildStats(app)'))).replace('export ', '');
const tick = () => new Promise(resolve => setImmediate(resolve));
const solve = (id, sessionId, createdAt, timeMs, extra = {}) =>
  ({ id, sessionId, createdAt, timeMs, penalty: 'none', scramble: 'R U', ...extra });

function mount({ includeVirtual = false } = {}) {
  const dom = new JSDOM('<div id="body"></div><div id="toasts"></div>');
  const errors = [];
  dom.window.addEventListener('error', event => errors.push(event.error));
  dom.window.Element.prototype.animate = () => ({ cancel() {} });
  globalThis.document = dom.window.document;
  const body = document.getElementById('body');
  const sessions = [{ id: 'a', name: 'Current' }, { id: 'b', name: 'Practice' }, { id: 'empty', name: 'Empty' }];
  const current = [solve('a1', 'a', 20, 10000), solve('a2', 'a', 40, 12000, { penalty: '+2', cubeId: 'cube' })];
  const other = [solve('b1', 'b', 10, 8000, { cubeId: 'cube' }), solve('b2', 'b', 30, 9000, { penalty: 'DNF' })];
  const all = [...current, ...other];
  if (includeVirtual) {
    sessions.push({ id: 'v', name: 'Virtual · 3×3', virtual: true });
    all.push(
      solve('legacy', 'v', 50, 30000),
      solve('tracked', 'v', 60, 20000, { virtualTurns: 60, penalty: '+2', inspectionMs: 16000 }),
      solve('mixed', 'b', 70, 10000, { virtualTurns: 40 }),
      solve('dnf', 'v', 80, 10000, { virtualTurns: 100, penalty: 'DNF' }),
    );
  }
  const rendered = {};
  let copied;
  let downloaded;
  const app = {
    session: sessions[0], sessions, solves: current, settings: {},
    allSolves: async () => all,
    copyToast: text => { copied = text; },
    setSetting: (key, value) => { app.settings[key] = value; },
  };
  const db = { bySession: async id => all.filter(s => s.sessionId === id), createdTimes: async () => [] };
  const bindings = {
    ...util, ...stats, ...charts, t, filterByCube, statisticsAverages, averageHeading, editAverage, averageEditToggle, setAverageEditing, Solves: db, searchSolves, wrappedFeatured: () => true, eventOf,
    download: (name, content, type) => { downloaded = { name, content, type }; },
    solveRow: (app, s, i, gi) => util.el('div', { class: 'sd-row', 'data-id': s.id, text: `${i} #${gi + 1}` }),
    group: (title, ...kids) => util.el('div', { class: 'group' }, util.el('h3', { text: title }), ...kids),
    Gear: { all: async () => [{ id: 'cube', name: 'Cube' }] },
    GearLog: { byGear: async () => [] }, gearLabel: g => g.name, markersFor: () => [], LOG_KINDS: {},
    renderTrend: (host, list, ...args) => {
      rendered.trend = list;
      return charts.renderTrend(host, list, ...args);
    },
    renderHistogram: (host, list) => {
      rendered.histogram = list;
      return charts.renderHistogram(host, list);
    },
  };
  const buildStats = new Function(...Object.keys(bindings), `${buildSource}; return buildStats;`)(...Object.values(bindings));
  const dispose = buildStats(app)(body);
  const pick = label => body.querySelector(`select[aria-label="${label}"]`);
  const change = (label, value) => {
    const select = pick(label);
    select.value = value;
    select.dispatchEvent(new dom.window.Event('change'));
  };
  const search = value => {
    const input = body.querySelector('input[aria-label="Search solves"]');
    input.value = value;
    input.dispatchEvent(new dom.window.Event('input'));
  };
  const found = () => [...body.querySelectorAll('#solve-search .sd-row')].map(r => r.dataset.id);
  return { app, all, db, body, rendered, dispose, pick, change, search, found, errors,
    copied: () => copied, downloaded: () => downloaded };
}

test('TXT download adds stored UTC timestamps to solve rows', async () => {
  const h = mount();
  await tick();
  const button = label => [...h.body.querySelectorAll('button')].find(b => b.textContent === label);
  button('Download selected stats (.txt)').click();
  button('Copy selected stats').click();
  const { name, content, type } = h.downloaded();
  assert.equal(name, 'Current-stats.txt');
  assert.equal(type, 'text/plain');
  assert.match(content, /^1\. 10\.00   R U   @ 1970-01-01T00:00:00\.020Z$/m);
  assert.match(content, /^2\. 14\.00\+   R U   @ 1970-01-01T00:00:00\.040Z$/m);
  assert.doesNotMatch(h.copied(), /   @ /);
  h.dispose();
});

test('dated TXT reports still include solves with missing or invalid timestamps', () => {
  const solves = [solve('missing', 'a', undefined, 10000), solve('invalid', 'a', 9e15, 12000)];
  const report = stats.sessionReport(solves, new Date(0), [], { includeSolveDates: true });
  assert.match(report, /^1\. 10\.00   R U\n2\. 12\.00   R U$/m);
});

test('defaults to current session; all sessions update stats, charts and exports chronologically', async () => {
  const h = mount();
  await tick();
  assert.equal(h.pick('Statistics session').value, 'a');
  assert.deepEqual(h.rendered.trend.map(s => s.id), ['a1', 'a2']);
  h.change('Statistics session', '');
  await tick();
  assert.deepEqual(h.rendered.trend.map(s => s.id), ['b1', 'a1', 'b2', 'a2']);
  assert.deepEqual(h.rendered.histogram, h.rendered.trend);
  assert.equal(h.body.querySelector('.group h3').textContent, 'All sessions');
  const cells = [...h.body.querySelectorAll('.group .bs')];
  assert.equal(cells[0].querySelector('.bs-v').textContent, '4');
  assert.equal(cells[0].querySelector('.bs-sub').textContent, '1 DNF · 1 +2');
  [...h.body.querySelectorAll('button')].find(b => b.textContent === 'Copy selected stats').click();
  assert.match(h.copied(), /solves\/total: 3\/4/);
  assert.equal(h.app.session.id, 'a');
  assert.deepEqual(h.app.solves.map(s => s.id), ['a1', 'a2']);

  h.change('Cube', 'cube');
  await tick();
  assert.deepEqual(h.rendered.trend.map(s => s.id), ['b1', 'a2']);
  h.change('Statistics session', 'b');
  await tick();
  assert.equal(h.pick('Cube').value, 'cube');
  assert.deepEqual(h.rendered.trend.map(s => s.id), ['b1']);
  assert.deepEqual(h.rendered.histogram.map(s => s.id), ['b1', 'b2']);
  h.change('Statistics session', 'empty');
  await tick();
  assert.equal(h.rendered.trend.length, 0);
  assert.equal(h.rendered.histogram.length, 0);
  assert.equal(h.body.querySelector('.group .bs-v').textContent, '0');
  h.dispose();
});

test('mixed all-session results keep move counts separate from milliseconds', async () => {
  const h = mount();
  h.all.push(solve('fmc', 'b', 50, 600000, { fmcMoves: 28 }));
  h.change('Statistics session', '');
  await tick();
  assert.equal(h.pick('Result type').parentElement.hidden, false);
  assert.equal(h.rendered.histogram.length, 4);
  h.change('Result type', 'moves');
  await tick();
  assert.deepEqual(h.rendered.histogram.map(s => s.id), ['fmc']);
  assert.equal(h.body.querySelectorAll('.group .bs-v')[1].textContent, '28');
  h.dispose();
});

test('virtual scopes separate legacy and tagged solves, and export only measured TPS', async () => {
  const h = mount({ includeVirtual: true });
  const stat = name => [...h.body.querySelectorAll('.group .bs')]
    .find(cell => cell.querySelector('.bs-k').textContent === name)?.querySelector('.bs-v').textContent;
  h.change('Statistics session', '*virtual');
  await tick();
  assert.deepEqual(h.rendered.trend.map(s => s.id), ['legacy', 'tracked', 'mixed', 'dnf']);
  assert.equal(stat('Average TPS'), '3.50');
  assert.equal(stat('Best TPS'), '4.00');
  [...h.body.querySelectorAll('button')].find(button => button.textContent === 'Copy selected stats').click();
  assert.match(h.copied(), /Virtual cube TPS\n    average: 3\.50\n    best: 4\.00\n    measured solves: 2/);
  assert.match(h.copied(), /60 turns, 3\.00 TPS/);
  h.change('Statistics session', 'v');
  await tick();
  assert.equal(stat('solves'), '3');
  assert.equal(stat('Average TPS'), '3.00');
  h.change('Statistics session', '');
  await tick();
  assert.deepEqual(h.rendered.trend.map(s => s.id), ['b1', 'a1', 'b2', 'a2']);
  assert.equal(stat('Average TPS'), undefined);
  h.dispose();
});

test('latest selection wins, loading errors retain data, and closed drawers ignore late loads', async () => {
  const h = mount();
  await tick();
  let resolveAll;
  h.app.allSolves = () => new Promise(resolve => { resolveAll = resolve; });
  h.change('Statistics session', '');
  const resolveOld = resolveAll;
  h.change('Statistics session', 'b');
  await tick();
  resolveOld(h.all);
  await tick();
  assert.equal(h.body.querySelector('.group h3').textContent, 'Practice');
  h.db.bySession = async () => { throw new Error('Test read failure'); };
  const warn = console.warn;
  console.warn = () => {};
  try {
    h.change('Statistics session', 'empty');
    await tick();
  } finally { console.warn = warn; }
  assert.equal(h.pick('Statistics session').value, 'b');
  assert.match(h.body.querySelector('[role="status"]').textContent, /Could not load/);
  h.change('Statistics session', '');
  const before = h.body.innerHTML;
  h.dispose();
  resolveAll(h.all);
  await tick();
  assert.equal(h.body.innerHTML, before);
});

test('search finds solves by time, penalty and solve number, and keeps its query across sessions', async () => {
  const h = mount();
  await tick();
  const card = () => h.body.querySelector('#solve-search');
  assert.equal(card().querySelector('.solve-search-results').hidden, true);
  h.search('10');
  assert.deepEqual(h.found(), ['a1']);
  assert.doesNotMatch(card().textContent, /null|undefined/);
  assert.match(card().textContent, /of 2 in Current/);
  // A +2 is searched as it is shown: 12.00 + 2 reads 14.00.
  h.search('14');
  assert.deepEqual(h.found(), ['a2']);
  h.search('12');
  assert.deepEqual(h.found(), []);
  assert.match(card().textContent, /No solves match/);
  h.search('+2');
  assert.deepEqual(h.found(), ['a2']);
  h.change('Statistics session', '');
  await tick();
  assert.equal(h.body.querySelector('input[aria-label="Search solves"]').value, '+2');
  assert.deepEqual(h.found(), ['a2']);
  h.search('dnf');
  assert.deepEqual(h.found(), ['b2']);
  // Numbered oldest first across the selection, listed newest first.
  h.search('#1-#2');
  assert.deepEqual(h.found(), ['a1', 'b1']);
  h.search('');
  assert.equal(card().querySelector('.solve-search-results').hidden, true);
  h.dispose();
});

test('editing an average updates current and best values and the selected-session export', async () => {
  const h = mount();
  for (let i = 0; i < 15; i++) h.all.push(solve(`extra-${i}`, 'b', 50 + i, 15000 + i * 100));
  assert.equal(h.body.querySelector('.stats-average-group').dataset.avgEditing, 'false');
  h.body.querySelector('.avg-edit-toggle').click();
  assert.equal(h.body.querySelector('.stats-average-group').dataset.avgEditing, 'true');
  h.change('Statistics session', '');
  await tick();
  const edit = (from, value, key = 'Enter') => {
    h.body.querySelector(`[data-avg-size="${from}"] .avg-edit`).click();
    const input = h.body.querySelector('[data-avg-size] input');
    input.value = value;
    input.dispatchEvent(new document.defaultView.KeyboardEvent('keydown', { key, bubbles: true }));
  };
  edit(12, '10');
  assert.equal(h.body.querySelector('.stats-average-group').dataset.avgEditing, 'true');
  assert.equal(h.body.querySelector('.avg-edit-toggle').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(h.app.settings.statsAvgCols, [5, 10, 50, 100, 1000]);
  const selected = h.all.toSorted((a, b) => a.createdAt - b.createdAt);
  const cell = h.body.querySelector('[data-avg-size="10"]');
  assert.equal(cell.querySelector('.bs-v').textContent, util.fmtResult(stats.currentAvg(selected, 10), false));
  assert.equal(cell.querySelector('.bs-sub').textContent, 'best ' + util.fmtResult(stats.bestAvg(selected, 10).value, false));
  [...h.body.querySelectorAll('button')].find(b => b.textContent === 'Copy selected stats').click();
  assert.match(h.copied(), /avg of 10\n/);
  assert.doesNotMatch(h.copied(), /avg of 12\n/);
  edit(10, '8', 'Escape');
  assert.equal(h.body.querySelector('[data-avg-size="10"] input'), null);
  assert.deepEqual(h.app.settings.statsAvgCols, [5, 10, 50, 100, 1000]);
  for (const value of ['5', '', '2', '1001', '10.5']) {
    edit(10, value);
    assert.deepEqual(h.app.settings.statsAvgCols, [5, 10, 50, 100, 1000]);
  }
  h.body.querySelector('[data-avg-size="10"] .avg-edit').click();
  h.body.querySelector('[data-avg-size="10"] input').value = '11';
  h.body.querySelector('.avg-edit-toggle').click();
  assert.equal(h.app.settings.statsAvgCols[1], 11);
  assert.equal(h.body.querySelector('.stats-average-group').dataset.avgEditing, 'false');
  assert.equal(h.body.querySelector('[data-avg-size] input'), null);
  assert.deepEqual(h.errors, []);
  h.dispose();
});
