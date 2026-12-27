import { sessionGroups, pinButton } from './session-picker.js';
import { COLOR_PUZZLES, validColor, puzzleColorPreview } from './puzzle-colors.js';
import { buildSettingsPresets } from './settings-presets-ui.js';
import { buildVercelImport } from './vercel-import.js';
import { t, lang, setLang } from './i18n.js';
/* ===========================================================
   Tagda Timer — drawer contents
   Appearance · Settings · Statistics · All solves · Shortcuts · Cases
   Every control writes straight into app.settings and applies live.
   =========================================================== */

import { $, el, fmt, fmtResult, fmtDate, download, parseScrambleList, copy } from './util.js';
import { PRESETS, TIMER_FONTS, SCRAMBLE_FONTS, UI_FONTS, DEFAULTS, exportTheme, importTheme,
         parseGradient, buildGradient, albumTint, liquidGlassOK, themeColors, TEXT_COLOR_KEYS } from './theme.js';
import { bgPickerButton } from './bg-picker.js';
import { BACKGROUND_KEYS, noteBackgroundEdit } from './appearance-sync.js';
import { summarize, byCase, eff, DNF, isMoveResult, bestAvg, currentAvg, bpaWpa, statWindow, bldSummary, relaySummary,
         groupStats, byHourOfDay, bySittingPosition, MIN_GROUP, SITTING_GAP_MS,
         consistencySeries, CONS_SPREAD, sessionReport, isVirtualSolve, virtualTps, virtualTpsStats } from './stats.js';
import { statisticsAverages } from './average-settings.js';
import { averageHeading, editAverage, averageEditToggle, setAverageEditing } from './average-editor.js';
import { renderTrend, renderHistogram, renderHeatmap, renderCaseBars, renderGroupBars, renderConsistency } from './charts.js';
import { MODES, EVENTS, EVENT_ORDER, eventOf, virtualSize, relayLegEvents, relayLabel, RELAY_MAX } from './events.js';
import { setFor } from './scramble.js';
import { toast, confirmToast } from './toast.js';
import { canSpeak } from './fx.js';
import { getConfig, readOnlyText } from './config.js';
import { hasFeature } from './audience.js';
import { MATCH_EVENT, MATCH_SEARCH_MS } from './raceapp.js';
import { Assets, Solves, LetterPairs } from './db.js';
import { Gear, GearLog, LOG_KINDS, newGear, newLogEntry, gearLabel,
         loadSeeds, filterByCube, markersFor, activeGearId, setActiveGearId } from './gear.js';
import { buildAccountRow, disposeAccountRow } from './sync-ui.js';
import { buildDataHealthRow, buildDataHealth, prepareBackup } from './data-health.js';
import { buildStatsShareRow } from './stats-share-ui.js';
import { DEFAULT_SPEFFZ_MAP, DEFAULT_BLD, CORNER_STICKER_KEYS, EDGE_STICKER_KEYS,
         frontsFor, faceLabel, pieceAtFacelet, faceletsOfPiece,
         pieceName, samePiece, diagnose } from './bldtrace.js';
import { FACES } from './cube3.js';
import { mountSettingsSearch } from './settings-search.js';
import { buildVirtualCubeControls } from './vcube-controls.js';
import { buildReplayLibrary } from './replay-library.js';
import { searchSolves } from './solve-search.js';
import { ACTIONS, MAX_KEYS, actionById, resolve, assign, reset, reservedWhy, keyOf, labelOf as keyLabelOf, keybindStore } from './keybinds.js';
import { wrappedFeatured } from './wrapped-week.js';
import { newsSection } from './news.js';
import { feedbackSection } from './send-feedback.js';
import { enableReplay, enableSound, requestCamera, attachPreview, onCamerasChanged, listCameras, listMics, cameraName,
         replayUsage, refreshReplays, replaySaveStatus, onReplayChange, clearReplays, hasReplay, openReplay, keepCount, replaySupported, replayOff, fullHdSupport } from './replay.js';

/* ---------------- drawer shell ---------------- */

let current = null;
let disposeDrawer = null;

export function openDrawer(title, buildFn, { wide = false } = {}) {
  const drawer = $('#drawer'), scrim = $('#scrim'), body = $('#drawer-body');
  $('#drawer-title').textContent = t(title);
  drawer.classList.toggle('wide', wide);
  disposeDrawer?.(); disposeDrawer = null;
  body.innerHTML = '';
  const cleanup = buildFn(body);
  disposeDrawer = typeof cleanup === 'function' ? cleanup : null;
  drawer.hidden = false; scrim.hidden = false;
  current = title;
  body.scrollTop = 0;
}

export function closeDrawer() {
  const drawer = $('#drawer');
  disposeDrawer?.(); disposeDrawer = null;
  // Same reason as the palette: a focused control inside a hidden drawer
  // would swallow every keyboard shortcut.
  if (drawer.contains(document.activeElement)) document.activeElement.blur();
  drawer.hidden = true;
  $('#scrim').hidden = true;
  /* Nothing reopens a closed drawer as it was (openDrawer always rebuilds),
     so a hidden one only kept its panel's listeners alive, and with them
     whatever they closed over: all-sessions statistics held every solve on
     record until another panel happened to replace it. */
  $('#drawer-body').replaceChildren();
  current = null;
}

export const drawerOpen = () => current !== null;
export const drawerName = () => current;

export function openDataHealth(app) {
  const controls = () => {
    openDrawer('Settings', buildSettings(app, 'Data'));
    $('#drawer-body .data-health-row')?.scrollIntoView({ block: 'start' });
  };
  openDrawer('Data Health', buildDataHealth({ back: controls, account: () => {
    openDrawer('Settings', buildSettings(app, 'Account'));
  } }));
  $('#drawer-body button')?.focus();
}

/* ---------------- small builders ---------------- */

const group = (title, ...kids) => el('div', { class: 'group' }, el('h3', { text: title }), ...kids);

function row(label, control, sub) {
  const lbl = el('div', { class: 'lbl' }, el('span', { text: label }), sub ? el('span', { class: 'sub', text: sub }) : null);
  return el('div', { class: 'row', dataset: { searchLabel: label } }, lbl, control);
}

function toggle(value, onChange, label) {
  const input = el('input', { type: 'checkbox' });
  if (label) input.setAttribute('aria-label', label);
  input.checked = !!value;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch' }, input, el('span', { class: 'track' }), el('span', { class: 'thumb' }));
}

function select(options, value, onChange) {
  const s = el('select', { class: 'inp' });
  for (const o of options) {
    const opt = el('option', { value: o.value ?? o }, o.label ?? o);
    if ((o.value ?? o) === value) opt.selected = true;
    s.append(opt);
  }
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

function slider(value, min, max, step, onChange, fmtVal = v => v) {
  const out = el('span', { class: 'range-val', text: fmtVal(value) });
  const r = el('input', { type: 'range', min, max, step, value });
  r.addEventListener('input', () => { out.textContent = fmtVal(+r.value); onChange(+r.value); });
  return el('div', { class: 'range-row' }, r, out);
}

/* One highlight that slides to whichever chip is picked, rather than each chip
   lighting up on its own. The drawer is built while hidden, so nothing can be
   measured yet: the ResizeObserver places it once the row is actually laid out
   (and again if the row reflows), without animating that first placement. */
function chips(options, value, onChange) {
  const pill = el('span', { class: 'chip-pill', 'aria-hidden': 'true' });
  const wrap = el('div', { class: 'chips has-pill' }, pill);
  const place = (c, instant) => {
    pill.classList.toggle('instant', instant);
    if (!c) { pill.style.opacity = '0'; return; }
    Object.assign(pill.style, {
      opacity: '1', width: `${c.offsetWidth}px`, height: `${c.offsetHeight}px`,
      transform: `translate(${c.offsetLeft}px, ${c.offsetTop}px)`,
    });
  };
  for (const o of options) {
    const v = o.value ?? o;
    const c = el('button', { class: `chip ${v === value ? 'on' : ''}`, text: o.label ?? o });
    c.addEventListener('click', () => {
      [...wrap.children].forEach(x => x.classList.remove('on'));
      c.classList.add('on');
      place(c, false);
      onChange(v);
    });
    wrap.append(c);
  }
  wrap.setValue = value => {
    [...wrap.querySelectorAll('button.chip')].forEach((button, index) => {
      button.classList.toggle('on', (options[index].value ?? options[index]) === value);
    });
    place(wrap.querySelector('.chip.on'), true);
  };
  new ResizeObserver(() => place(wrap.querySelector('.chip.on'), true)).observe(wrap);
  return wrap;
}

/* =========================================================
   WEBCAM REPLAY — one block, in Settings and behind the top
   bar's camera button

   Turning it on asks for the camera first and only then saves the setting, so
   a refusal leaves it off rather than flickering on. While it is on: which
   camera, a live picture to aim it with, how sharp, how many to keep, and
   what they take up. `onWatch`, from the top-bar panel, adds a button for the
   last solve's replay; `compact` (the same panel) drops the longer notes.
   ========================================================= */
/* =========================================================
   Which input the Stackmat listens on

   The cable goes into a mic socket, and on a laptop with a headset, a webcam
   and a USB interface the system default is rarely that socket. Remembered
   by id and by name (stackmat.js start()). In Settings under the Stackmat
   input, and in the Stackmat panels of the SOTD window and a race, where
   `place` adds that place's own on/off ({ on, set, sub }) above it.
   ========================================================= */
export function stackmatControls(app, { place = null } = {}) {
  const S = app.settings;
  const box = el('div', { class: 'rp-settings sm-settings' });
  const pick = el('select', { class: 'inp', id: 'stackmat-mic', 'aria-label': t('Stackmat input') });
  const fill = async () => {
    const mics = await listMics();
    const want = S.stackmatMic || '';
    const opts = [el('option', { value: '', text: t('System default') })];
    mics.forEach((d, i) => opts.push(el('option', { value: d.deviceId, text: d.label || t('Microphone {n}', { n: i + 1 }) })));
    if (want && !mics.some(d => d.deviceId === want)) {
      opts.push(el('option', { value: want, text: t('{name} (not connected)', { name: S.stackmatMicLabel || t('Microphone') }) }));
    }
    pick.replaceChildren(...opts);
    pick.value = want;
  };
  pick.addEventListener('change', () => {
    // The name first: setting the id is what restarts the Stackmat on it.
    S.stackmatMicLabel = pick.value ? (pick.selectedOptions[0]?.textContent || '') : '';
    app.setSetting('stackmatMic', pick.value);
  });
  fill();
  // Plugged in or pulled out while the panel is open; and names appear once the mic is allowed.
  const onDevices = () => {
    if (pick.isConnected) return fill();
    navigator.mediaDevices?.removeEventListener?.('devicechange', onDevices);
    removeEventListener('tdt-stackmat-started', onDevices);
  };
  navigator.mediaDevices?.addEventListener?.('devicechange', onDevices);
  addEventListener('tdt-stackmat-started', onDevices);
  const micRow = row(t('Input'), pick, t('the mic socket the timer’s cable is in. Names show once the microphone is allowed'));
  if (place) {
    const sw = toggle(place.on(), (v) => { place.set(v); micRow.hidden = !v; });
    micRow.hidden = !place.on();
    box.append(row(t('Use a Stackmat'), sw, place.sub), micRow);
  } else {
    box.append(micRow);
  }
  return box;
}

export function webcamControls(app, { onWatch = null, compact = false } = {}) {
  const note = (text) => (compact ? null : text);
  const S = app.settings;
  const set = (k, v) => app.setSetting(k, v);
  const box = el('div', { class: 'rp-settings' });
  const render = () => {
    // Switched off from the admin console: no switch to flip, only why.
    if (replayOff()) {
      box.replaceChildren(...[el('div', { class: 'hint-note', role: 'status', text: replayOff() }), savedReplayControls(app),
        onWatch ? el('button', { class: 'btn primary full', text: t('Watch the last solve  (W)'), onclick: onWatch }) : null].filter(Boolean));
      return;
    }
    const on = !!S.webcamReplay;
    const sw = toggle(on, async (v) => {
      if (v && !(await enableReplay())) { sw.querySelector('input').checked = false; return; }
      set('webcamReplay', v);
      render();
    });
    box.replaceChildren(compact
      ? row(t('Film my solves'), sw, t('kept on this device. Nothing is uploaded unless you share a Scramble of the Day replay'))
      : row(t('Webcam replay'), sw,
        t('films every attempt so you can watch it back with the clock running, and save it as a video. Kept on this device: nothing is uploaded unless you share a Scramble of the Day replay')));
    const saved = savedReplayControls(app);
    if (!on) {
      box.append(saved);
      if (!replaySupported()) box.append(el('div', { class: 'hint-note', text: t('This browser cannot record video.') }));
      return;
    }

    const pick = el('select', { class: 'inp', 'aria-label': t('Camera') });
    const fill = async () => {
      const cams = await listCameras();
      const want = S.webcamDevice || '';
      const opts = [el('option', { value: '', text: t('Default camera') })];
      cams.forEach((d, i) => { if (d.deviceId) opts.push(el('option', { value: d.deviceId, text: cameraName(d.label, i) })); });
      // The camera that was picked, unplugged right now: still shown, so
      // it is clear why another one is filming.
      if (want && !cams.some(d => d.deviceId === want)) {
        opts.push(el('option', { value: want, text: t('{name} (not connected)', { name: cameraName(S.webcamLabel) }) }));
      }
      pick.replaceChildren(...opts);
      pick.value = want;
    };
    pick.addEventListener('change', () => {
      const opt = pick.selectedOptions[0];
      // The name first: setting the id is what reopens the camera.
      S.webcamLabel = pick.value ? (opt?.textContent || '') : '';
      listCameras().then((cams) => {
        const d = cams.find(c => c.deviceId === pick.value);
        if (d) S.webcamLabel = d.label;
        set('webcamDevice', pick.value);
      });
    });
    fill();

    // The mic, remembered as the camera is. '' picks one: the camera's own,
    // else the system default (never the Stackmat's, see replay.js).
    const micPick = el('select', { class: 'inp', 'aria-label': t('Microphone') });
    const fillMics = async () => {
      const mics = await listMics();
      const want = S.webcamMic || '';
      const opts = [el('option', { value: '', text: t('Automatic') })];
      mics.forEach((d, i) => opts.push(el('option', { value: d.deviceId, text: d.label || t('Microphone {n}', { n: i + 1 }) })));
      if (want && !mics.some(d => d.deviceId === want)) {
        opts.push(el('option', { value: want, text: t('{name} (not connected)', { name: S.webcamMicLabel || t('Microphone') }) }));
      }
      micPick.replaceChildren(...opts);
      micPick.value = want;
    };
    micPick.addEventListener('change', () => {
      const opt = micPick.selectedOptions[0];
      S.webcamMicLabel = micPick.value ? (opt?.textContent || '') : '';
      set('webcamMic', micPick.value);
    });
    fillMics();
    const soundSw = toggle(!!S.webcamSound, async (v) => {
      if (v && !(await enableSound())) { soundSw.querySelector('input').checked = false; return; }
      set('webcamSound', v);
      micRow.hidden = !v;
      shareSoundRow.hidden = !v;
    });
    const micRow = row(t('Microphone'), micPick, note(t('the one beside the camera if it has one. Never the mic a Stackmat is plugged into')));
    micRow.hidden = !S.webcamSound;

    /* Scramble of the Day sharing (sotd-replays.js). Off by default: Share
       replay under the day's board does it one at a time; this does it every
       day, as soon as the result is in. The copy leaves out the sound unless
       asked, the same choice as the tick beside Share replay. */
    const shareRow = row(t('Always share my SOTD replay'),
      toggle(S.sotdShareAuto, v => set('sotdShareAuto', v)),
      compact ? t('after you submit, for others who did it. Kept {n} days', { n: getConfig('replays', 'keepDays') })
        : t('after you submit the Scramble of the Day, a copy of its clip goes up for everyone else who did it to watch, for {n} days. Off, there is a Share replay button under the board instead', { n: getConfig('replays', 'keepDays') }));
    const shareSoundRow = row(t('Include sound in shared replays'), toggle(S.sotdShareSound, v => set('sotdShareSound', v)),
      note(t('off, the copy that goes up is silent')));
    shareSoundRow.hidden = !S.webcamSound;

    // Full HD only where the camera can film it, or where that is not known
    // yet, and always while it is the one picked: plugging the Full HD camera
    // back in should just work, and the row never shows nothing chosen.
    const fullHdShown = () => S.webcamQuality === 'fhd' || fullHdSupport() !== false;
    let fullHd = fullHdShown();
    const qualityRow = () => row(t('Quality'), chips([
      { value: 'sd', label: t('Standard') },
      { value: 'hd', label: 'HD' },
      ...(fullHd ? [{ value: 'fhd', label: t('Full HD') }] : []),
    ], S.webcamQuality || 'sd', v => set('webcamQuality', v)),
    note(t('HD is sharper and takes about three times the space, Full HD about four and a half. Full HD shows up when the camera can film it')));
    let quality = qualityRow();

    // Labels arrive with permission, and phones come and go as webcams. The
    // Quality row follows the camera that opens.
    let placed = false;
    onCamerasChanged(() => {
      if (pick.isConnected) placed = true;
      else if (placed) return false;
      fill();
      fillMics();
      if (fullHdShown() !== fullHd) {
        fullHd = !fullHd;
        const next = qualityRow();
        quality.replaceWith(next);
        quality = next;
      }
      return true;
    });

    const video = el('video', { class: 'rp-preview-video', playsinline: true, autoplay: true, 'aria-label': t('Camera preview') });
    const status = el('div', { class: 'rp-preview-status' });
    const soundStatus = el('div', { class: 'rp-preview-status rp-sound-status' });
    // Native append() would print a null as the word "null"; el() skips them, this has to too.
    box.append(...[
      el('div', { class: `rp-preview ${compact ? 'compact' : ''}` }, video, status, soundStatus),
      row(t('Camera'), pick, note(t('anything this device can film with, a phone connected as a webcam included'))),
      row(t('Record sound'), soundSw, compact ? t('it hears voices too') : t('the sound of the solve goes in the replay and the saved videos. It hears voices too, so it starts off')),
      micRow,
      quality,
      row(t('Camera on between solves'), toggle(S.webcamKeepOn, v => set('webcamKeepOn', v)),
        compact ? t('otherwise it switches off after each solve')
          : t('off, it switches off after every solve and when you leave the tab, and wakes on your next press. Turn this on if you solve without inspection, so the clip catches the very start')),
      row(t('Keep'), chips([50, 200, 1000].map(n => ({ value: n, label: String(n) })), keepCount(), v => set('webcamKeep', +v)),
        compact ? t('PB singles are always kept') : t('the most recent replays to hold on to. PB singles, and any you keep from the player, are never cleared out')),
      saved,
      shareRow,
      shareSoundRow,
      onWatch ? el('button', { class: 'btn primary full', text: t('Watch the last solve  (W)'), onclick: onWatch }) : null,
    ].filter(Boolean));
    attachPreview(video, status, () => requestCamera(), box, soundStatus);
  };
  render();
  return box;
}

function savedReplayControls(app) {
  const usage = el('span', { class: 'sub', role: 'status', text: t('Checking saved replays…') });
  const browse = el('button', { class: 'ghost-btn sm', text: t('Browse saved replays'), onclick: () => {
    openDrawer('Saved replays', buildReplayLibrary(app, () => openDrawer('Camera', body => body.append(webcamControls(app)))));
  } });
  const recover = el('button', { class: 'ghost-btn sm', text: t('Recover recordings'), onclick: () => {
    openDrawer('Recover recordings', buildReplayLibrary(app, () => openDrawer('Camera', body => body.append(webcamControls(app))), { recovery: true }));
  } });
  const retry = el('button', { class: 'ghost-btn sm', text: t('Retry loading'), onclick: async () => {
    retry.disabled = true;
    usage.textContent = t('Checking saved replays…');
    try { await refreshReplays(); await showUsage(); }
    catch { failed(); }
    finally { retry.disabled = false; }
  } });
  const wipe = el('button', { class: 'ghost-btn sm danger', text: t('Delete all'), disabled: true, onclick: async () => {
    if (!(await confirmToast(t('Delete every saved replay on this device, kept ones too?'), t('Delete'), { timeout: 8000 }))) return;
    try { await clearReplays(); await showUsage(); toast(t('Replays deleted')); }
    catch { failed(); }
  } });
  const failed = () => {
    usage.textContent = t('Saved replay storage is unavailable. Keep this tab open and use Recover recordings.');
    wipe.disabled = true;
  };
  const showUsage = () => replayUsage().then(({ count, pinned, bytes }) => {
    const mb = (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
    usage.textContent = !count ? t('none yet')
      : pinned ? t('{n} saved · {k} kept for good · {mb} MB', { n: count, k: pinned, mb })
      : t('{n} saved · {mb} MB', { n: count, mb });
    wipe.disabled = !count;
  }, failed);
  const note = el('span', { class: 'sub', role: 'status' });
  const result = el('div', { class: 'row', dataset: { searchLabel: 'Saved replays recovery recordings unsaved videos' } },
    el('div', { class: 'lbl' }, el('span', { text: t('Saved replays') }), usage, note),
    el('div', { class: 'sd-actions' }, browse, recover, retry, wipe));
  let placed = false;
  const off = onReplayChange(() => {
    if (result.isConnected) placed = true; else if (placed) { off(); return; }
    const state = replaySaveStatus();
    note.textContent = state.unsaved || state.error ? t('Recording needs attention. Keep this tab open and use Recover recordings.')
      : state.pending ? t('Saving recording…') : '';
  });
  showUsage();
  return result;
}


/* =========================================================
   APPEARANCE
   ========================================================= */
export function buildAppearance(app, searchQuery = '') {
  return (body) => {
    const S = app.settings;
    const set = (k, v) => app.setSetting(k, v);

    /* themes */
    const grid = el('div', { class: 'theme-grid' });
    for (const [id, p] of Object.entries(PRESETS)) {
      const card = el('div', {
        class: `theme-card ${S.theme === id ? 'on' : ''}`,
        style: { background: `linear-gradient(145deg, ${p.dots[2]}, ${p.dots[2]})` },
      },
        el('div', { class: 'tc-dots' }, ...p.dots.slice(0, 2).map(c => el('i', { style: { background: c } }))),
        el('div', { class: 'tc-name', text: p.name }),
      );
      card.addEventListener('click', () => {
        [...grid.children].forEach(c => c.classList.remove('on'));
        card.classList.add('on');
        set('accent', ''); set('accent2', ''); set('bg2', ''); set('albumTheme', '');
        for (const k of TEXT_COLOR_KEYS) set(k, '');
        set('theme', id);
        renderText();
      });
      grid.append(card);
    }

    /* Album themes, saved from the Spotify panel. Picking one writes its three
       colours over the theme it was saved on. While Spotify is tinting, the
       playing cover still wins — that is the album tint, not a setting. */
    for (const p of S.albumThemes || []) {
      const del = el('button', { class: 'tc-del', type: 'button', title: 'Remove this theme', 'aria-label': 'Remove this theme', text: '×' });
      const card = el('div', {
        class: `theme-card album ${S.albumTheme === p.id ? 'on' : ''}`,
        style: { background: p.bg2 }, title: `${p.name} — ${p.artist}`,
      },
        p.art ? el('img', { class: 'tc-art', src: p.art, alt: '', loading: 'lazy' }) : null,
        el('div', { class: 'tc-dots' }, ...[p.accent, p.accent2].map(c => el('i', { style: { background: c } }))),
        // Not via `text`: an album title is a name, never something to translate.
        Object.assign(el('div', { class: 'tc-name' }), { textContent: p.name }),
        del,
      );
      card.addEventListener('click', () => {
        [...grid.children].forEach(c => c.classList.remove('on'));
        card.classList.add('on');
        set('theme', p.theme in PRESETS ? p.theme : 'nebula');
        set('accent', p.accent); set('accent2', p.accent2); set('bg2', p.bg2);
        set('albumTheme', p.id);
      });
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        set('albumThemes', app.settings.albumThemes.filter(x => x.id !== p.id));
        if (app.settings.albumTheme === p.id) set('albumTheme', '');
        card.remove();
      });
      grid.append(card);
    }

    /* custom colours */
    const colorItem = (label, key, fallback) => {
      const inp = el('input', { class: 'inp', type: 'color', value: S[key] || fallback });
      inp.addEventListener('input', () => { set(key, inp.value); set('albumTheme', ''); });
      return el('div', { class: 'color-item' }, inp, el('span', { text: label }));
    };

    /* background */
    const bgExtra = el('div', { class: 'group' });
    let disposePicker = null;
    const renderBgExtra = () => {
      disposePicker?.(); disposePicker = null;
      bgExtra.innerHTML = '';
      const m = app.settings.bgMode;
      if (m === 'shader') {
        const picker = bgPickerButton(S.bgShader, v => set('bgShader', v));
        disposePicker = picker.dispose;
        bgExtra.append(
          row(t('Pattern'), picker),
          row('Speed', slider(S.bgSpeed, 0, 3, .05, v => set('bgSpeed', v), v => v.toFixed(2) + '×')),
          row('Brightness', slider(S.bgAmount, 0, 2, .05, v => set('bgAmount', v), v => v.toFixed(2))),
        );
      } else if (m === 'gradient') {
        bgExtra.append(gradientEditor());
      } else if (m === 'solid') {
        const inp = el('input', { class: 'inp', type: 'color', value: S.bgSolid });
        inp.addEventListener('input', () => set('bgSolid', inp.value));
        bgExtra.append(row(t('Colour'), inp));
      } else if (m === 'image' || m === 'video') {
        const file = el('input', { class: 'inp', type: 'file', accept: m === 'image' ? 'image/*' : 'video/*' });
        file.addEventListener('change', async () => {
          const f = file.files[0];
          if (!f) return;
          if (f.size > 60 * 1024 * 1024) { toast('File is over 60 MB — pick something smaller', { kind: 'bad' }); return; }
          await Assets.put(m === 'image' ? 'bg-image' : 'bg-video', f);
          app.refreshBackground();
          toast(t(m === 'image' ? 'Image set as background' : 'Video set as background'), { kind: 'good' });
        });
        bgExtra.append(
          el('div', { class: 'row stack' },
            el('div', { class: 'lbl' },
              el('span', { text: m === 'image' ? t('Background image') : t('Background video') }),
              el('span', { class: 'sub', text: t('stored locally in your browser — never uploaded') })),
            file),
          el('div', { class: 'row' },
            el('div', { class: 'lbl' }, el('span', { text: t('Remove') })),
            el('button', {
              class: 'ghost-btn danger', text: 'clear',
              onclick: async () => {
                await Assets.del(m === 'image' ? 'bg-image' : 'bg-video');
                app.refreshBackground(); toast('Background cleared');
              },
            })),
        );
      }
    };
    /* The gradient as pickers. It still writes one CSS string to bgGradient,
       so presets, sync and old settings are untouched; a string the pickers
       cannot read (typed by hand) shows as "custom" and is only replaced once
       a picker is touched. */
    const GRADIENT_PRESETS = [
      'linear-gradient(135deg, #2b1055, #7597de)',
      'linear-gradient(160deg, #0f0c29, #302b63, #24243e)',
      'linear-gradient(135deg, #ff0844, #ffb199)',
      'linear-gradient(135deg, #00c6ff, #0072ff)',
      'radial-gradient(circle at 30% 20%, #4a00e0, #08001f)',
      'linear-gradient(135deg, #f093fb, #f5576c)',
      'linear-gradient(135deg, #11998e, #38ef7d)',
      'linear-gradient(160deg, #0f2027, #203a43, #2c5364)',
      'linear-gradient(135deg, #fa709a, #fee140)',
      'linear-gradient(135deg, #30cfd0, #330867)',
      'linear-gradient(180deg, #232526, #414345)',
      'radial-gradient(circle at 70% 30%, #ff6a00, #1a0b2e)',
      'radial-gradient(circle at 50% 100%, #00c9ff, #0a0f2c)',
    ];
    function gradientEditor() {
      const wrap = el('div', { class: 'grad-edit' });
      const render = () => {
        const parsed = parseGradient(app.settings.bgGradient);
        const g = parsed || parseGradient(DEFAULTS.bgGradient);
        const text = el('input', { class: 'inp', type: 'text', value: app.settings.bgGradient, style: { flex: '1' } });
        const tag = el('span', { class: 'grad-custom', text: t('custom'), hidden: !parsed });
        const write = () => { const css = buildGradient(g); set('bgGradient', css); text.value = css; tag.hidden = true; };
        text.addEventListener('change', () => { set('bgGradient', text.value); render(); });

        const stops = el('div', { class: 'grad-stops' },
          ...g.stops.map((c, i) => {
            const inp = el('input', { class: 'inp', type: 'color', value: c, 'aria-label': t('Colour {n}', { n: i + 1 }) });
            inp.addEventListener('input', () => { g.stops[i] = inp.value; write(); });
            return inp;
          }),
          g.stops.length < 3
            ? el('button', { class: 'ghost-btn sm', text: '+', title: t('Add a colour'),
                onclick: () => { g.stops.push(g.stops.at(-1)); write(); render(); } })
            : el('button', { class: 'ghost-btn sm', text: '×', title: t('Remove the last colour'),
                onclick: () => { g.stops.pop(); write(); render(); } }),
          tag);

        // While an album is tinting, the gradient on screen is the album's.
        const spotify = albumTint() && app.settings.spotifyGradient !== false && app.settings.spotifyTint === 'accent';
        wrap.replaceChildren(...[
          spotify ? el('div', { class: 'hint-note', text: t('Spotify colours are driving the background') }) : null,
          row(t('Colours'), stops),
          row(t('Shape'), chips([{ value: 'linear', label: t('Linear') }, { value: 'radial', label: t('Radial') }],
            g.type, v => { g.type = v; write(); render(); })),
          g.type === 'linear' ? row(t('Angle'), slider(g.angle, 0, 360, 5, v => { g.angle = v; write(); }, v => v + '°')) : null,
          el('div', { class: 'chips grad-presets' }, ...GRADIENT_PRESETS.map(p => {
            const c = el('button', { class: 'chip', style: { background: p, minWidth: '44px' }, text: ' ', 'aria-label': p });
            c.addEventListener('click', () => { set('bgGradient', p); render(); });
            return c;
          })),
          el('details', { class: 'grad-adv' }, el('summary', { text: t('Advanced') }),
            el('div', { class: 'row stack' }, el('div', { class: 'lbl' }, el('span', { text: t('CSS gradient') })), text)),
        ].filter(Boolean));
      };
      render();
      return wrap;
    }
    renderBgExtra();

    /* text: one colour for everything, then the areas that can differ from it,
       then a shadow under all of it. Rebuilt whole by its own reset and by a
       theme preset, so an unset picker always shows what is on screen now. */
    const textBlock = el('div', { class: 'group text-block' });
    const TEXT_DEFAULTS = { textShadow: 0, textShadowBlur: 4, textShadowY: 1, textShadowColor: '#000000' };
    const shown = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    function renderText() {
      const cur = app.settings;
      // Each picker starts on what that area paints now, so opening it is not
      // already a change; × hands the area back to the colour above it.
      const colourRow = (label, key, fallback, sub) => {
        const inp = el('input', { class: 'inp', type: 'color', value: cur[key] || fallback(), 'aria-label': label });
        const clear = el('button', { class: 'ghost-btn sm', type: 'button', text: '×',
          title: t('Back to the default'), 'aria-label': t('Back to the default'), hidden: !cur[key] });
        inp.addEventListener('input', () => { set(key, inp.value); clear.hidden = false; });
        clear.addEventListener('click', () => { set(key, ''); renderText(); });
        return row(label, el('div', { class: 'text-colour' }, clear, inp), sub);
      };
      const base = () => cur.textColor || themeColors().text;
      const shadowOn = cur.textShadow > 0;
      // Native replaceChildren() would print the shadow rows' null as the word "null"; el() skips them, this has to too.
      textBlock.replaceChildren(...[
        el('h3', { text: t('Text') }),
        colourRow(t('All text'), 'textColor', () => themeColors().text, t('overrides the theme’s font colour')),
        colourRow(t('Timer digits'), 'timerColor', () => cur.textColor || shown('--t-idle') || base()),
        colourRow(t('Scramble'), 'scrambleColor', base),
        colourRow(t('Solve list'), 'timesColor', base),
        colourRow(t('Statistics'), 'statsColor', base),
        row(t('Shadow'), slider(cur.textShadow, 0, 100, 5, v => {
          set('textShadow', v);
          if ((v > 0) !== shadowOn) renderText();
        }, v => v ? v + '%' : t('Off')), t('a shadow under all text, for reading over a busy background')),
        shadowOn ? row(t('Shadow blur'), slider(cur.textShadowBlur, 0, 30, 1, v => set('textShadowBlur', v), v => v + 'px')) : null,
        shadowOn ? row(t('Shadow distance'), slider(cur.textShadowY, -10, 10, 1, v => set('textShadowY', v), v => v + 'px')) : null,
        shadowOn ? colourRow(t('Shadow colour'), 'textShadowColor', () => '#000000') : null,
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Reset text') }),
            el('span', { class: 'sub', text: t('the theme’s colours and no shadow') })),
          el('button', { class: 'ghost-btn', type: 'button', text: t('reset'), onclick: () => {
            for (const k of TEXT_COLOR_KEYS) set(k, '');
            for (const [k, v] of Object.entries(TEXT_DEFAULTS)) set(k, v);
            renderText();
          } })),
      ].filter(Boolean));
    }
    renderText();

    const glassLiquid = liquidGlassOK();
    const puzzleColors = puzzleColorControls(app);

    body.append(
      group(t('Theme'), grid,
        el('div', { class: 'color-grid' },
          colorItem('accent', 'accent', '#7c5cff'),
          colorItem('secondary', 'accent2', '#35e6c5')),
        row(t('Glass'), chips([
          { value: 'off', label: t('Off') },
          { value: 'frosted', label: t('Frosted') },
          { value: 'liquid', label: glassLiquid ? t('Liquid') : t('Liquid (Chrome only, frosted here)') },
        ], S.glass || 'off', v => set('glass', v)),
          t('see-through panels that bend the background. Reduce effects turns it off.')),
      ),

      textBlock,

      group(t('Background'),
        row('Source', chips([
          { value: 'shader', label: t('Animated') },
          { value: 'gradient', label: t('Gradient') },
          { value: 'image', label: t('Image') },
          { value: 'video', label: t('Video') },
          { value: 'solid', label: t('Solid') },
        ], S.bgMode, v => { set('bgMode', v); renderBgExtra(); })),
        bgExtra,
        row(t('Auto contrast'), toggle(S.autoContrast, v => { set('autoContrast', v); app.refreshBackground(); }),
          t('switch to dark text when the background is bright')),
        row('Dim', slider(S.bgDim, 0, 1, .01, v => set('bgDim', v), v => Math.round(v * 100) + '%')),
        row('Blur', slider(S.bgBlur, 0, 40, 1, v => set('bgBlur', v), v => v + 'px')),
        row('Saturation', slider(S.bgSat, 0, 2, .05, v => set('bgSat', v), v => v.toFixed(2))),
      ),

      group(t('Fonts'),
        row(t('Timer digits'), select(Object.keys(TIMER_FONTS).map(n => ({ value: n, label: n })), S.timerFont, v => set('timerFont', v))),
        row(t('Scramble'), select(Object.keys(SCRAMBLE_FONTS).map(n => ({ value: n, label: n })), S.scrambleFont, v => set('scrambleFont', v)),
          t('fixed-width faces only, so the moves line up')),
        row(t('Interface'), select(Object.keys(UI_FONTS).map(n => ({ value: n, label: n })), S.uiFont, v => set('uiFont', v)),
          t('the top bar, the panels and the stats')),
        row(t('Solve list'), select([{ value: '', label: t('Default') }, ...Object.keys(TIMER_FONTS).map(n => ({ value: n, label: n }))],
          S.timesFont || '', v => set('timesFont', v)), t('the times and averages')),
        row(t('Statistics'), select([{ value: '', label: t('Default') }, ...Object.keys(TIMER_FONTS).map(n => ({ value: n, label: n }))],
          S.statsFont || '', v => set('statsFont', v)), t('the numbers in the stats panel')),
      ),

      group(t('Timer'),
        row('Weight', slider(S.timerWeight, 300, 800, 100, v => set('timerWeight', v))),
        row('Size', slider(S.timerSize, 50, 160, 5, v => set('timerSize', v), v => v + '%')),
        row('Glow', slider(S.timerGlow, 0, 60, 1, v => set('timerGlow', v), v => v + 'px')),
      ),

      puzzleColors.element,

      group(t('Sizes'),
        el('div', { class: 'hint-note', text: t('A saved custom layout controls widget dimensions. Use Interactive resizing to change those sizes; text size controls still adjust readability.') }),
        row(t('Scramble'), slider(S.scrambleSize, 60, 220, 5, v => set('scrambleSize', v), v => v + '%')),
        row(t('Scramble preview'), slider(S.cubeSize, 50, 260, 5, v => set('cubeSize', v), v => v + '%'),
          t('resize and position it with Interactive resizing')),
        row(t('Sidebar width'), slider(S.sidebarWidth, 170, 420, 2, v => set('sidebarWidth', v), v => v + 'px')),
        row(t('Stats text'), slider(S.sidebarText, 70, 160, 5, v => set('sidebarText', v), v => v + '%')),
        row(t('Solve list'), slider(S.timesSize, 70, 160, 5, v => set('timesSize', v), v => v + '%')),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' },
            el('span', { text: t('Preview position') }),
            el('span', { class: 'sub', text: t('use Interactive resizing to move it; drag the cube itself to spin it') })),
          el('div', { style: { display: 'flex', gap: '6px' } },
            el('button', { class: 'ghost-btn', text: 'position', onclick: () => app.resetCubePosition?.() }),
            el('button', { class: 'ghost-btn', text: 'angle', onclick: () => app.resetCubeOrbit?.() }))),
      ),

      group(t('Layout'),
        row(t('Interactive resizing'), toggle(!!S.interactiveResizing, v => {
          if (v) app.layoutEditor?.start();
          else set('interactiveResizing', false);
        }), t('Drag and resize every widget on a snapping grid. Done locks your saved layout. Desktop and tablet only.')),
        row(t('Panel style'), chips([
          { value: 'widget', label: t('Widget') },
          { value: 'flat', label: t('Flat') },
        ], S.panelStyle, v => set('panelStyle', v)), t('cards with a background, or bare content')),
        row(t('Statistics panel'), toggle(S.showStats, v => set('showStats', v))),
        row(t('Scramble preview'), toggle(S.showCube, v => set('showCube', v))),
        row(t('Times strip'), toggle(S.showHistory, v => set('showHistory', v))),
        row(t('Hint facelets'), toggle(S.hintFacelets, v => set('hintFacelets', v)), t('ghost stickers on hidden faces')),
        row(t('Yellow on top'), toggle(S.yellowTop, v => set('yellowTop', v)),
          t('trainer cases drawn with the white cross underneath, the way you are holding it — WCA scrambles stay white on top')),
        row('Density', chips([
          { value: 'compact', label: t('Compact') },
          { value: 'comfortable', label: t('Comfortable') },
          { value: 'spacious', label: t('Spacious') },
        ], S.density, v => set('density', v))),
        row('Motion', chips([
          { value: 'full', label: t('Full') },
          { value: 'reduced', label: t('Reduced') },
          { value: 'off', label: t('Off') },
        ], S.motion, v => set('motion', v))),
        row(t('Reduce effects'), toggle(S.reduceEffects ?? app.softwareGL, v => set('reduceEffects', v)),
          t('a still background and no glass blur — for slow or software-rendered graphics')),
        el('div', { class: 'hint-note', html:
          t('Enable Interactive resizing to arrange the timer, scramble, averages, times, stats, Spotify and cube preview. Every move and resize snaps to the grid. Occupied spaces are rejected. Use the width and height fields for precise grid sizes, or arrow keys on a handle; Shift + arrows resizes. Your phone keeps its own layout.') }),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Panel layout') }),
            el('span', { class: 'sub', text: t('restore the default arrangement') })),
          el('button', { class: 'ghost-btn', text: 'reset', onclick: () => app.resetTiles?.() })),
      ),

      group(t('Share'),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Theme file') }), el('span', { class: 'sub', text: t('send your look to a friend') })),
          el('div', { style: { display: 'flex', gap: '6px' } },
            el('button', {
              class: 'ghost-btn', text: 'export',
              onclick: () => download('tagdatimer-theme.json', JSON.stringify(exportTheme(app.settings), null, 2)),
            }),
            (() => {
              const f = el('input', { type: 'file', accept: '.json', style: { display: 'none' } });
              f.addEventListener('change', async () => {
                try {
                  const data = JSON.parse(await f.files[0].text());
                  importTheme(app.settings, data);
                  BACKGROUND_KEYS.filter(key => key in data).forEach(key => noteBackgroundEdit(app.settings, key));
                  app.applyAll(); app.persist();
                  closeDrawer(); toast('Theme applied', { kind: 'good' });
                } catch (e) { toast(e.message, { kind: 'bad' }); }
              });
              const b = el('button', { class: 'ghost-btn', text: 'import', onclick: () => f.click() });
              return el('span', {}, b, f);
            })(),
          )),
      ),
    );
    mountSettingsSearch(body, { query: searchQuery });
    // A cloud update changes the renderer immediately. Keep the open controls
    // truthful too, retaining the search and scroll position.
    const refresh = () => {
      if (drawerName() !== 'Appearance') return;
      const query = body.querySelector('.settings-search-input')?.value || '';
      const scroll = body.scrollTop;
      openDrawer('Appearance', buildAppearance(app, query));
      body.scrollTop = scroll;
    };
    addEventListener('tt-background-settings', refresh);
    return () => {
      disposePicker?.();
      puzzleColors.dispose();
      removeEventListener('tt-background-settings', refresh);
    };
  };
}


