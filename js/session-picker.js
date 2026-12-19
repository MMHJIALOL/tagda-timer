import { EVENTS, EVENT_ORDER } from './events.js';
import { el } from './util.js';
import { t } from './i18n.js';

export function sessionGroups(app) {
  const pins = new Set(app.settings.pinnedSessions);
  const groups = new Map([[null, []], ...EVENT_ORDER.map(id => [id, []])]);
  for (const s of app.sessions) {
    const key = pins.has(s.id) ? null : (s.event || '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  return [...groups].filter(([, rows]) => rows.length).map(([id, rows]) => ({
    title: id === null ? t('Pinned') : EVENTS[id]?.short || id || t('Other'),
    id, pinned: id === null, rows,
  }));
}

// Opening a session changes the picker, never the user's manual order in Manage.
export function selectSession(app, session) {
  const ids = new Set(app.sessions.map(s => s.id));
  const recent = new Set([session.id, ...(app.settings.recentSessionIds || [])]);
  app.settings.recentSessionIds = [...recent].filter(id => ids.has(id));
  app.session = session;
  app.settings.sessionId = session.id;
}

export function pickerGroups(app, expanded, refresh, headingClass) {
  const rank = new Map((app.settings.recentSessionIds || []).map((id, i) => [id, i]));
  const priority = s => s.id === app.session.id ? -1 : rank.get(s.id) ?? Infinity;
  return sessionGroups(app).map(({ id, title, pinned, rows }) => {
    if (!pinned) rows.sort((a, b) => priority(a) - priority(b) || b.createdAt - a.createdAt);
    if (pinned || rows.length <= 2) {
      return { heading: el('h3', { class: headingClass, text: title }), rows, pinned };
    }
    const open = expanded.has(id);
    const heading = el('button', {
      type: 'button', class: headingClass + ' session-toggle',
      'aria-expanded': String(open), dataset: { event: id },
      onclick: () => {
        if (open) expanded.delete(id);
        else expanded.add(id);
        refresh();
        const next = [...document.querySelectorAll('.session-toggle')].find(b => b.dataset.event === id);
        next?.focus({ preventScroll: true });
      },
    }, el('span', { text: title }), el('span', { class: 'session-total', text: String(rows.length) }),
    el('span', { class: 'session-chevron', 'aria-hidden': 'true' }));
    return { heading, rows: open ? rows : rows.slice(0, 2), pinned };
  });
}

export function pinButton(app, s) {
  const button = el('button', {
    type: 'button', class: 'session-pin',
    html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3l7 7-2 1-4 4v4l-5-5-5-5h4l4-4zM10 14l-7 7"/></svg>',
    onclick: e => {
      e.stopPropagation();
      app.toggleSessionPin(s.id);
      update();
    },
  });
  // Keep the row, focus and scroll position stable until the list is reopened.
  function update() {
    const pinned = !!app.settings.pinnedSessions?.includes(s.id);
    button.title = t(pinned ? 'Unpin {name}' : 'Pin {name}', { name: s.name });
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(pinned));
  }
  update();
  return button;
}

export function chooseEventSession(app, id, virtual) {
  const event = EVENTS[id].short;
  const current = app.session;
  const matches = sessionGroups(app).flatMap(g => g.rows)
    .filter(s => s.event === id && !s.race && !!s.virtual === virtual);
  const canContinue = !current.virtual && !virtual && !current.race && !current.relay;
  const dlg = el('dialog', { class: 'event-session', 'aria-labelledby': 'event-session-title' });
  const choice = (value, label, detail) => el('button', {
    type: 'button', onclick: () => { result = value; dlg.close(); },
  }, el('strong', { text: label }), detail && el('small', { text: detail }));
  let result = null;
  dlg.append(
    el('h2', { id: 'event-session-title', text: t('Switch to {event}', { event }) }),
    el('p', { text: canContinue ? t('Where should new solves go?') :
      t('Choose a separate session for this event.') }),
  );
  if (canContinue) dlg.append(choice('continue', t('Continue in {name}', { name: current.name }),
    t('Keep all solves together and move this session to {event}.', { event })));
  dlg.append(choice('new', t('Create a new {event} session', { event }),
    virtual ? t('Start fresh with the virtual cube.') : t('Keep your current session unchanged.')));
  if (matches.length) {
    dlg.append(el('h3', { text: t('Existing {event} sessions', { event }) }));
    for (const s of matches) {
      const n = app.sessionCounts.get(s.id) || 0;
      dlg.append(choice(s, s.name, t(n === 1 ? '{n} solve' : '{n} solves', { n })));
    }
  }
  dlg.append(choice(null, t('Cancel')));
  document.body.append(dlg);
  return new Promise(resolve => {
    dlg.onclose = () => { dlg.remove(); resolve(result); };
    dlg.showModal();
  });
}
