import { t } from './i18n.js';
/* ===========================================================
   Tagda Timer — anchored popover menus
   =========================================================== */

import { $, el } from './util.js';

let openCleanup = null;

export function closePopover() {
  if (openCleanup) { openCleanup(); openCleanup = null; }
}

export const popoverOpen = () => !!openCleanup;

/**
 * items: array of
 *   { label, badge, on, icon, onSelect, action: { icon, title, onClick } }  |  { sep: true }  |  { title: 'text' }
 *   | { node }   — anything the caller has already built, appended as-is.
 *                 The letter-pair recall uses it to show a memo image.
 */
export function popover(anchor, items, { columns = 1, minWidth } = {}) {
  closePopover();
  const pop = $('#popover');
  pop.innerHTML = '';
  pop.hidden = false;
  // Capped at the screen: a 400px event grid on a 320px phone ran off its right edge.
  if (minWidth) pop.style.minWidth = `min(${minWidth}px, calc(100vw - 20px))`;

  const body = columns > 1 ? el('div', { class: 'pop-cols' }) : pop;

  for (const it of items) {
    if (it.sep)   { pop.append(el('div', { class: 'pop-sep' })); continue; }
    if (it.title) { pop.append(el('div', { class: 'pop-title', text: it.title })); continue; }
    if (it.node)  { pop.append(it.node); continue; }
    const btn = el('button', { class: `pop-item ${it.on ? 'on' : ''}` });
    if (it.on) btn.append(el('span', { class: 'pi-dot' }));
    btn.append(el('span', { text: it.label }));
    if (it.badge) btn.append(el('span', { class: 'pi-badge', text: it.badge }));
    /* A secondary control at the row's end (the session pencil). A span, since
       a button cannot nest in a button; its click never reaches the row. */
    if (it.action) {
      const a = el('span', { class: 'pi-action', role: 'button', tabindex: '0',
        title: it.action.title, 'aria-label': it.action.title, html: it.action.icon });
      const run = (e) => { e.stopPropagation(); e.preventDefault(); it.action.onClick(); };
      a.addEventListener('click', run);
      a.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') run(e); });
      btn.append(a);
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closePopover();
      it.onSelect?.();
    });
    body.append(it.pin ? el('div', { class: 'session-option' }, btn, it.pin) : btn);
  }
  if (columns > 1) pop.append(body);

  // position under the anchor, clamped to the viewport
  const r = anchor.getBoundingClientRect();
  pop.style.left = '0px'; pop.style.top = '0px';
  // Layout size, not getBoundingClientRect(): the opening animation starts at
  // scale(.94), so the box measured 6% small and a wide popover on a phone
  // was placed hanging off the right edge by that much.
  const pr = { width: pop.offsetWidth, height: pop.offsetHeight };
  let left = r.left + r.width / 2 - pr.width / 2;
  left = Math.max(10, Math.min(left, innerWidth - pr.width - 10));
  let top = r.bottom + 8;
  if (top + pr.height > innerHeight - 10) top = Math.max(10, r.top - pr.height - 8);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';

  const onDoc = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) closePopover(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePopover(); } };
  setTimeout(() => {
    document.addEventListener('mousedown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);

  openCleanup = () => {
    pop.hidden = true; pop.innerHTML = ''; pop.style.minWidth = '';
    document.removeEventListener('mousedown', onDoc, true);
    document.removeEventListener('keydown', onKey, true);
  };
}