/* =========================================================
   STAT DETAIL — what actually went into that number

   Clicking best / ao5 / ao12 / ao50 / ao100 / mean opens this: every solve
   that counts towards it, with its scramble, and a copy button that produces
   the plain-text block people paste into Discord.
   ========================================================= */

const NEWLINE = String.fromCharCode(10);

/* A session scored in moves prints its numbers in moves. Asked of the solves
   themselves rather than of the current event, because this drawer can be
   opened on a session you are no longer sitting in. */
const movesSession = (list) => (list || []).some(isMoveResult);
const fmtStat = (v, moves = false) => fmtResult(v, moves);

/** One solve's time, in parentheses when the average does not count it. */
function timeCell(solve, trimmed) {
  const v = eff(solve);
  const txt = v === DNF ? 'DNF' : fmtResult(v, isMoveResult(solve)) + (solve.penalty === '+2' ? '+' : '');
  return trimmed ? `(${txt})` : txt;
}

/** The shareable block. Deliberately plain text — it has to survive a paste. */
function statText(w) {
  const lines = [`${w.label}: ${fmtStat(w.value, movesSession(w.list))}`, '',
               movesSession(w.list) ? 'Solutions:' : t('Time List:')];
  w.list.forEach((s, i) => {
    const scramble = (s.scramble || '').replace(/\s+/g, ' ').trim();
    lines.push(`${i + 1}. ${timeCell(s, w.trimmed.has(w.start + i))}   ${scramble}`);
  });
  lines.push('', t('Generated by Tagda Timer'));
  return lines.join(NEWLINE);
}

export function buildStatDetail(app, kind) {
  return (body) => {
    const w = statWindow(kind.includes('@') ? app.solves : (app.statsSolves?.() || app.solves), kind);

    if (!w.list.length) {
      body.append(el('div', { class: 'hint-note', text:
        t('Not enough solves yet for {what}. Keep going — it will fill in.', { what: t(w.label).toLowerCase() }) }));
      return;
    }

    const copyBtn = (label, text, kindClass = 'ghost-btn') => el('button', {
      class: kindClass, text: label,
      onclick: () => app.copyToast(text, label.replace(/^copy /, '').replace(/^\w/, c => c.toUpperCase())),
    });

    body.append(
      el('div', { class: 'stat-detail-head' },
        el('div', {},
          el('div', { class: 'sd-label', text: w.label }),
          el('div', { class: 'sd-value', text: fmtStat(w.value, movesSession(w.list)) })),
        el('div', { class: 'sd-actions' },
          el('button', {
            class: 'btn primary', text: t('share card'),
            title: t('A picture of this average — times and scrambles'),
            onclick: () => app.shareAverageCard(kind),
          }),
          copyBtn(t('copy all'), statText(w), 'ghost-btn'),
          copyBtn(t('times only'), w.list.map((s, i) => timeCell(s, w.trimmed.has(w.start + i))).join(', ')),
          copyBtn(t('scrambles only'), w.list.map(s => (s.scramble || '').replace(/\s+/g, ' ').trim()).join(NEWLINE)),
        )),
      w.trimmed.size
        ? el('div', { class: 'hint-note', text:
            t('Times in brackets are trimmed — the fastest and slowest of the set, which the average does not count.') })
        : null,
    );

    const list = el('div', { class: 'sd-list' });
    w.list.forEach((s, i) => {
      const gi = w.start + i;
      list.append(solveRow(app, s, i + 1, app.solves.indexOf(s), { trimmed: w.trimmed.has(gi) }));
    });
    body.append(list);
  };
}

/**
 * One solve in a list of them: place, time, scramble, where it sits in the
 * session. Shared by the stat detail and the statistics charts, so a solve
 * reads the same wherever it is opened from. `pinned` is the trend chart's
 * card, which states the penalty even when there is none and brings its own
 * buttons instead of the copy one.
 */
function solveRow(app, s, n, gi, { trimmed = false, pinned = false } = {}) {
  const tps = virtualTps(s);
  const scramble = (s.scramble || '').replace(/\s+/g, ' ').trim();
  const penalty = s.penalty === '+2' ? '+2 penalty' : s.penalty === 'DNF' ? 'DNF' : t('no penalty');
  return el('div', { class: `sd-row ${trimmed ? 'trimmed' : ''} ${s.penalty === 'DNF' ? 'dnf' : ''}` },
    el('span', { class: 'sd-i', text: String(n) }),
    el('span', { class: 'sd-t', text: timeCell(s, trimmed) }),
    el('div', { class: 'sd-body' },
      el('div', { class: 'sd-scramble', text: scramble || t('(no scramble recorded)') }),
      el('div', { class: 'sd-meta', text: [
        `solve #${gi + 1}`,
        pinned ? penalty : '',
        fmtDate(s.createdAt),
        tps === null ? '' : t('{turns} turns · {tps} TPS', { turns: s.virtualTurns, tps: tps.toFixed(2) }),
        s.caseName || '',
        s.comment || '',
      ].filter(Boolean).join(' · ') }),
      hasReplay(s.id) ? el('button', {
        class: 'ghost-btn sm', text: t('Watch replay'), style: { alignSelf: 'flex-start' },
        onclick: () => openReplay(s),
      }) : null),
    pinned ? null : el('button', {
      class: 'ghost-btn sm', text: 'copy',
      title: t('Copy this scramble'),
      onclick: () => app.copyToast(scramble, 'Scramble'),
    }),
  );
}

/* =========================================================
   SPOTIFY
   Its own section rather than a row buried in Appearance: it owns an account
   link, a live connection and a now-playing readout, none of which are
   "appearance" in the sense the rest of that panel means.
   ========================================================= */
