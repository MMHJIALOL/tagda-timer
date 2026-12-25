/* ===========================================================
   Tagda Timer — choosing an animated background

   Appearance shows one row: the background you have, and Change. This is what
   Change opens: every shader as a picture, in four groups. A tap applies it
   and the picker stays open, with the page itself as the preview.

   The pictures are one small image (tools/make-bg-thumbs.py), not live
   canvases: a browser only hands out so many WebGL contexts, and running out
   takes the real background and the cube previews down with it.
   =========================================================== */

import { el } from './util.js';
import { t } from './i18n.js';
import { SHADER_NAMES } from './bg.js';
import { isPhone } from './phone.js';
import { openSheet } from './sheet.js';

/* Every name in SHADER_NAMES belongs in exactly one group
   (js/bg-picker.check.mjs). */
export const BG_GROUPS = [
  ['Soft', ['aurora', 'curtains', 'mesh', 'plasma', 'smoke', 'waves']],
  ['Liquid', ['metal', 'marble', 'ripples']],
  ['Geometric', ['cubestack', 'topo', 'constellation', 'cells', 'grid']],
  ['Space and weather', ['stars', 'beams', 'snow']],
];

/* The names that are not just the key with a capital. */
const LABELS = {
  metal: 'Liquid metal', ripples: 'Raindrops', cubestack: 'Cube stack',
  topo: 'Topographic', snow: 'Snowfall',
};
export const bgLabel = (name) => LABELS[name] || name[0].toUpperCase() + name.slice(1);

/* The count is in the URL so a new shader is never shown with the old sheet. */
const THUMBS = new URL(`../assets/bg-thumbs.webp?n=${SHADER_NAMES.length}`, import.meta.url).href;

function thumb(name) {
  const i = Math.max(0, SHADER_NAMES.indexOf(name));
  const last = SHADER_NAMES.length - 1;
  return el('span', { class: 'bg-thumb', 'aria-hidden': 'true', style: {
    backgroundImage: `linear-gradient(135deg, var(--accent), var(--accent-2)), url("${THUMBS}")`,
    backgroundSize: `100% 100%, 100% ${SHADER_NAMES.length * 100}%`,
    backgroundPosition: `0 0, 0 ${(i / last) * 100}%`,
  } });
}

/** The row's control: what is on now, and the way to change it. */
export function bgPickerButton(value, onPick) {
  const btn = el('button', { class: 'bg-current', type: 'button', 'aria-haspopup': 'dialog' });
  const show = () => btn.replaceChildren(thumb(value),
    el('span', { class: 'bg-current-name', text: t(bgLabel(value)) }),
    el('span', { class: 'bg-current-act', text: t('Change') }));
  if (!SHADER_NAMES.includes(value)) value = 'aurora';   // what bg.js draws for a name it does not know
  show();
  let dismiss;
  btn.addEventListener('click', () => {
    dismiss = openBgPicker(value, (name) => { value = name; show(); onPick(name); });
  });
  btn.dispose = () => dismiss?.();
  return btn;
}

function openBgPicker(value, onPick) {
  const tiles = [];
  const mark = () => tiles.forEach(([name, b]) => b.setAttribute('aria-pressed', String(name === value)));
  const groups = BG_GROUPS.map(([title, names]) => el('section', { class: 'bg-group' },
    el('h3', { text: t(title) }),
    el('div', { class: 'bg-tiles' }, ...names.map((name) => {
      const b = el('button', { class: 'bg-tile', type: 'button', onclick: () => { value = name; mark(); onPick(name); } },
        thumb(name), el('span', { class: 'bg-tile-name', text: t(bgLabel(name)) }));
      tiles.push([name, b]);
      return b;
    }))));
  mark();
  const showCurrent = () => tiles.find(([name]) => name === value)?.[1].scrollIntoView({ block: 'nearest' });

  if (isPhone()) {
    const sheet = openSheet({ title: t('Background'), content: groups, done: true, className: 'bg-sheet' });
    showCurrent();
    return () => sheet.close();
  }

  const dlg = el('dialog', { class: 'bg-dialog', 'aria-labelledby': 'bg-dialog-title' },
    el('div', { class: 'bg-dialog-head' },
      el('h2', { id: 'bg-dialog-title', text: t('Background') }),
      el('button', { class: 'ghost-btn', type: 'button', text: t('Done'), onclick: () => dlg.close() })),
    el('div', { class: 'bg-dialog-body' }, ...groups));
  // Keys stay in here: the page's own Escape would close Appearance as well.
  dlg.addEventListener('keydown', (e) => e.stopPropagation());
  // Outside the panel is the dialog's backdrop, whose clicks land on the dialog.
  dlg.addEventListener('click', (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  tiles.find(([name]) => name === value)?.[1].focus();
  showCurrent();
  return () => { if (dlg.open) dlg.close(); };
}