export function buildSpotify(app) {
  return (body) => {
    const set = (k, v) => app.setSetting(k, v);

    const render = () => {
      body.innerHTML = '';
      const st = app.spotifyState();
      const connected = st.connected;

      /* ---- the whole feature, in one button ----
         Everything a normal person needs is here. There is no client ID to
         find, no dashboard to visit and no setup to read: the app is already
         registered, and its identifier is public by design. */
      body.append(
        group(t('Spotify'),
          el('div', { class: `spot-hero ${connected && !st.denied ? 'on' : ''}` },
            el('div', { class: 'spot-hero-dot' }),
            el('div', {},
              el('div', { class: 'spot-hero-title', text:
                st.denied ? t('Linked, but blocked')
                : connected ? 'Connected' : t('Not connected') }),
              /* Nothing here when denied: an invitation to "link an account"
                 is nonsense to someone who just did, and the warning below
                 carries the whole message. */
              st.denied ? null
                : el('div', { class: 'spot-hero-sub', text: connected
                    ? (st.artworkReadable === false
                        ? t('Artwork colours are blocked by Spotify’s CDN, so the cover is used as a background instead.')
                        : st.artworkMono
                          ? t('This cover is black and white, so the timer is too — there is no hue in it to borrow.')
                          : t('The timer takes its colours from whatever you are playing.'))
                    : t('Link an account and the timer takes its colours from the album art of whatever you are playing.') }),
              !connected
                ? el('div', { class: 'spot-hero-sub', text:
                    t('Worth knowing first: Spotify only lets {n} people use this connection, and they have to be added by hand by whoever runs this site. If you are not one of them, Connect will appear to work and then show nothing — set up your own connection below instead.', { n: st.devModeLimit }) })
                : null,
              connected && !st.canControl
                ? el('div', { class: 'spot-hero-warn', text:
                    t('Reconnect to enable the play, next and previous buttons — this link was made before they existed.') })
                : null,
              connected && st.blocked
                ? el('div', { class: 'spot-hero-warn', text: st.blocked })
                : null,
              /* The refusal that used to be invisible. Spotify hands out a
                 perfectly good token to someone who is not on the app's list
                 and only then refuses every request, so this is the only
                 place a visitor can find out what went wrong. */
              st.denied
                ? el('div', { class: 'spot-hero-warn', text:
                    t('Spotify accepted the login but will not share what you are playing, because this account is not on this app’s guest list. That list is capped at {n} people and only the site’s owner can add you. To use it anyway, set up your own connection below — you will need Spotify Premium for that.', { n: st.devModeLimit }) })
                : null),
            connected
              ? el('button', { class: 'btn danger', text: t('Disconnect'),
                  onclick: async () => { await app.disconnectSpotify(); render(); } })
              : el('button', { class: 'btn primary', text: t('Connect Spotify'), disabled: !!st.builtInOff,
                  onclick: () => app.connectSpotify() }),
          ),
          // Switched off from the admin console (config/spotify): your own app below still works.
          st.builtInOff ? el('div', { class: 'hint-note warn-note', text:
            st.builtInOff + ' ' + t('Your own connection, below, is not affected.') }) : null,
          st.problem ? el('div', { class: 'hint-note warn-note', text:
            st.problem.reason
            + (st.problem.openInstead
                ? t(' Open the timer at {url} instead — that is a different origin, so it keeps its own solves.', { url: st.problem.openInstead })
                : '') }) : null,
          el('div', { class: 'hint-note', text:
            t('Only "read what you are currently playing" and playback control are requested — it cannot read your library or change anything about the account. Revoke it any time at spotify.com/account/apps.') }),
        ),
      );

      /* ---- what it drives ---- */
      if (connected && !st.denied) {
        body.append(group(t('What the album drives'),
          row(t('Tint'), chips([
            { value: 'accent', label: t('Colours') },
            { value: 'background', label: t('Artwork') },
            { value: 'both', label: t('Both') },
          ], app.settings.spotifyTint, v => set('spotifyTint', v))),
          row(t('Background gradient'), toggle(app.settings.spotifyGradient !== false,
            v => set('spotifyGradient', v)),
            t('album colours in the animated and gradient backgrounds')),
          row(t('Now playing panel'), toggle(app.settings.showSpotifyPanel,
            v => { set('showSpotifyPanel', v); app.syncSpotifyPanel?.(); }),
            t('the cover, track and controls in the sidebar')),
          row(t('Track under the scramble'), toggle(app.settings.spotifyNowPlaying,
            v => set('spotifyNowPlaying', v)), t('a single line, off by default')),
          (() => {
            const now = app.albumNow?.();
            const name = now && (now.track.album || now.track.title);
            return row(t('Save colours as a theme'),
              el('button', { class: 'ghost-btn sm', type: 'button', text: 'Save',
                disabled: !now, onclick: () => app.saveAlbumTheme() }),
              name ? t('keeps {name} in Appearance → Theme', { name }) : t('play something to save its colours'));
          })(),
          el('div', { class: 'hint-note', text:
            t('Colours are never written into your saved theme, and never change mid-solve — a new track waits for the timer to go idle. The status colours for inspection are never touched at all.') }),
        ));
      }

      body.append(group(t('Share cards'),
        row(t('Show song on share cards'), toggle(app.settings.spotifyShareCard,
          v => set('spotifyShareCard', v)),
          t('Save the song playing at the finish in this browser. Turn off to hide songs on all cards.')),
      ));

      /* ---- the escape hatch, folded away ----
         The built-in app is capped at 5 listed users by Spotify, and there is
         no way to raise that. Anyone past the cap can point the timer at an app
         of their own instead — which since the cap dropped to 5 is most
         visitors, so it is no longer a corner case. It stays folded because the
         Premium requirement makes it a dead end for a lot of people, and the
         hero above now says so before anyone opens it. */
      const DASHBOARD = 'https://developer.spotify.com/dashboard';
      const dashLink = (text) => el('a', { class: 'spot-dash', href: DASHBOARD,
        target: '_blank', rel: 'noopener noreferrer', text });
      const adv = el('details', { class: 'adv' },
        el('summary', {},
          el('div', {},
            el('div', { class: 'adv-title', text: t('Set up your own connection') }),
            el('div', { class: 'adv-sub', text:
              t('Not one of the {n}? Make your own in about five minutes.', { n: st.devModeLimit }) }))),
        el('div', { class: 'adv-body' },
          el('a', { class: 'btn spot-go', href: DASHBOARD, target: '_blank',
            rel: 'noopener noreferrer', text: t('Open the Spotify Developer Dashboard ↗') }),
          el('div', { class: 'hint-note', text:
            t('Spotify only allows {n} people to use this site’s connection, and there is no way to raise that — Spotify stopped granting bigger limits to projects like this one. Everyone else has to make their own connection. It is free, takes about five minutes, and only has to be done once.', { n: st.devModeLimit }) }),
          st.ownerNeedsPremium
            ? el('div', { class: 'hint-note warn-note', text:
                t('You need Spotify Premium for this. Anyone can create the connection, but since early 2026 Spotify refuses to share your music with a connection whose owner is not a Premium subscriber — and doing this makes you the owner. On a free account the steps below will all appear to work, and then nothing will play through. Ask the site’s owner to add you to the guest list instead.') })
            : null,
          el('div', { class: 'setup-steps' },
            step(1, t('Create an app'),
              'Go to ', dashLink('developer.spotify.com/dashboard'),
              t(', sign in, and press Create app. Give it any name you like and tick "Web API".')),
            step(2, t('Add the redirect address'),
              t('In the app’s settings, paste the address below into "Redirect URIs" and save. It has to match exactly, character for character.')),
            step(3, t('Add yourself as a user'),
              t('Open the User Management tab and add your own name and Spotify email. This is easy to miss, and without it Spotify refuses everything — even though the connection is yours.')),
            step(4, t('Copy the Client ID'),
              t('It is on the app’s settings page. Paste it in the box below. Ignore the client secret — this site never uses one and never asks for one.')),
          ),
          row(t('Redirect URI'), el('div', { class: 'copy-field' },
            el('code', { text: st.redirectUri }),
            el('button', { class: 'ghost-btn sm', text: 'copy',
              onclick: () => app.copyToast(st.redirectUri, t('Redirect URI')) }))),
          ownAppRow(app, st, render),
        ));
      if (st.usingOwnApp) adv.open = true;
      body.append(adv);
    };

    render();
    // A redirect can complete while this panel is open. Every drawer shares one
    // body, so once another drawer has replaced this one there is nothing to redraw.
    app.spotifyChanged = () => { if (current === 'Spotify') render(); };
  };
}

/** The client-ID override, plus the way back to the built-in app. */
function ownAppRow(app, st, render) {
  const input = el('input', {
    class: 'inp', type: 'text', placeholder: t('client ID (leave blank to use the built-in app)'),
    value: app.settings.spotifyClientId || '', style: { flex: '1' },
  });
  input.addEventListener('change', async () => {
    const next = input.value.trim();
    if (next === (app.settings.spotifyClientId || '')) return;
    // Tokens belong to the app that issued them, so switching apps has to drop
    // them or the next call authenticates as the wrong application.
    await app.disconnectSpotify();
    app.setSetting('spotifyClientId', next);
    render();
  });
  return row(t('Client ID'), input, st.usingOwnApp ? t('using your own app') : t('using the built-in app'));
}

/** One numbered step in the setup list. */
function step(n, title, ...detail) {
  return el('div', { class: 'setup-step' },
    el('span', { class: 'ss-n', text: String(n) }),
    el('div', {},
      el('div', { class: 'ss-t', text: title }),
      el('div', { class: 'ss-d' }, ...detail)));
}

/* =========================================================
   SETTINGS
   ========================================================= */
function puzzleColorControls(app) {
  let family = 'nxn', revision = 0, disposed = false;
  const preview = el('div', { class: 'puzzle-color-preview', role: 'img', 'aria-label': 'NxN cubes solved color preview' });
  const renderPreview = async () => {
    const request = ++revision;
    try {
      const source = await puzzleColorPreview(family);
      if (disposed || request !== revision) return;
      // Trusted, bundled SVG; prefix IDs so its <use> references cannot collide
      // with other inline puzzle diagrams on the page.
      const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
      const ids = new Map([...svg.querySelectorAll('[id]')].map(n => [n.id, `scheme-preview-${n.id}`]));
      for (const node of [svg, ...svg.querySelectorAll('*')]) {
        if (ids.has(node.id)) node.id = ids.get(node.id);
        for (const attr of [...node.attributes]) {
          if (attr.localName === 'href' && ids.has(attr.value.slice(1))) attr.value = '#' + ids.get(attr.value.slice(1));
          else attr.value = attr.value.replace(/url\(#([^)]+)\)/g, (all, id) => ids.has(id) ? `url(#${ids.get(id)})` : all);
        }
      }
      svg.setAttribute('aria-hidden', 'true');
      preview.setAttribute('aria-label', `${COLOR_PUZZLES[family].label} solved color preview`);
      preview.replaceChildren(document.importNode(svg, true));
    } catch {
      if (!disposed && request === revision) preview.textContent = t('Preview unavailable');
    }
  };
  const faces = el('div', { class: 'puzzle-color-grid' });
  const saved = () => app.settings.puzzleColors?.[family] ?? (family === 'nxn' ? app.settings.cubeColors : null) ?? {};
  const save = colors => {
    app.setSetting('puzzleColors', { ...app.settings.puzzleColors, [family]: colors });
    renderPreview();
  };
  const render = () => {
    faces.replaceChildren();
    for (const [face, fallback] of Object.entries(COLOR_PUZZLES[family].colors)) {
      const value = validColor(saved()[face]) ? saved()[face] : fallback;
      const picker = el('input', { type: 'color', value, 'aria-label': `${face} face color` });
      const hex = el('input', { class: 'inp', value, type: 'text', maxlength: 7, 'aria-label': `${face} face hex`, spellcheck: 'false' });
      const commit = value => { save({ ...saved(), [face]: value }); picker.value = hex.value = value; hex.removeAttribute('aria-invalid'); };
      picker.addEventListener('input', () => commit(picker.value));
      picker.addEventListener('change', () => { if (saved()[face] !== picker.value) commit(picker.value); });
      hex.addEventListener('input', () => { if (validColor(hex.value)) commit(hex.value.toLowerCase()); });
      hex.addEventListener('change', () => { if (validColor(hex.value)) commit(hex.value.toLowerCase()); else { hex.value = picker.value; hex.setAttribute('aria-invalid', 'true'); } });
      faces.append(el('div', { class: 'puzzle-color-face' }, el('span', { text: face }), picker, hex));
    }
  };
  const dropdown = select(Object.entries(COLOR_PUZZLES).map(([value, p]) => ({ value, label:p.label })), family, value => { family = value; render(); renderPreview(); });
  dropdown.setAttribute('aria-label', 'Color scheme puzzle');
  render();
  renderPreview();
  const element = group(t('Puzzle color schemes'),
    row(t('Puzzle'), dropdown, t('Edit each face to match your puzzle. NxN applies to all cube sizes.')),
    el('div', { class: 'puzzle-color-editor' },
      el('div', { class: 'puzzle-color-preview-wrap' }, preview, el('span', { class: 'puzzle-color-caption', text: t('Solved preview · all faces') })),
      faces),
    el('button', { class: 'ghost-btn sm', text: t('Reset this color scheme'), onclick: () => { save({ ...COLOR_PUZZLES[family].colors }); render(); } }));
  return { element, dispose: () => { disposed = true; revision++; } };
}

// The same real Bluetooth connection controls in Settings and Your cubes.
function bluetoothCubeRow(app) {
  let disposed = false, preparing = true, failure = '';
  const icon = el('span', { class:'smart-device-icon', 'aria-hidden':'true', html:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m7 7 10 10-5 4V3l5 4L7 17"/></svg>' });
  const name = el('span', { class:'smart-device-name', text:t('Connect smart cube') });
  const detail = el('span', { class:'sub', text:t('Pair a GAN or MoYu cube via Bluetooth · standard 3×3 practice') });
  const status = el('span', { class:'smart-device-state', role:'status', 'aria-live':'polite' });
  const connect = el('button', { type:'button', class:'smart-device-connect', text:t('Connect GAN'), disabled:true });
  const moyu = el('button', { type:'button', class:'smart-device-connect smart-device-moyu', text:t('Connect MoYu V11 AI'), disabled:true,
    onclick:() => run(() => app.connectSmartCube('moyu')) });
  const configure = el('button', { type:'button', class:'ghost-btn sm', text:t('Configure'), hidden:true,
    onclick:() => app.openSmartCubeSettings() });
  const disconnect = el('button', { type:'button', class:'ghost-btn sm', text:t('Disconnect'), hidden:true,
    onclick:() => run(() => app.disconnectSmartCube()) });
  const actions = el('div', { class:'smart-device-actions' }, connect, moyu, configure, disconnect);
  const element = el('div', { class:'row smart-device-row', dataset:{searchLabel:'Bluetooth cube'} },
    icon, el('div', { class:'lbl' }, name, detail, status), actions);

  function refresh() {
    if (disposed) return;
    const controller = app.smartCubeController?.();
    const state = controller?.connectionState;
    const connected = state === 'connected';
    const attached = !!controller?.connection;
    const warmingUp = attached && controller.connection.protocolPatch && !controller.stream?.state;
    const busy = ['requesting permission','connecting','reading initial state'].includes(state);
    const unsupported = !navigator.bluetooth || !isSecureContext || state === 'unsupported';
    element.dataset.connected = String(connected);
    element.setAttribute('aria-busy', String(preparing || busy));
    name.textContent = connected || warmingUp ? controller.deviceInfo.name : t('Connect smart cube');
    detail.textContent = unsupported ? t('Bluetooth needs Chrome or Edge on localhost or HTTPS.') :
      connected ? [controller.battery == null ? t('Bluetooth connected') : t('{n}% battery', {n:controller.battery}),
        app.settings.inputMode === 'smart' ? t('Smart cube input') : t('Another timing input is selected')].join(' · ') :
      t('Pair a GAN or MoYu cube via Bluetooth · standard 3×3 practice');
    status.textContent = failure || (preparing ? t('Preparing Bluetooth…') : unsupported ? t('Bluetooth unavailable') :
      warmingUp ? t('Make one slow turn and undo it, then wait for the cube state') :
      connected ? t('Connected') : busy ? t(state === 'requesting permission' ? 'Choose your cube in the Bluetooth picker…' : 'Connecting…') :
      state === 'chooser cancelled' ? t('Pairing cancelled. You can try again.') :
      ['connection error','permission denied','initial state missing'].includes(state) ? t(state) : t('Not connected'));
    connect.hidden = attached && (!connected || app.settings.inputMode === 'smart');
    connect.textContent = t(connected ? 'Use cube' : failure ? 'Retry' : 'Connect GAN');
    connect.disabled = preparing || busy || unsupported || (!controller?.protocol && !failure);
    moyu.hidden = attached;
    moyu.disabled = preparing || busy || unsupported || !controller?.moyu;
    configure.hidden = !connected;
    disconnect.hidden = !attached;
    disconnect.disabled = false;
  }
  function run(action) {
    failure = '';
    try { Promise.resolve(action()).catch(error => { if (!disposed) { failure = error.message; refresh(); } }); }
    catch (error) { failure = error.message; }
    refresh();
  }
  function prepare() {
    preparing = true; failure = ''; refresh();
    Promise.resolve().then(() => app.prepareSmartCube()).then(controller => {
      if (!controller.protocol) throw new Error(t('Bluetooth code could not load. Retry the connection.'));
    }).catch(error => { if (!disposed) failure = error.message; }).finally(() => {
      preparing = false; refresh();
    });
  }
  connect.addEventListener('click', () => {
    if (failure) { prepare(); return; }
    // Keep this synchronous: the controller opens the native Bluetooth picker.
    run(() => app.smartCubeController()?.connection ? app.setSetting('inputMode', 'smart') : app.connectSmartCube());
  });
  document.addEventListener('smart-cube-status-change', refresh);
  prepare();
  return { element, dispose:() => { disposed = true; document.removeEventListener('smart-cube-status-change', refresh); } };
}

export function buildSmartCubeSettings(app) {
  return body => {
    const controller = app.smartCubeController?.();
    const back = () => openDrawer('Settings', buildSettings(app));
    if (controller?.connectionState !== 'connected') {
      body.append(el('button', { class:'ghost-btn', text:t('Back to settings'), onclick:back }),
        el('p', { class:'hint-note', text:t('Connect your cube to begin') }));
      return;
    }
    const settings = app.settings;
    const size = slider(settings.smartCubeSize ?? 100, 65, 140, 5,
      value => app.setSetting('smartCubeSize', value), value => `${value}%`);
    size.querySelector('input').setAttribute('aria-label', t('Cube size'));
    const rear = toggle(settings.smartCubeHints !== false, value => app.setSetting('smartCubeHints', value));
    rear.querySelector('input').setAttribute('aria-label', t('Show rear stickers'));
    const net = toggle(!!settings.smartCubeNet, value => {
      app.setSetting('smartCubeNet', value);
      rear.querySelector('input').disabled = value;
    });
    net.querySelector('input').setAttribute('aria-label', t('Use sticker net'));
    rear.querySelector('input').disabled = !!settings.smartCubeNet;
    const gyro = toggle(settings.smartCubeGyro !== false, value => app.setSetting('smartCubeGyro', value));
    gyro.querySelector('input').setAttribute('aria-label', t('Follow gyroscope'));
    const action = (label, onclick) => el('button', { class:'ghost-btn sm', text:t(label), onclick });
    body.append(
      el('button', { class:'ghost-btn smart-settings-back', text:`← ${t('Back to settings')}`, onclick:back }),
      el('div', { class:'smart-settings-heading' }, el('h2', { text:t('Smart cube') }),
        el('p', { text:`${controller.deviceInfo.name}${controller.battery == null ? '' : ` · ${controller.battery}%`}` }),
        el('p', { text:[controller.deviceInfo.hardwareName,
          controller.deviceInfo.firmware ? t('Firmware {version}', { version:controller.deviceInfo.firmware }) : '',
          controller.deviceInfo.gyroSupported === false ? t('No gyroscope · turn tracking is available') : ''].filter(Boolean).join(' · ') })),
      ...(controller.connection?.protocolPatch ? [el('p', { class:'sub', text:t('i Carry 4 · Early support. Check that the preview matches your cube before solving.') })] : []),
      group(t('Cube preview'),
        row(t('Cube size'), size, t('fits the available space on every screen')),
        row(t('Show rear stickers'), rear, t('see the colours on the hidden faces')),
        row(t('Follow gyroscope'), gyro, t('rotate the preview with your cube; recording continues when off')),
        row(t('Use sticker net'), net, t('flat view of all six faces'))),
      group(t('Cube controls'),
        row(t('Camera'), action('Reset camera', () => controller.preview.reset()), t('also re-centres the gyroscope view')),
        row(t('Cube state'), action('Refresh cube state', () => controller.requestState())),
        ...(controller.connection?.canReset === false ? [] : [row(t('Calibration'), action('Calibrate solved cube', () => controller.calibrate()), t('only after physically solving all six faces'))]),
        row(t('Timing input'), action('Switch to keyboard', () => { controller.switchInput(); back(); }))),
    );
    const connectionChanged = () => { if (controller.connectionState !== 'connected') back(); };
    document.addEventListener('smart-cube-connection-change', connectionChanged);
    return () => document.removeEventListener('smart-cube-connection-change', connectionChanged);
  };
}

export function buildVirtualCubeSettings(app, initialSection = 'view') {
  return body => {
    if (app.settings.inputMode !== 'virtual' || !virtualSize(app.settings.event)) return;
    const view = buildVirtualCubeControls(app, { group, row, select }, 'view');
    const cube = buildVirtualCubeControls(app, { group, row, select }, 'cube');
    const tabs = el('div', { class: 'vcube-settings-tabs', role: 'group', 'aria-label': t('Virtual cube settings sections') });
    const show = section => {
      view.hidden = section !== 'view'; cube.hidden = section !== 'cube';
      for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.section === section));
    };
    for (const [section, label] of [['view', 'Adjust view'], ['cube', 'Cube settings']]) tabs.append(el('button', {
      type: 'button', text: label, dataset: { section }, onclick: () => show(section),
    }));
    show(initialSection === 'cube' ? 'cube' : 'view');
    body.append(tabs, view, cube);
  };
}

export function buildSettings(app, searchQuery = '') {
  return (body) => {
    const health = buildDataHealthRow(() => openDataHealth(app));
    const statsShare = buildStatsShareRow();
    const S = app.settings;
    const set = (k, v) => app.setSetting(k, v);
    const bluetooth = bluetoothCubeRow(app);
    const timingInputs = chips([
      { value:'timer', label:t('Keyboard') },
      { value:'manual', label:t('Type them') },
      { value:'gan', label:t('GAN Bluetooth') },
      { value:'stackmat', label:t('Stackmat (aux)') },
      { value:'virtual', label:t('Virtual cube') },
    ], S.inputMode || 'timer', value => {
      set('inputMode', value);
      openDrawer('Settings', buildSettings(app, searchQuery));
    });
    const syncTimingInput = () => timingInputs.setValue(S.inputMode || 'timer');
    document.addEventListener('smart-cube-status-change', syncTimingInput);

    /* "Confirm misfires" and how short a misfire is. The slider is greyed out
       while the toggle is off, and the toggle's own line reads its value. */
    const misfireRows = () => {
      const secs = () => ((S.misfireMs ?? 500) / 1000).toFixed(1);
      const sub = () => t('ask before recording a sub-{n}s solve', { n: secs() });
      const sw = row(t('Confirm misfires'), toggle(S.confirmShortSolves, v => { set('confirmShortSolves', v); sync(); }), sub());
      const sl = row(t('Misfire threshold'), slider((S.misfireMs ?? 500) / 1000, 0.3, 5, 0.1,
        v => { set('misfireMs', Math.round(v * 1000)); sw.querySelector('.sub').textContent = sub(); },
        v => v.toFixed(1) + ' s'));
      const sync = () => {
        sl.classList.toggle('off', !S.confirmShortSolves);
        sl.querySelector('input').disabled = !S.confirmShortSolves;
      };
      sync();
      return el('div', {}, sw, sl);
    };

    const solveAnimationSpeed = slider(S.solveAnimationSpeed ?? 1.75, 1, 3, 0.25,
      v => set('solveAnimationSpeed', v), v => v + '×');
    solveAnimationSpeed.querySelector('input').setAttribute('aria-label', t('Solve animation speed'));
    const syncSolveAnimationSpeed = () => {
      solveAnimationSpeed.querySelector('input').disabled = S.solveAnimations === false;
      solveAnimationSpeed.classList.toggle('off', S.solveAnimations === false);
    };
    syncSolveAnimationSpeed();

    body.append(
      buildSettingsPresets(app, DEFAULTS),
      group(t('Inspection'),
        row(t('WCA inspection'), toggle(S.inspection, v => set('inspection', v)), t('15s, +2 after 15, DNF after 17')),
        row(t('Callouts'), chips([
          { value: 'beep', label: t('Beep') },
          ...(canSpeak() ? [{ value: 'voice', label: t('Voice') }] : []),
          { value: 'off', label: t('Off') },
        ], S.callouts, v => set('callouts', v)), t('a tone, or a voice saying "8 seconds" and "12 seconds"')),
      ),

      group(t('Timing input'),
        row(t('Where times come from'), timingInputs,
          t('the spacebar, a typed time, a GAN Bluetooth timer, a Stackmat, or a virtual cube')),
        S.inputMode === 'virtual'
          ? el('div', { class: 'hint-note', html:
              t('Turn the cube with your saved keys under <b>Virtual cube</b> below. The first turn starts the clock and a solved cube stops it; <b>Space</b> starts inspection, <b>Esc</b> resets. Arrow keys change the camera. While it is on, mapped keys turn the cube instead of opening shortcuts. For 2x2 to 7x7 only') +
              (virtualSize(S.event) ? '' : t(' &mdash; this event stays on the spacebar')) +
              t(', and its solves go in a &ldquo;Virtual&rdquo; session per event so they never mix with your real averages.') })
          : null,
        S.inputMode === 'manual'
          ? el('div', { class: 'hint-note', html:
              t('Type the time under the clock and press <b>Enter</b>. It understands <b>12.34</b>, <b>1:05.67</b>, bare digits (<b>1234</b> is 12.34), <b>12.34+2</b> for a plus two, and <b>DNF</b>. Each entry records against the scramble on screen and moves you to the next one.') })
          : null,
        // Switched off from the admin console (features.stackmat): the keyboard is in use until it is back.
        S.inputMode === 'stackmat' && app.stackmatOff?.()
          ? el('div', { class: 'sc-blocked', role: 'status', text: app.stackmatOff() })
          : S.inputMode === 'stackmat'
          ? stackmatControls(app)
          : null,
        S.inputMode === 'stackmat' && !app.stackmatOff?.()
          ? el('div', { class: 'hint-note', html:
              t('Run a 3.5&nbsp;mm cable from the timer&rsquo;s data port to this machine&rsquo;s <b>microphone</b> input and allow the microphone when asked. The bar under the clock says whether packets are actually arriving — if it stays on &ldquo;no signal&rdquo;, raise the input level in your sound settings and check the cable is in the mic socket, not line-out.') })
          : null,
        el('div', { class: 'hint-note', html:
            t('For a GAN Smart Timer, select <b>GAN Bluetooth</b>, close Settings and click <b>Connect</b> under the clock. Choose your GAN-ST device in Chrome on desktop or Android. Press Space for inspection if enabled. Races and daily challenges use their own input settings.') }),
      ),

      group(t('Bluetooth cube'), bluetooth.element),

      S.inputMode === 'virtual' && virtualSize(S.event)
        ? group(t('Virtual cube'), row(t('Cube controls'),
            el('button', { class: 'ghost-btn', type: 'button', text: 'Open cube settings', onclick: () => app.openVirtualCubeSettings() }),
            t('view, size, starting orientation and keyboard bindings')))
        : null,

      group(t('Timer'),
        row(t('Solve animations'), toggle(S.solveAnimations !== false, v => {
          set('solveAnimations', v);
          syncSolveAnimationSpeed();
        }), t('animate desktop +2, DNF and delete edits')),
        row(t('Solve animation speed'), solveAnimationSpeed,
          t('speed of desktop +2, DNF and delete animations')),
        row(t('Hold time'), chips([
          { value: 0, label: t('Instant') },
          { value: 300, label: t('300 ms') },
          { value: 500, label: t('500 ms') },
        ], S.holdTime, v => set('holdTime', +v)), t('instant starts on the press; the others arm first and start on release')),
        row('Decimals', chips([{ value: 2, label: t('0.00') }, { value: 3, label: '0.000' }], S.precision, v => set('precision', +v))),
        row(t('While running'), chips([
          { value: 'full', label: t('Full') },
          { value: 'seconds', label: t('Seconds') },
          { value: 'hidden', label: t('Hidden') },
        ], S.runningDigits || 'full', v => set('runningDigits', v)),
          t('what the clock shows mid-solve — the final time is always shown in full')),
        row(t('Show start hint'), toggle(S.showHint !== false, v => set('showHint', v)), t('the “tap space, release to start” line')),
        // Touch gestures work on phones, tablets and touch-enabled computers.
        row(t('Swipe to edit times'), toggle(S.swipeEdit !== false, v => set('swipeEdit', v)),
          t('after a solve, swipe the time: ↑ +2 · ↓ DNF · ← delete · → no penalty')),
        row(t('Focus mode'), toggle(S.focusMode, v => set('focusMode', v)), t('everything but the digits fades out')),
        row(t('Scrambles only'), toggle(S.scramblesOnly, v => set('scramblesOnly', v)),
          t('no timer: space, a tap or a swipe deals the next scramble, ← goes back')),
        row(t('Show BPA / WPA'), toggle(S.showBpa !== false, v => set('showBpa', v)),
          t('best and worst possible ao5 once four solves are in')),
        row(t('Pace ghost'), toggle(S.paceGhost, v => set('paceGhost', v)), t('live bar racing your best')),
        row(t('Pace reference'), chips([{ value: 'pb', label: t('PB single') }, { value: 'ao5', label: t('Current ao5') }], S.paceRef, v => set('paceRef', v))),
        row(t('Start with the mouse'), toggle(S.mouseTimer, v => set('mouseTimer', v)), t('click the screen to start and stop — touch always works')),
        misfireRows(),
        row(t('Sound on PB'), toggle(S.soundOnPB, v => set('soundOnPB', v))),
        row(t('Metronome'), toggle(S.metronome, v => set('metronome', v)),
          t('a click on the beat while the timer runs — one move per beat to practise a smooth cross and F2L')),
        row(t('Metronome speed'), slider(S.metronomeBpm, 30, 240, 5, v => set('metronomeBpm', v), v => v + ' bpm')),
        row(t('Metronome window'), toggle(S.metroOpen, v => set('metroOpen', v)),
          t('a floating beat meter with its own start/stop and bpm — it keeps ticking with the timer idle, for drilling an algorithm to a beat. Drag it anywhere; same speed as the setting above.')),
        row(t('Multiphase splits'), chips([
          { value: 0, label: t('Off') },
          { value: 2, label: '2' },
          { value: 3, label: '3' },
          { value: 4, label: '4' },
          { value: 5, label: '5' },
        ], S.multiphase || 0, v => set('multiphase', +v)),
          t('press the split key mid-solve to close a phase instead of stopping — cross/F2L/OLL/PLL, whatever you use it for. Off on blind events, which already split memo/exec.')),
      ),

      group(t('Webcam replay'), webcamControls(app)),

      /* Where the top bar's keyboard button went: the camera took its place,
         and both of these still open from anywhere with ? and Ctrl+K or /. */
      group(t('Keyboard & commands'),
        row(t('Keyboard shortcuts'), el('button', { class: 'ghost-btn sm', text: t('Edit'),
          onclick: () => openDrawer(t('Keyboard shortcuts'), buildShortcuts(), { wide: true }) }),
          t('every key the timer answers to, and which key does what. ? opens it from anywhere')),
        row(t('Command palette'), el('button', { class: 'ghost-btn sm', text: t('Open'),
          onclick: () => { closeDrawer(); app.openCommands?.(); } }),
          t('any event, mode, panel or action by name. Ctrl+K or / opens it from anywhere')),
      ),

      group(t('Learn mode'),
        el('div', { class: 'hint-note', html:
            t('On top of any trainer mode: a case you have never seen arrives with its algorithm, after that you are asked to recall it, and how the solve went decides when it comes back. Turn it on from the case picker, or give it a key in Keyboard shortcuts.') }),
        row(t('New cases per sitting'), slider(S.learnNewPerSession, 1, 15, 1, v => set('learnNewPerSession', v)),
          t('how many cases you have never seen may be introduced before you switch it off and on again')),
        row(t('Counts as slow'), slider(S.learnSlowFactor, 1.1, 3, .1, v => set('learnSlowFactor', v), v => v.toFixed(1) + '×'),
          t('a solve this much slower than your own average on the case holds it back instead of advancing it')),
      ),

      group(t('Fewest Moves'),
        row(t('Attempt length'), chips([
          { value: 60, label: t('60 min') },
          { value: 30, label: t('30 min') },
          { value: 10, label: t('10 min') },
          { value: 1, label: t('1 min') },
        ], S.fmcMinutes ?? 60, v => set('fmcMinutes', +v)),
          t('60 minutes is the WCA limit (E2b). The shorter ones are practice — the result is still judged the same way.')),
      ),

      group(t('Multi-blind'),
        row(t('Cubes per attempt'), slider(S.multiCount, 2, 20, 1, v => set('multiCount', v))),
      ),

      group(t('Blindsolving'),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' },
            el('span', { text: t('Buffers, orientation, letters') }),
            el('span', { class: 'sub', text: t('and the memo/execution split') })),
          el('button', {
            class: 'ghost-btn', text: 'open',
            onclick: () => openDrawer('Blindsolving', buildBlindsolving(app, searchQuery)),
          })),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' },
            el('span', { text: t('Letter pairs') }),
            el('span', { class: 'sub', text: t('words, images and your own algs') })),
          el('button', {
            class: 'ghost-btn', text: 'open',
            onclick: () => openDrawer(t('Letter pairs'), buildLetterPairs(app), { wide: true }),
          })),
      ),

      group(t('Appearance'),
        row(t('Theme, background and layout'), el('button', {
          class: 'ghost-btn', text: 'open',
          onclick: () => openDrawer('Appearance', buildAppearance(app, searchQuery)),
        }), t('colours, puzzle color schemes, fonts, sizes and panels')),
      ),

      group(t('Tagda Wrapped'),
        row(t('Your 2026 in cubing'),
          el('button', { id: 'btn-wrapped-settings', class: 'ghost-btn', type: 'button', text: t('open'), 'aria-haspopup': 'dialog',
            'data-wrapped-launch': true, onclick: e => app.openWrapped(e.currentTarget) }),
          t('your year across all sessions, with music'))),

      group(t('Data'),
        health.row,
        statsShare.row,
        ...(location.hostname === 'tagdatimer.me' || location.hostname === 'localhost' ? [buildVercelImport()] : []),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Backup') }), el('span', { class: 'sub', text: t('every session and solve as JSON') })),
          el('button', {
            class: 'ghost-btn', text: 'export',
            onclick: prepareBackup,
          })),
        (() => {
          // One picker for both formats. csTimer writes JSON into a .txt, so an
          // extension filter is exactly the wrong thing to trust — the importer
          // reads the file and decides what it is.
          const f = el('input', {
            type: 'file',
            accept: '.json,.txt,text/plain,application/json',
            style: { display: 'none' },
          });
          const status = el('div', { class: 'sub', text: t('Tagda backup (.json), csTimer or CubeDesk export (.txt)') });
          const btn = el('button', { class: 'ghost-btn', text: t('choose file'), onclick: () => f.click() });

          f.addEventListener('change', async () => {
            const file = f.files?.[0];
            if (!file) return;
            btn.disabled = true;
            status.textContent = t('reading {file}…', { file: file.name });
            try {
              const res = await app.importFile(file, {
                onProgress: (n, name) => { status.textContent = t('{n} solves… ({name})', { n, name }); },
              });
              const src = { cstimer: 'csTimer', cubedesk: 'CubeDesk' }[res.kind];
              const dup = res.skipped ? ' ' + t('({k} already here, skipped)', { k: res.skipped }) : '';
              status.textContent = src
                ? t('{n} solves in {s} sessions from {src}', { n: res.solves, s: res.sessions, src }) + dup
                : t('{n} solves restored', { n: res.solves });
              toast(src
                ? t('Imported {n} solves across {s} {src} sessions', { n: res.solves, s: res.sessions, src }) + dup
                : t('Restored {n} solves', { n: res.solves }), { kind: 'good' });
            } catch (e) {
              status.textContent = t('nothing imported');
              toast(t('Could not import that file: {err}', { err: e.message }), { kind: 'bad' });
            } finally {
              btn.disabled = false;
              f.value = '';
            }
          });

          return el('div', { class: 'row' },
            el('div', { class: 'lbl' }, el('span', { text: t('Import solves') }), status),
            el('span', {}, btn, f));
        })(),
        el('div', { class: 'hint-note', html:
          t('Importing from <b>csTimer</b>: open csTimer, then <b>Export &rarr; Export to file</b>. It saves a <b>.txt</b> — hand that file straight to the picker above. Every session comes across with its own name, its times, its scrambles, its comments and its penalties, and the event is read from the session&rsquo;s scramble type where csTimer recorded one. Nothing already here is touched.') }),
        el('div', { class: 'hint-note', html:
          t('Importing from <b>CubeDesk</b>: export your data from CubeDesk&rsquo;s settings and hand the <b>.txt</b> it saves to the picker above. Each CubeDesk session becomes its own session with times, scrambles, penalties and the real solve dates. Solves already imported are skipped.') }),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Session as CSV') })),
          el('button', {
            class: 'ghost-btn', text: 'export',
            onclick: () => app.exportSessionCSV(),
          })),
      ),

      group(t('Language'),
        row(t('Interface language'), select([
          { value: 'en', label: t('English') },
          { value: 'es', label: t('Español') },
          { value: 'ptbr', label: t('Português (BR)') }
        ], lang, setLang))
      ),
      group(t('Account'), buildAccountRow(),
        el('div', { class: 'hint-note', html:
            t('Signing in follows your solves, sessions, settings and learn-mode progress to any other device you sign into. Nothing about this is required — everything above works the same with no account at all, and signing out never touches what is already on this device.') }),
      ),

      group(t('Start over'),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' },
            el('span', { text: t('Restore defaults') }),
            el('span', { class: 'sub', text: t('every setting back to the day you arrived') })),
          el('button', {
            class: 'ghost-btn danger', text: 'reset',
            onclick: async () => {
              if (!await confirmToast('Put every setting back to its default?', 'reset')) return;
              app.resetSettings();
              closeDrawer();
            },
          })),
        el('div', { class: 'hint-note', html:
          t('Resets the appearance, the background, the timer behaviour and where every panel sits. <b>Your solves are not touched</b> — neither are your sessions, the event you are on, the cases you have picked, or your Spotify client ID.') }),
      ),

      group(t('About'),
        el('div', { class: 'hint-note', html:
          t('Tagda Timer generates official WCA scrambles with <b>cubing.js</b>, the same random-state solvers the WCA scrambler uses. Everything you time is stored locally in your browser — no account, no server.') }),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Built by') })),
          el('a', { class: 'ghost-btn', href: 'https://instagram.com/cubingngagng', target: '_blank', rel: 'noopener', text: t('@cubingngagng') })),
      ),
    );
    mountSettingsSearch(body, { query: searchQuery, onQuery: value => { searchQuery = value; } });
    return () => { bluetooth.dispose(); document.removeEventListener('smart-cube-status-change', syncTimingInput); health.dispose(); statsShare.dispose(); disposeAccountRow(); };
  };
}

/* =========================================================
   STATISTICS
   ========================================================= */
/* =========================================================
   GEAR — the cubes you own, and what you did to them
   ========================================================= */

/* A real <select> rather than an input with a <datalist> behind it.
   The datalist version needed two clicks — one to focus the field, another
   before the browser would show the list — and it only committed what you
   picked once the field lost focus. A select opens on the first click and
   fires on the choice itself.

   The seeds are still only a shortcut: the last entry opens a text box, so
   an unlisted brand, a cube that shipped last week, or a lube somebody mixed
   themselves is typed in and kept exactly as typed. */
const CUSTOM = '__custom__';

function picker(value, groups, placeholder, onChange) {
  const known = groups.some(g => g.values.includes(value));
  const sel = el('select', { class: 'inp' }, el('option', { value: '', text: placeholder }));
  for (const g of groups) {
    const parent = g.label ? el('optgroup', { label: g.label }) : sel;
    for (const v of g.values) parent.append(el('option', { value: v }, v));
    if (g.label) sel.append(parent);
  }
  sel.append(el('option', { value: CUSTOM, text: t('something else — type it') }));
  sel.value = value ? (known ? value : CUSTOM) : '';

  const free = el('input', {
    class: 'inp', placeholder: t('type it'), value: known ? '' : (value || ''),
    hidden: known || !value,
  });

  sel.addEventListener('change', () => {
    const custom = sel.value === CUSTOM;
    free.hidden = !custom;
    if (custom) { free.focus(); onChange(free.value.trim()); }
    else onChange(sel.value);
  });
  // `input`, not `change`: what you typed is the value the moment you type it,
  // so saving without leaving the field cannot lose it.
  free.addEventListener('input', () => onChange(free.value.trim()));

  return el('div', { class: 'picker' }, sel, free);
}

/* Models are grouped by brand — 77 of them in one flat list is a scroll,
   grouped it is the brand you already picked. */
const groupBy = (rows, key, val) => {
  const out = new Map();
  for (const r of rows) {
    if (!r[key] || !r[val]) continue;
    if (!out.has(r[key])) out.set(r[key], new Set());
    out.get(r[key]).add(r[val]);
  }
  return [...out].map(([label, values]) => ({ label, values: [...values] }));
};
const flat = (rows, key) => [{ label: '', values: [...new Set(rows.map(r => r[key]).filter(Boolean))] }];

/** The add/edit form. `draft` is mutated in place and written on save. */
function gearForm(draft, seeds, saveLabel, after) {
  const set = (k, v) => { draft[k] = v; };
  return group(saveLabel,
    row(t('Your name for it'), el('input', {
      class: 'inp', value: draft.name, placeholder: t('main 3x3'),
      oninput: (e) => set('name', e.target.value.trim()),
    }), t('optional — the brand and model are used if you leave it empty')),
    row('Brand', picker(draft.brand, flat(seeds.cubes, 'brand'), t('pick a brand'), v => set('brand', v)),
      t('not listed? pick “something else” and type it')),
    row('Model', picker(draft.model, groupBy(seeds.cubes, 'brand', 'model'), t('pick a model'), v => set('model', v))),
    row('Event', select(EVENT_ORDER.map(id => ({ value: id, label: EVENTS[id].name })), draft.event, v => set('event', v))),
    row('Tension', el('input', {
      class: 'inp', value: draft.tension, placeholder: t('4 out, 3 compression'),
      oninput: (e) => set('tension', e.target.value.trim()),
    })),
    row(t('Lube brand'), picker(draft.lubeBrand, flat(seeds.lubes, 'brand'), t('pick a brand'), v => set('lubeBrand', v))),
    row('Lube', picker(draft.lube, groupBy(seeds.lubes, 'brand', 'name'), t('pick a lube'), v => set('lube', v))),
    row(t('Notes'), el('input', {
      class: 'inp', value: draft.notes, placeholder: t('anything worth remembering'),
      oninput: (e) => set('notes', e.target.value.trim()),
    })),
    el('div', { class: 'row' }, el('div', { class: 'lbl' }), el('button', {
      class: 'ghost-btn', text: saveLabel.toLowerCase(),
      onclick: async () => { await Gear.put(draft); toast('Saved', { kind: 'good' }); after(draft); },
    })),
  );
}

export function buildGear(app) {
  return (body) => {
    const bluetooth = bluetoothCubeRow(app);
    body.append(group(t('Bluetooth cube'), bluetooth.element));
    let disposed = false;
    const build = async () => {
      const redraw = () => openDrawer('Your cubes', buildGear(app), { wide: true });

      const seeds = await loadSeeds();
      if (disposed) return;
      let owned = [];
      try { owned = await Gear.all(); }
      catch (err) {
        console.warn('[gear] collection unavailable', err);
        body.append(el('div', { class: 'hint-note', text:
          t('Your gear could not be read from this browser’s storage.') }));
        return;
      }
      if (disposed) return;
      const activeId = app.gear?.activeId ?? null;

      body.append(el('div', { class: 'hint-note', html:
        t('The cube you mark <b>active</b> is tagged onto every solve you record from then on. Past solves are left alone — they were done on whatever they were done on, and back-filling them would invent the answer the statistics are supposed to give you. Once you own a cube, the trend chart in <b>Statistics</b> can be filtered to it, with a dashed line wherever you logged a change.') }));

      /* The log for one cube, redrawn on its own so adding an entry does not
         tear down and rebuild every card in the drawer. */
      async function renderLog(g, host) {
        host.innerHTML = '';
        let log = [];
        try { log = await GearLog.byGear(g.id); }
        catch (err) { console.warn('[gear] log unavailable', err); return; }

        const kind = select(Object.entries(LOG_KINDS).map(([value, label]) => ({ value, label })), 'lubed', () => {});
        const text = el('input', { class: 'inp', placeholder: t('what changed (optional)') });
        host.append(el('div', { class: 'row gear-log-add' }, kind, text, el('button', {
          class: 'ghost-btn', text: t('log it'),
          onclick: async () => {
            await GearLog.put(newLogEntry(g.id, { kind: kind.value, text: text.value.trim() }));
            text.value = '';
            renderLog(g, host);
          },
        })));

        for (const e of log) {
          host.append(el('div', { class: 'row gear-log-row' },
            el('div', { class: 'lbl' },
              el('span', { text: `${t(LOG_KINDS[e.kind] || e.kind)}${e.text ? ' — ' + e.text : ''}` }),
              el('span', { class: 'sub', text: fmtDate(e.at) })),
            el('button', {
              class: 'chip', text: 'remove',
              onclick: async () => { await GearLog.del(e.id); renderLog(g, host); },
            })));
        }
      }

      function editCube(g) {
        openDrawer(t('Gear — {cube}', { cube: gearLabel(g) }), (b) => {
          b.append(
            el('div', { class: 'row' }, el('div', { class: 'lbl' }),
              el('button', { class: 'ghost-btn', text: t('back to gear'), onclick: redraw })),
            // Renaming the cube you are on has to move the topbar label with it.
            gearForm({ ...g }, seeds, t('Save changes'), (saved) => {
              if (app.gear?.activeId === saved.id) app.setGearLabel?.(gearLabel(saved));
              redraw();
            }),
          );
        }, { wide: true });
      }

      const cards = el('div', { class: 'gear-list' });
      if (!owned.length) cards.append(el('div', { class: 'sub', text: t('No cubes yet. Add one below.') }));

      for (const g of owned) {
        const isActive = g.id === activeId;
        const bits = [
          EVENTS[g.event]?.short || g.event,
          [g.brand, g.model].filter(Boolean).join(' '),
          g.tension ? t('tension {v}', { v: g.tension }) : '',
          [g.lubeBrand, g.lube].filter(Boolean).join(' '),
        ].filter(Boolean).join(' · ');

        const logHost = el('div', { class: 'gear-log' });
        cards.append(el('div', { class: 'group gear-card' },
          el('div', { class: 'row' },
            el('div', { class: 'lbl' },
              el('span', { text: gearLabel(g) + (isActive ? t('  ·  active') : '') }),
              el('span', { class: 'sub', text: bits })),
            el('div', { class: 'chips' },
              el('button', {
                class: `chip ${isActive ? 'on' : ''}`,
                text: isActive ? 'active' : t('make active'),
                onclick: async () => {
                  const next = isActive ? null : g.id;
                  await setActiveGearId(next);
                  app.gear = { ...(app.gear || {}), activeId: next };
                  app.setGearLabel?.(next ? gearLabel(g) : null);
                  toast(next ? t('Solves are now tagged {cube}', { cube: gearLabel(g) }) : t('Solves are no longer tagged'),
                    { kind: 'good' });
                  redraw();
                },
              }),
              el('button', { class: 'chip', text: 'edit', onclick: () => editCube(g) }),
              el('button', {
                class: 'chip', text: 'delete',
                onclick: async () => {
                  if (!await confirmToast(`Delete ${gearLabel(g)} and its log?`, 'delete')) return;
                  await Gear.del(g.id);
                  if (app.gear?.activeId === g.id) { app.gear.activeId = null; app.setGearLabel?.(null); }
                  /* The solves keep their cubeId. They really were done on it,
                     and a filter that quietly forgets that is worse than one
                     that offers a cube you no longer own. */
                  toast('Cube deleted — the solves it recorded are untouched');
                  redraw();
                },
              }),
            )),
          g.notes ? el('div', { class: 'sub', text: g.notes }) : null,
          logHost));
        renderLog(g, logHost);
      }

      body.append(group(t('Your cubes'), cards));
      body.append(gearForm(newGear({}), seeds, t('Add a cube'), redraw));
    };
    build().catch(error => { if (!disposed) toast(error.message, {kind:'bad'}); });
    return () => { disposed = true; bluetooth.dispose(); };
  };
}

export function buildStats(app) {
  return (body) => {
    let disposed = false, revision = 0, cubeId = '';
    let editing = false, summary;
    const averageToggle = averageEditToggle(() => {
      editing = !editing;
      setAverageEditing(summary, editing);
    });

    const allVirtual = '*virtual';
    const virtualSessions = new Set(app.sessions.filter(s => s.virtual).map(s => s.id));
    const isVirtualScope = id => id === allVirtual || virtualSessions.has(id);
    const scopeSolves = (list, id) => list.filter(s => isVirtualSolve(s, virtualSessions) === isVirtualScope(id));
    let scopedSolves = scopeSolves(app.solves, app.session.id);
    let scopeName = app.session.name;
    let selectedSession = app.session.id;
    const sessionPick = el('select', { class: 'inp', 'aria-label': t('Statistics session') },
      ...app.sessions.map(s => el('option', { value: s.id, text: s.name })),
      el('option', { value: '', text: t(virtualSessions.size ? 'All non-virtual sessions' : 'All sessions') }),
      el('option', { value: allVirtual, text: t('All virtual cube sessions') }));
    sessionPick.value = selectedSession;
    const resultPick = el('select', { class: 'inp', 'aria-label': t('Result type') },
      el('option', { value: 'time', text: t('Timed solves') }),
      el('option', { value: 'moves', text: t('Fewest moves') }));
    resultPick.value = app.solves.some(isMoveResult) ? 'moves' : 'time';
    const resultRow = el('label', { class: 'chart-filter', hidden: true },
      el('span', { class: 'bs-sub', text: t('Results') }), resultPick);
    const sessionRow = el('label', { class: 'chart-filter' },
      el('span', { class: 'bs-sub', text: t('Session') }), sessionPick);
    const status = el('div', { class: 'bs-sub', role: 'status' });
    const filters = el('div', { class: 'stats-filters' }, sessionRow, resultRow, status);

    sessionPick.addEventListener('change', async () => {
      const request = ++revision;
      const id = sessionPick.value;
      status.textContent = t('Loading statistics…');
      try {
        const list = id === app.session.id ? app.solves
          : id && id !== allVirtual ? await Solves.bySession(id) : await app.allSolves();
        if (disposed || request !== revision) return;
        scopedSolves = scopeSolves(list, id);
        selectedSession = id;
        scopeName = sessionPick.selectedOptions[0].textContent;
        status.textContent = '';
        render();
        sessionPick.focus({ preventScroll: true });
      } catch (err) {
        if (disposed || request !== revision) return;
        sessionPick.value = selectedSession;
        status.textContent = t('Could not load statistics. Please try again.');
        console.warn('[stats] session unavailable', err);
      }
    });
    resultPick.addEventListener('change', () => {
      render();
      resultPick.focus({ preventScroll: true });
    });

    /* Search: a time, a day, a penalty, a solve number or some moves, over the
       solves the filters above have picked (js/solve-search.js has the
       grammar). The query outlives render(), so changing the session searches
       the new one for the same thing. */
    let query = '';
    const PAGE = 50;
    const EXAMPLES = ['12.24', 'sub 10', '12-13', 'dnf', 'today', '20 oct', '#50'];
    const searchCard = (solves, cell, f) => {
      let limit = PAGE;
      const input = el('input', {
        class: 'inp', type: 'search', value: query, spellcheck: 'false', autocomplete: 'off',
        placeholder: t('Search solves — a time, a date, dnf, #12, moves…'), 'aria-label': t('Search solves'),
      });
      const examples = el('div', { class: 'sd-actions solve-search-examples' },
        el('span', { class: 'bs-sub', text: t('Try') }),
        ...EXAMPLES.map(q => el('button', {
          type: 'button', class: 'ghost-btn sm', text: q,
          onclick: () => { input.value = q; run(); input.focus({ preventScroll: true }); },
        })));
      const reading = el('div', { class: 'bs-sub solve-search-reading', 'aria-live': 'polite' });
      const results = el('div', { class: 'solve-search-results', hidden: true });
      const eventText = (s) => s.event ? `${eventOf(s.event).short} ${eventOf(s.event).name}` : '';

      const run = () => {
        query = input.value;
        const { terms, matches } = searchSolves(solves, query, { extraText: eventText });
        examples.hidden = !!terms.length;
        results.hidden = !terms.length;
        reading.textContent = terms.length
          ? t('Looking for {terms}', { terms: terms.map(x => x.label).join(' · ') }) : '';
        if (!terms.length) { results.replaceChildren(); return; }
        if (!matches.length) {
          results.replaceChildren(el('div', { class: 'hint-note', text: t('No solves match.') }));
          return;
        }
        const g = groupStats(matches.map(m => m.solve));
        const list = el('div', { class: 'sd-list' },
          ...matches.slice(0, limit).map((m, i) => solveRow(app, m.solve, i + 1, m.n - 1)));
        const more = matches.length - limit;
        results.replaceChildren(
          el('div', { class: 'big-stats' },
            cell(t('matches'), String(g.count), t('of {n} in {scope}', { n: solves.length, scope: scopeName })),
            cell('best', f(g.best)),
            cell('mean', f(g.mean), g.dnf ? t('{n} DNF left out', { n: g.dnf }) : '')),
          list);
        if (more > 0) results.append(el('button', {
          type: 'button', class: 'ghost-btn sm solve-search-more',
          text: t('Show {n} more', { n: Math.min(more, PAGE) }),
          onclick: () => { limit += PAGE; run(); },
        }));
      };
      input.addEventListener('input', () => { limit = PAGE; run(); });
      run();
      return el('div', { class: 'chart-card', id: 'solve-search' },
        el('h4', { text: t('Search solves') }), input, examples, reading, results);
    };

    const render = () => {
      const scrollTop = body.scrollTop;
      const hasMoves = scopedSolves.some(isMoveResult);
      const hasTimes = scopedSolves.some(s => !isMoveResult(s));
      resultRow.hidden = !(hasMoves && hasTimes);
      // A time in milliseconds and a move count cannot share an average or axis.
      const solves = [...scopedSolves].filter(s => resultRow.hidden ||
        isMoveResult(s) === (resultPick.value === 'moves')).sort((a, b) => a.createdAt - b.createdAt);
      body.replaceChildren();
      const st = summarize(solves);
      const tps = isVirtualScope(selectedSession) ? virtualTpsStats(solves) : null;
      const cases = byCase(solves);

      const cell = (k, v, sub) => el('div', { class: 'bs' },
        el('span', { class: 'bs-k', text: k }),
        el('span', { class: 'bs-v', text: v }),
        sub ? el('span', { class: 'bs-sub', text: sub }) : null);

      const moves = solves.some(isMoveResult);
      const f = v => fmtResult(v, moves);
      const averageSizes = statisticsAverages(app.settings);
      const averageCells = averageSizes.map((n, slot) => {
        const best = bestAvg(solves, n).value;
        const node = cell(`ao${n}`, f(currentAvg(solves, n)), best !== null ? t('best ') + f(best) : '');
        node.dataset.avgSize = String(n);
        const heading = node.querySelector('.bs-k');
        heading.replaceChildren(averageHeading(n, () => editAverage(heading, n, {
          getValues: () => statisticsAverages(app.settings),
          onCommit: value => {
            const next = statisticsAverages(app.settings);
            next[slot] = value;
            app.setSetting('statsAvgCols', next);
            render();
          },
        })));
        return node;
      });

      summary = group(scopeName,
          el('div', { class: 'big-stats' },
            cell('solves', String(st.count), `${st.dnfCount} DNF · ${st.plus2Count} +2`),
            cell('best', f(st.best)),
            cell('worst', f(st.worst)),
            cell('mean', f(st.mean)),
            cell('median', f(st.median)),
            cell(t('std dev'), f(st.stdev)),
            cell('mo3', f(st.mo3)),
            ...averageCells,
            ...(tps ? [
              cell(t('Average TPS'), tps.mean?.toFixed(2) ?? '—', t('{n} measured solves', { n: tps.count })),
              cell(t('Best TPS'), tps.best?.toFixed(2) ?? '—'),
            ] : []),
            ...(() => {
              const bw = app.settings.showBpa !== false && bpaWpa(solves);
              return bw ? [cell('bpa / wpa', `${f(bw.bpa)} / ${f(bw.wpa)}`, t('next ao5 if the 5th is perfect / a DNF'))] : [];
            })(),
          ),
          solves.length ? el('div', { class: 'sd-actions' },
            el('button', { class: 'btn primary', text: t('Copy selected stats'),
              onclick: () => app.copyToast(sessionReport(solves, new Date(), averageSizes), 'Session stats') }),
            el('button', { class: 'btn', text: t('Download selected stats (.txt)'),
              onclick: () => download(`${scopeName.replace(/\W+/g, '-')}-stats.txt`,
                sessionReport(solves, new Date(), averageSizes, { includeSolveDates: true }), 'text/plain') }),
          ) : null);
      summary.classList.add('stats-average-group');
      summary.prepend(averageToggle);
      setAverageEditing(summary, editing);
      if (wrappedFeatured()) body.append(el('button', {
        id: 'btn-wrapped', type: 'button', class: 'btn primary', 'aria-haspopup': 'dialog', 'data-wrapped-launch': true,
        style: { minHeight: '44px', flexShrink: 0 },
        text: t('Tagda Wrapped \u00b7 Your 2026 in cubing'),
        title: t('See your year across all sessions'),
        onclick: e => app.openWrapped(e.currentTarget),
      }));
      body.append(summary);

      body.append(searchCard(solves, cell, f));

      /* The consistency tile's figure, worked through with this session's own
         numbers, and how it moved solve by solve. */
      const pct = (v, d = 0) => (v * 100).toFixed(d) + '%';
      const consHost = el('div');
      const calc = st.consistency === null
        ? [t('Needs 2 or more finished solves.')]
        : [
          t('spread = std dev ÷ mean = {sd} ÷ {mean} = {spread}', { sd: f(st.stdev), mean: f(st.mean), spread: pct(st.stdev / st.mean, 1) }),
          t('consistency = 1 − spread ÷ {cap} = 1 − {spread} ÷ {cap} = {cons}', { cap: pct(CONS_SPREAD), spread: pct(st.stdev / st.mean, 1), cons: pct(st.consistency) }),
        ];
      body.append(el('div', { class: 'chart-card', id: 'cons-card' },
        el('h4', { text: t('Consistency — {v}', { v: st.consistency === null ? '—' : pct(st.consistency) }) }),
        ...calc.map(line => el('div', { text: line, style: { fontSize: '.84rem', color: 'var(--text-dim)', fontVariantNumeric: 'tabular-nums' } })),
        consHost,
        el('div', { class: 'bs-sub', text: t('Every finished solve in the selection counts, +2s at their penalised time; DNFs are left out. No spread reads 100%, a spread of {cap} or more reads 0%.', { cap: pct(CONS_SPREAD) }) })));
      renderConsistency(consHost, consistencySeries(solves, 12), 12);

      // Where each solve sits in the session, for "solve #" labels on any subset.
      const at = new Map(solves.map((s, i) => [s, i]));
      const physicalCube = isVirtualScope(selectedSession) ? '' : cubeId;

      const hoverInfo = el('div', { class: 'bs-sub', style: { minHeight: '1.2em' } });
      const trendHost = el('div');
      /* What a click or a drag on the trend picked out: one pinned solve with
         what you can do with it, or a range and what it adds up to. */
      const pickHost = el('div', { class: 'sd-list', hidden: true });
      /* The cube filter starts as "all cubes" and stays that way if you own
         none — the row appears only once there is something to choose between,
         so a session that has never touched the gear log looks exactly as it
         did before. */
      const cubePick = el('select', { class: 'inp', 'aria-label': t('Cube') }, el('option', { value: '', text: t('all cubes') }));
      const cubeRow = el('label', { class: 'chart-filter', hidden: true },
        el('span', { class: 'bs-sub', text: t('Cube') }), cubePick);

      let shown = solves, chart = null, pinned = -1;

      const repeat = (s) => { closeDrawer(); app.repeatScramble(s); };

      const showPin = (i) => {
        pinned = i;
        const s = shown[i], gi = at.get(s);
        pickHost.hidden = false;
        pickHost.replaceChildren(
          solveRow(app, s, gi + 1, gi, { pinned: true }),
          el('div', { class: 'sd-actions' },
            el('button', { class: 'btn primary', text: t('Repeat this scramble'), onclick: () => repeat(s) }),
            // The workbench is a 3x3 one; a relay's legs are reconstructed one by one from the solve menu.
            s.relay?.length ? null : el('button', { class: 'ghost-btn', text: t('Reconstruct'), onclick: () => app.reconstructSolve(s) }),
            el('button', { class: 'ghost-btn', text: t('Copy scramble'), onclick: () => app.copyToast(s.scramble || '', 'Scramble') }),
            el('span', { class: 'bs-sub', text: t('← → neighbouring solve · Enter repeats') })));
      };

      const showRange = (a, b) => {
        pinned = -1;
        const range = shown.slice(a, b + 1);
        const g = groupStats(range);
        // A relay is several scrambles to one attempt, and the queue deals single ones.
        const scrambles = range.filter(s => !s.relay?.length).map(s => s.scramble).filter(Boolean);
        pickHost.hidden = false;
        pickHost.replaceChildren(
          el('div', { class: 'big-stats' },
            cell('solves', String(g.count), `#${at.get(shown[a]) + 1}–#${at.get(shown[b]) + 1}`),
            cell('mean', f(g.mean), g.dnf ? t('{n} DNF left out', { n: g.dnf }) : ''),
            cell('best', f(g.best))),
          scrambles.length ? el('div', { class: 'sd-actions' },
            el('button', {
              class: 'btn primary', text: t('Practise these scrambles again'),
              title: t('Loads these {n} as your own scrambles, in order', { n: scrambles.length }),
              onclick: () => app.setCustomScrambles(scrambles),
            })) : null);
      };

      const drawTrend = (list, markers) => {
        shown = list;
        pinned = -1;
        pickHost.hidden = true;
        pickHost.replaceChildren();
        const focus = () => trendCard.focus({ preventScroll: true });
        chart = renderTrend(trendHost, list, (s, i) => {
          hoverInfo.textContent = s ? `#${i + 1}  ${fmtResult(eff(s), isMoveResult(s))}  ·  ${(s.scramble || '').slice(0, 60)}` : '';
        }, {
          markers,
          // Focus follows the click so the arrow keys and Enter land here.
          onPin: (i) => { showPin(i); focus(); },
          onBrush: (a, b) => { showRange(a, b); focus(); },
        });
      };

      const trendCard = el('div', {
        class: 'chart-card', tabindex: 0,
        'aria-label': t('Trend. Click a solve to pin it or drag across a range; arrow keys step the pinned solve, Enter repeats it.'),
      }, el('h4', { text: t('Trend — solves, ao5, ao12, PB') }), filters, cubeRow, trendHost, hoverInfo, pickHost);
      trendCard.addEventListener('keydown', (e) => {
        if (!chart || !shown.length || e.target.closest('select')) return;
        const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        if (step) {
          e.preventDefault();
          const i = pinned < 0 ? shown.length - 1 : Math.max(0, Math.min(shown.length - 1, pinned + step));
          chart.pin(i);
          showPin(i);
        } else if (e.key === 'Enter' && pinned >= 0 && !e.target.closest('button')) {
          e.preventDefault();
          repeat(shown[pinned]);
        }
      });
      body.append(trendCard);
      drawTrend(filterByCube(solves, physicalCube), []);

      (async () => {
        if (isVirtualScope(selectedSession)) return;
        let owned = [];
        try { owned = await Gear.all(); } catch (err) { console.warn('[gear] chart filter unavailable', err); return; }
        if (!owned.length) return;
        for (const g of owned) cubePick.append(el('option', { value: g.id, text: gearLabel(g) }));
        cubePick.value = owned.some(g => g.id === cubeId) ? cubeId : '';
        cubeRow.hidden = false;
        let cubeRevision = 0;
        const updateCube = async () => {
          const request = ++cubeRevision;
          const id = cubePick.value;
          cubeId = id;
          const list = filterByCube(solves, id);
          /* Only the selected cube's events are drawn. Every cube's log on one
             line would be a picket fence you cannot read a change out of. */
          let markers = [];
          if (id) {
            try {
              const log = await GearLog.byGear(id);
              markers = markersFor(list, log).map(m => ({ ...m, label: LOG_KINDS[m.kind] || m.kind }));
            } catch (err) { console.warn('[gear] log unavailable', err); }
          }
          if (disposed || request !== cubeRevision || !body.contains(trendCard)) return;
          hoverInfo.textContent = '';
          drawTrend(list, markers);
        };
        cubePick.addEventListener('change', updateCube);
        if (!disposed && body.contains(trendCard)) updateCube();
      })();

      const histHost = el('div');
      body.append(el('div', { class: 'chart-card' }, el('h4', { text: t('Distribution') }), histHost));
      renderHistogram(histHost, solves);

      /* ---- when in the day, and how deep into a sitting ----
         Means leave DNFs out and count them beside the mean. A group short of
         MIN_GROUP finished solves is still drawn, but never named as a finding. */
      const hourName = (h) => `${h % 12 || 12} ${t(h < 12 ? 'am' : 'pm')}`;
      const plural = (n) => t(n === 1 ? '{n} solve' : '{n} solves', { n });
      const groupText = (g, showMean, note) => [
        showMean && g.mean !== null ? f(g.mean) : '',
        plural(g.count) + (g.dnf ? ` (${g.dnf} DNF)` : ''),
        note,
      ].filter(Boolean).join(' · ');

      const groupCard = (title, summary, rows, note) => {
        const host = el('div');
        const listHost = el('div', { class: 'sd-list', hidden: true });
        body.append(el('div', { class: 'chart-card' },
          el('h4', { text: title }),
          el('div', { text: summary, style: { fontSize: '.84rem', color: 'var(--text-dim)' } }),
          host,
          el('div', { class: 'bs-sub', text: note }),
          listHost));
        renderGroupBars(host, rows, (row) => {
          listHost.hidden = !row;
          listHost.replaceChildren(...(row ? row.list.map((s, i) => solveRow(app, s, i + 1, at.get(s))) : []));
        });
      };

      const hb = byHourOfDay(solves);
      groupCard(t('When you’re fastest'),
        hb.best
          ? t('Fastest around {hour} (mean {mean} over {count})', { hour: hourName(hb.best.hour), mean: f(hb.best.mean), count: plural(hb.best.valid) })
          : t('No hour has {n} finished solves yet, so there is no fastest hour to name.', { n: MIN_GROUP }),
        hb.hours.filter(h => h.count).map(h => {
          const few = h.valid < MIN_GROUP;
          return {
            label: hourName(h.hour), value: h.mean, faint: few, list: h.list,
            text: groupText(h, true, h === hb.best ? t('fastest') : few ? t('too few to count') : ''),
          };
        }),
        t('local time · faded hours have under {n} finished solves · click a bar for its solves', { n: MIN_GROUP }));

      const sp = bySittingPosition(solves);
      const stretch = (b) => b.hi === Infinity ? t('solves {a}+', { a: b.lo }) : t('solves {a}–{b}', { a: b.lo, b: b.hi });
      let slowdown = t('Not enough to compare yet — two stretches of a sitting need {n} finished solves each.', { n: MIN_GROUP });
      if (sp.last) {
        const d = sp.delta;
        const word = t(moves ? (d < 0 ? 'shorter' : 'longer') : (d < 0 ? 'faster' : 'slower'));
        slowdown = d === 0
          ? t('Later solves are no different — {a} and {b} both average {mean}.', { a: stretch(sp.last), b: stretch(sp.first), mean: f(sp.first.mean) })
          : t('Later solves are {word}: {a} average {meanA}, {d}{unit} {word} than {b} ({meanB}).', {
            word, a: stretch(sp.last), meanA: f(sp.last.mean), d: f(Math.abs(d)),
            unit: moves ? t(' moves') : '', b: stretch(sp.first), meanB: f(sp.first.mean),
          });
      }
      groupCard(t('Do you slow down?'), slowdown,
        solves.length ? sp.buckets.map(b => {
          // Too few to trust: no bar and no mean, rather than a guess drawn to scale.
          const few = b.valid < MIN_GROUP;
          return {
            label: stretch(b), value: few ? null : b.mean, faint: few, list: b.list,
            text: groupText(b, !few, few ? t('too few to say') : ''),
          };
        }) : [],
        t('a sitting ends at a break of {n} minutes or more · click a bar for its solves', { n: SITTING_GAP_MS / 60000 }));

      // The practice heatmap follows the input type. Refresh it on solve changes.
      const virtualHeatmap = isVirtualScope(selectedSession);
      const heatHost = el('div', { class: 'heat-host' });
      body.append(el('div', { class: 'chart-card' },
        el('h4', { text: t(virtualHeatmap ? 'Virtual cube practice — last 12 months'
          : 'Practice heatmap — all events, last 12 months') }), heatHost));
      /* Thirteen months back covers the grid's year plus the part-week it
         opens on; only the timestamps are read, never the solves. */
      const drawHeat = () => {
        const since = new Date(); since.setMonth(since.getMonth() - 13);
        const filter = virtualHeatmap || virtualSessions.size ? solve => isVirtualSolve(solve, virtualSessions) === virtualHeatmap : null;
        return Solves.createdTimes(since.getTime(), filter).then(times => renderHeatmap(heatHost, times));
      };
      heatHost.refresh = drawHeat;
      drawHeat();

      const bs = bldSummary(solves);
      if (bs) {
        const pct = (v) => Math.round(v * 100);
        /* The headline share is worked out from the very means printed beside
           it, not from bs.ratio: a mean of per-solve shares is the better
           statistic but it does not divide the two figures on screen, and a
           "memo 4.10 · exec 4.19 · 59% memo" card reads as a bug. bs.ratio
           still drives the drift and the trend, where the direction is the
           point and one long solve should not own the answer. */
        const share = bs.memo / Math.max(1, bs.memo + bs.exec);
        const drift = bs.drift === null ? null : pct(bs.drift);
        /* A bar rather than a chart: it is one number, and the only comparison
           that matters is memo against exec inside the same solve. */
        const bar = el('div', { class: 'me-bar' },
          el('span', { class: 'me-memo', style: { width: pct(share) + '%' } }),
          el('span', { class: 'me-exec', style: { width: (100 - pct(share)) + '%' } }));

        const trend = el('div', { class: 'me-trend' });
        for (const r of bs.ratios.slice(-40)) {
          trend.append(el('i', { style: { height: Math.max(4, Math.round(r * 100)) + '%' } }));
        }

        const verdict = drift === null
          ? t('Not enough blind solves yet to say which way it is drifting.')
          : Math.abs(drift) < 3
            ? t('Your split is holding steady across the session.')
            : drift > 0
              ? t('Your memo is taking proportionally longer than it was earlier in the session — ') +
                (bs.count >= 6 ? t('up {d} points over the last {n} solves.', { d: drift, n: bs.window }) : '')
              : t('Execution is taking proportionally longer than it was earlier — down {d} points over the last {n} solves, so your turning rather than your memo is the slower half tonight.', { d: Math.abs(drift), n: bs.window });

        body.append(el('div', { class: 'chart-card' },
          el('h4', { text: t('Memo and execution — {n} blind solves', { n: bs.count }) }),
          el('div', { class: 'big-stats' },
            cell('memo', fmt(bs.memo), pct(share) + t('% of the solve')),
            cell('exec', fmt(bs.exec), (100 - pct(share)) + t('% of the solve')),
            cell('split', pct(share) + '/' + (100 - pct(share)),
              drift === null ? t('no trend yet') : (drift > 0 ? '+' : '') + drift + t(' pts recently'))),
          bar,
          el('div', { class: 'bs-sub', text: t('memo share, one bar per solve (last 40)') }),
          trend,
          el('div', { class: 'hint-note', text: verdict + t(' Elite blind solvers often sit near 30/70, but that is a reference point, not a target — the number worth watching is your own drift.') })));
      }

      /* Per-puzzle breakdown for a relay session. The main figures above are the
         totals, as they are for every other event — this is the layer underneath
         them: where the time actually went, and which puzzle is worth an hour of
         practice. By position rather than by event, because a relay can hold the
         same puzzle twice and the second one is not the first. */
      const rs = relaySummary(solves);
      if (rs) {
        const pct = (v) => Math.round(v * 100);
        const bar = el('div', { class: 'relay-bar' }, ...rs.legs.map(l =>
          el('span', {
            class: 'relay-bar-seg',
            style: { width: pct(l.share) + '%' },
            title: t('{event} · {p}% of the relay', { event: eventOf(l.event).short, p: pct(l.share) }),
          })));

        body.append(el('div', { class: 'chart-card' },
          el('h4', { text: t(rs.count === 1 ? 'Per puzzle — {n} relay' : 'Per puzzle — {n} relays', { n: rs.count }) }),
          el('div', { class: 'big-stats' }, ...rs.legs.map((l, i) =>
            cell(`${i + 1}. ${eventOf(l.event).short}`, fmt(l.mean),
              t('best {time} · {p}%', { time: fmt(l.best), p: pct(l.share) })))),
          bar,
          el('div', { class: 'bs-sub', text: t('share of the total, in solving order') }),
          el('div', { class: 'hint-note', text:
            t('Averages and personal bests above are the totals, exactly as they are for any other event. These are the splits underneath them — the puzzle taking the biggest share is where a relay is usually won or lost.') })));
      }

      if (cases.length) {
        const caseHost = el('div');
        body.append(el('div', { class: 'chart-card' },
          el('h4', { text: t('Slowest cases in the selection') }), caseHost));
        renderCaseBars(caseHost, cases);
      }
      body.scrollTop = scrollTop;
    };
    render();
    return () => { disposed = true; revision++; };
  };
}


/* =========================================================
   BLINDSOLVING

   Buffers, orientation and the letter scheme. Reached from the gear on the
   breakdown panel as well as from Settings, because hunting through a
   general settings drawer mid-session is exactly what this is meant to
   replace.
   ========================================================= */

/* Every sticker of a piece type, as face-first names — a buffer is a sticker.
   These are the scheme's own keys rather than names spun out of CORNER_NAMES:
   a corner sticker has two spellings ("UFR" and "URF" are one sticker), and
   the letter map is keyed by only one of them, so generating the other set
   left half the corner list lettered "?" and the saved buffer unselectable. */
const CORNER_STICKERS = CORNER_STICKER_KEYS;
const EDGE_STICKERS   = EDGE_STICKER_KEYS;

export function buildBlindsolving(app, searchQuery = '') {
  return (body) => {
    const bld = () => app.settings.bld;
    /* One object, written whole. The tracer reads several of these keys
       together, so half-applied changes are not a state worth having. */
    const set = (patch) => {
      app.setSetting('bld', { ...bld(), ...patch });
      app.bldChanged?.();
    };
    const redraw = () => openDrawer('Blindsolving', buildBlindsolving(app, searchQuery));

    const lettersOf = () => ({ ...DEFAULT_SPEFFZ_MAP, ...(bld().letters || {}) });

    /* A buffer is picked as a sticker, because which sticker it is decides
       the orientation of every shot — but nobody thinks of theirs as "UR",
       they think of it as "B". So the list says both, in letter order. */
    const bufferOptions = (stickers) => {
      const letters = lettersOf();
      return stickers
        .map(v => ({ value: v, label: `${letters[v] || '?'} · ${v}`, key: letters[v] || 'ZZ' }))
        .sort((a, b) => a.key.localeCompare(b.key) || a.value.localeCompare(b.value));
    };

    /* The scheme editor. Corners and edges each carry their own A-X, so
       duplicates are only duplicates within one of the two halves. */
    const schemeGrid = (keys, title) => {
      const wrap = el('div', { class: 'scheme-grid' });
      const inputs = new Map();
      const validate = () => {
        const seen = new Map();
        for (const [k, inp] of inputs) {
          const v = inp.value.trim().toUpperCase();
          if (!v) continue;
          seen.set(v, (seen.get(v) || 0) + 1);
          void k;
        }
        for (const [, inp] of inputs) {
          const v = inp.value.trim().toUpperCase();
          inp.closest('.scheme-cell').classList.toggle('dupe', !!v && seen.get(v) > 1);
        }
      };
      for (const k of keys) {
        const inp = el('input', { class: 'inp scheme-inp', maxlength: 1, value: lettersOf()[k] || '' });
        inp.addEventListener('input', () => {
          inp.value = inp.value.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 1);
          validate();
          if (!inp.value) return;
          // Any edit at all means the scheme is the solver's own now — the
          // same rule the theme editor uses for "custom".
          set({ scheme: 'custom', letters: { ...lettersOf(), [k]: inp.value } });
        });
        inputs.set(k, inp);
        wrap.append(el('label', { class: 'scheme-cell' }, el('span', { text: k }), inp));
      }
      validate();
      return el('div', { class: 'scheme-block' }, el('h4', { text: title }), wrap);
    };

    const up = bld().orientation?.up || 'U';
    const front = bld().orientation?.front || 'F';

    body.append(
      el('div', { class: 'hint-note', html:
        t('These are the letters and buffers <b>you</b> learned. Nothing below is baked into the tracer — change a buffer and every breakdown from the next scramble on is re-read against it.') }),

      group(t('Buffers'),
        row(t('Edge buffer'), select(bufferOptions(EDGE_STICKERS), bld().edgeBuffer,
          v => set({ edgeBuffer: v })), t('the sticker you shoot from, not just the piece')),
        row(t('Corner buffer'), select(bufferOptions(CORNER_STICKERS), bld().cornerBuffer,
          v => set({ cornerBuffer: v }))),
      ),

      group(t('Orientation'),
        row(t('Up face'), select(FACES.map(f => ({ value: f, label: faceLabel(f) })), up, (v) => {
          const fronts = frontsFor(v);
          set({ orientation: { up: v, front: fronts.includes(front) ? front : fronts[0] } });
          redraw();
        }), t('which face was up when you assigned the letters')),
        row(t('Front face'), select(frontsFor(up).map(f => ({ value: f, label: faceLabel(f) })), front,
          v => set({ orientation: { up, front: v } }))),
        row(t('Turn it back before memo'), toggle(bld().reorient !== false, v => set({ reorient: v })),
          t('on: the faces above always mean the same colours. off: you memo the cube exactly as the scramble hands it to you, wide moves and all')),
        el('div', { class: 'hint-note', text:
          t('The default is the WCA one — white on top, green on front. A WCA blind scramble ends in wide moves, so the cube arrives turned; leave the switch on and the tracer turns it back the way you do, rather than renaming every letter.') }),
      ),

      group(t('Letter scheme'),
        row('Scheme', el('div', { class: 'lbl' },
          el('span', { text: bld().scheme === 'custom' ? 'Custom' : 'Speffz' })),
          t('editing any cell below makes it custom')),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' },
            el('span', { text: t('Reset') }),
            el('span', { class: 'sub', text: t('back to standard Speffz') })),
          el('button', {
            class: 'ghost-btn', text: t('reset to Speffz'),
            onclick: () => {
              set({ scheme: 'speffz', letters: { ...DEFAULT_SPEFFZ_MAP } });
              redraw();
              toast('Letters back to Speffz', { kind: 'good' });
            },
          })),
        schemeGrid(CORNER_STICKER_KEYS, 'Corners'),
        schemeGrid(EDGE_STICKER_KEYS, 'Edges'),
      ),

      group(t('Breakdown'),
        row(t('Show breakdown by default'), toggle(bld().showBreakdownByDefault, v => set({ showBreakdownByDefault: v })),
          t('off means the panel starts collapsed every session')),
        row(t('Memo / execution split'), toggle(bld().memoExecSplit, v => set({ memoExecSplit: v })),
          t('the first press mid-solve ends the memo instead of the solve')),
      ),

      group(t('Letter pairs'),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' },
            el('span', { text: t('Pair dictionary') }),
            el('span', { class: 'sub', text: t('the words, images and algs behind your letters') })),
          el('button', {
            class: 'ghost-btn', text: 'open',
            onclick: () => openDrawer(t('Letter pairs'), buildLetterPairs(app), { wide: true }),
          })),
      ),

      el('div', { class: 'hint-note', html:
        t('<b>Commutators are yours, not the app’s.</b> An &ldquo;optimal&rdquo; comm for a pair depends on your buffer, your scheme and your fingers, so nothing here invents one. Save your own against a pair in the dictionary and it shows up whenever that pair does.') }),
    );
    mountSettingsSearch(body, { query: searchQuery, onQuery: value => { searchQuery = value; } });
  };
}

/* =========================================================
   LETTER PAIRS
   ========================================================= */
export function buildLetterPairs(app, focus = '') {
  return (body) => {
    const list = el('div', { class: 'lp-list' });
    const editor = el('div', { class: 'lp-editor' });
    let all = [];

    const openEditor = (rec) => {
      editor.textContent = '';
      const r = { pair: '', word: '', imageUrl: null, alg: '', notes: '', ...(rec || {}) };
      const pairInp = el('input', { class: 'inp', maxlength: 2, value: r.pair, placeholder: 'BK' });
      const wordInp = el('input', { class: 'inp', value: r.word || '', placeholder: t('Book') });
      const algInp  = el('input', { class: 'inp', value: r.alg || '', placeholder: t("R U' R' ...") });
      const noteInp = el('input', { class: 'inp', value: r.notes || '', placeholder: t('anything worth remembering') });
      const preview = el('div', { class: 'lp-img' });
      const paint = () => {
        preview.textContent = '';
        if (r.imageUrl) preview.append(el('img', { src: r.imageUrl, alt: r.word || r.pair }));
      };
      paint();

      const file = el('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
      file.addEventListener('change', () => {
        const f = file.files?.[0];
        if (!f) return;
        // Kept on the record as a data URI: the dictionary has to survive a
        // reload and an export, and a blob URL survives neither.
        if (f.size > 512 * 1024) { toast('Keep memo images under 512 KB'); return; }
        const fr = new FileReader();
        fr.onload = () => { r.imageUrl = String(fr.result); paint(); };
        fr.readAsDataURL(f);
      });

      const save = async () => {
        const pair = pairInp.value.trim().toUpperCase();
        if (pair.length !== 2 || !/^[A-Z]{2}$/.test(pair)) { toast('A pair is exactly two letters'); return; }
        await LetterPairs.put({
          pair, word: wordInp.value.trim(), imageUrl: r.imageUrl,
          alg: algInp.value.trim(), notes: noteInp.value.trim(),
        });
        toast(t('Saved {pair}', { pair }), { kind: 'good' });
        editor.textContent = '';
        await refresh();
      };

      editor.append(group(r.pair ? t('Edit ') + r.pair : t('New pair'),
        row(t('Pair'), pairInp),
        row(t('Word'), wordInp),
        row(t('Algorithm'), algInp, t('your own commutator for this pair')),
        row(t('Notes'), noteInp),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Image') }), el('span', { class: 'sub', text: t('optional, under 512 KB') })),
          el('div', { class: 'lp-imgrow' },
            el('button', { class: 'ghost-btn', text: 'choose', onclick: () => file.click() }),
            r.imageUrl ? el('button', { class: 'ghost-btn', text: 'remove', onclick: () => { r.imageUrl = null; paint(); } }) : null,
            file)),
        preview,
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: '' })),
          el('div', { class: 'lp-actions' },
            el('button', { class: 'ghost-btn', text: 'save', onclick: save }),
            el('button', { class: 'ghost-btn', text: 'cancel', onclick: () => { editor.textContent = ''; } }),
            r.pair ? el('button', {
              class: 'ghost-btn danger', text: 'delete',
              onclick: async () => {
                if (!await confirmToast(t('Delete {pair}?', { pair: r.pair }), t('delete'))) return;
                await LetterPairs.del(r.pair);
                editor.textContent = '';
                await refresh();
              },
            }) : null)),
      ));
      editor.scrollIntoView?.({ block: 'nearest' });
    };

    const search = el('input', { class: 'inp', placeholder: t('search a pair, a word, an alg') });
    const paintList = () => {
      const q = search.value.trim().toLowerCase();
      const rows = all.filter(r => !q || r.pair.toLowerCase().includes(q)
        || (r.word || '').toLowerCase().includes(q) || (r.alg || '').toLowerCase().includes(q));
      list.textContent = '';
      if (!rows.length) {
        list.append(el('div', { class: 'hint-note', text: all.length
          ? t('Nothing matches that.')
          : t('No pairs saved yet. Add one here, or click any pair in the breakdown panel.') }));
        return;
      }
      for (const r of rows) {
        list.append(el('button', { class: 'lp-row', onclick: () => openEditor(r) },
          el('b', { text: r.pair }),
          el('span', { class: 'lp-word', text: r.word || '—' }),
          r.alg ? el('span', { class: 'lp-alg', text: r.alg }) : null,
          r.imageUrl ? el('span', { class: 'lp-dot', title: t('has an image') }) : null));
      }
    };

    const refresh = async () => { all = await LetterPairs.all(); paintList(); };
    search.addEventListener('input', paintList);

    body.append(
      group(t('Your pairs'),
        row(t('Search'), search),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Add') }), el('span', { class: 'sub', text: t('two letters and whatever you see') })),
          el('button', { class: 'ghost-btn', text: t('new pair'), onclick: () => openEditor(null) })),
        list),
      editor,
      group(t('Import / export'),
        el('div', { class: 'row' },
          el('div', { class: 'lbl' },
            el('span', { text: t('Export') }),
            el('span', { class: 'sub', text: t('every pair as JSON') })),
          el('button', {
            class: 'ghost-btn', text: 'export',
            onclick: async () => {
              download('tagdatimer-letterpairs.json', JSON.stringify(await LetterPairs.all(), null, 2));
              toast('Pairs downloaded', { kind: 'good' });
            },
          })),
        (() => {
          const f = el('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
          f.addEventListener('change', async () => {
            const file0 = f.files?.[0];
            if (!file0) return;
            try {
              const data = JSON.parse(await file0.text());
              const rows = (Array.isArray(data) ? data : data.letterPairs || [])
                .filter(r => r && /^[A-Za-z]{2}$/.test(String(r.pair || '')))
                .map(r => ({ ...r, pair: String(r.pair).toUpperCase() }));
              if (!rows.length) throw new Error(t('no pairs in that file'));
              await LetterPairs.putMany(rows);
              await refresh();
              toast(t('Imported {n} pairs', { n: rows.length }), { kind: 'good' });
            } catch (err) {
              toast(t('Could not read that file: {err}', { err: err.message }));
            } finally { f.value = ''; }
          });
          return el('div', { class: 'row' },
            el('div', { class: 'lbl' },
              el('span', { text: t('Import') }),
              el('span', { class: 'sub', text: t('a sheet you already built elsewhere') })),
            el('div', {}, el('button', { class: 'ghost-btn', text: 'import', onclick: () => f.click() }), f));
        })(),
      ),
    );

    refresh().then(() => {
      if (focus) openEditor(all.find(r => r.pair === focus) || { pair: focus });
    });
  };
}

/* =========================================================
   DNF POST-MORTEM

   Click the pieces that were still wrong when the blindfold came off, and
   the memo that was stored with the solve says which target they were.
   ========================================================= */
export function buildPostMortem(app, solve) {
  return (body) => {
    const bld = solve.bld;
    if (!bld?.edges) {
      body.append(el('div', { class: 'hint-note', text: t('No breakdown was stored with this solve.') }));
      return;
    }

    const wrong = (bld.dnfPieces || []).map(p => ({ ...p }));
    const canvas = el('canvas', { class: 'pm-net' });
    const out = el('div', { class: 'pm-out' });
    const summary = el('div', { class: 'pm-picked' });

    const targets = (g, label) => el('div', { class: 'pm-memo' },
      el('span', { class: 'pm-memo-k', text: label }),
      el('span', { class: 'pm-memo-v', text: g.letters.length ? g.letters.join(' ') : 'nothing' }));

    let layout = null;
    let net = null;

    const paint = async () => {
      const mod = await import('./cubenet.js');
      const dpr = Math.min(2, devicePixelRatio || 1);
      const w = canvas.clientWidth || 420;
      const h = Math.round(w * 3 / 4);
      canvas.width = w * dpr; canvas.height = h * dpr;
      canvas.style.height = h + 'px';
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // The solved cube, deliberately: you are pointing at where pieces
      // ended up, not re-reading the scramble.
      net = net || mod.faceletsFor('', 3);
      layout = mod.drawNet(ctx, net, 3, 0, 0, w, h);
      if (!layout) return;

      // Outline every sticker of a piece that has been marked.
      ctx.lineWidth = Math.max(2, layout.cell * 0.14);
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--danger').trim() || '#ff4d6d';
      for (const p of wrong) {
        for (const [face, r, c] of faceletsOfPiece(p)) {
          const [cx, cy] = layout.place[face];
          ctx.strokeRect(layout.ox + (cx + c) * layout.cell + layout.gap / 2,
                         layout.oy + (cy + r) * layout.cell + layout.gap / 2,
                         layout.cell - layout.gap, layout.cell - layout.gap);
        }
      }
      summary.textContent = wrong.length
        ? t('Marked: ') + wrong.map(pieceName).join(', ')
        : t('Click the pieces that were still wrong.');
    };

    canvas.addEventListener('click', (e) => {
      if (!layout) return;
      const r = canvas.getBoundingClientRect();
      import('./cubenet.js').then((mod) => {
        const hit = mod.netHit(layout, 3, e.clientX - r.left, e.clientY - r.top);
        if (!hit) return;
        const piece = pieceAtFacelet(hit.face, hit.r, hit.c);
        if (!piece) return;                       // a centre never moves
        const at = wrong.findIndex(w => samePiece(w, piece));
        if (at >= 0) wrong.splice(at, 1);
        else if (wrong.length >= 6) { toast('Six pieces is already more than a failure shape'); return; }
        else wrong.push({ type: piece.type, slot: piece.slot });
        out.textContent = '';
        paint();
      });
    });

    const run = async () => {
      const lines = diagnose(bld, wrong);
      out.textContent = '';
      if (!lines) {
        out.append(el('div', { class: 'hint-note', text: t('Mark at least one piece first.') }));
        return;
      }
      for (const line of lines) out.append(el('div', { class: 'pm-line', text: line }));
      solve.bld.dnfPieces = wrong.map(w => ({ ...w }));
      solve.bld.dnfDiagnosis = lines;
      await Solves.put(solve);
    };

    body.append(
      el('div', { class: 'hint-note', html:
        t('The net below is a <b>solved</b> cube. Click the two or three pieces that were still wrong when the blindfold came off, then ask for a read on it. This matches the pieces against the memo that was stored with the solve — it is pattern-matching against known failure shapes, not a guess.') }),
      group(t('What was left'),
        canvas,
        summary,
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Diagnosis') })),
          el('div', { class: 'lp-actions' },
            el('button', { class: 'ghost-btn', text: 'diagnose', onclick: run }),
            el('button', {
              class: 'ghost-btn', text: 'clear',
              onclick: () => { wrong.length = 0; out.textContent = ''; paint(); },
            }))),
        out),
      group(t('The memo this solve stored'),
        targets(bld.edges, 'edges'),
        targets(bld.corners, 'corners'),
        bld.parity ? el('div', { class: 'hint-note', text: t('This scramble had parity.') }) : null,
        Number.isFinite(bld.memoMs)
          ? el('div', { class: 'hint-note', text: t('memo ') + fmt(bld.memoMs) + t('  ·  exec ') + fmt(bld.execMs) })
          : null),
    );

    /* The net is drawn into a bitmap sized from the element, so it has to be
       redrawn whenever that size changes — a drawer opened before the layout
       had settled, or a window resized afterwards, would otherwise leave a
       blank canvas with no way back. */
    if (typeof ResizeObserver === 'function') {
      let last = 0;
      new ResizeObserver(() => {
        const w = Math.round(canvas.clientWidth);
        if (w && w !== last) { last = w; paint(); }
      }).observe(canvas);
    }
    requestAnimationFrame(() => { paint(); });
    if (bld.dnfDiagnosis?.length) for (const line of bld.dnfDiagnosis) out.append(el('div', { class: 'pm-line', text: line }));
  };
}

/* =========================================================
   ALL SOLVES
   ========================================================= */
export function buildHistory(app) {
  return (body) => {
    const solves = [...app.solves].reverse();
    if (!solves.length) { body.append(el('div', { class: 'hint-note', text: t('No solves in this session yet.') })); return; }
    const best = Math.min(...app.solves.map(eff).filter(v => v !== DNF));
    const table = el('div', { class: 'solve-table' });

    solves.forEach((s, i) => {
      const v = eff(s);
      const cls = [s.penalty === 'DNF' ? 'dnf' : '', s.penalty === '+2' ? 'plus2' : '', v === best ? 'pb' : ''].join(' ');
      const r = el('div', { class: `st-row ${cls}`, title: s.competitionSetId ? t('Competition Mode · attempt {n}', {n:s.competitionAttempt}) : '' },
        el('span', { class: 'st-i', text: String(solves.length - i) }),
        el('span', { class: 'st-t', text: v === DNF ? 'DNF' : fmtResult(v, isMoveResult(s)) + (s.penalty === '+2' ? '+' : '') }),
        el('span', { class: 'st-s', text: s.scramble.replace(/\n/g, t(' | ')) }),
        el('span', { class: 'st-d', text: fmtDate(s.createdAt) }),
      );
      if (s.smartCube) {
        const time = r.querySelector('.st-t'); time.tabIndex = 0; time.setAttribute('role','button'); time.title = t('Open smart cube analysis');
        const open = e => { e.stopPropagation(); app.openSmartAnalysis(s); };
        time.addEventListener('click',open); time.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(e);}});
      }
      r.addEventListener('click', (e) => app.solveMenu(s, e.currentTarget));
      table.append(r);
    });

    body.append(
      el('div', { class: 'row' },
        el('div', { class: 'lbl' }, el('span', { text: t('{n} solves', { n: solves.length }) }),
          el('span', { class: 'sub', text: t('Click a row for penalties and details. Competition attempts can only be deleted as a whole set.') })),
        el('button', { class: 'ghost-btn', text: t('copy all'), onclick: () => app.copyToast(
          app.solves.map((s, i) => `${i + 1}. ${fmtResult(eff(s), isMoveResult(s))}   ${(s.scramble || '').replace(/\s+/g, ' ')}`).join(NEWLINE),
          'Session') }),
      ),
      table,
    );
  };
}


/* =========================================================
   YOUR OWN SCRAMBLES
   =========================================================
   Paste a list, get them back one at a time in the order you pasted.
   The list itself lives in IndexedDB, not in settings — ten thousand
   lines has no business in an object that is rewritten on every slider
   drag — so this panel only ever holds the text being edited.
   ========================================================= */
export function buildCustomScrambles(app) {
  return (body) => {
    const c = app.custom;
    const remaining = Math.max(0, c.list.length - c.pos);

    const ta = el('textarea', {
      class: 'inp scramble-box',
      rows: 12,
      spellcheck: 'false',
      placeholder: [
        t('One scramble per line — paste as many as you like.'),
        '',
        "R U R' U' F' U F",
        t("D2 L2 F2 U' B2 U ..."),
        '',
        t('Any "1)" or "1." numbering is stripped for you.'),
      ].join('\n'),
    });

    const count = el('div', { class: 'sub', text: t('nothing pasted yet') });
    const recount = () => {
      const n = parseScrambleList(ta.value).length;
      count.textContent = n ? t(n === 1 ? '{n} scramble ready to load' : '{n} scrambles ready to load', { n }) : t('nothing pasted yet');
    };
    ta.addEventListener('input', recount);

    const file = el('input', { type: 'file', accept: '.txt,text/plain', style: { display: 'none' } });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      ta.value = await f.text();
      recount();
      file.value = '';
    });

    const load = (append) => () => {
      if (!ta.value.trim()) { toast('Paste some scrambles first'); return; }
      app.setCustomScrambles(ta.value, { append });
    };

    body.append(
      group(t('Load a list'),
        el('div', { class: 'hint-note', html:
          t('While a list is loaded the generator steps aside completely: every <b>next</b> hands you the following line, in order, and each solve is recorded against the scramble it was actually done on. When the list runs out the timer goes back to generating its own.') }),
        ta,
        el('div', { class: 'row' },
          el('div', { class: 'lbl' }, el('span', { text: t('Ready') }), count),
          el('span', {},
            el('button', { class: 'ghost-btn', text: t('from a file'), onclick: () => file.click() }),
            file)),
        el('div', { class: 'sd-actions' },
          el('button', { class: 'btn primary', text: t('use these scrambles'), onclick: load(false) }),
          el('button', { class: 'ghost-btn', text: t('add to the current list'), onclick: load(true) }),
        ),
      ),

      c.list.length
        ? group(t('Currently loaded'),
            el('div', { class: 'row' },
              el('div', { class: 'lbl' },
                el('span', { text: t('{n} scrambles', { n: c.list.length }) }),
                el('span', { class: 'sub', text: remaining
                  ? t('on number {i} — {n} still to come', { i: Math.min(c.pos + 1, c.list.length), n: remaining })
                  : t('all of them used') })),
              el('span', {},
                el('button', { class: 'ghost-btn', text: t('start over'), onclick: () => { app.restartCustomScrambles(); closeDrawer(); } }),
                el('button', { class: 'ghost-btn danger', text: 'discard', onclick: () => { app.clearCustomScrambles(); closeDrawer(); } }))),
            // A preview, capped: showing ten thousand rows would lock the drawer
            // for as long as it took to build them.
            el('div', { class: 'cs-preview' },
              ...c.list.slice(0, 60).map((line, i) => el('div', {
                class: `cs-line ${i < c.pos ? 'done' : ''} ${i === c.pos ? 'now' : ''}`,
              },
                el('span', { class: 'cs-i', text: String(i + 1) }),
                el('span', { class: 'cs-s', text: line }))),
              c.list.length > 60
                ? el('div', { class: 'cs-line more', text: t('…and {n} more', { n: c.list.length - 60 }) })
                : null,
            ))
        : null,
    );

    recount();
  };
}

/* =========================================================
   CASE PICKER (trainer modes)
   ========================================================= */
/** Where learn mode has got to in the current set, in one line. */
function learnSummary(app) {
  if (!app.learn?.enabled) return '';
  const s = app.learn.stats();
  return t('{due} due · {new} unseen · {known} known of {total}', { due: s.due, new: s.new, known: s.mature, total: s.total });
}

export function buildCases(app) {
  return (body) => {
    const modeId = app.settings.mode;
    const set = setFor(modeId);
    if (!set) { body.append(el('div', { class: 'hint-note', text: t('This mode has no case list.') })); return; }

    const allowed = new Set(app.settings.allowedCases[modeId] || set.map(c => c.id));
    const learnLine = el('span', { class: 'sub', text: learnSummary(app) });
    const stats = new Map(byCase(app.solves).map(r => [r.caseId, r]));
    const grid = el('div', { class: 'case-grid' });

    /* ZBLL is 472 cases and F2L is taught in six groups, so a flat grid is the
       wrong shape for either. Where the set says what group a case is in, the
       row of chips narrows the grid down to one of them — and everything below
       it, the all/none/invert buttons included, then works on just what you can
       see, which is how you say "only the T set" in two clicks. */
    const groups = [...new Set(set.map(c => c.group).filter(Boolean))];
    const grouped = groups.length > 1;
    let only = '';                                   // '' = every group
    const shown = () => (only ? set.filter(c => c.group === only) : set);
    const count = el('span', { class: 'sub' });

    const paint = () => {
      grid.innerHTML = '';
      const list = shown();
      count.textContent = t('{n} of {total} on', { n: list.filter(c => allowed.has(c.id)).length, total: list.length });
      for (const c of list) {
        const s = stats.get(c.id);
        const cell = el('div', { class: `case-cell ${allowed.has(c.id) ? 'on' : ''}` },
          el('span', { class: 'cc-name', text: c.name }),
          el('span', { class: 'cc-stat', text: s && s.avg !== null ? fmt(s.avg) : '—' }),
        );
        cell.title = c.label ? `${c.name} — ${c.label}` : c.name;
        cell.addEventListener('click', () => {
          if (allowed.has(c.id)) allowed.delete(c.id); else allowed.add(c.id);
          if (!allowed.size) allowed.add(c.id);
          cell.classList.toggle('on', allowed.has(c.id));
          count.textContent = t('{n} of {total} on', { n: shown().filter(x => allowed.has(x.id)).length, total: shown().length });
          commit();
        });
        grid.append(cell);
      }
    };
    const commit = () => {
      app.settings.allowedCases[modeId] = [...allowed];
      app.persist();
      app.refreshQueue();
    };

    const bulk = (fn) => () => { fn(); paint(); commit(); };

    const groupChips = !grouped ? null : el('div', { class: 'chips' },
      ...[['', t('all groups')], ...groups.map(g => [g, labelOf(set, g)])].map(([g, text]) =>
        el('button', {
          class: `chip ${only === g ? 'on' : ''}`,
          text: `${text}${g ? ` · ${set.filter(c => c.group === g).length}` : ''}`,
          onclick: (e) => {
            only = g;
            for (const b of e.currentTarget.parentElement.children) b.classList.remove('on');
            e.currentTarget.classList.add('on');
            paint();
          },
        })),
    );

    // groupChips is null for a mode with no groups, and native append() would print that as the word "null".
    body.append(...[
      el('div', { class: 'hint-note', text:
        t('{mode} — pick which cases you want to drill. Times shown are your session average for that case.', { mode: MODES[modeId].name }) }),
      /* Learn mode works on exactly the cases switched on below, so the switch
         for it belongs here rather than three panels away. */
      el('div', { class: 'chips' },
        el('button', {
          class: `chip ${app.learn?.enabled ? 'on' : ''}`,
          text: app.learn?.enabled ? t('learn mode is on') : t('learn these cases'),
          title: t('Show the algorithm for a case you have not seen, and bring back the ones you fumble  (L)'),
          onclick: (e) => {
            if (!app.learn) return;
            app.learn.setEnabled(!app.learn.enabled);
            e.currentTarget.classList.toggle('on', app.learn.enabled);
            e.currentTarget.textContent = app.learn.enabled ? t('learn mode is on') : t('learn these cases');
            learnLine.textContent = learnSummary(app);
          },
        }),
        learnLine),
      groupChips,
      el('div', { class: 'chips' },
        el('button', { class: 'chip', text: 'all', onclick: bulk(() => shown().forEach(c => allowed.add(c.id))) }),
        el('button', { class: 'chip', text: 'none', onclick: bulk(() => { shown().forEach(c => allowed.delete(c.id)); if (!allowed.size) allowed.add(shown()[0].id); }) }),
        el('button', { class: 'chip', text: 'invert', onclick: bulk(() => {
          for (const c of shown()) { if (allowed.has(c.id)) allowed.delete(c.id); else allowed.add(c.id); }
          if (!allowed.size) allowed.add(shown()[0].id);
        }) }),
        el('button', { class: 'chip', text: t('my worst 8'), onclick: bulk(() => {
          const ranked = byCase(app.solves).filter(r => r.avg !== null).sort((a, b) => b.avg - a.avg).slice(0, 8);
          if (!ranked.length) { toast('Do some solves first so I know what your worst cases are'); return; }
          allowed.clear(); ranked.forEach(r => allowed.add(r.caseId));
        }) }),
        count,
      ),
      grid,
    ].filter(Boolean));
    paint();
  };
}

/** What a group calls itself, taken from any case that is in it. */
const labelOf = (set, group) => set.find(c => c.group === group)?.label || group;

/* =========================================================
   SHORTCUTS
   ========================================================= */
/* The keys that cannot be changed: the timer's own, the Ctrl chords and the
   virtual cube's letters. Every other key comes from keybinds.js, and the
   list above them lets you change it. */
const FIXED_SHORTCUTS = [
  ['Timer', [
    [t('hold Space'), t('start / stop the timer')],
    ['Esc', t('cancel inspection')],
    ['Space', t('on a relay: stop the total, or split if per-puzzle presses are on')],
  ]],
  [t('With Ctrl'), [
    [t('Ctrl + Z'), t('undo the delete')],
    [t('Ctrl + C'), t('copy scramble')],
    [t('Ctrl + K'), t('command palette')],
    [t('Ctrl + Shift + Del'), t('clear the whole session')],
  ]],
  // Only while Settings > Timing input is t("Virtual cube"); these letters then
  // turn the cube instead of doing what the lists above say.
  [t('Virtual cube (default keys)'), [
    ['I  K', t("R  /  R'")], ['D  E', t("L  /  L'")], ['J  F', t("U  /  U'")], ['S  L', t("D  /  D'")],
    ['H  G', t("F  /  F'")], ['W  O', t("B  /  B'")], ['U  M', t("r  /  r'")], ['V  R', t("l  /  l'")],
    [t(',  C'), t("u  /  u'")], [t('Z  /'), t("d  /  d'")], [t('5  6  X  .'), t("M  /  M'")],
    ['T  Y  B  N', t("x  /  x'")], [t(';  A'), t("y  /  y'")], ['P  Q', t("z  /  z'")],
    ['Space', 'inspection'], ['Esc', t('reset the cube')],
  ]],
];

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS']);

export function buildShortcuts() {
  return (body) => {
    const store = keybindStore();
    const user = () => store?.get() || {};
    const save = next => store?.set(next);
    const nameOf = id => t(actionById(id).label);

    /* rec: what is being recorded, { id, slot }; a slot past the end is a new key.
       clash: a key someone else has, waiting on "use it here", "swap" or "cancel".
       note: why the last key pressed was turned down. */
    let rec = null, clash = null, note = '';
    const wrap = el('div');

    const stop = () => {
      rec = null; clash = null; note = '';
      removeEventListener('keydown', onKey, true);
      paint();
    };
    const start = (id, slot) => {
      rec = { id, slot }; clash = null; note = '';
      // On window, in the capture phase: ahead of the timer and every shortcut
      // on the document, so the key you are choosing does nothing else.
      removeEventListener('keydown', onKey, true);
      addEventListener('keydown', onKey, true);
      paint();
    };

    function commit(k, swap) {
      const { id, slot } = rec;
      const r = resolve(user());
      const mine = [...(r.keys[id] || [])];
      const old = mine[slot];
      const owner = r.byKey.get(k);
      if (slot < mine.length) mine[slot] = k; else mine.push(k);
      let next = assign(user(), id, mine);              // takes k off whoever had it
      if (swap && old && owner && owner !== id) {
        next = assign(next, owner, [...resolve(next).keys[owner], old]);
      }
      save(next);
      stop();
    }

    function onKey(e) {
      // The drawer closed under us: stop listening rather than eat every key.
      if (!wrap.isConnected) { removeEventListener('keydown', onKey, true); return; }
      // While a clash is being asked about, Tab and Enter reach its buttons.
      if (clash && (e.key === 'Tab' || e.key === 'Enter')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat || MODIFIER_KEYS.has(e.key)) return;
      if (e.key === 'Escape') return stop();
      if (e.ctrlKey || e.metaKey || e.altKey) {
        note = t('Pick a key on its own; Ctrl, ⌘ and Alt chords stay as they are'); clash = null;
        return paint();
      }
      const k = keyOf(e);
      const why = reservedWhy(k);
      if (why) { note = why; clash = null; return paint(); }
      const r = resolve(user());
      if ((r.keys[rec.id] || []).includes(k)) return stop();     // it has that key already
      const owner = r.byKey.get(k);
      if (owner) { clash = { key: k, owner }; note = ''; return paint(); }
      commit(k, false);
    }

    const recChip = () => el('button', { class: 'kb-key rec', type: 'button', onclick: stop },
      el('kbd', { text: t('press a key…') }));

    function editRow(a, r) {
      const own = Object.hasOwn(user(), a.id);
      const keys = r.keys[a.id] || [];
      const recording = rec?.id === a.id;
      const keysBox = el('span', { class: 'keys' }, ...keys.map((k, slot) => (recording && rec.slot === slot
        ? recChip()
        : el('button', {
          class: 'kb-key', type: 'button', title: t('Change'),
          'aria-label': t('{action}: {key}. Change', { action: nameOf(a.id), key: keyLabelOf(k) }),
          onclick: () => start(a.id, slot),
        }, el('kbd', { text: keyLabelOf(k) })))));
      if (recording && rec.slot >= keys.length) keysBox.append(recChip());
      else if (keys.length < MAX_KEYS) {
        keysBox.append(el('button', {
          class: 'kb-add' + (keys.length ? '' : ' none'), type: 'button',
          text: keys.length ? '+' : t('set a key'),
          title: keys.length ? t('Add a second key') : t('Set a key'),
          onclick: () => start(a.id, keys.length),
        }));
      }
      if (own) {
        const def = a.def ? a.def.split(' ').map(keyLabelOf).join(' / ') : t('no key');
        keysBox.append(el('button', {
          class: 'kb-reset', type: 'button', text: '↺',
          title: t('Back to {key}', { key: def }), 'aria-label': t('Back to {key}', { key: def }),
          onclick: () => { save(reset(user(), a.id)); stop(); },
        }));
      }
      const out = [el('div', { class: 'kbd-row' + (recording ? ' editing' : '') }, el('span', { text: t(a.label) }), keysBox)];

      // A clash that arrived from elsewhere (another device, a new default).
      for (const c of r.clashes[a.id] || []) {
        out.push(el('div', { class: 'kb-msg bad', text:
          t('{key} is also set for “{other}”, which keeps it', { key: keyLabelOf(c.key), other: nameOf(c.owner) }) }));
      }
      if (!recording) return out;
      if (clash) {
        const old = keys[rec.slot];
        out.push(el('div', { class: 'kb-msg ask' },
          el('span', { text: t('{key} already does “{other}”.', { key: keyLabelOf(clash.key), other: nameOf(clash.owner) }) }),
          el('span', { class: 'kb-btns' },
            el('button', { class: 'ghost-btn sm', type: 'button', text: t('Use it here'),
              title: t('“{other}” loses {key}', { other: nameOf(clash.owner), key: keyLabelOf(clash.key) }),
              onclick: () => commit(clash.key, false) }),
            old ? el('button', { class: 'ghost-btn sm', type: 'button', text: t('Swap'),
              title: t('“{other}” gets {key} instead', { other: nameOf(clash.owner), key: keyLabelOf(old) }),
              onclick: () => commit(clash.key, true) }) : null,
            el('button', { class: 'ghost-btn sm', type: 'button', text: t('Cancel'), onclick: stop }))));
      } else {
        out.push(el('div', { class: 'kb-msg' + (note ? ' bad' : '') },
          el('span', { text: note || t('Press the key you want. Esc cancels.') }),
          rec.slot < keys.length ? el('span', { class: 'kb-btns' },
            el('button', { class: 'ghost-btn sm', type: 'button', text: t('Remove this key'), onclick: () => {
              save(assign(user(), a.id, keys.filter((_, i) => i !== rec.slot)));
              stop();
            } })) : null));
      }
      return out;
    }

    const plainRow = (desc, keys) => el('div', { class: 'kbd-row' },
      el('span', { text: desc }), el('span', { class: 'keys' }, ...keys.map(k => el('kbd', { text: k }))));

    function paint() {
      const r = resolve(user());
      const list = el('div', { class: 'kbd-list' });
      for (const g of [...new Set(ACTIONS.map(a => a.group))]) {
        const col = el('div', { class: 'kbd-col' }, el('h3', { class: 'kbd-head', text: t(g) }));
        for (const a of ACTIONS.filter(x => x.group === g)) {
          if (store) col.append(...editRow(a, r));
          else col.append(plainRow(t(a.label), (r.keys[a.id] || []).map(keyLabelOf)));
        }
        list.append(col);
      }
      for (const [title, rows] of FIXED_SHORTCUTS) {
        const col = el('div', { class: 'kbd-col' }, el('h3', { class: 'kbd-head', text: title }));
        for (const [keys, desc] of rows) col.append(plainRow(desc, keys.split(/\s{2,}|\s\+\s/)));
        list.append(col);
      }
      const changed = Object.keys(user()).filter(id => actionById(id)).length;
      wrap.replaceChildren(
        el('div', { class: 'hint-note', text: store
          ? t('Click a key to change it. A key does one thing, so picking one that is taken asks first. Shortcuts are ignored while you are typing in a text field.')
          : t('Shortcuts are ignored while you are typing in a text field.') }),
        changed ? el('div', { class: 'kb-top' },
          el('span', { text: changed === 1 ? t('1 shortcut changed') : t('{n} shortcuts changed', { n: changed }) }),
          el('button', { class: 'ghost-btn sm', type: 'button', text: t('Reset all'),
            onclick: () => { save(reset(user())); stop(); } })) : null,
        list,
      );
      wrap.querySelector('.kb-key.rec')?.focus({ preventScroll: true });
    }

    paint();
    body.append(wrap);
    // Closing the drawer mid-recording hands the keyboard back.
    return () => removeEventListener('keydown', onKey, true);
  };
}

/* =========================================================
   ABOUT
   ========================================================= */

export const IG_HANDLE = 'cubingngagng';
const IG_PROFILE = `https://instagram.com/${IG_HANDLE}`;
const IG_REELS = `https://instagram.com/${IG_HANDLE}/reels/`;
export const GH_HANDLE = 'MMHJIALOL';
export const GH_PROFILE = `https://github.com/${GH_HANDLE}`;
export const IG_PROFILE_URL = IG_PROFILE;
export const AVATAR = 'assets/ishaan.jpg';
/* Ko-fi rather than Buy Me a Coffee: it takes nothing from one-off tips, and
   it pays out through PayPal, which can receive from abroad in India. A plain
   link, not Ko-fi's widget script — that would load third-party JS on every
   visit to a page people leave open while they practise. */
const KOFI_HANDLE = 'tagdatimer_ishaan';
const KOFI_URL = `https://ko-fi.com/${KOFI_HANDLE}`;
/* UPI for supporters in India, where PayPal cannot move money at all. The
   QR in assets/upi-qr.svg encodes UPI_URI and was generated once offline, so
   no QR library ships; regenerate it if either of these changes. */
const UPI_ID = '9971141290@superyes';
const UPI_URI = `upi://pay?pa=${UPI_ID}&pn=Ishaan&cu=INR&tn=Tagda%20Timer`;

/** The raceName that marks a leaderboard/room row as the site owner's — see ownercard.js. */
export const OWNER_NAME = 'cubingngagng';

export const OWNER_BIO =
  t('Speedcuber, and the person who built this timer. I post solves, reconstructions and cubing bits on Instagram — come say hello. Tagda Timer is the timer I wanted for my own practice: WCA-legal random-state scrambles, everything stored on your own machine by default, with an optional account if you want your solves synced across devices.');

export function buildAbout(app) {
  return (body) => {
    const S = app.settings;

    const link = (label, href, sub) => el('a', {
      class: 'about-link', href, target: '_blank', rel: 'noopener noreferrer',
    },
      el('span', {}, el('b', { text: label }), sub ? el('span', { class: 'sub', text: sub }) : null),
      el('svg', { viewBox: '0 0 24 24', class: 'about-arrow' }),
    );
    // el() cannot build namespaced SVG children, so the glyph goes in as markup.
    const arrow = (a) => { a.querySelector('.about-arrow').innerHTML = '<path d="M7 17L17 7M9 7h8v8"/>'; return a; };

    /* The featured reel. Instagram has no public endpoint that hands over a
       creator's newest post without an app token and review, so nothing here
       can genuinely poll for it. It is set in code (FEATURED_REEL in theme.js);
       what IS always current is the reels tab. */
    const reelCard = el('div', { class: 'reel-card' });
    const url = app.settings.featuredReel;
    reelCard.append(url
      ? arrow(link(t('Featured reel'), url, url.replace(/^https?:\/\//, '').slice(0, 46)))
      : el('div', { class: 'reel-empty', text: t('No reel pinned yet — the button above always opens the newest one.') }));

    const kofi = arrow(el('a', { class: 'support-kofi', href: KOFI_URL, target: '_blank', rel: 'noopener noreferrer' },
      el('span', { class: 'support-cup', text: '☕' }),
      el('span', {}, el('b', { text: t('Buy me a coffee') }), el('span', { class: 'sub', text: t('Ko-fi · card or PayPal') })),
      el('svg', { viewBox: '0 0 24 24', class: 'about-arrow' }),
    ));

    const upi = el('div', { class: 'support-upi' },
      el('img', { class: 'upi-qr', src: 'assets/upi-qr.svg', alt: t('UPI QR code'), width: 112, height: 112, loading: 'lazy', decoding: 'async' }),
      el('div', { class: 'upi-side' },
        el('b', { text: t('Pay with UPI') }),
        el('span', { class: 'sub', text: t('Scan with GPay, PhonePe, Paytm or any UPI app') }),
        el('div', { class: 'upi-id' },
          el('code', { text: UPI_ID }),
          el('button', {
            class: 'btn', text: t('copy'),
            onclick: async () => {
              const ok = await copy(UPI_ID);
              toast(ok ? t('UPI ID copied') : t('Could not copy — select it instead'), { kind: ok ? 'good' : 'bad' });
            },
          })),
        // Only shown on touch devices: on a desktop the upi:// scheme goes nowhere.
        el('a', { class: 'btn upi-open', href: UPI_URI, text: t('Open UPI app') })),
    );

    // What's new and Feedback first (ADMIN.md §21): the admin console's words, then the owner's page.
    const feedback = feedbackSection();
    body.append(
      group(t('What’s new'), newsSection()),
      ...(feedback ? [group(t('Feedback'), feedback)] : []),
      group(t('Support the timer'),
        el('div', { class: 'support-card' },
          el('div', { class: 'support-pitch', text:
            t('Tagda Timer is free to use. If it helps your practice, a coffee helps pay for the hosting and sync that keep it running.') }),
          kofi,
          upi)),

      group(t('Ishaan'),
        el('div', { class: 'about-hero' },
          el('img', { class: 'about-avatar', src: AVATAR, alt: 'Ishaan', width: 52, height: 52, loading: 'lazy', decoding: 'async' }),
          el('div', {},
            el('div', { class: 'about-name', text: t('Ishaan') }),
            el('div', { class: 'about-handle', text: '@' + IG_HANDLE }))),
        el('div', { class: 'about-bio', text: OWNER_BIO }),
      ),

      group(t('Find me'),
        arrow(link('Instagram', IG_PROFILE, '@' + IG_HANDLE)),
        arrow(link(t('Latest reels'), IG_REELS, t('always opens on the newest one'))),
        arrow(link('GitHub', GH_PROFILE, '@' + GH_HANDLE)),
      ),

      group(t('Featured reel'), reelCard),
    );
  };
}

/* =========================================================
   SESSION MANAGER
   ========================================================= */
/* =========================================================
   CUSTOM RELAY BUILDER

   Which puzzles, in which order. The list is the whole definition of the
   event, and it lives on the session — so building one either re-points the
   session you are on (only while it has no solves) or makes a new one named
   after the relay. Times from two different puzzle lists must never end up
   inside the same average, and that rule is enforced here rather than being
   left to the solver to remember.
   ========================================================= */

/* The shapes people actually relay. `2-4` reads better than "2x2, 3x3, 4x4"
   on a button and is the name every competition uses for it. */
const RELAY_PRESETS = [
  { label: t('2–4 relay'), list: ['222', '333', '444'] },
  { label: t('2–5 relay'), list: ['222', '333', '444', '555'] },
  { label: t('2–7 relay'), list: ['222', '333', '444', '555', '666', '777'] },
  { label: t('2×3x3'),     list: ['333', '333'] },
  { label: t('5×2x2'),     list: ['222', '222', '222', '222', '222'] },
];

export function buildRelay(app) {
  return (body) => {
    // Seeded from the session you are on, so opening the builder on a relay is
    // an edit rather than a blank page.
    let list = [...(app.relayList() || [])];

    const host = el('div');
    const foot = el('div', { class: 'relay-foot' });

    const render = () => {
      const full = list.length >= RELAY_MAX;

      /* One row per puzzle, in solving order. Up/down rather than drag: the
         list is at most ten long, two buttons work on a phone, and a drag
         handle here would be the only one in the app. */
      const rows = list.map((id, i) => el('div', { class: 'relay-row' },
        el('span', { class: 'rr-n', text: String(i + 1) }),
        el('span', { class: 'rr-name', text: eventOf(id).name }),
        el('button', {
          class: 'ghost-btn sm icon', text: '↑', title: t('Move earlier'),
          disabled: i === 0,
          onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; render(); },
        }),
        el('button', {
          class: 'ghost-btn sm icon', text: '↓', title: t('Move later'),
          disabled: i === list.length - 1,
          onclick: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; render(); },
        }),
        el('button', {
          class: 'ghost-btn sm icon danger', text: '×', title: t('Remove'),
          onclick: () => { list.splice(i, 1); render(); },
        }),
      ));

      /* Add: which puzzle, and how many of it. The stepper is what makes
         "five 2x2s" one action instead of five. */
      let count = 1;
      const countOut = el('span', { class: 'rr-count-val', text: '1' });
      const step = (d) => {
        count = Math.max(1, Math.min(5, count + d));
        countOut.textContent = String(count);
      };
      /* Only events that are one ordinary scramble solved once. Blind, FMC and
         multi-blind all mean something else by "one attempt", so a relay
         containing them would not have a total worth reading. Trainer modes
         are excluded by the same rule — a relay is always random-state. */
      const pick = select(
        relayLegEvents().map(id => ({ value: id, label: EVENTS[id].name })),
        list.at(-1) || '333',
        () => {},
      );

      const adder = el('div', { class: 'relay-add' },
        pick,
        el('div', { class: 'relay-step' },
          el('button', { class: 'ghost-btn sm icon', text: '−', onclick: () => step(-1) }),
          countOut,
          el('button', { class: 'ghost-btn sm icon', text: '+', onclick: () => step(1) }),
        ),
        el('button', {
          class: 'btn sm', text: t('Add'), disabled: full,
          onclick: () => {
            const room = RELAY_MAX - list.length;
            if (room <= 0) { toast(`A relay holds at most ${RELAY_MAX} puzzles`, { kind: 'bad' }); return; }
            const add = Math.min(count, room);
            for (let i = 0; i < add; i++) list.push(pick.value);
            if (add < count) toast(`Room for ${add} more — a relay holds at most ${RELAY_MAX}`);
            render();
          },
        }),
      );

      host.replaceChildren(
        group(t('Timing'),
          row(t('Press Space after every puzzle'),
            toggle(app.settings.relaySplitEach, value => {
              app.setSetting('relaySplitEach', value);
            }, t('Press Space after every puzzle')),
            t('Off by default: start normally, then press Space once after solving all puzzles to save the total. Turn on to record a split after every puzzle.')),
        ),
        group(t('Presets'),
          el('div', { class: 'chips' }, ...RELAY_PRESETS.map(p =>
            el('button', {
              class: 'chip', text: p.label,
              onclick: () => { list = [...p.list]; render(); },
            }))),
        ),
        group(t('The relay — {n}/{max} puzzles', { n: list.length, max: RELAY_MAX }),
          rows.length
            ? el('div', { class: 'relay-list' }, ...rows)
            : el('div', { class: 'hint-note', text: t('Nothing in it yet. Take a preset, or add puzzles below.') }),
          adder,
        ),
      );
      renderFoot();
    };

    const renderFoot = () => {
      const empty = !list.length;
      /* Editing in place is only offered while the session has no solves. Past
         that, the times already recorded were done against a different set of
         puzzles, and quietly relabelling the session would make the average a
         lie — so the only way on is a session of its own. */
      const canEdit = app.relayEditable();
      // Named after the preset when the list still is one, however it got there.
      const name = RELAY_PRESETS.find(p => p.list.join() === list.join())?.label || '';
      foot.replaceChildren(
        el('div', { class: 'relay-preview', text: empty ? '' : relayLabel(list) }),
        el('div', { class: 'relay-actions' },
          canEdit ? el('button', {
            class: 'btn full', text: t('Use it in this session'), disabled: empty,
            onclick: async () => { await app.startRelay(list, { reuse: true, name }); closeDrawer(); },
          }) : null,
          el('button', {
            class: 'btn primary full', disabled: empty,
            text: canEdit ? t('New session with this relay') : `New session · ${name || relayLabel(list) || 'relay'}`,
            onclick: async () => { await app.startRelay(list, { name }); closeDrawer(); },
          }),
        ),
        el('div', { class: 'hint-note', text:
          t('One attempt runs through every puzzle in order. By default, press Space once at the end to save the total. Enable per-puzzle presses above to record splits. Every scramble is stored with the result. Inspection, if it is on, happens once before the first puzzle. Before the run, > and < step through the puzzles so you can scramble each one against its own preview.') }),
        app.relayEditable() ? null : el('div', { class: 'hint-note', text:
          t('This session already has solves, so its relay is fixed: times done on different puzzle lists must never average together.') }),
      );
    };

    body.append(host, foot);
    render();
  };
}

export function buildSessions(app) {
  /* Order is the session's own `order` field, which Sessions.all() sorts by and
     sync carries, so the top-bar list and a second device follow on their own.
     Every session is renumbered 0..n-1 and only the ones that moved are saved. */
  const move = async (group, from, to) => {
    if (to < 0 || to >= group.length || to === from) return;
    const slots = group.map(s => app.sessions.indexOf(s));
    const [s] = group.splice(from, 1);
    group.splice(to, 0, s);
    slots.forEach((slot, i) => { app.sessions[slot] = group[i]; });
    await Promise.all(app.sessions.map((x, i) => {
      if (x.order === i) return null;
      x.order = i;
      return app.saveSession(x);
    }));
    openDrawer('Sessions', buildSessions(app));
  };

  /* Pointer events rather than HTML5 drag and drop, which does nothing on a
     touch screen. The row follows the finger; where it is let go decides the
     slot, by the midpoints of the other rows. */
  const dragFrom = (grip, r, list, group, from) => {
    grip.addEventListener('click', (e) => e.stopPropagation());
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      const y0 = e.clientY;
      const rows = [...list.children];
      const mids = rows.map(x => { const b = x.getBoundingClientRect(); return b.top + b.height / 2; });
      let to = from;
      r.classList.add('dragging');
      const moveTo = (ev) => {
        const dy = ev.clientY - y0;
        r.style.transform = `translateY(${dy}px)`;
        const y = mids[from] + dy;
        to = mids.filter((m, i) => i !== from && m < y).length;
        // The line goes above the row the dragged one would land in front of.
        rows.forEach((x, i) => x.classList.toggle('drop-above', i !== from && i === (to >= from ? to + 1 : to)));
        rows.at(-1).classList.toggle('drop-below', to === rows.length - 1 && from !== rows.length - 1);
      };
      const end = (ev) => {
        grip.removeEventListener('pointermove', moveTo);
        grip.removeEventListener('pointerup', end);
        grip.removeEventListener('pointercancel', end);
        r.style.transform = '';
        rows.forEach(x => x.classList.remove('dragging', 'drop-above', 'drop-below'));
        if (ev.type === 'pointerup') move(group, from, to);
      };
      grip.addEventListener('pointermove', moveTo);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    });
  };

  return (body) => {
    body.append(el('button', { class: 'btn primary full', text: t('+ New session'), onclick: () => { app.newSession(); closeDrawer(); } }));
    for (const { title, rows } of sessionGroups(app)) {
      const list = el('div', { class: 'solve-table sess-list' });
      rows.forEach((s, i) => {
        const count = app.sessionCounts.get(s.id) || 0;
        const grip = el('button', { class: 'sess-grip', type: 'button', title: t('Drag to reorder'), 'aria-label': t('Drag to reorder'),
          html: '<svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="7" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="17" r="1.5"/><circle cx="15" cy="17" r="1.5"/></svg>' });
        const step = (d, label, path) => el('button', {
          class: 'ghost-btn sm sess-step', type: 'button', title: label, 'aria-label': label,
          disabled: i + d < 0 || i + d >= rows.length,
          html: `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`,
          onclick: (e) => { e.stopPropagation(); move(rows, i, i + d); },
        });
        const r = el('div', { class: `st-row ${s.id === app.settings.sessionId ? 'pb' : ''}`, style: { gridTemplateColumns: 'auto minmax(0, 1fr) auto' } },
          grip,
          el('span', { class: 'st-t', style: { fontFamily: 'var(--font-ui)', fontWeight: '600' }, text: s.name }),
          el('span', { class: 'st-d', text: t('{event} · {n} solves', { event: EVENTS[s.event]?.short || s.event, n: count }) }),
          el('span', { class: 'session-actions' },
            pinButton(app, s),
            step(-1, t('Move up'), 'M6 15l6-6 6 6'),
            step(1, t('Move down'), 'M6 9l6 6 6-6'),
            el('button', {
              class: 'ghost-btn sm', text: 'rename',
              onclick: (e) => {
                e.stopPropagation();
                const name = prompt('Session name', s.name);
                if (name) { s.name = name; app.saveSession(s); openDrawer('Sessions', buildSessions(app)); }
              },
            }),
            el('button', {
              class: 'ghost-btn sm danger', text: 'delete',
              onclick: async (e) => {
                e.stopPropagation();
                if (app.sessions.length < 2) { toast('Keep at least one session', { kind: 'bad' }); return; }
                if (!await confirmToast(`Delete "${s.name}" and its ${count} solves?`, 'delete')) return;
                await app.deleteSession(s.id);
                openDrawer('Sessions', buildSessions(app));
              },
            }),
          ),
        );
        r.addEventListener('click', () => { app.switchSession(s.id); closeDrawer(); });
        dragFrom(grip, r, list, rows, i);
        list.append(r);
      });
      body.append(el('h3', { class: 'pop-title', text: title }), list);
    }
  };
}

/* =========================================================
   RACE

   The lobby: who you are, which room, and the two facts about race mode that
   are worth knowing before you join rather than after.
   ========================================================= */
/* The top bar's checkered flag; its paint is index.html's .svg-defs. */
const RACE_FLAG_SVG = `<svg class="race-flag-art" viewBox="0 0 24 24" aria-hidden="true">
  <path class="rf-pole" d="M5.6 21.4V3.4"/>
  <circle class="rf-knob" cx="5.6" cy="2.4" r="1.5"/>
  <g class="rf-cloth" clip-path="url(#rf-clip)">
    <rect class="rf-fill" x="5" y="1.5" width="15.5" height="13"/>
    <path class="rf-check" d="M5.6 1.5h4.67v6.8H5.6zM14.93 1.5h4.67v6.8h-4.67zM10.27 8.3h4.67v6.4h-4.67z"/>
  </g></svg>`;
const BOLT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z" fill="currentColor"/></svg>';

export function buildRace(app) {
  return (body) => {
    const S = app.settings;
    const set = (k, v) => app.setSetting(k, v);

    const render = async () => {
      const race = await app.raceModule();
      const { randomCode, normaliseCode, raceable } = race;
      const ctl = race.getRace(app);
      const inRoom = ctl.inRoom;
      const cloud = race.cloudAvailable();
      const ok = raceable(S.event);

      /* Sign in and pull the SDK down now rather than when Join is pressed.
         Everything in this drawer is a second or two of reading, and that is
         exactly the handshake that used to happen after the click — which is
         why creating a room felt like nothing had happened. */
      if (!inRoom && ok) ctl.warm();

      body.innerHTML = '';

      /* ---- where you are ---- */
      body.append(group(t('Race'),
        el('div', { class: `race-hero ${inRoom ? 'on' : ''}` },
          el('div', { class: 'race-hero-badge', html: RACE_FLAG_SVG }),
          el('div', {},
            el('div', { class: 'race-hero-title', text: !inRoom ? t('Not in a room')
              : ctl.isDuel ? t('1v1 vs {name}', { name: ctl.opponent?.name || '…' })
              : t('Room {id}', { id: ctl.snap.roomId }) }),
            el('div', { class: 'race-hero-sub', text: inRoom
              ? t('Everyone here races the same scramble. Nobody’s time appears until you have finished it too.')
              : t('Same scramble for everyone in the room. You see their times only once you have solved it yourself — and they see yours on the same terms.') }),
            !cloud ? el('div', { class: 'race-hero-warn', text:
              t('No Firebase project is configured on this deployment, so rooms are local: other tabs of this browser can join, but nobody on another machine can. See RACE.md to turn on real rooms.') }) : null,
            !ok ? el('div', { class: 'race-hero-warn', text:
              `${EVENTS[S.event]?.name || S.event} cannot be raced — it does not end in one time to compare. `
              + t('Switch to a normal speed event first.') }) : null,
          ),
          inRoom
            ? el('button', { class: 'btn danger', text: t('Leave'),
                onclick: async () => { await ctl.leave(); render(); } })
            : null,
        ),
      ));

      /* ---- random 1v1 (RACE.md §8) ----
         Built once per state, not per second: only the countdown moves while
         searching, so the radar keeps pinging instead of restarting every tick,
         and the drawer itself is never re-rendered under the name field. */
      let redrawMatch = null;
      // Not for this account (config/duel's audience): no card at all, as before 1v1 existed.
      if (!inRoom && hasFeature('duel')) {
        const box = el('div');
        let drawn = '';
        let secsNode = null, barNode = null;
        const leftOf = (m) => Math.max(0, Math.ceil((m.endsAt - Date.now()) / 1000));
        const fracOf = (m) => Math.max(0, Math.min(1, (m.endsAt - Date.now()) / (m.span || MATCH_SEARCH_MS)));
        const drawMatch = () => {
          const m = ctl.match;
          const is333 = S.event === MATCH_EVENT;
          // Switched off, or read-only, from the admin console: the card says why in place of its button.
          const blocked = (m.state === 'idle' || m.state === 'none')
            && (readOnlyText() || (getConfig('duel', 'enabled') ? null : getConfig('duel', 'message') || t('Random 1v1 is switched off for now')));
          const state = blocked ? 'off'
            : m.state === 'ending' ? 'joining' : m.state === 'connecting' ? 'searching' : !is333 && (m.state === 'idle' || m.state === 'none') ? 'other' : m.state;
          const me = ctl.nickname();
          const key = `${state}|${me}|${blocked || ''}`;
          if (key === drawn) {
            if (secsNode) secsNode.textContent = `${leftOf(m)}s`;
            if (barNode) barNode.style.transform = `scaleX(${fracOf(m)})`;
            return;
          }
          drawn = key;
          secsNode = barNode = null;

          const find = (label) => el('button', {
            class: 'btn primary',
            onclick: () => ctl.findMatch().catch(err => toast(ctl.matchErrorText(err), { kind: 'bad' })),
          }, el('span', { class: 'duel-bolt', html: BOLT_SVG }), el('span', { text: label }));
          const meAv = el('span', { class: 'duel-av me', text: race.initialsOf(me), title: me });
          meAv.style.setProperty('--av-h', String(race.hueOf(me)));
          const them = el('span', { class: 'duel-av them', text: state === 'joining' ? '✓' : '?' });

          const copy = {
            idle:      [t('Race a stranger'), t('3x3 · one scramble at a time · head to head until one of you quits')],
            searching: [t('Looking for an opponent…'), null],
            joining:   [t('Opponent found!'), t('Joining the match…')],
            none:      [t('Nobody around right now'), (m.span || 60000) === 60000 ? t('Couldn’t find anyone in the last minute. Try again?')
              : t('Couldn’t find anyone in the last {n} seconds. Try again?', { n: Math.round(m.span / 1000) })],
            other:     [t('Race a stranger'), t('Random 1v1 is 3x3 only.')],
            off:       [t('Race a stranger'), blocked],
          }[state];
          const sub = el('div', { class: 'duel-sub', role: 'status' });
          if (state === 'searching') {
            secsNode = el('span', { class: 'duel-secs', text: `${leftOf(m)}s` });
            sub.append(((m.span || 60000) === 60000 ? t('Each search lasts a minute') : t('Each search lasts {n} seconds', { n: Math.round(m.span / 1000) })) + ' · ', secsNode, ' ' + t('left'));
          } else {
            sub.textContent = copy[1];
          }

          let action = null;
          if (state === 'searching') {
            barNode = el('i');
            barNode.style.transform = `scaleX(${fracOf(m)})`;
            action = [el('div', { class: 'duel-bar' }, barNode),
              el('button', { class: 'btn', text: t('Cancel'), onclick: () => ctl.cancelMatch() })];
          } else if (state === 'other') {
            action = [el('button', { class: 'btn primary', text: t('Switch to 3x3'),
              onclick: async () => { await app.requestEvent(MATCH_EVENT); render(); } })];
          } else if (state !== 'joining' && state !== 'off') {
            action = [find(state === 'none' ? t('Try again') : t('Find an opponent'))];
          }

          /* Your rating (RATING-PLAN.md), only once the Worker says 1v1s are rated:
             read once with your sign-in, then drawn into this same card. */
          const ratingLine = el('div', { class: 'duel-rating', hidden: true });
          if (state === 'idle' || state === 'none' || state === 'other') {
            ctl.myRating?.().then((v) => {
              if (drawn !== key || !v) return;
              ratingLine.textContent = v === 'signed-out' ? t('Sign in to get a rating')
                : !v.n ? t('Your rating starts at {r} with your first rated 1v1', { r: v.r })
                : v.n === 1 ? t('Your rating {r} · 1 rated round', { r: v.r })
                : t('Your rating {r} · {n} rated rounds', { r: v.r, n: v.n });
              ratingLine.hidden = false;
            });
          }

          box.replaceChildren(group(t('Random 1v1'),
            el('div', { class: 'duel-card', dataset: { state } },
              el('div', { class: 'duel-vs' }, meAv, el('span', { class: 'duel-x', text: 'VS' }), them),
              el('div', { class: 'duel-copy' }, el('div', { class: 'duel-title', text: copy[0] }), sub, ratingLine),
              ...(action || []),
              el('div', { class: 'duel-fine', text: t('Chat goes only to your opponent. Cam and mic are optional and off until you turn them on.') }),
            ),
          ));
        };
        const onMatch = () => {
          if (!box.isConnected) { ctl.removeEventListener('match', onMatch); return; }
          if (ctl.inRoom) { ctl.removeEventListener('match', onMatch); render(); return; }
          drawMatch();
        };
        ctl.addEventListener('match', onMatch);
        drawMatch();
        redrawMatch = drawMatch;
        body.append(box);
      }

      /* ---- identity ---- */
      const nameInput = el('input', {
        class: 'inp', type: 'text', maxlength: 18, placeholder: ctl.nickname(),
        value: S.raceName || '',
      });
      nameInput.addEventListener('change', () => { set('raceName', nameInput.value.trim().slice(0, 18)); redrawMatch?.(); });
      body.append(group(t('You'),
        row(t('Display name'), nameInput, t('what the room calls you, on the leaderboard and everywhere else — editable here or from the account icon in the top bar, and synced along with everything else once signed in')),
      ));

      /* ---- joining ---- */
      if (!inRoom) {
        const code = el('input', {
          class: 'inp', type: 'text', maxlength: 12, placeholder: t('room code'),
          value: S.raceLastRoom || '', spellcheck: 'false', autocapitalize: 'characters',
        });
        code.addEventListener('input', () => { code.value = normaliseCode(code.value); });

        const go = async (id) => {
          if (!ok) { toast('This event cannot be raced', { kind: 'bad' }); return; }
          try {
            await ctl.join(id);
            toast(`Joined ${id}`, { kind: 'good' });
            render();
          } catch (err) {
            /* The toast has to stay short; the real cause (permission_denied,
               unauthorized-domain, a dropped socket) only exists here. */
            console.error('[race] join failed:', err);
            const why = err?.message === 'room-full' ? t('That room is full ({n} max)', { n: race.roomMax?.() ?? race.ROOM_MAX })
              : err?.message === 'bad-code' ? t('A room code is at least 3 characters')
              : err?.message === 'banned' ? ctl.matchErrorText(err)
              : err?.message === 'race-off' ? (getConfig('race', 'message') || t('New race rooms are switched off for now'))
              : err?.message === 'read-only' ? (readOnlyText() || t('Could not join that room'))
              : err?.message === 'no-config' ? t('Real rooms are not configured — see RACE.md')
              : t('Could not join that room');
            toast(why, { kind: 'bad' });
          }
        };

        // Read-only (the admin console, ADMIN.md §4): why, where the buttons would be.
        const ro = readOnlyText();
        body.append(group(t('Join a room'),
          row(t('Room code'), code),
          ro ? el('div', { class: 'sc-blocked', role: 'status', text: ro }) : el('div', { class: 'btn-row' },
            el('button', { class: 'btn primary', text: t('Join'), onclick: () => go(normaliseCode(code.value)) }),
            el('button', { class: 'btn', text: t('Create a room'), onclick: () => go(randomCode()) }),
          ),
          el('div', { class: 'hint-note', text:
            t('A room code is all anybody needs to get in — there is no sign-in and no account. Anyone with the code can join, so treat it like the door key it is.') }),
          // Switched off from the admin console: rooms already open still work.
          getConfig('race', 'enabled') ? null : el('div', { class: 'sc-blocked', role: 'status', text:
            (getConfig('race', 'message') || t('New race rooms are switched off for now')) + ' ' + t('Rooms already open still work.') }),
        ));
      } else if (!ctl.isDuel) {
        const link = `${location.origin}${location.pathname}?race=${ctl.snap.roomId}`;
        body.append(group(t('Invite'),
          row(t('Room code'), el('div', { class: 'race-code-big', text: ctl.snap.roomId })),
          el('div', { class: 'btn-row' },
            el('button', { class: 'btn primary', text: t('Copy invite link'),
              onclick: () => app.copyToast(link, t('Invite link')) }),
            el('button', { class: 'btn', text: t('Copy code'),
              onclick: () => app.copyToast(ctl.snap.roomId, t('Room code')) }),
          ),
          el('div', { class: 'hint-note', text: ctl.kind === 'local'
            ? t('This is a local room. The link only works in another tab of this same browser.')
            : t('Opening that link joins this room straight away.') }),
        ));
      }

      /* ---- how it behaves ---- */
      body.append(group(t('While racing'),
        row(t('Give each room its own session'),
          toggle(S.raceOwnSession, v => set('raceOwnSession', v)),
          t('keeps your practice averages clean — race times are still saved, in a session named after the room')),
        cloud ? row('Connection', chips([
          { value: 'auto', label: t('Auto') },
          { value: 'firebase', label: t('Online') },
          { value: 'local', label: t('This browser') },
        ], S.racePrefer, v => set('racePrefer', v)),
          t('“This browser” races other tabs on this machine — useful for testing')) : null,
        el('div', { class: 'hint-note', text:
          t('Rooms never ask for a camera or a microphone, and a random 1v1 only uses yours if you turn it on. What race mode does check: the time you submit is bound to the exact scramble it was solved on, it can only be written once, and it is compared against the window the server itself timed it in.') }),
      ));
    };

    render();
  };
}

/* ---------------- Scramble of the Day: the leaderboards ----------------

   The window (js/dailyui.js) is where you SOLVE today's scramble. This panel
   is where you read the boards afterwards without one — switch events, look
   at yesterday's rank, check the count board on a phone. Both draw through
   the same board builders, so nothing here can drift from what the window
   shows. */

/** Cleared at the top of every buildDaily() call — see buildAccountRow's identical reasoning. */
let _dailyUnsub = null;
let _dailyTick = 0;

const DAILY_PANEL = t('Scramble of the Day');

export function buildDaily(app) {
  return (body) => {
    if (_dailyUnsub) { _dailyUnsub(); _dailyUnsub = null; }
    clearInterval(_dailyTick);

    let ctl = null, ui = null;
    /* The day picker's own state, built on the first render — it is the same
       object the window uses, so the two cannot drift. See dayHistory. */
    let history = null;

    const onChange = () => { if (drawerName() === DAILY_PANEL) render(); };

    const render = async () => {
      const mod = await app.dailyModule();
      ui ??= await import('./dailyui.js');
      const { sotdEligible: dailyEligible, formatCountdown } = mod;
      if (!ctl) {
        ctl = mod.getDaily(app);
        // Subscribed once per drawer-open, not once per render() call —
        // render() itself is called from inside this same handler.
        ctl.addEventListener('change', onChange);
        _dailyUnsub = () => ctl.removeEventListener('change', onChange);
      }
      history ??= ui.dayHistory(ctl, render);
      const cloud = mod.cloudAvailable();
      if (cloud) ctl.connect().catch(() => {});

      body.innerHTML = '';
      clearInterval(_dailyTick);

      if (!cloud) {
        body.append(group(DAILY_PANEL,
          el('div', { class: 'race-hero-warn', text:
            t('No Firebase project is configured on this deployment, so there is no shared board to read or write. See RACE.md — the Scramble of the Day rides on the same project Race mode does.') }),
        ));
        return;
      }

      const snap = ctl.snap;
      // Today's featured event (an admin's pick, DAILY.md §3) is starred.
      const options = EVENT_ORDER.filter(dailyEligible).map(id => ({ value: id, label: `${EVENTS[id]?.short || id}${id === ctl.featured ? ' ★' : ''}` }));

      /* ---- today, and the way into the window ---- */
      const countdown = el('b', { text: '—' });
      body.append(group(t('Today'),
        el('div', { class: 'race-hero', style: { alignItems: 'baseline' } },
          el('div', {},
            el('div', { class: 'race-hero-title', text: snap?.dayId || '—' }),
            el('div', { class: 'race-hero-sub' }, t('resets in '), countdown),
          ),
        ),
        el('div', { class: 'race-hero-sub', text:
          t('Same scramble as everyone else, once a day. One official attempt, like a competition single — nobody’s time is visible to you until you have submitted your own.') }),
        ctl.submittedToday
          ? el('div', { class: 'hint-note', text: t('You have already submitted today’s attempt for this event.') })
          : el('button', {
              class: 'btn primary full', text: t('Open the Scramble of the Day'),
              onclick: async () => {
                /* The window solves in the timer's event (see Daily#engage), so
                   opening it on the event picked here means moving the timer
                   there too — otherwise the window would follow the timer
                   straight back to whatever it was on. */
                if (app.settings.event !== ctl.eventId && !await app.requestEvent(ctl.eventId)) return;
                closeDrawer(); $('#btn-daily').click();
              },
            }),
        row('Event', select(options, ctl.eventId, (v) => { ctl.setEvent(v); render(); })),
      ));

      const tick = () => {
        if (drawerName() !== DAILY_PANEL) { clearInterval(_dailyTick); return; }
        const s = ctl.snap;
        if (!s?.nextResetMs || !ctl.net) return;
        ctl.checkRollover();
        countdown.textContent = formatCountdown(s.nextResetMs - ctl.net.serverNow());
      };
      tick();
      _dailyTick = setInterval(tick, 1000);

      /* ---- board one: the times for the chosen event, on the chosen day ----

         Today is the live board — `ctl.ranked()` off the running listeners,
         reveal gate and all. A past day is a one-shot read that never touches
         them, so the countdown above, the rollover check and an armed attempt
         all stay pointed at today no matter how far back this has been
         walked. Both halves are the window's, drawn through dayHistory. */
      const today = snap?.dayId || null;
      const past = history.day;

      if (!past) {
        const doneCount = ctl.submittedCount();
        body.append(group(t('Today’s times'), history.nav(today),
          el('div', { class: 'race-hero-sub', text:
            t(doneCount === 1 ? '{n} person has done today’s scramble.' : '{n} people have done today’s scramble.', { n: doneCount }) }),
          // ▶ on the rows that shared a replay, the same as in the window.
          ui.timeBoard(ctl.ranked(), ctl.revealed, ctl.net?.target?.().dayKey
            ? { dayKey: ctl.net.target().dayKey, event: ctl.eventId, onGone: render } : null,
          { remove: ui.adminTimeMenu(ctl, { dayKey: ctl.net?.target?.().dayKey }), locked: ui.lockText(ctl) }),
        ));
      } else {
        // The picker below carries the date, so the group title does not repeat it.
        body.append(group(t('Times'), history.nav(today), history.view(ctl.eventId)));
      }

      /* ---- board two: who solved the most, of anything ----
         Behind config/sotd/countBoard, off by default — see the comment on it
         in js/daily.js. Left wired up rather than deleted, so turning the
         feature back on is one switch on the admin page. */
      if (mod.showCountBoard()) {
        const mine = ctl.myCount();
        body.append(group(t('Most solves today'),
          el('div', { class: 'race-hero-sub', text:
            t('Every solve you record today, whatever the event — not just this one. Resets with the board above, at midnight IST.') }),
          ui.countBoard(ctl.countBoard()),
          snap?.signedIn
            ? el('div', { class: 'hint-note', text: t(mine === 1 ? 'You have done {n} solve today.' : 'You have done {n} solves today.', { n: mine }) })
            : el('div', { class: 'hint-note', text:
                t('Sign in with the account icon in the top bar to appear on either board.') }),
        ));
      }
    };

    render();
  };
}

export { toast, Solves };
