import { ganTimerInput } from './gan-timer.js';
import { pickerGroups, selectSession, pinButton, chooseEventSession } from './session-picker.js';
import { restorePreset } from './settings-presets.js';
import { t, translateDOM } from './i18n.js';
/* ===========================================================
   Tagda Timer — application wiring
   =========================================================== */

import { $, $$, el, uid, fmt, fmtLive, fmtResult, clamp, copy, download, toCSV, debounce,
         parseTimeInput, parseScrambleList, parseGoal, hasWebGL } from './util.js';
import { Solves, SolveSongs, SmartCaptures, Sessions, KV, Assets, LetterPairs, importAll, onWrite, onLocalStatus, memoryOnly } from './db.js';
import { initCompetition, competitionOpen, competitionTiming, recordCompetitionSolve, rememberCompetitionScramble, leaveCompetition } from './competition.js';
import { competitionResult } from './competition-stats.js';
import { activeGearId, Gear, gearLabel } from './gear.js';
import { EVENTS, EVENT_ORDER, MODES, modesForEvent, eventOf, modeOf, virtualSize,
         relayLabel } from './events.js';
import { ScrambleQueue, setFor, loadSetFor, previewOf, generate } from './scramble.js';
import { createLearn } from './learnmode.js';
import { Timer, INSPECT_MS } from './timer.js';
import { createSolveMotion } from './solve-motion.js';
import { Background, softwareGL } from './bg.js';
import { CubeView } from './cube.js';
import { virtualOrientation, virtualView } from './vcube-settings.js';
import { makeDraggable } from './drag.js';
import { flash, shockwave, confetti, stopConfetti, chime, callout, beep, setCalloutMode } from './fx.js';
import { mountMetro, metroExternal } from './metro.js';
import { keepAwake } from './wakelock.js';
import { initReplay, syncReplay, takeClip, hasReplay, openReplay, replayOpen, replayEnabled,
         onReplayChange, replayStatus, replaySupported, replayOff, setStackmatMic } from './replay.js';
import { summarize, eff, DNF, isMoveResult, resultsFor, bestSingle, bestAvg, currentAvg, trimmedIndices, byCase, sessionBests, rollingSeries, statWindow, STAT_LABELS, goalProgress, bpaWpa, virtualTps, averageRecordImprovements } from './stats.js';
import { AVG_MIN, historyAverages, statisticsAverages, recordAverages } from './average-settings.js';
import { solveAverageRecords } from './solve-records.js';
import { averageHeading, editAverage, setAverageEditing } from './average-editor.js';
import { renderMiniTrend } from './charts.js';
import { BACKGROUND_KEYS, noteBackgroundEdit, protectBackgroundEdits, backgroundSettingsChanged } from './appearance-sync.js';
import { DEFAULTS, loadSettings, saveSettings, isOwnSettingsWrite, applyTheme, applyBackground, themeColors, setAlbumTint, paintBackgroundColors, liquidGlassOK, TEXT_COLOR_KEYS } from './theme.js';
import { chooseInspection, mergeInspection } from './inspection-setting.js';
import { loadLibraryPrefs } from './alglibrary.js';
import { initTiles, applyTiles, measureLayout } from './tiles.js';
import { initInteractiveLayout } from './interactive-layout.js';
import { SPOTIFY_CLIENT_ID, DEV_MODE_LIMIT, OWNER_NEEDS_PREMIUM } from './spotifyapp.js';
import { popover, closePopover, popoverOpen } from './popover.js';
import { trace, traceRecord, BLD_EVENTS, TRACEABLE_EVENTS, DEFAULT_SPEFFZ_MAP,
         FACE_COLOURS } from './bldtrace.js';
import { toast, confirmToast } from './toast.js';
// The pure day math only — see js/dayid.js. Imported eagerly on purpose:
// the top bar needs today's date on first paint, and this file has no
// dependencies of its own to drag in with it.
import { dayIdFromServerMs, sotdDoneOn, clearSotdDone } from './dayid.js';
import { openPalette, closePalette, paletteOpen } from './palette.js';
import { wrappedFeatured } from './wrapped-week.js';
import { startAnnouncements, announcementModal, announcementShowing, markOpened, reconsider, placeChanged, tabChanged } from './announcer.js';
import { isPhone } from './phone.js';
import { getConfig, loadConfig, readOnlyText } from './config.js';
import { featureOn, featureOff } from './audience.js';
import { APP_VERSION } from './version.js';
import { loadWidgetStyle } from './widget-style.js';
import { initPhoneShell } from './phoneshell.js';
import { wireSwipeEdit } from './swipe-edit.js';
// The *.vercel.app "we moved" banner, and the tagdatimer.me end of its data move.
import './moved.js';
import { captureErrors, startHealth, noteHeal } from './health.js';
import { startIdleDisconnect } from './presence.js';
import { startNews } from './news.js';
import { setKeybinds, actionFor, keyLabel, useKeybindStore } from './keybinds.js';

// From the first moment, so an error during boot is caught too (js/health.js sends it once signed in).
captureErrors();
/* panels.js, sharedlg.js (which drags in sharecard.js and cubenet.js) and
   stackmat.js are imported where they are first needed, not here — see
   "Lazily loaded modules" below. Between them they were about 82KB of the
   startup graph that no one needs in order to scramble and time a solve. */

/* =========================================================
   State
   ========================================================= */
const app = {
  settings: null,
  sessions: [],
  session: null,
  solves: [],
  sessionCounts: new Map(),
  scramble: null,
  scrambleHistory: [],
  historyPos: -1,
  // What Ctrl+Z would put back: {solves, sessionId, label}. Deliberately not
  // held in a toast's closure — toasts are gone in a second, and undo has to
  // outlive the message that mentions it.
  lastDeleted: null,
  // A pasted list of scrambles, handed out in order ahead of the generator.
  // Kept as a plain array plus a cursor: pasting a thousand of them costs one
  // allocation and every advance is an index bump.
  custom: { list: [], pos: 0 },
};
window.tagdatimer = app;   // handy in the console
// Through loadPanels, not a bare import: closeDrawer() only reaches a drawer
// whose module it was handed, so the × and Esc did nothing here.
app.viewDataHealth = async () => {
  await loadPanels();
  _panels.openDataHealth(app);
};
let localFailureWarned = false;
let memoryBanner = false;
onLocalStatus(status => {
  // Storage refused (db.js memoryOnly): the top banner says so for the rest of the visit.
  if (status.memoryOnly && !memoryBanner) { memoryBanner = true; syncBanner(); }
  const warning = $('#local-save-warning');
  if (warning) warning.hidden = status.state !== 'error';
  if (status.state === 'error' && !localFailureWarned) {
    localFailureWarned = true;
    toast('Could not save on this device — retry or export before leaving', {
      kind: 'bad', action: 'View details', onAction: app.viewDataHealth,
    });
  } else if (status.state === 'saved') localFailureWarned = false;
});
$('#local-save-details')?.addEventListener('click', app.viewDataHealth);

// The boot guard in index.html only exists to catch "the modules never
// loaded". Once this file is evaluating, they did — anything that goes wrong
// from here is a real error worth reporting, not a dead-page diagnosis.
window.__tdtBooted = true;

/* =========================================================
   Lazily loaded modules

   None of these are reachable until you open something: the drawers, the
   share-card dialog, or a Stackmat. Each loader is idempotent — the promise
   is kept, so a second click while the first import is still in flight waits
   on the same request rather than starting another.

   The sync shims matter: closeDrawer/drawerOpen/shareOpen are called from the
   keydown handler and from modalOpen(), which cannot await. They are also
   trivially answerable before the module exists — nothing can be open if the
   code that opens it has never run.
   ========================================================= */
/**
 * Remember the request, but never remember a failed one.
 *
 * `??=` on the bare promise looks right and is a trap: a rejected promise is
 * still a promise, so one failed fetch — a flaky connection, a deploy mid-click
 * — would be cached forever and every later click would reject instantly off
 * the same dead value, with no way back short of a reload. Clearing the slot in
 * the catch makes the next click a real retry.
 */
function lazy(load, onLoad) {
  let req = null;
  return () => (req ??= load().then(onLoad).catch(err => { req = null; throw err; }));
}

let _panels = null;
const loadPanels = lazy(() => import('./panels.js'), m => (_panels = m));

let _share = null;
const loadShare = lazy(() => import('./sharedlg.js'), m => (_share = m));

// Neither loading the timer nor opening Statistics should scan every solve.
// Keep the underlying drawer so closing the story restores its exact state.
let wrappedPending = false, wrappedOpen = false, wrappedSeen = false;
app.openWrapped = async (button) => {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const launcherVisible = () => !button || (button.isConnected && button.getClientRects().length > 0);
  const canShow = () => !signal.aborted && timerIdle() && !fmcAttempting() && !app.layoutEditor?.editing
    && launcherVisible();
  if (wrappedPending || wrappedOpen) return;
  if (!canShow()) {
    if (button && launcherVisible() && !app.layoutEditor?.editing) toast(t('Finish your attempt before opening Wrapped'));
    return;
  }
  wrappedPending = true;
  markOpened('wrapped');
  wrappedSeen = true;
  let cancelled = false;
  const cancelPending = () => {
    cancelled = true;
    lifetime.abort();
  };
  window.addEventListener('sync:identity-changed', cancelPending, { once: true, signal });
  window.addEventListener('keydown', e => {
    if (!wrappedOpen && e.key === 'Escape') cancelPending();
  }, { capture: true, signal });
  const host = button?.parentElement;
  const screen = button?.closest('.ph-screen, #drawer');
  const observer = host && new MutationObserver(() => {
    if (!wrappedOpen && !launcherVisible()) cancelPending();
  });
  observer?.observe(host, { childList: true });
  if (screen) observer?.observe(screen, { attributes: true, attributeFilter: ['hidden'] });
  let dismissLoading;
  const loadingNotice = !button && setTimeout(() => {
    if (!signal.aborted) dismissLoading = toast(t('Opening Tagda Wrapped...'), { hold: true });
  }, 250);
  const labelNode = button?.querySelector('[data-wrapped-label]') || button;
  const label = labelNode?.textContent;
  if (labelNode) {
    button.setAttribute('aria-busy', 'true');
    labelNode.textContent = t('Opening...');
  }
  try {
    const [recap] = await Promise.all([import('./wrapped.js'), loadWidgetStyle('wrapped')]);
    if (!canShow()) return; // The drawer or account may have changed while loading.
    await recap.showWrapped({
      canShow,
      signal,
      onOpen: () => { wrappedOpen = true; },
      onClose: () => {
        wrappedOpen = false;
        lifetime.abort();
        if (button && launcherVisible()) button.focus({ preventScroll: true });
      },
    });
  } catch (err) {
    if (!cancelled) lazyFailed('Tagda Wrapped', err);
  } finally {
    clearTimeout(loadingNotice);
    dismissLoading?.();
    observer?.disconnect();
    if (!wrappedOpen) lifetime.abort();
    wrappedPending = false;
    if (labelNode) {
      button.removeAttribute('aria-busy');
      labelNode.textContent = label;
    }
  }
};

let _recon = null;
/* The phone's dock, tabs and sheets, once wirePhoneShell() has run. */
let phoneShell = null;
const loadRecon = lazy(() => Promise.all([import('./recon.js'), loadWidgetStyle('recon')]), ([m]) => (_recon = m));

let _xp1 = null;
const loadXp1 = lazy(() => Promise.all([
  import('./xplus1.js').then(async m => { await m.prepareXp1(); return m; }),
  loadWidgetStyle('xplus1'),
]), ([m]) => (_xp1 = m));

/* The Fewest Moves workspace. Only 333fm ever asks for it, and it drags in
   the strict notation reader and the cube model with it. */
let _fmc = null;
const loadFmcModule = lazy(() => import('./fmcmode.js'), m => (_fmc = m));

/** The live FMC controller, or null if the module has never been loaded. */
const fmcCtl = () => (_fmc ? _fmc.getFmc(app, FMC_HOOKS) : null);
/** Is an attempt running right now? Answerable before the module exists. */
const fmcAttempting = () => movesMode() && !!fmcCtl()?.attempting;
/** Is the event we are on scored in moves rather than in seconds? */
const movesMode = () => !!eventOf(app.settings.event).fmc;
/* Keep every solve when changing events, but summarize only results in the
   selected event's scoring unit. Individual history rows retain their units. */
const movesStats = () => movesMode();
const statsSolves = () => resultsFor(app.solves, movesStats());
app.statsSolves = statsSolves;
/** One session-wide number, printed in the unit that session is scored in. */
const fmtNow = (v) => fmtResult(v, movesStats());

/* Race mode, and the transport under it, are the largest thing on this list
   and the one fewest sessions ever touch — nothing about it is fetched until
   somebody opens the panel or arrives on a ?race= link. */
let _race = null;
const loadRace = lazy(() => import('./race.js'), m => (_race = m));
app.raceModule = () => loadRace();

/** The live controller, or null if race.js has never been loaded. */
const raceCtl = () => (_race ? _race.getRace(app) : null);

/* Same reasoning as race mode: nothing about the daily leaderboard is
   fetched until the panel is opened. */
let _daily = null;
const loadDaily = lazy(() => import('./daily.js'), m => (_daily = m));
app.dailyModule = () => loadDaily();

/** The live controller, or null if daily.js has never been loaded. */
const dailyCtl = () => (_daily ? _daily.getDaily(app) : null);

/* ---------------------------------------------------------
   Scramble of the Day — the top-bar chip
   ---------------------------------------------------------

   The gold SOTD pill is an invitation, so the INVITATION stops once you have
   accepted it — the gold, the label and the shine all go, and it settles back
   into an ordinary quiet icon among the others.

   What must never go is the button. Hiding it outright was the first attempt
   and it was plainly wrong: this is the only way into the window, so removing
   it the moment you submitted meant the board you had just earned a place on
   became unreachable until midnight. "Stop advertising it" and "take it away"
   are not the same instruction, and only the first one is wanted here.

   Decided WITHOUT the network, from the note dayid.js keeps, because
   this runs on first paint and the alternative — loading Firebase to draw a
   top bar — would throw away the whole reason that module is lazy. The date
   is this device's, not the server's, which is the one compromise here and a
   safe one: the worst a wound-forward clock buys is a button that was already
   one click away, and whether you may actually submit is settled by a rule
   that has never heard of any of this. */
const sotdDoneToday = () => sotdDoneOn(dayIdFromServerMs(Date.now()));

function syncSotdChip() {
  const btn = $('#btn-daily');
  if (!btn) return;
  const done = sotdDoneToday();
  btn.classList.toggle('done', done);
  btn.title = done
    ? t('Scramble of the Day — today’s board')
    : t('Scramble of the Day');
}

/* ---------------------------------------------------------
   Scramble of the Day — entering and leaving the window
   ---------------------------------------------------------

   Engage the controller before showing the window so its waiting message
   replaces the practice scramble while the daily board connects. */
let _sotdUi = null;
const loadSotdUi = lazy(() => import('./dailyui.js'), m => (_sotdUi = m));
const loadSotdIntro = lazy(() => import('./sotd-intro.js'), m => m.playSotdIntro);

/* Entering and leaving the window changes how much room the scramble has —
   both sidebars come and go — and fitScrambleToLine measures that room once,
   when the scramble is set. Without this the scramble keeps whatever size it
   was given in the layout it is no longer in: set for a narrow column and
   then stranded tiny in the middle of an empty screen. */
const refit = () => {
  fitScrambleToLine($('#scramble-text'));
  /* Again on the next frame. The first call is enough whenever the class
     change has already been styled, but entering the window also swaps the
     grid out from under the scramble, and a fit measured against a box the
     browser has not finished resolving sizes the type for the layout that is
     on its way out. Fitting twice costs one extra measure and removes the
     race entirely. */
  requestAnimationFrame(() => fitScrambleToLine($('#scramble-text')));
};

/* The top bar, palette and announcements all land here. */
let _sotdOpening = false;

async function openSotd() {
  if (_sotdOpening || _sotdUi?.sotdOpen()) return;
  _sotdOpening = true;
  try { await enterSotd(); } finally { _sotdOpening = false; }
}

async function enterSotd() {
  let mod, ui;
  try {
    [mod, ui] = await Promise.all([loadDaily(), loadSotdUi()]);
  } catch (err) { return lazyFailed(t('the Scramble of the Day'), err); }

  if (!mod.sotdEvents().length) {
    // Every event switched off from the admin console (config/sotd/events).
    toast(t('No event has a Scramble of the Day right now'), { long: true });
    return;
  }
  // The admin console's read-only switch prevents keeping a result.
  if (readOnlyText()) { toast(readOnlyText(), { long: true }); return; }
  if (!mod.cloudAvailable()) {
    toast('No leaderboard is configured on this deployment — see RACE.md', { kind: 'bad', long: true });
    return;
  }
  const ctl = mod.getDaily(app);
  // The daily boards rank timed solves. Keep any open FMC draft in its own session.
  if (movesMode()) {
    const events = mod.sotdEvents();
    const event = events.includes('333') ? '333' : events[0];
    await app.switchSession(sessionFor(event, false).id);
  }
  const intro = loadSotdIntro().catch(err => { console.warn('[sotd] intro could not load', err); return null; });
  let closed = false;
  const connect = () => ctl.connect().then(async () => {
    // Leave the board visible while checking whether the account already played.
    await ctl.ownResultKnown(1500);
    if (closed) return;
    const usual = app.settings.inputMode;
    if (ctl.attempting && inputMode() === 'timer' && (usual === 'manual' || usual === 'virtual')) {
      toast(t('Today’s scramble is timed on the spacebar, or on a Stackmat with the Stackmat button. Your usual input is back when you leave.'), { long: true });
    }
    const play = await intro;
    if (closed || !play || ctl.submittedToday || sotdDoneToday() || !timerIdle() || modalOpen()) return;
    await play();
  }, err => console.warn('[sotd] could not connect', err))
    .catch(err => console.warn('[sotd] intro failed', err));

  closeDrawer();
  timer.reset();
  ctl.engage();
  syncFmc();
  syncInputMode();

  ui.openSotd(app, ctl, {
    onRetry: connect,
    onExit: () => {
      closed = true;
      /* Leaving with the misfire question up answers it Keep. Leaving must
         never be a way to put the main scramble back for another go. */
      pendingMisfire?.dismiss();
      ctl.disengage();
      syncFmc();
      syncInputMode();
      refit();
      syncSotdChip();
      // The practice session's last time comes back the moment the window
      // that was hiding it goes.
      syncTimerDisplay();
      placeChanged();
    },
    // Esc mid-solve still means "abandon this solve", not "leave the window".
    solving: () => timer && timer.state !== 'idle' && timer.state !== 'cooldown',
  });
  refit();
  // `sotd` is on <body> by now, so this clears the practice session's last
  // time off the digits rather than leaving it under today's scramble.
  syncTimerDisplay();
  syncCameraButton();
  markOpened('sotd');
  // A card under the top bar's camera moves to the window's own, a beat after it settles.
  placeChanged();
  connect();
}

/**
 * A module that downloads fine but fails to link ("does not provide an export
 * named …") is two deploys mixed together: the worker's cache still holds the
 * old copy of a shared module, and the lazy one just arrived from the new
 * deploy. Nothing fixes that but a clean cache, and the worker keeps its cache
 * until index.html changes, which a deploy that forgot to bump ?v= never
 * does. So drop it and reload, once per tab session so a genuinely broken
 * deploy cannot loop. A network failure is a TypeError and is left alone:
 * dropping the cache then would take the offline copy away with it.
 */
function healMixedDeploy(err) {
  if (!(err instanceof SyntaxError)) return false;
  const sw = navigator.serviceWorker?.controller;
  if (!sw) return false;
  try {
    if (sessionStorage.getItem('healed-mixed-deploy')) return false;
    sessionStorage.setItem('healed-mixed-deploy', '1');
  } catch { return false; }
  toast(t('Updating to the latest version…'));
  noteHeal();
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'dropped') location.reload();
  });
  sw.postMessage({ type: 'drop' });
  return true;
}

/** Nothing to open is better than a click that silently does nothing. */
function lazyFailed(what, err) {
  console.warn(`[lazy] could not load ${what}`, err);
  if (healMixedDeploy(err)) return;
  toast(t('Could not open {what} — check your connection and try again', { what }), { kind: 'bad' });
}

/* =========================================================
   Album theming — the page takes its colours from what is playing

   Both modules load on demand like the panels do: nobody who has not linked
   an account should pay for the OAuth client or the colour quantiser. See
   SPOTIFY.md.
   ========================================================= */
const loadSpotify = lazy(() => import('./spotify.js'), m => m);
const loadPalette = lazy(() => import('./albumpalette.js'), m => m);

/**
 * The app to authenticate against: the built-in one unless somebody has
 * deliberately supplied their own. The override exists because the built-in
 * app is capped at 5 listed users — see spotifyapp.js.
 */
const clientId = () => app.settings.spotifyClientId || SPOTIFY_CLIENT_ID;
const usingOwnApp = () => !!app.settings.spotifyClientId;
/* The admin console can switch the built-in app off (config/spotify): it only
   works while the owner pays for Premium (spotifyapp.js). Somebody's own app
   is theirs and is never affected. */
const builtInOff = () => !usingOwnApp() && !getConfig('spotify', 'enabled');
const builtInOffText = () => getConfig('spotify', 'message') || t('The built-in Spotify connection is off for now');

/** null until a link is attempted; the poller lives here once it is. */
let spotify = null;
/** Set when a palette arrives mid-attempt and has to wait for idle. */
let pendingTint = null;
/** Whether this origin may read pixels off i.scdn.co — probed, never assumed. */
let artworkReadable = null;
/* Whether the cover now playing has any hue at all. A monochrome sleeve gives
   a grey pair, which is correct and looks exactly like a failure, so the panel
   says which one it is. */
let artworkMono = false;
/** Set when Spotify answers a valid token with 403: linked, but not allowed. */
let accessDenied = false;

const drawerOpen  = () => !!_panels && _panels.drawerOpen();
const closeDrawer = () => { _panels?.closeDrawer(); };
const shareOpen   = () => !!_share && _share.shareOpen();
const closeShare  = () => { _share?.closeShare(); };
const reconOpen   = () => !!_recon && _recon.reconOpen();
const closeRecon  = () => _recon ? _recon.closeRecon() : false;
const xp1Open     = () => !!_xp1 && _xp1.xp1Open();
const closeXp1    = () => _xp1 ? _xp1.closeXp1() : false;

/**
 * The Cross+1 trainer loads separately from the timer.
 *
 * It gets a *function* for the current scramble rather than the scramble
 * itself, because the panel outlives the scramble it opened on: leaving it set
 * to "use the timer's scramble" and pressing N on the timer screen behind
 * should hand it the new one, not the one that was there when it opened.
 */
async function openXp1() {
  try {
    const m = await loadXp1();
    timer.reset();
    return await m.openXp1({ timerScramble: () => app.scramble?.scramble || '', library: reconLibrary() });
  }
  catch (err) { return lazyFailed(t('the Cross + 1 trainer'), err); }
}

/** Open the reconstruction workbench with the scramble available at entry. */
async function openRecon(opts) {
  try {
    const m = await loadRecon();
    timer.reset();
    return await m.openRecon({ scramble: app.scramble?.scramble || '', ...opts, waitForPreview: false });
  }
  catch (err) { return lazyFailed(t('the reconstructor'), err); }
}

function wireWidgets() {
  const pending = window.__tdtTakeWidgetClick?.();
  let ready;
  const whenReady = new Promise(resolve => { ready = resolve; });
  const widgets = [
    ['#btn-recon', loadRecon, () => openRecon({
      title: t('Reconstruct'), library: reconLibrary(),
    })],
    ['#btn-xp1', loadXp1, openXp1],
    ['#btn-daily', () => Promise.all([loadDaily(), loadSotdUi()]), openSotd],
  ];
  let opening = false;
  for (const [selector, preload, open] of widgets) {
    const button = $(selector);
    const warm = () => preload().catch(() => {});
    button.addEventListener('pointerenter', warm);
    button.addEventListener('focus', warm);
    const activate = async () => {
      if (opening) return;
      opening = true;
      button.setAttribute('aria-busy', 'true');
      try {
        warm();
        await whenReady;
        await open();
      }
      finally { opening = false; button.removeAttribute('aria-busy'); }
    };
    button.addEventListener('click', activate);
    if (button === pending) activate();
  }
  return ready;
}

/** The session's solves, as things the workbench can jump straight into. */
function reconLibrary() {
  const library = [];
  for (let i = app.solves.length - 1; i >= 0 && library.length < 60; i--) {
    const s = app.solves[i];
    if (!s.scramble) continue;
    library.push({
      label: `#${i + 1} · ${fmtResult(eff(s), isMoveResult(s))}`,
      scramble: s.scramble,
      moves: s.recon || s.fmcSolution || '',
      save: (moves) => { s.recon = moves; Solves.put(s).catch(() => {}); },
      time: reconTime(s),
    });
  }
  return library;
}

/* The solving time, for turns per second in the replay. Not for a relay (the
   time is the whole relay, the reconstruction one leg) or a move-count result. */
const reconTime = (s, leg = null) =>
  (!leg && !isMoveResult(s) && !s.relay && Number.isFinite(s.timeMs) ? s.timeMs : null);

/** Reconstruct a recorded solve, remembering the work on the solve itself. */
function reconstructSolve(solve, scramble = null) {
  // `scramble` overrides only for a relay leg — see solveMenu.
  const use = scramble || solve?.scramble;
  if (!use) { toast('That solve has no scramble saved'); return; }
  const n = app.solves.indexOf(solve) + 1;
  return openRecon({
    scramble: use,
    title: `#${n} · ${fmtResult(eff(solve), isMoveResult(solve))}`,
    // An FMC solve already has its solution written down — the workbench opens
    // on that rather than on an empty box you would have to type it into again.
    moves: solve.recon || solve.fmcSolution || '',
    onSave: (moves) => { solve.recon = moves; Solves.put(solve).catch(() => {}); },
    library: reconLibrary(),
    time: reconTime(solve, scramble),
  });
}
app.reconstructSolve = reconstructSolve;

/**
 * Open a drawer, fetching panels.js on first use.
 * The builder is named rather than passed, because the function itself does
 * not exist yet at the call site.
 */
async function openPanel(title, builder, opts, ...args) {
  if (PANEL_OF[builder]) markOpened(PANEL_OF[builder]);
  let m;
  try { m = await loadPanels(); }
  catch (err) { return lazyFailed(title.toLowerCase(), err); }
  m.openDrawer(title, m[builder](...args), opts);
}

/* Keep one spare for the active puzzle and stash unused scrambles when switching.
   Never build unrelated solver tables in the background. */
const queue = new ScrambleQueue(1, { persist: 'tagda.readyScrambles' });
const learn = createLearn(app);
app.learn = learn;
const bg = new Background($('#bg-shader'), $('#bg-media'));
/** Reduce effects: a still background and no glass blur (body.lite in components.css). */
function applyLite() {
  const lite = app.settings.reduceEffects ?? app.softwareGL;
  document.body.classList.toggle('lite', lite);
  // Glass is the heaviest thing on the page after the shader, so it goes too.
  const glass = lite ? 'off' : (app.settings.glass || 'off');
  document.body.dataset.glass = glass === 'liquid' && !liquidGlassOK() ? 'frosted' : glass;
  bg.setLite(lite);
  // Said once, the first time it switches itself on, so nobody wonders where the animation went.
  if (lite && app.settings.reduceEffects == null) {
    KV.get('liteNoticed', false).then((seen) => {
      if (seen) return;
      KV.set('liteNoticed', true);
      toast(t('Graphics acceleration looks off, so effects are reduced. Change this in Appearance.'), { long: true });
    }).catch(() => {});
  }
}

/* A celebration is a full-screen canvas of moving flakes, a shockwave scaling
   across the viewport and a re-rendered times list, all on one frame. The
   background shader is the most expensive thing on the page and the least
   important while that is happening, so it drops to 20fps until it is over —
   which is what was left of the confetti's stutter once the drawing itself had
   been made cheap. Nothing else needs to know: fx.js announces it. */
window.addEventListener('tt-celebrate', (e) => bg.throttle(e.detail.on ? 20 : 0));
const cube = new CubeView($('#cube-holder'), $('#cube-fallback'));
let previewBooted = false, previewStarting = null;   // see syncPreviewCube
let timer = null;
let syncGanTimer;
let cubeDrag = null;
const enableWidgets = wireWidgets();

/* =========================================================
   Boot
   ========================================================= */
init().then(async()=> {
  if (['localhost','127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).get('smartCubeDemo')==='1') {
    const {mountSmartCubeDemo}=await import('./smart-cube-demo.js');
    await mountSmartCubeDemo({app,loadSmartCube,showScramble: scramble => { ++scrambleToken; showScramble(scramble,true); }});
  }
}).catch(bootFailure);

/**
 * A rejected init() is otherwise an unhandled promise rejection: the page sits
 * there half-drawn with the answer only in the console. Say what broke, on the
 * page, and keep the timer usable if it got far enough to be usable.
 */
function bootFailure(err) {
  console.error('[boot] initialisation failed', err);
  window.__tdtBootFail?.(`Something went wrong while starting up: ${err?.message || err}`);
}

async function init() {
  const [settings, sessions, gearId, customScrambles] = await Promise.all([
    loadSettings(),
    Sessions.all(),
    activeGearId().catch(err => { console.warn('[gear] active cube unavailable', err); return null; }),
    KV.get('customScrambles', null).catch(() => null),
    loadLibraryPrefs(),
  ]);
  app.settings = settings;
  setKeybinds(app.settings.keybinds);
  useKeybindStore({ get: () => app.settings.keybinds, set: v => app.setSetting('keybinds', v) });
  setCalloutMode(app.settings.callouts);   // wakes the voice now, not at 8 seconds
  translateDOM();
  applyTheme(app.settings);

  app.gear = { activeId: gearId };

  /* The pill in the topbar says which cube is being tagged onto your solves,
     so the answer is on screen rather than one drawer away. Called again by
     the Gear panel whenever you make a different one active. */
  app.setGearLabel = (text) => { $('#gear-label').textContent = text || t('Cube'); };
  if (app.gear.activeId) {
    Gear.get(app.gear.activeId)
      .then(g => app.setGearLabel(g ? gearLabel(g) : null))
      .catch(() => {});
  }

  // sessions
  app.sessions = sessions;
  // Capture this before boot creates a session for a first-time visitor.
  const returningVisitor = app.sessions.length > 0;
  if (!app.sessions.length) {
    const s = { id: uid(), name: t('Session 1'), event: app.settings.event, createdAt: Date.now(), order: 0 };
    await Sessions.put(s);
    app.sessions = [s];
    app.settings.sessionId = s.id;
  }
  selectSession(app, app.sessions.find(s => s.id === app.settings.sessionId) || app.sessions[0]);
  if (app.session.event) app.settings.event = app.session.event;

  /* The algorithm library's "Train these cases" lands here. It is applied
     before the timer and the scramble queue are built, so the first scramble
     of the session is already the one you asked for rather than a 3x3 you have
     to sit through. */
  await applyTrainerHandoff();
  // A reload leaves the room behind, so it has to leave the room's session
  // behind too — see restoreFromRace.
  restoreFromRace();

  [app.solves] = await Promise.all([Solves.bySession(app.session.id), loadSetFor(app.settings.mode)]);

  // timer
  timer = new Timer({
    inspection: app.settings.inspection,
    holdTime: app.settings.holdTime,
    precision: app.settings.precision,
    minSolveMs: app.settings.misfireMs,
    off: !!app.settings.scramblesOnly,
    useInspection: !eventOf(app.settings.event).noInspection,
  });
  initReplay(app, timer);
  // Replay sound must never record from the input the Stackmat is listening on.
  setStackmatMic(() => {
    if (inputMode() !== 'stackmat') return null;
    const tr = stackmat?.stream?.getAudioTracks()[0];
    const st = tr?.readyState === 'live' ? tr.getSettings?.() || {} : {};
    return { deviceId: st.deviceId || '', groupId: st.groupId || '' };
  });
  wireTimer();
  wireReplayUI();
  wireSotdStackmat();
  wireSupportNudge(returningVisitor);
  wireInput();
  wireScrambleSwipe();
  wireChrome();
  wirePhoneShell();
  wireShortcuts();
  wireLastActions();
  wireManualEntry();
  wireHistoryScroll();
  wireHistorySort();
  wireBld();
  wirePhaseZone();
  syncEventConfig();

  // A pasted scramble list outlives a reload — losing your competition round
  // to an accidental refresh would be the whole feature failing at its job.
  if (Array.isArray(customScrambles?.list)) {
    const saved = customScrambles;
    // pos is the next entry; a refresh must resume the one still on screen.
    const current = Number.isInteger(saved.current) && saved.current >= 0 && saved.current < saved.list.length
      ? saved.current : null;
    const pos = current ?? Math.max(0, saved.pos | 0);
    if (pos < saved.list.length) app.custom = { list: saved.list, pos, current: null };
  }
  updateCustomBar();

  await initCompetition(app, timer);

  // Before the first scramble, not after: learn mode decides which case that
  // scramble is, and loading its schedule a moment late would deal you a
  // random case on every reload.
  await learn.init();

  // The scrambler is the only thing anyone actually waits for, so it starts
  // before the decoration does rather than queueing behind it.
  refreshQueue();
  const firstScramble = nextScramble();

  renderAll();
  syncTimerDisplay();
  applyInputMode();
  enableWidgets();

  // Everything below is decoration or bookkeeping and is deliberately not
  // awaited: the timer is usable the moment the lines above have run.

  /* Ask the browser to stop treating the solve history as disposable.
     Without this an origin's IndexedDB is "best effort": the browser may evict
     the whole thing whenever it wants the space back, and for an app whose
     entire premise is that thousands of solves live on your own machine, that
     is a silent way to lose all of them. Chrome grants this without a prompt on
     a site you actually use; Firefox may ask. A refusal is not an error — it
     just means the Settings backup is the only safety net there is. */
  navigator.storage?.persist?.()
    .then(ok => { if (!ok) console.info('[storage] not persistent — the browser may evict solves; keep a backup'); })
    .catch(() => {});

  // Counting every solve in the database only feeds the badges in the session
  // picker. It used to block the boot for as long as that read took.
  refreshCounts().catch(() => {});

  // A broken shader, a missing blob, a browser with WebGL switched off — none
  // of that is a reason for the timer not to start.
  const afterPaint = (fn) => requestAnimationFrame(() => setTimeout(fn, 0));
  afterPaint(() => {
    app.softwareGL = softwareGL();
    applyLite();
    applyBackground(bg, app.settings).catch(err => console.warn('[bg] could not apply background', err));
  });
  firstScramble.then(() => {
    const warm = () => Promise.allSettled([loadRecon(), loadXp1(), loadSotdUi(), loadSotdIntro()]);
    if (window.requestIdleCallback) requestIdleCallback(warm, { timeout: 1500 });
    else afterPaint(warm);
  }).catch(err => console.warn('[scramble] could not load first scramble', err));

  // Album theming, if it was ever linked. Also picks up the ?code= we may have
  // just been redirected back with.
  syncSpotifyPanel();
  startAlbumTheming().catch(err => console.warn('[spotify] not started', err));

  // Offline: the page itself is the only thing that ever needed the network,
  // so a worker that keeps a copy of it is the whole feature. Registered last
  // and never awaited — a browser that refuses it (private mode, an insecure
  // origin, a policy) still gets exactly the app it got before.
  registerServiceWorker();

  // The admin console's settings: one REST read, and the "new version" check.
  wireConfig();
  // Its announcements, and the two the app used to hand-write (announce.js).
  wireAnnouncements();

  // Cloud sync, if this browser was ever signed in. Same shape as the line
  // above: a visitor who has never signed in never downloads any of it.
  startCloudSync().catch(err => console.warn('[sync] not started', err));
  // The heartbeat and error reports for the admin console's Health tab, once idle, signed in only.
  startHealth();
  // A tab hidden for app.idleDisconnectMin lets its database connections go (Spark allows 100 at once).
  startIdleDisconnect();
  // What's new, read once idle, for the dot on About (js/news.js).
  startNews();
  wireAccountButtonOnFirstClick();
  adoptCloudChanges();

  previewBooted = true;
  syncPreviewCube();

  watchScrambleWidth();
  sizeRing();

  /* An invite link joins the room it names rather than dropping you on the
     timer to type the code in by hand. Stripped from the address bar straight
     after, so a reload does not silently rejoin a room you have since left. */
  const invited = new URLSearchParams(location.search).get('race');
  if (invited) {
    dropParam('race');
    app.joinRace(invited);
  }
}

/**
 * Also hands the worker the list of what this load actually fetched. The very
 * first visit is the one that installs it, so every module, stylesheet and
 * font of that load went out before the worker existed to see them — this is
 * what puts them in the cache without keeping a hand-written list of the
 * boot graph in sw.js for someone to forget to update.
 */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || (['localhost','127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).get('smartCubeDemo')==='1')) return;
  navigator.serviceWorker.register('/sw.js').then(async () => {
    const reg = await navigator.serviceWorker.ready;
    // After load, so the late arrivals — the cube module, the shader, the
    // fonts — are in the list too, not just what the parser asked for.
    if (document.readyState !== 'complete') await new Promise(r => addEventListener('load', r, { once: true }));
    const urls = performance.getEntriesByType('resource').map(e => e.name);
    reg.active?.postMessage({ type: 'cache', urls: [location.href, ...urls] });
  }).catch(err => console.warn('[sw] not registered', err));
}

/* =========================================================
   The admin console's settings, and "a new version is ready"
   ========================================================= */

/**
 * config/ (ADMIN.md) is one plain REST read at boot, kept five minutes, and
 * asked again when the tab comes back into view or every half hour while it
 * is in view: never a listener, so it costs none of the Spark plan's 100
 * connections. Nothing waits on it; until it lands, every setting is its
 * built-in default.
 */
function wireConfig() {
  const check = () => loadConfig().then(maybeReloadForVersion, () => {});
  check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(() => { if (!document.hidden) check(); }, 30 * 60_000);
  /* A switch flipped on the admin page reaches an open tab here (the copy
     cached at boot, then each fetch): the banner, and a Stackmat switched off
     or back on. Never mid-solve: the input changes once the timer is idle. */
  const onSwitches = () => {
    syncBanner();
    syncStackmatButtons();
    if (document.body.dataset.input && document.body.dataset.input !== inputMode()) {
      if (timerIdle()) applyInputMode(false);
      else timer.addEventListener('state', onSwitches, { once: true });
    }
  };
  addEventListener('tdt-config', onSwitches);
  addEventListener('tdt-roles', onSwitches);
  syncBanner();
}

/**
 * app.banner (ADMIN.md §4): a strip across the top for everybody, in its
 * colour. Read-only with no banner of its own still says so, since the
 * buttons it takes away would otherwise just look broken.
 */
function syncBanner() {
  const own = getConfig('app', 'banner').trim();
  /* Ahead of the admin's own text: it is about this visitor's solves. Not a
     bottom bar like #local-save-warning, which on a phone sits on the dock
     and would cover it for the whole visit. */
  const memory = memoryOnly() ? t('This browser won’t let the site save anything, so solves last only until this tab closes. Export them before you leave.') : '';
  const text = [memory, own || readOnlyText()].filter(Boolean).join('  ·  ');
  let bar = $('#app-banner');
  if (!text) {
    if (bar) { bar.remove(); document.body.classList.remove('has-banner'); }
    return;
  }
  if (!bar) {
    bar = el('div', { id: 'app-banner', role: 'status' });
    $('#app').before(bar);
    // The app is a screen tall: it gives up the banner's height, however many lines that is.
    new ResizeObserver(() => document.body.style.setProperty('--banner-h', `${bar.offsetHeight}px`)).observe(bar);
  }
  bar.dataset.kind = own && !memory ? getConfig('app', 'bannerKind') : 'warn';
  bar.textContent = text;
  document.body.classList.add('has-banner');
}

const RELOADED_KEY = 'tdt-reloaded-for';
let reloadPending = false;

/**
 * app.minVersion above APP_VERSION: this tab is a deploy the admin has
 * retired. Say so and reload, but only once nothing is going on (no solve,
 * no open panel, no race room or SOTD window, nothing being typed), and at
 * most once per minVersion per tab: a typo on the admin page costs one
 * reload, never a loop. The reload empties the worker's cache first, so it
 * cannot come back up on the same old files.
 */
function maybeReloadForVersion() {
  const min = getConfig('app', 'minVersion');
  if (!(min > APP_VERSION) || reloadPending) return;
  try { if (sessionStorage.getItem(RELOADED_KEY) === String(min)) return; } catch { return; }
  reloadPending = true;
  const busy = () => !timerIdle() || modalOpen() || fmcAttempting() || !!raceCtl()?.inRoom
    || document.body.classList.contains('sotd') || !!dailyCtl()?.engaged
    || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || !!document.activeElement?.isContentEditable;
  let told = false;
  const tick = () => {
    if (busy()) { setTimeout(tick, 5000); return; }
    if (!told && !document.hidden) {
      told = true;
      toast(t('A new version is ready — reloading'), { hold: true });
      setTimeout(tick, 2500);
      return;
    }
    try { sessionStorage.setItem(RELOADED_KEY, String(min)); } catch { /* checked above */ }
    const sw = navigator.serviceWorker?.controller;
    if (!sw) { location.reload(); return; }
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'dropped') location.reload(); });
    sw.postMessage({ type: 'drop' });
    setTimeout(() => location.reload(), 3000);   // a worker that never answers
  };
  tick();
}

/** Animations are only safe to run when the document timeline is actually moving. */
const canAnimate = () => app.settings.motion !== 'off' && document.visibilityState === 'visible';

/* =========================================================
   Relay

   One attempt, several puzzles, one total. The list lives on the session
   (`session.relay`), so switching sessions switches relays and two different
   puzzle lists can never end up inside the same average.

   The timing itself is the split primitive that already exists for BLD
   memo/exec and multiphase: optional per-puzzle presses set phaseSplits to one
   less than the number of puzzles, and res.splits comes back cumulative.
   There is deliberately no second split system in here.
   ========================================================= */

/** The active session's relay list, or null when it is not a relay session. */
const relayList = () => {
  const list = app.session?.relay;
  return Array.isArray(list) && list.length ? list : null;
};

/** Are we on a relay right now? It takes both the event and a list. */
const relayOn = () => !!eventOf(app.settings.event).relay && !!relayList();
app.relayOn = relayOn;
app.relayList = relayList;

/* Which leg is shown, and what each finished leg took. Module state rather
   than settings, and deliberately not persisted: a relay always opens on its
   first puzzle with nothing solved yet. */
let relayPos = 0;
let relaySplits = [];
/* The all-scrambles list, for printing or copying. Also not persisted — it is
   a glance at the whole set, not a mode to be left in. */
let relayAll = false;
/* True while the first set of relay scrambles is still being made, so the
   progress line knows it still owns the scramble box. */
let relayWarming = false;
/* The scramble object the chips currently describe — see showScramble. */
let relayShown = null;

/**
 * How far through generating the first set we are.
 *
 * A 2-7 relay is six random-state searches back to back and the big cubes are
 * seconds each, so the box would otherwise sit blank for ten seconds with no
 * sign that anything was happening. Generation runs in cubing.js's worker, so
 * none of this is on the timer's thread.
 */
function relayProgress(done, total) {
  if (!relayWarming) return;
  const node = $('#scramble-text');
  if (node) node.textContent = t('{done}/{total} scrambles ready…', { done, total });
}

/** Jump to one puzzle before the run — `>` / `<`, or a click on a chip. */
function relayGoto(i) {
  const parts = app.scramble?.parts;
  if (!relayOn() || !parts?.length) return;
  // Mid-run the splits decide which leg is live, never the keyboard.
  if (timer.state !== 'idle' && timer.state !== 'cooldown') return;
  const next = clamp(i, 0, parts.length - 1);
  if (next === relayPos) return;
  relayPos = next;
  showScramble(app.scramble, true);
}

/**
 * The rail of chips that stands in for the single scramble line.
 *
 * Five scrambles and five previews at once would not fit on any screen, so the
 * rail is the whole of what stays visible about the other puzzles: which one
 * is live, which are done, and what each of those took. It survives focus mode
 * for exactly that reason — which puzzle you are on is the one thing you
 * cannot work out from the clock.
 */
function renderRelayRail() {
  const host = $('#relay-rail');
  if (!host) return;
  /* Drawn from the session's list rather than from the scramble, so the rail
     is what fills the space while the first set is still generating. */
  const list = relayOn() ? relayList() : null;
  host.hidden = !list;
  // Focus mode empties the scramble zone; `body.relay` is what lets the rail
  // out of that, and nothing else in the zone with it.
  document.body.classList.toggle('relay', !!list);
  if (!list) { host.replaceChildren(); return; }

  const track = el('div', { class: 'rr-track' });
  list.forEach((id, i) => {
    const done = Number.isFinite(relaySplits[i]);
    const chip = el('button', {
      class: `rr-chip${i === relayPos ? ' active' : ''}${done ? ' done' : ''}`,
      type: 'button',
      title: t('{event} · puzzle {i} of {n}', { event: eventOf(id).name, i: i + 1, n: list.length }),
    }, el('b', { text: eventOf(id).short }),
       done ? el('i', { text: fmt(relaySplits[i]) }) : null);
    if (i === relayPos) chip.setAttribute('aria-current', 'step');
    chip.addEventListener('click', () => relayGoto(i));
    track.append(chip);
  });

  host.replaceChildren(
    track,
    el('span', { class: 'rr-count', text: `${relayPos + 1}/${list.length}` }),
    /* Text only and no previews: this is the view you print or paste onto a
       scoresheet, which is the one thing a one-at-a-time rail cannot do. */
    el('button', {
      class: `rr-all${relayAll ? ' on' : ''}`, type: 'button', text: 'all',
      title: relayAll ? t('Back to one puzzle at a time') : t('Show every scramble as text'),
      onclick: () => { relayAll = !relayAll; if (app.scramble) showScramble(app.scramble, true); },
    }),
  );

  /* On a narrow screen the rail scrolls sideways, and the chip that matters is
     the live one. scrollIntoView would scroll the page with it, so the offset
     is worked out against the track itself. */
  const active = track.children[relayPos];
  if (active) requestAnimationFrame(() => {
    const to = active.offsetLeft - (track.clientWidth - active.offsetWidth) / 2;
    track.scrollTo({ left: Math.max(0, to), behavior: 'auto' });
  });
}

/* =========================================================
   Scramble
   ========================================================= */
function refreshQueue() {
  const s = app.settings;
  queue.setContext(s.event, s.mode, {
    allowedCases: s.allowedCases[s.mode],
    multiCount: s.multiCount,
    relay: relayList() || undefined,
    onProgress: relayProgress,
  });
}
app.refreshQueue = () => { refreshQueue(); nextScramble(); };
app.nextScramble = (opts) => nextScramble(opts);
// For daily.js, to keep a misfire whose question the page closed on.
app.recordSolve = (solve) => recordSolve(solve);

/**
 * One scramble for the race host to publish to the room.
 *
 * Deliberately the same queue everything else draws from — there is no second
 * generator and no second definition of what an official scramble is, so what
 * a room races is exactly what this app would have handed you anyway.
 */
app.makeScramble = () => queue.next();

let scrambleToken = 0;

async function nextScramble({ clear = false } = {}) {
  /* Bumped before anything else runs, and unconditionally — not only on the
     branch that used to bump it. nextScramble() is async and the generator
     branch below can await a cold, multi-second random-state search; a call
     that starts while that is still in flight and short-circuits early
     (a race round, an armed daily attempt, a pasted list all `return`
     before reaching the old token bump) used to leave that outstanding
     search free to resolve afterwards and overwrite whatever the
     short-circuit had just shown. That is how the Scramble of the Day
     window could flash a completely different, ordinary scramble a moment
     after correctly showing today's: a boot-time generator call was still
     warming up when the window opened and arrived late, unopposed. */
  const token = ++scrambleToken;
  if (app.initialCompetitionScramble) {
    const restored = app.initialCompetitionScramble; app.initialCompetitionScramble = null;
    showScramble(restored); return;
  }

  // Switching event: a big-cube random-state scramble takes a couple of seconds,
  // and leaving the previous event's scramble on screen invites you to solve
  // the wrong one. Say what is happening instead.
  if (clear && !queue.ready) {
    const node = $('#scramble-text');
    // A relay reports its progress leg by leg — see relayProgress.
    relayWarming = relayOn();
    node.textContent = relayWarming
      ? t('{done}/{total} scrambles ready…', { done: 0, total: relayList().length })
      : t('generating scramble…');
    node.classList.remove('multiline', 'long');
    $('#case-label').hidden = true;
  }
  /* A live race round outranks everything, pasted lists included: the whole
     point is that the room is solving one scramble, and the moment this client
     showed a different one it would not be a race any more. */
  const raced = raceCtl()?.takeScramble();
  if (raced) {
    /* A hold is a message standing in for a scramble — the round has not
       published one yet, or you have already raced this one. It never joins
       the history: the arrows must not be able to step back onto a sentence,
       and there is nothing there to step back to. */
    if (raced.hold) { showScramble(raced, true); return; }
    app.scrambleHistory.push(raced);
    if (app.scrambleHistory.length > 40) app.scrambleHistory.shift();
    app.historyPos = app.scrambleHistory.length - 1;
    showScramble(raced);
    return;
  }

  /* An armed daily attempt outranks the generator for the same reason a race
     round does, but sits behind one: racing and attempting the daily
     challenge at once would mean two features fighting over which scramble
     is on screen, and a live room is the one already committed to by other
     people waiting on you. */
  const daily = dailyCtl()?.takeScramble();
  if (daily) {
    /* A hold is a message standing in for a scramble, exactly as in a race
       round: today's is not published yet, or you have already spent your one
       attempt at it. It never joins the history — the arrows must not be able
       to step back onto a sentence. */
    if (daily.hold) { showScramble(daily, true); return; }
    app.scrambleHistory.push(daily);
    if (app.scrambleHistory.length > 40) app.scrambleHistory.shift();
    app.historyPos = app.scrambleHistory.length - 1;
    showScramble(daily);
    return;
  }

  // A pasted list always wins: while one is loaded, the generator is not
  // consulted at all, so the order you pasted is the order you get.
  const own = takeCustom();
  if (own) {
    app.scrambleHistory.push(own);
    if (app.scrambleHistory.length > 40) app.scrambleHistory.shift();
    app.historyPos = app.scrambleHistory.length - 1;
    showScramble(own);
    return;
  }

  /* Learn mode picks the case, so the pre-generated queue -- which deals a
     random one out of the set -- is not what should be on screen. A case
     scramble is built from an alg table rather than a random-state solver, so
     making one on demand costs nothing and there is nothing to pre-warm. When
     the scheduler has nothing due it returns null and we fall straight back to
     the queue, which is how a finished sitting keeps drilling rather than
     stopping dead. */
  const wanted = learn.nextCaseId();
  if (wanted) {
    const one = await generate(app.settings.event, app.settings.mode, { allowedCases: [wanted] });
    // Overtaken: hand the case back rather than letting it fall out of the
    // sitting, or a due case would go unasked because of a stray keypress.
    if (token !== scrambleToken) { learn.returnCase(wanted); return; }
    app.scrambleHistory.push(one);
    if (app.scrambleHistory.length > 40) app.scrambleHistory.shift();
    app.historyPos = app.scrambleHistory.length - 1;
    showScramble(one);
    return;
  }

  /* Never wait forever. A generation that hangs or throws used to leave
     "generating scramble…" up until a reload; now it gets one restart, and
     then a button that says so. Generous limits — a cold big-cube or relay
     search is slow, not stuck. */
  const ev = eventOf(app.settings.event);
  const limit = ev.relay || ev.multi || /^[4-7]/.test(app.settings.event) ? 60000 : 15000;
  const take = () => Promise.race([
    queue.next(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('scramble timed out')), limit)),
  ]);
  let s;
  try { s = await take(); } catch (err) {
    if (token !== scrambleToken) return;
    console.warn('[scramble]', err.message, '— restarting the queue');
    queue.restart();
    try { s = await take(); } catch {
      if (token !== scrambleToken) return;
      const node = $('#scramble-text');
      node.classList.remove('multiline', 'long');
      node.replaceChildren(el('button', {
        type: 'button', class: 'scramble-retry',
        text: t('Couldn’t make a scramble. Tap to retry.'),
        // Not also a click on the box, which copies the scramble that isn't there.
        onclick: (e) => { e.stopPropagation(); nextScramble({ clear: true }); },
      }));
      return;
    }
  }
  if (token !== scrambleToken) return;   // a newer request overtook this one
  app.scrambleHistory.push(s);
  if (app.scrambleHistory.length > 40) app.scrambleHistory.shift();
  app.historyPos = app.scrambleHistory.length - 1;
  showScramble(s);
}

/**
 * Whether something other than the generator owns what is on screen.
 *
 * The Scramble of the Day window hides the prev/next/copy buttons, which was
 * mistaken for having removed the ability to step the scramble. It had not:
 * the keyboard still did it, and Left/Right/N walked straight off today's
 * official scramble onto a practice one from the history — inside the window
 * whose entire purpose is that only today's scramble is in it. Since
 * prevScramble draws from the history directly rather than through
 * takeScramble, nothing downstream ever got a say.
 *
 * Nobody loses an attempt to this — a solve is checked against today's
 * scramble before it is submitted, so the worst case was a solve that
 * silently counted for nothing. Which is arguably worse than losing it.
 */
/* Read off the body class rather than the controller. `sotd` on <body> IS
   the window — it is what every other rule about this mode keys on — and
   asking the DOM costs nothing and cannot disagree with what the viewer is
   actually looking at. Going through dailyCtl() would have made the guard
   depend on a lazily-loaded module being loaded, which is true in the app and
   is exactly the sort of thing that is quietly false somewhere else. */
/* A running FMC attempt owns its scramble for the same reason: it was frozen
   when the clock started, and the solution in the box is being judged against
   that one. Stepping the scramble under it would leave the two disagreeing. */
/** Why the scramble will not step. Two features hold it, for two reasons. */
const spokenForWhy = () => (competitionTiming() ? t('Competition Mode shows only the current attempt scramble') : fmcAttempting()
  ? t('Your attempt is on this scramble — submit or abandon it first')
  : t('Today’s scramble is the only one in here'));

const scrambleIsSpokenFor = () =>
  competitionTiming() || document.body.classList.contains('sotd') || !!dailyCtl()?.engaged || fmcAttempting();

function prevScramble() {
  if (scrambleIsSpokenFor()) { toast(spokenForWhy()); return; }
  if (app.historyPos <= 0) { toast('No earlier scramble'); return; }
  app.historyPos--;
  showScramble(app.scrambleHistory[app.historyPos]);
}

function forwardScramble() {
  if (scrambleIsSpokenFor()) { toast(spokenForWhy()); return; }
  if (app.historyPos >= app.scrambleHistory.length - 1) { nextScramble(); return; }
  app.historyPos++;
  showScramble(app.scrambleHistory[app.historyPos]);
}

/* ---------------- custom scramble list ---------------- */

/** Next unused scramble from the pasted list, or null when it is spent. */
function takeCustom() {
  /* A relay is several scrambles behind one attempt; a pasted list is a queue
     of single ones. There is no honest way to mix them, so while a relay is on
     the list is simply not consulted. */
  if (relayOn()) return null;
  const c = app.custom;
  if (!c.list.length || c.pos >= c.list.length) {
    if (c.current != null) { c.current = null; saveCustom(); }
    return null;
  }
  const i = c.pos++;
  c.current = i;
  saveCustom();
  updateCustomBar();
  if (c.pos >= c.list.length) {
    toast(t('Last of your {n} scrambles — generated after this one', { n: c.list.length }));
  }
  return { scramble: c.list[i], official: false, custom: true, customIndex: i + 1, customTotal: c.list.length };
}

function saveCustom() {
  // Persisted outside `settings`: a thousand pasted scrambles have no business
  // in an object that is rewritten on every slider drag.
  return KV.set('customScrambles', {
    list: app.custom.list, pos: app.custom.pos, current: app.custom.current ?? null,
  }).catch(() => {});
}

function updateCustomBar() {
  const bar = $('#custom-bar');
  if (!bar) return;
  const c = app.custom;
  // A spent list keeps its bar only while one of its own scrambles is still on
  // screen; once the generator takes over, saying "custom 4 / 4" over a
  // generated scramble is just a lie.
  const live = c.list.length > 0 && (c.pos < c.list.length || !!app.scramble?.custom);
  bar.hidden = !live;
  if (live) {
    $('#custom-pos').textContent = t('custom {i} / {n}', { i: Math.min(c.pos, c.list.length), n: c.list.length });
    bar.classList.toggle('spent', c.pos >= c.list.length);
  }
}
app.updateCustomBar = updateCustomBar;

/**
 * Load a pasted block. `append` keeps whatever is left of the current list,
 * which is what you want when you paste a second competition round in.
 * An array is taken as the scrambles themselves, unsplit — the statistics
 * drawer hands over recorded ones, and a megaminx scramble spans lines.
 */
app.setCustomScrambles = (text, { append = false } = {}) => {
  const list = Array.isArray(text) ? text.filter(Boolean) : parseScrambleList(text);
  const c = app.custom;
  if (append && c.list.length) {
    c.list = c.list.concat(list);
  } else {
    c.list = list;
    c.pos = 0;
    c.current = null;
  }
  saveCustom();
  updateCustomBar();
  if (!list.length) { toast('No scrambles found in that text', { kind: 'bad' }); return 0; }
  closeDrawer();
  // Show the first one straight away rather than making you press next.
  if (!append || c.current == null) nextScramble();
  toast(t(list.length === 1 ? '{n} scramble loaded' : '{n} scrambles loaded', { n: list.length }), { kind: 'good' });
  return list.length;
};

app.clearCustomScrambles = ({ quiet = false } = {}) => {
  app.custom = { list: [], pos: 0 };
  saveCustom();
  updateCustomBar();
  if (!quiet) { nextScramble(); toast('Back to generated scrambles'); }
};

app.restartCustomScrambles = () => {
  if (!app.custom.list.length) return;
  app.custom.pos = 0;
  saveCustom();
  nextScramble();
  toast('Back to the first of your scrambles');
};

/**
 * How the preview should be held.
 *
 * A trainer case is drawn the way every algorithm site draws it and the way
 * you are already holding the cube: white cross on the bottom, yellow last
 * layer on top. `z2` before the scramble is what puts it there — the preview
 * cannot be recoloured, only turned over (see CubeView.setOrientation).
 *
 * An official WCA scramble is left alone. It is defined white-on-top,
 * green-front, and the preview's job there is to match the cube you just
 * scrambled so you can check you got it right.
 */
function previewOrientation(mode, ev) {
  if (!app.settings.yellowTop) return '';
  if (mode.kind === 'wca' || mode.kind === 'wca-goal') return '';
  return /^([234567])x\1x\1$/.test(ev.puzzle) ? 'z2' : '';
}

function revealMoves(node, text) {
  const content = document.createDocumentFragment();
  const moves = [];
  for (const part of text.split(/(\s+)/)) {
    if (!part) continue;
    if (/^\s/.test(part)) {
      content.append(part);
      continue;
    }
    const move = document.createElement('span');
    move.textContent = part;
    content.append(move);
    moves.push(move);
  }
  node.replaceChildren(content);
  moves.forEach((move, index) => {
    move.animate([{ opacity: 0.15, filter: 'blur(6px)' }, { opacity: 1, filter: 'none' }],
      { duration: 420, delay: Math.min(index * 22, 440), easing: 'ease-out', fill: 'backwards' });
  });
}

function showScramble(s, silent = false) {
  app.scramble = s;
  smartCube?.sync();
  queueMicrotask(() => smartCube?.render());
  rememberCompetitionScramble(s);
  const ev = eventOf(app.settings.event);
  const node = $('#scramble-text');
  node.scrollTop = 0;

  /* A race hold puts prose where the notation goes, and prose must not be
     typeset as notation: no monospace line-fitting, no word spacing meant to
     hold moves apart, and nothing on screen that reads as something to turn. */
  node.classList.toggle('race-hold', !!s.hold);
  if (s.hold) {
    node.textContent = s.hold;
    node.classList.remove('warming', 'multiline', 'long', 'oneline', 'wrapped');
    node.style.fontSize = '';
    $('#case-label').hidden = true;
    updateCustomBar();
    node.title = s.daily ? s.hold : t('Nothing to solve yet — the room is still racing');
    /* The preview goes with it. A cube still showing the scramble you just
       solved is the same wrong instruction in a different shape — and it is
       still configured for the event, because a hold can be the first thing a
       tab ever draws when it joins a room mid-round.

       Orientation is deliberately left as it is rather than re-derived: a
       solved cube looks the same whichever way up it is held, and the next
       real scramble sets it anyway. */
    const holdMode = modeOf(app.settings.mode);
    const holdView = holdMode.view || app.settings.cubeView;
    cube.configure(ev.puzzle, holdView === 'LL3' ? '3D' : holdView);
    cube.set('');
    resetVcube();
    return;
  }

  /* A relay shows one puzzle in full detail at a time. The rail above carries
     the rest; `relayAll` swaps the box for the plain numbered list of every
     scramble, which is the print-and-copy view. */
  const parts = relayOn() ? s.parts : null;
  /* A different scramble object is a different attempt, so the times sitting
     on the chips belong to the run that is over. Stepping with `>` and each
     split both re-show the *same* object, which is what keeps the finished
     legs on screen for the rest of the run. */
  if (s !== relayShown) { relaySplits = []; relayPos = 0; relayShown = s; }
  if (parts?.length) relayPos = clamp(relayPos, 0, parts.length - 1);
  else relayPos = 0;
  const leg = parts?.length ? parts[relayPos] : null;
  relayWarming = false;
  renderRelayRail();

  // Which event's wrapping rules apply is the leg's, not the relay's.
  const textEv = leg ? leg.event : app.settings.event;
  const legEv = leg ? eventOf(leg.event) : ev;
  const showAll = !!(leg && relayAll);

  let text = showAll ? s.scramble : (leg ? leg.scramble : s.scramble);
  if (textEv === 'minx' && !showAll && !text.includes('\n')) {
    const toks = text.split(/\s+/);
    const lines = [];
    for (let i = 0; i < toks.length; i += 11) lines.push(toks.slice(i, i + 11).join(' '));
    text = lines.join('\n');
  }

  node.classList.toggle('relay-all', showAll);
  node.textContent = text;
  // The box stops holding room for a scramble the moment it is holding one.
  node.classList.remove('warming');
  node.classList.toggle('multiline', text.includes('\n'));
  node.classList.toggle('long', text.length > 90);
  fitScrambleToLine(node);

  const caseEl = $('#case-label');
  if (s.caseName) { caseEl.hidden = false; caseEl.textContent = s.caseName; }
  else caseEl.hidden = true;

  // Whatever is on screen is what learn mode is asking about -- including a
  // scramble you stepped back to with the arrows.
  learn.dealt(s.caseId || null);

  if (s.custom && s.customIndex) {
    const bar = $('#custom-bar');
    if (bar) {
      bar.hidden = false;
      $('#custom-pos').textContent = t('custom {i} / {n}', { i: s.customIndex, n: s.customTotal });
    }
  } else updateCustomBar();

  if (!silent && canAnimate() && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    node.animate([{ transform: 'translateY(-6px)' }, { transform: 'none' }],
      { duration: 340, easing: 'cubic-bezier(.22,1,.36,1)' });
    if (app.settings.motion === 'full') revealMoves(node, text);
  }

  const mode = modeOf(app.settings.mode);
  const view = mode.view || app.settings.cubeView;
  /* One preview, re-pointed. A relay must never mount a twisty-player per
     puzzle: each one takes a WebGL context, a tab only gets a handful, and a
     player that cannot get one paints a plain black square with no error.
     Switching leg swaps the puzzle on the player that is already there. */
  cube.configure(legEv.puzzle, view === 'LL3' ? '3D' : view);
  cube.setOrientation(previewOrientation(mode, legEv));
  cube.set(leg ? leg.scramble : (s.preview || s.scramble));
  resetVcube();

  if (s.official === false && !s.custom && mode.kind === 'wca') {
    node.title = t('Offline fallback scramble — not competition legal');
  } else node.title = t('click to copy');

  // A new scramble is a new breakdown. Still nothing is traced unless the
  // panel happens to be open — renderBld only reaches the engine when it is.
  renderBld();
}

/**
 * Refit whenever the box the scramble lives in changes size, or the font it is
 * measured in changes underneath us.
 *
 * A window `resize` listener is not enough. The box also changes width when the
 * sidebar slider moves, when a panel is hidden, when density changes — and none
 * of those resize the window. Worse, the first measurement happens in a
 * fallback font: when JetBrains Mono finishes loading the text reflows to a
 * different width while the element's own width never changes, so nothing
 * would have re-run the fit and the scramble stayed clipped.
 */
function watchScrambleWidth() {
  const node = $('#scramble-text');
  const box = $('#scramble-wrap');
  if (!node || !box) return;

  let frame = 0, fittedWidth = 0;
  const refit = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      fittedWidth = box.offsetWidth;
      fitScrambleToLine(node);
      bldFitOnce();
    });
  };
  if (typeof ResizeObserver === 'function') {
    // A height change from fitting the text doesn't need a second fit.
    new ResizeObserver(([entry]) => {
      const width = entry.borderBoxSize?.[0]?.inlineSize ?? box.offsetWidth;
      if (Math.round(width) !== fittedWidth) refit();
    }).observe(box, { box: 'border-box' });
  }
  // A multi-line scramble is fitted to the window's height, which the box's
  // width never hears about.
  addEventListener('resize', refit, { passive: true });
  /* `loadingdone`, not `document.fonts.ready`. Reading `.ready` when the fonts
     have already arrived makes Chrome update style and layout on the spot to
     see whether the answer is still true — a forced reflow, 74ms of the boot on
     a throttled phone, for an answer this only wants in order to re-measure.
     The event says the same thing and costs nothing, and it keeps saying it for
     a face that loads later (the timer font is a setting). */
  document.fonts?.addEventListener?.('loadingdone', refit);
}

function fitScrambleToLine(node) {
  if (!node) return;
  node.style.fontSize = '';
  node.classList.remove('compact');
  fitScrambleWidth(node);

  // Grid rows have a saved height. On phones the whole card, including the
  // controls and preview, is capped to leave room for the centered clock.
  const phone = isPhone();
  if ((!phone && !node.closest('.layout-content')) || !node.clientHeight) return;
  const wrap = node.parentElement;
  const fits = phone
    ? () => wrap.scrollHeight <= wrap.parentElement.clientHeight
    : () => node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth;
  if (fits()) return;
  if (!phone) {
    node.classList.add('compact');
    if (fits()) return;
  }

  // Wrapping changes the line count in steps. Find the largest readable
  // size that fits, leaving very long lists scrollable at the minimum.
  let high = parseFloat(getComputedStyle(node).fontSize);
  let low = Math.min(12, high);
  while (high - low > .25) {
    const mid = (low + high) / 2;
    node.style.fontSize = mid + 'px';
    if (fits()) low = mid;
    else high = mid;
  }
  node.style.fontSize = low + 'px';
}

/**
 * Keep a single-line scramble on a single line.
 *
 * A 3x3 scramble is 19-21 moves and was wrapping with one or two moves stranded
 * on a second line - the worst possible split. Rather than guessing a font size
 * per event, measure the overflow and scale the type down by exactly the ratio
 * needed.
 *
 * There is a floor: a 7x7 scramble squeezed onto one line would be unreadable,
 * so anything that would need to shrink past 55% is allowed to wrap instead.
 */
function fitScrambleWidth(node) {
  /* A phone sets the scramble at one size in a card and lets it wrap,
     balanced (css/phone.css); squeezing it onto one line there is unreadable.
     Only a very long one (a 7x7, a megaminx) is made smaller, to stay clear of
     the clock. */
  // Scrambles with real line breaks in them (megaminx, multi-blind) mean it.
  if (isPhone() || node.classList.contains('multiline')) {
    node.classList.remove('oneline', 'wrapped');
    fitScrambleHeight(node);
    return;
  }
  /* A hold is a sentence standing in for a scramble, and the whole of this
     function is about packing notation onto one line. Left to run on prose it
     shrinks a message to fit a width it was never meant to fill, so a screen
     whose only content is that message ends up whispering it. */
  if (node.classList.contains('race-hold')) {
    node.classList.remove('oneline', 'wrapped');
    return;
  }

  // `oneline` is nowrap, so scrollWidth is the true width of the whole
  // scramble set as a single line — the number the rest of this needs.
  node.classList.remove('wrapped');
  node.classList.add('oneline');
  const base = parseFloat(getComputedStyle(node).fontSize) || 16;
  const box = node.clientWidth;
  const need = node.scrollWidth;
  if (!box || need <= box) return;   // already fits

  /* How small the type may get before two lines is the better answer. Below
     about three quarters of the base size the notation stops being something
     you can take in at a glance, which is the entire job of the line. */
  const floor = base * 0.74;
  // 0.98 absorbs the sub-pixel rounding in scrollWidth.
  let size = base * (box / need) * 0.98;
  if (size >= floor) {
    node.style.fontSize = `${size.toFixed(2)}px`;
    // One correction pass: glyph widths are not perfectly linear in font size.
    if (node.scrollWidth > node.clientWidth) {
      size = Math.max(floor, size * (node.clientWidth / node.scrollWidth) * 0.99);
      node.style.fontSize = `${size.toFixed(2)}px`;
    }
    return;
  }

  /* Two lines, and deliberately two rather than however many the browser
     happens to produce: left to itself the text wrapped to three or four
     cramped rows that read as one block with cracks through it. Sized so the
     whole scramble fits across two lines with room to spare, then balanced
     (.scramble.wrapped) so the second line is a phrase and not two moves. */
  node.classList.remove('oneline');
  node.classList.add('wrapped');
  const twoLine = base * ((box * 2 * 0.88) / need);
  node.style.fontSize = `${Math.max(base * 0.58, Math.min(base, twoLine)).toFixed(2)}px`;
}

/**
 * Keep a multi-line scramble out of the timer's way.
 *
 * Seven megaminx lines at the reading size were taller than the gap between
 * the top bar and the timer, so they ran under the digits and shoved the side
 * panels down until the times list was a sliver. Shrink the type until the
 * block fits above the timer (pinned to the viewport's middle on desktop), and
 * never past a quarter of the screen however the timer is laid out.
 */
function fitScrambleHeight(node) {
  const top = node.getBoundingClientRect().top;
  let room = innerHeight * 0.26;
  const core = $('#timer-core');
  const digits = $('#time-main');
  if (core && digits && getComputedStyle(core).position === 'fixed') {
    room = Math.min(room, digits.getBoundingClientRect().top - top - 16);
  }
  room = Math.max(room, 120);
  const base = parseFloat(getComputedStyle(node).fontSize) || 16;
  for (let i = 0; i < 2 && node.offsetHeight > room; i++) {
    const size = parseFloat(node.style.fontSize) || base;
    node.style.fontSize = `${Math.max(10, size * (room / node.offsetHeight) * 0.98).toFixed(2)}px`;
  }
}

/* =========================================================
   Timer wiring
   ========================================================= */
/** States during which focus mode keeps everything but the timer off screen. */
const FOCUS_STATES = new Set(['holding', 'ready', 'inspecting', 'running']);

// A captured widget can be exactly as wide as "0.00". Use the current
// typeface and suffix instead of reserving space for at least five digits.
function measureWidgetClock() {
  if (!document.body.classList.contains('layout-custom')) return;
  const display = $('#timer-display');
  const digits = getComputedStyle($('#time-main'));
  const penalty = getComputedStyle($('#time-penalty'));
  const width = parseFloat(digits.width) + parseFloat(penalty.width) + parseFloat(penalty.marginLeft);
  if (width > 0) display.style.setProperty('--widget-clock-em', (width / parseFloat(digits.fontSize)).toFixed(4));
}

function wireTimer() {
  const display = $('#timer-display');
  const main = $('#time-main');
  const pen = $('#time-penalty');
  const ring = $('#inspect-ring');
  const ringRect = $('#inspect-ring-rect');
  const readout = $('#inspect-readout');
  const num = $('#inspect-num');
  const pace = $('#pace-ghost');
  const paceFill = $('#pace-fill');

  // Character count stays constant through most ticks. Resize only when the
  // displayed time gains a digit or a penalty adds to its width.
  const fitDigits = () => {
    let changed = false;
    for (const [key, value] of [
      ['--clock-chars', main.textContent.trim().length],
      ['--clock-penalty', pen.textContent ? 1 : 0],
    ]) {
      if (display.style.getPropertyValue(key) === String(value)) continue;
      display.style.setProperty(key, value);
      changed = true;
    }
    if (changed) measureWidgetClock();
  };
  document.fonts?.addEventListener?.('loadingdone', measureWidgetClock);
  const digitsObserver = new MutationObserver(fitDigits);
  for (const node of [main, pen]) digitsObserver.observe(node, { childList: true, characterData: true, subtree: true });
  fitDigits();

  /* Above the phone breakpoint the timer is pinned to the middle of the
     viewport, which knows nothing about how tall the bar and the scramble
     above it are. On an iPad the bar wraps, a big scramble wraps, and its
     bottom ran into the digits. Push the timer down just far enough instead
     (--timer-top, read by components.css) — and only between attempts: focus mode
     collapses the scramble row on the press, and the digits must not follow. */
  const core = $('#timer-core');
  const zone = $('#scramble-zone');
  const timerZone = $('#timer-zone');
  const appRoot = $('#app');
  const place = (style, name, value) => {
    const px = `${Math.round(value)}px`;
    if (style.getPropertyValue(name) !== px) style.setProperty(name, px);
  };
  const placeTimer = () => {
    if (document.body.classList.contains('layout-custom')) return;
    const css = getComputedStyle(core);
    if (css.getPropertyValue('--center-clock-in-flow') === '1') {
      const track = timerZone.getBoundingClientRect();
      // Aim for the viewport midpoint, then keep the clock and its controls
      // inside their row when the header or rails use more of the height.
      const line = display.offsetTop + display.offsetHeight / 2;
      const target = innerHeight / 2 - track.top - appRoot.scrollTop - line;
      const offset = Math.max(0, Math.min(target, track.height - core.offsetHeight));
      place(core.style, '--compact-clock-offset', offset);
      place(core.style, '--compact-clock-line', line);
      return;
    }
    if (css.position !== 'fixed') return;
    const track = timerZone.getBoundingClientRect();
    place(core.style, '--timer-left', track.left + track.width / 2);
    if (timer.state !== 'idle' && timer.state !== 'cooldown') return;
    const top = Math.max(innerHeight / 2, zone.getBoundingClientRect().bottom + core.offsetHeight / 2 + 12);
    place(core.style, '--timer-top', top);
  };
  // ResizeObserver places the clock before paint, including after a scramble
  // wraps or the panel heights change. A viewport-only change also needs a pass.
  const placeRO = new ResizeObserver(placeTimer);
  for (const n of [appRoot, $('#topbar'), zone, core, timerZone]) placeRO.observe(n);
  addEventListener('resize', () => {
    if (!ring.classList.contains('on')) return;
    sizeRing();
    ringRect.style.strokeDasharray = ringLen;
  }, { passive: true });

  timer.addEventListener('state', (e) => {
    const st = e.detail.state;
    if (st !== 'idle') solveMotion.cancel();
    if (FOCUS_STATES.has(st)) stopConfetti();
    // Freeze and reveal the result before replay, network and layout work.
    if (st === 'cooldown') {
      main.textContent = fmt(Math.round(timer.elapsed));
      main.style.opacity = '';
      display.classList.remove('hidden-digits');
      pace.hidden = true;
    }
    keepAwake();
    // Starting the next attempt answers a still-open misfire prompt: keep it.
    if (st !== 'idle' && st !== 'cooldown') pendingMisfire?.dismiss();
    /* The room learns that you are inspecting or solving, and never how far
       into it you are. A tick broadcast would be a live time by another name,
       which is the exact thing race mode exists not to leak. */
    raceCtl()?.onTimerState(st);
    dailyCtl()?.onTimerState(st);
    display.className = `state-${st === 'cooldown' ? 'idle' : st}`;

    // The countdown owns the screen from the moment inspection starts until the
    // solve does — including the hold that arms it, which is still inspection
    // time ticking away.
    const counting = timer.inspectionEnabled && !!timer.inspectStart;
    document.body.classList.toggle('inspecting', st === 'inspecting' || ((st === 'holding' || st === 'ready') && counting));

    // Focus mode clears the chrome the instant you press down and keeps it
    // clear through inspection and the solve, so nothing pops back into view
    // mid-attempt. Only a finished or cancelled attempt brings it back.
    // Nobody is looking at the background mid-solve: it stands still (last
    // frame kept) until the attempt is over. Before the focus switch, so the
    // colour comes back while the loop is running again rather than in a jump.
    bg.hold('solve', st === 'running');
    const focus = !!app.settings.focusMode && FOCUS_STATES.has(st);
    document.body.classList.toggle('focus', focus);
    bg.setFocus(focus);
    if (st === 'idle') placeTimer();

    // Arming feedback. During inspection the digits are hidden behind the
    // countdown, so the colour change on them was invisible and holding felt
    // like nothing was happening at all.
    document.body.classList.toggle('holding', st === 'holding');
    document.body.classList.toggle('armed', st === 'ready');
    document.body.classList.toggle('timing', st === 'running');
    if ((st === 'inspecting' || st === 'running') && (!isPhone() || virtualLive())) $('#app').scrollTop = 0;
    if (st === 'running' || st === 'idle') delete document.body.dataset.inspBand;
    updateHoldBar(st);
    metroExternal(st === 'running' && app.settings.metronome ? app.settings.metronomeBpm : 0);

    if (st === 'running') {
      phaseStart();
      bg.setSlow(0.08);
      ring.classList.remove('on');
      readout.hidden = true;
      // The !! is load-bearing. `hideDuringSolve` is undefined on every event
      // that does not set it, and classList.toggle() with an undefined second
      // argument ignores it and *flips* the class — so on 3x3 the digits went
      // dark on every other solve.
      display.classList.toggle('hidden-digits',
        !!(app.settings.runningDigits === 'hidden' || eventOf(app.settings.event).hideDuringSolve));
      pen.textContent = '';
      if (app.settings.paceGhost) startPace(pace, paceFill);
    } else if (st === 'idle') {
      // A track that changed mid-attempt has been waiting for exactly this.
      if (pendingTint) {
        const { colors } = pendingTint;
        pendingTint = null;
        setAlbumTint(colors, app.settings);
        bgFromTheme();
      }
      bg.setSlow(1);
      ring.classList.remove('on');
      readout.hidden = true;
      pace.hidden = true;
      display.classList.remove('hidden-digits');
      document.documentElement.style.removeProperty('--breathe');
    }
  });

  timer.addEventListener('inspectstart', () => {
    insp = { num: '', numColor: '', stroke: '', breathe: '', tint: '' };
    sizeRing();
    ring.classList.add('on');
    readout.hidden = false;
    main.style.opacity = '0';
    ringRect.style.strokeDasharray = ringLen;
    ringRect.style.strokeDashoffset = '0';
  });

  /* Fifteen seconds of animation frames, and almost everything this handler
     writes is the same value it wrote last frame: the countdown only changes
     once a second, and the two colours change twice in the whole inspection.
     Each redundant write still invalidates style on the element. Only the ring
     offset genuinely wants to move every frame. */
  let insp = { num: '', numColor: '', stroke: '', breathe: '', tint: '' };
  timer.addEventListener('inspecttick', (e) => {
    const { elapsed, remaining, penalty } = e.detail;

    const label = penalty === 'DNF' ? 'DNF' : penalty === '+2' ? '+2' : String(Math.ceil(remaining / 1000));
    if (label !== insp.num) { insp.num = label; num.textContent = label; }

    const numColor = penalty === 'none' ? 'var(--warn)' : 'var(--danger)';
    if (numColor !== insp.numColor) { insp.numColor = numColor; num.style.color = numColor; }

    // The one thing that really does move every frame.
    ringRect.style.strokeDashoffset = String(ringLen * Math.min(1, elapsed / INSPECT_MS));

    const stroke = elapsed >= 12000 ? 'var(--danger)' : elapsed >= 8000 ? 'var(--warn)' : 'var(--accent-2)';
    if (stroke !== insp.stroke) { insp.stroke = stroke; ringRect.style.stroke = stroke; }

    // Heartbeat quickens. Written on <html>, so every redundant write dirties
    // the whole inherited tree — and it is only legible to the nearest 10ms.
    const b = (Math.round((1500 - Math.min(1, elapsed / INSPECT_MS) * 1000) / 10) * 10) + 'ms';
    if (b !== insp.breathe) { insp.breathe = b; document.documentElement.style.setProperty('--breathe', b); }

    // Background warms up as time burns down. The shader tint steps through
    // three bands, so it is worth setting only when the band actually changes.
    const t = clamp(elapsed / INSPECT_MS, 0, 1);
    bg.setSlow(1 + t * 2.2);
    const band = t > 0.8 ? 'hot' : t > 0.53 ? 'warm' : 'cool';
    if (band !== insp.tint) {
      insp.tint = band;
      // The phone layout warms the screen itself as well as the shader.
      document.body.dataset.inspBand = band;
      const c = themeColors();
      bg.setColors(c.bg2,
        band === 'hot' ? c.danger : band === 'warm' ? c.warn : c.accent,
        band === 'hot' ? c.warn : c.accent2);
    }
  });

  timer.addEventListener('warn', (e) => {
    callout(e.detail.at, app.settings.callouts);
    const wc = themeColors();
    flash(e.detail.at === 12 ? wc.danger : wc.warn);
  });

  /* The digits only change every 10ms at two decimals, and every 100ms at one
     — but this fires once per frame, which on a 144Hz panel is a third of the
     writes landing on an identical string and dirtying the largest text node
     on screen for nothing. At 240Hz it is over half of them. Compare first. */
  let lastDigits = '';
  timer.addEventListener('tick', (e) => {
    if (inputMode() === 'stackmat') return;   // the mat writes its own digits
    // "Seconds" is whole seconds while running; the stop writes the full time.
    const txt = fmtLive(e.detail.elapsed, app.settings.runningDigits === 'seconds' ? 0 : app.settings.precision);
    if (txt !== lastDigits) { lastDigits = txt; main.textContent = txt; }
  });

  timer.addEventListener('cancel', () => {
    phaseReset();
    delete document.body.dataset.inspBand;
    main.style.opacity = '';
    main.textContent = app.solves.length ? fmt(eff(app.solves.at(-1))) : '0.00';
    resetBgColors();
  });

  timer.addEventListener('start', () => { main.style.opacity = ''; lastDigits = ''; });

  // On a blind event the first press mid-solve ends the memo instead of the
  // solve. The digits change colour, which is feedback you get without having
  // to read anything — the point of the split at speed.
  timer.addEventListener('split', (e) => phaseSplit(e.detail));

  timer.addEventListener('stop', (e) => onSolveFinished(e.detail));
}

/* =========================================================
   Webcam replay: the camera button, the Replay pill, the hint

   The feature lived three clicks deep in Settings, where most people would
   never find it. The top bar's camera button opens the same controls as a
   panel (turn it on, pick and aim the camera, watch the last solve), and
   shows what it is doing: lit while it is on, a red dot while an attempt is
   being filmed. After a filmed solve a Replay pill sits under the time until
   the next attempt starts. replay.js owns all of it; this is only the chrome.
   ========================================================= */
const openShortcuts = () => openPanel(t('Keyboard shortcuts'), 'buildShortcuts', { wide: true });
app.openCommands = () => openPaletteWithCommands();

/* `anchor`: the button it opens from. The top bar's, or the Scramble of the
   Day bar's (#sotd-camera), since the top bar is hidden in that window. */
async function openCameraPanel(anchor = $('#btn-camera')) {
  if (!timerIdle()) return;
  markOpened('camera');
  let m;
  try { m = await loadPanels(); }
  catch (err) { return lazyFailed(t('webcam replay'), err); }
  const last = shownSolve();
  const node = el('div', { class: 'cam-panel' },
    el('div', { class: 'cam-panel-head' },
      el('b', { text: t('Webcam replay') }),
      el('span', { text: t('Film your solves, watch them back with the clock, save them as videos.') })),
    m.webcamControls(app, {
      compact: true,
      onWatch: last && hasReplay(last.id) ? () => { closePopover(); openReplay(last); } : null,
    }));
  // A tick later: on a phone the button was just tapped inside the folded
  // menu, and the menu closes on that same click.
  setTimeout(() => popover(anchor, [{ node }], { minWidth: 360 }), 0);
}

/* Both camera buttons, the top bar's and the SOTD bar's: lit while replay is
   on, a red dot while filming. The SOTD one is also shut while an attempt is
   under way (inspection or the solve), the one time a panel over the timer
   would be in the way. */
function syncCameraButton() {
  const st = replayStatus();
  for (const b of [$('#btn-camera'), $('#sotd-camera')]) {
    if (!b) continue;
    b.classList.toggle('on', st.enabled);
    b.classList.toggle('rec', st.recording);
    b.setAttribute('aria-pressed', String(st.enabled));
    b.title = st.recording ? t('Webcam replay — filming') : st.enabled ? t('Webcam replay — on') : t('Webcam replay');
  }
  const sb = $('#sotd-camera');
  if (sb) {
    sb.disabled = !timerIdle();
    const label = sb.querySelector('.sotd-cam-label');
    if (label) label.textContent = st.recording ? t('Filming') : st.enabled ? t('Camera on') : t('Camera');
  }
}

/** The pill under the time: the solve on the digits was filmed, and nothing is under way. */
function syncReplayPill() {
  const pill = $('#last-replay');
  if (!pill) return;
  const last = shownSolve();
  const idle = !timer || timer.state === 'idle' || timer.state === 'cooldown';
  pill.hidden = !(last && idle && hasReplay(last.id));
}

/* =========================================================
   Announcements (announce.js, announcer.js, ADMIN.md §7)

   What used to be two hand-written cards (the webcam one under the top
   bar's camera and its twin in the SOTD window) and the feedback form's
   popup are announcements now: built in, so they work with no database,
   and pushable again from the admin page with anything else. This is only
   what the manager needs from the app: what each panel is, where its button
   is, and whether anything is going on.
   ========================================================= */

/** Nothing under way: no solve, inspection or hold. */
const timerIdle = () => !timer || timer.state === 'idle' || timer.state === 'cooldown';

const inSotdWindow = () => document.body.classList.contains('sotd');
const cameraButton = () => (inSotdWindow() ? $('#sotd-camera') : $('#btn-camera'));

/** The panels an announcement's button may open (announce.js ANN_PANELS). */
const ANN_OPEN = {
  // On a phone the camera button is on the Timer tab; its panel opens from there.
  camera: () => {
    if (phoneShell?.on() && phoneShell.tab() !== 'timer') phoneShell.setTab('timer');
    openCameraPanel(cameraButton());
  },
  sotd: openSotd,
  race: () => openPanel('Race', 'buildRace', undefined, app),
  stats: () => openPanel('Statistics', 'buildStats', { wide: true }, app),
  appearance: () => openPanel('Appearance', 'buildAppearance', undefined, app),
  settings: () => openPanel('Settings', 'buildSettings', undefined, app),
  spotify: () => openPanel('Spotify', 'buildSpotify', undefined, app),
  gear: () => openPanel('Your cubes', 'buildGear', { wide: true }, app),
  about: () => openPanel('About', 'buildAbout', undefined, app),
  wrapped: () => {
    const btn = $('#btn-wrapped-top');
    app.openWrapped(btn?.getClientRects().length ? btn : undefined);
  },
};
/** Each one's button, for a card to point at. */
const ANN_BUTTON = {
  camera: cameraButton, sotd: () => $('#btn-daily'), race: () => $('#btn-race'), stats: () => $('#btn-stats'),
  appearance: () => $('#btn-theme'), settings: () => $('#btn-settings'), spotify: () => $('#btn-spotify'),
  gear: () => $('#btn-gear'), about: () => $('#btn-about'),
  wrapped: () => $('#btn-wrapped-top'),
};
/** On a phone (phoneshell.js), the dock tab a top-bar button lives under, for a card to point at.
    The camera and the Daily chip stay in the bar, but only the Timer tab shows the bar. */
const ANN_PHONE_TAB = { race: 'train', camera: 'timer', sotd: 'timer', wrapped: 'timer' };
/** Whether a button can be seen, not just laid out: another phone tab's screen covers the top bar. */
function onScreen(btn) {
  const r = btn.getBoundingClientRect();
  if (!r.width) return false;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && (btn.contains(hit) || !!hit.closest('.an-card'));
}
/** openPanel's builder → the panel id it is, for the notOpened audience. */
const PANEL_OF = {
  buildStats: 'stats', buildGear: 'gear', buildAppearance: 'appearance', buildSettings: 'settings',
  buildSpotify: 'spotify', buildRace: 'race', buildAbout: 'about',
};

function wireAnnouncements() {
  // Until the solves are counted nobody has any, and a card for later would take Wrapped's turn.
  let solves = 0, counted = false;
  Solves.count().then((n) => { solves = n; }).catch(() => {}).finally(() => { counted = true; });
  timer.addEventListener('stop', () => { solves++; });
  let signedIn = () => false;
  import('./sync-auth.js').then((m) => { signedIn = m.hasPersistedSession; }).catch(() => {});
  startAnnouncements({
    idle: timerIdle,
    // Panels, dialogs, the SOTD intro, and the support card: one thing at a time.
    blocked: () => !counted || modalOpen() || !!document.querySelector('dialog[open], .coffee-nudge'),
    inSotd: inSotdWindow,
    open: (id) => ANN_OPEN[id]?.(),
    anchor: (id) => {
      // The camera card means nothing where this browser cannot record.
      if (id === 'camera' && (!replaySupported() || replayOff())) return null;
      const btn = ANN_BUTTON[id]?.();
      if (btn && onScreen(btn) && !btn.disabled) return btn;
      // Where the top bar's button is folded away (not from the SOTD window): on a phone, the
      // dock's tab that holds it (race: Train), otherwise the ☰ menu.
      if (inSotdWindow() || !btn?.closest('.topbar-right')) return null;
      const alt = (ANN_PHONE_TAB[id] && $(`.ph-tab[data-tab="${ANN_PHONE_TAB[id]}"]`)) || $('#btn-menu');
      return alt && alt.getBoundingClientRect().width ? alt : null;
    },
    available: (id) => {
      // Nothing to recap without a solve, just watched, or its week in the bar is over: no popup.
      if (id === 'wrapped') return solves > 0 && !wrappedSeen && wrappedFeatured();
      return id !== 'camera' || (replaySupported() && !replayOff());
    },
    signedIn: () => signedIn(),
    webcamOn: () => !!app.settings.webcamReplay,
    solves: () => solves,
    kvGet: (k) => KV.get(k, false),
    onTimerState: (fn) => timer.addEventListener('state', ({ detail: { state } }) => fn(state === 'idle' || state === 'cooldown')),
  });
}

function wireReplayUI() {
  const btn = $('#btn-camera');
  if (btn && !replaySupported()) btn.title = t('Webcam replay (this browser cannot record video)');
  btn?.addEventListener('click', () => openCameraPanel());
  const sotdBtn = $('#sotd-camera');
  sotdBtn?.addEventListener('click', () => openCameraPanel(sotdBtn));
  $('#last-replay')?.addEventListener('click', () => {
    const last = shownSolve();
    if (last && hasReplay(last.id)) openReplay(last);
  });
  syncCameraButton();
  onReplayChange((e) => {
    if (e.type === 'state') {
      // Turning the camera on answers the webcam announcement (its audience is webcamOff).
      if (replayStatus().enabled) reconsider();
      return syncCameraButton();
    }
    syncReplayPill();
    if (e.type === 'saved' || e.type === 'removed') syncHistoryReplays();
  });
  timer.addEventListener('state', () => {
    syncReplayPill();
    syncCameraButton();
  });
}

/* =========================================================
   Support nudge

   A card in the corner that points at the support section of About (Ko-fi,
   and UPI for India). The first ask follows the second saved solve,
   including on a brand-new visitor's first visit. Reminders default to every
   ten returning page loads, at least fourteen days apart.
   Only after a saved solve, so it never lands on a held
   spacebar; never while the replay announcement is still unanswered; out of
   the way while an attempt runs, back after it once more at most.
   Visits still accumulate during the quiet period; a due reminder waits until it ends.
   ========================================================= */
/* Its numbers are config/support (ADMIN.md): the share of page loads that
   ask (1 % means every 100 visits), the quiet days after an answer, the times on one load, and whether it
   shows at all. The defaults are 10 %, 14 days, 1 appearance. */
const COFFEE_KEY = 'coffeeNudgeAt';
const COFFEE_ASKED_KEY = 'coffeeAsked';    // the once-for-everyone ask has been shown
const COFFEE_VISITS_KEY = 'coffeeVisitsSinceAsk';
// Calendar dates in India: Nov 17 and 18 only. No later deployment is needed.
const COFFEE_CAMPAIGN_START = Date.parse('2026-11-17T00:00:00+05:30');
const COFFEE_CAMPAIGN_END = Date.parse('2026-11-19T00:00:00+05:30');
const COFFEE_CAMPAIGN_KEY = 'coffeeCampaign20261117Seen';
const supportSolves = new EventTarget();

function wireSupportNudge(returningVisitor = false) {
  let firstAsk = false;
  let eligible = false;
  let answeredAt = 0;
  let completedSolves = 0;
  let card = null;
  let shown = 0;
  let done = false;
  let campaignSeen = false;
  let campaignCard = false;
  const campaignActive = () => Date.now() >= COFFEE_CAMPAIGN_START && Date.now() < COFFEE_CAMPAIGN_END;
  const hide = () => { card?.remove(); card = null; campaignCard = false; };
  const answer = () => {
    const wasCampaign = campaignCard;
    hide();
    // This one-off campaign must not reset the usual reminder schedule.
    if (!wasCampaign) { done = true; KV.set(COFFEE_KEY, Date.now()).catch(() => {}); }
  };
  const show = (campaign = false) => {
    if (card || !getConfig('support', 'enabled')) return;
    if (campaign) {
      if (!campaignActive() || !returningVisitor || campaignSeen) return;
    } else {
      // First-time visitors receive no donation prompt during the campaign.
      if (campaignActive() || !eligible || completedSolves < 2 || done || shown >= getConfig('support', 'shows')) return;
      if (!shown && !firstAsk && Date.now() - answeredAt < getConfig('support', 'quietDays') * 86_400_000) return;
    }
    if (!timerIdle() || modalOpen() || document.hidden || announcementShowing()) return;
    // Reset only when the card actually appears, never when it is blocked.
    if (campaign) {
      campaignSeen = true;
      campaignCard = true;
      KV.set(COFFEE_CAMPAIGN_KEY, true).catch(() => {});
    } else if (!shown) {
      KV.set(COFFEE_VISITS_KEY, 0).catch(() => {});
      // Ignoring the card also gets a quiet period.
      KV.set(COFFEE_KEY, Date.now()).catch(() => {});
    }
    if (!campaign) {
      shown++;
      if (firstAsk) { firstAsk = false; KV.set(COFFEE_ASKED_KEY, true).catch(() => {}); }
    }
    card = el('div', { class: 'cam-hint coffee-nudge', role: 'status', 'aria-live': 'polite' },
      el('button', { class: 'cam-hint-x', 'aria-label': t('Not now'), title: t('Not now'), html: '&times;', onclick: answer }),
      el('b', { text: t('Enjoying Tagda Timer?') }),
      el('span', { text: t('It is free, and made by one cuber. If it helps your practice, a coffee helps pay for the hosting and sync that keep it running.') }),
      el('div', { class: 'cam-hint-row' },
        el('button', { class: 'btn primary', text: t('☕ Buy me a coffee'), onclick: () => { answer(); openPanel('About', 'buildAbout', undefined, app); } }),
        el('button', { class: 'ghost-btn sm', text: t('Not now'), onclick: answer })));
    const root = $('#app');
    root.append(card);
    // Reveal the inline prompt without scrolling the clock out of reach.
    if (isPhone() && document.body.dataset.tab === 'timer' && !root.scrollTop) {
      const clockTop = $('#timer-display').getBoundingClientRect().top;
      const toastBottom = $('#toasts').getBoundingClientRect().bottom;
      root.scrollTop = Math.max(0, clockTop - Math.max(root.getBoundingClientRect().top, toastBottom) - 12);
    }
  };
  // Counted now, during boot, before this load's own first solve can land.
  Promise.all([KV.get(COFFEE_KEY, 0), KV.get(COFFEE_ASKED_KEY, false), Solves.count(), KV.get(COFFEE_VISITS_KEY, 0), KV.get(COFFEE_CAMPAIGN_KEY, false)]).then(([at, asked, solves, savedVisits, seen]) => {
    completedSolves = solves;
    answeredAt = at;
    firstAsk = !asked && !at;
    const visits = Math.min(Number.MAX_SAFE_INTEGER, (Number.isSafeInteger(savedVisits) && savedVisits > 0 ? savedVisits : 0) + 1);
    if (!firstAsk) KV.set(COFFEE_VISITS_KEY, visits).catch(() => {});
    const frequency = getConfig('support', 'oddsPct');
    eligible = firstAsk || (frequency > 0 && visits >= Math.ceil(100 / frequency));
    campaignSeen = !!seen;
    if (campaignActive()) {
      // Also remove a still-open campaign card at expiry in a long-lived tab.
      setTimeout(() => { if (campaignCard) hide(); }, COFFEE_CAMPAIGN_END - Date.now());
      const tryCampaign = () => {
        if (!campaignActive() || !returningVisitor || campaignSeen) return;
        show(true);
        // Another announcement, a panel or a running solve can delay the card.
        if (!campaignSeen) setTimeout(tryCampaign, 2000);
      };
      setTimeout(tryCampaign, 2000);
    }
    supportSolves.addEventListener('solve', () => {
      completedSolves++;
      setTimeout(show, 2000);
    });
    timer.addEventListener('state', ({ detail: { state } }) => {
      if (state !== 'idle' && state !== 'cooldown') hide();
    });
  }).catch(() => {});
}

/**
 * Fills over the configured hold time, then latches green on "ready". This is
 * the only thing on screen during inspection that says the timer heard you.
 */
function updateHoldBar(state) {
  const bar = $('#hold-bar');
  const fill = $('#hold-fill');
  if (!bar || !fill) return;
  const holdMs = Math.max(0, app.settings.holdTime);

  // With no arming delay the bar has nothing to report — it would snap to a
  // full green line the moment your finger lands and sit there until you let
  // go, which is the out-of-place green line under the digits. The digits
  // themselves already go green on 'ready', which is the feedback that matters.
  if (holdMs <= 0) {
    bar.hidden = true;
    bar.classList.remove('ready');
    return;
  }

  if (state === 'holding') {
    bar.hidden = false;
    bar.classList.remove('ready');
    fill.style.transition = 'none';
    fill.style.width = '0%';
    void fill.offsetWidth;                    // commit the reset before animating
    fill.style.transition = `width ${holdMs}ms linear`;
    fill.style.width = '100%';
  } else if (state === 'ready') {
    bar.hidden = false;
    bar.classList.add('ready');
    fill.style.transition = 'none';
    fill.style.width = '100%';
  } else {
    bar.hidden = true;
    bar.classList.remove('ready');
    fill.style.transition = 'none';
    fill.style.width = '0%';
  }
}

let ringLen = 0;
function sizeRing() {
  const r = $('#inspect-ring-rect');
  if (!r) return;
  r.setAttribute('width', Math.max(0, innerWidth - 6));
  r.setAttribute('height', Math.max(0, innerHeight - 6));
  ringLen = r.getTotalLength ? r.getTotalLength() : (innerWidth + innerHeight) * 2;
}

function resetBgColors() {
  const c = themeColors();
  bg.setColors(c.bg2, c.accent, c.accent2);
  bg.setSlow(1);
}

/* ---------------- pace ghost ---------------- */
function startPace(pace, fill) {
  const ref = app.settings.paceRef === 'ao5'
    ? currentAvg(statsSolves(), 5)
    : bestSingle(statsSolves());
  if (!ref || ref === DNF) { pace.hidden = true; return; }
  pace.hidden = false;
  pace.classList.remove('behind');
  fill.style.width = '0%';
  const t0 = performance.now();
  // Second per-frame loop running alongside the digits during a solve. The bar
  // is a few hundred pixels wide, so tenths of a percent are sub-pixel — round
  // and skip the write when it would not move, rather than laying the bar out
  // again on every frame of every solve.
  let lastW = '', lastBehind = null;
  const step = () => {
    if (timer.state !== 'running') return;
    const p = (performance.now() - t0) / ref;
    const w = Math.min(100, p * 100).toFixed(1) + '%';
    if (w !== lastW) { lastW = w; fill.style.width = w; }
    const behind = p >= 1;
    if (behind !== lastBehind) { lastBehind = behind; pace.classList.toggle('behind', behind); }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* =========================================================
   Blindfolded workflow

   Two rules shape all of this (BLIND_WORKFLOW.md 0):

   1. The breakdown is collapsed until asked for, and the trace is not even
      computed until then. A solver mid-training sees the scramble and
      nothing else, exactly as they did before this existed.
   2. Buffers, orientation and letters are settings, never constants.
      Everything here reads app.settings.bld.
   ========================================================= */
const bldEvent = () => BLD_EVENTS.has(app.settings.event);
const bldTraceable = () => TRACEABLE_EVENTS.has(app.settings.event);
/** Is the memo/exec split armed for the event we are on? */
const bldSplitOn = () => bldEvent() && !!app.settings.bld?.memoExecSplit;

/* Is the generic N-phase split armed? Blind events keep the memo/exec split,
   and a relay already owns every press in the run — one per puzzle — so a
   multiphase setting left on from 3x3 must not add more on top of them. */
const multiphaseOn = () => !bldEvent() && !relayOn() && Number(app.settings.multiphase) >= 2;
const phaseCount = () => Math.max(2, Math.min(6, Math.round(Number(app.settings.multiphase) || 0)));

/* Expanded or not. Deliberately a module variable and not a setting: rule 1
   says the panel starts collapsed every time the app opens, and a persisted
   toggle is exactly the escape hatch that would quietly undo it. The
   showBreakdownByDefault setting seeds it on an event switch instead. */
let bldOpen = false;
/* Bumped whenever a buffer, orientation or letter changes, so a trace cached
   on a scramble is thrown away rather than shown against the wrong scheme. */
let bldEpoch = 0;

function wireBld() {
  $('#btn-bld-toggle')?.addEventListener('click', () => { bldOpen = !bldOpen; renderBld(); });
  /* Everything bldFit() measures — how tall the panel came out, how tall the
     window is — can change without a resize event: a webfont arriving, a
     scramble rewrapping, the app box settling on first paint. Watch the two
     boxes directly rather than hoping a resize lands at the right moment. */
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(debounce(() => bldFit(), 60));
    // The panel is positioned out of the flow, so its own growth no longer
    // shows up as the zone changing size — watch the panel itself as well.
    for (const id of ['app', 'bld-zone', 'bld-panel']) {
      const node = document.getElementById(id);
      if (node) ro.observe(node);
    }
  }
  $('#btn-bld-settings')?.addEventListener('click', () =>
    openPanel('Blindsolving', 'buildBlindsolving', {}, app));
  /* Two ways past the setup card, and both of them end the asking: opening
     the drawer is itself an answer, since whatever is in there when it closes
     is what the solver has chosen. */
  $('#btn-bld-setup')?.addEventListener('click', () => {
    bldConfigured();
    openPanel('Blindsolving', 'buildBlindsolving', {}, app);
  });
  $('#btn-bld-setup-ok')?.addEventListener('click', () => bldConfigured());
}

/** The solver has answered the setup card — never ask again, trace from now on. */
function bldConfigured() {
  app.setSetting('bld', { ...app.settings.bld, configured: true });
  app.bldChanged?.();
}

/** The trace for a scramble, computed on first reveal and then kept on it. */
function bldOf(sc) {
  if (!sc || !bldTraceable()) return null;
  if (sc._bld && sc._bldEpoch === bldEpoch) return sc._bld;
  sc._bldEpoch = bldEpoch;
  try { sc._bld = trace(sc.scramble, app.settings.bld); }
  catch (err) { console.warn('[bld] could not trace this scramble', err); sc._bld = null; }
  return sc._bld;
}

/** A buffer or letter changed under us — drop cached traces and redraw. */
app.bldChanged = () => { bldEpoch++; syncBldTimer(); renderBld(); };

function syncBldTimer() {
  if (!timer) return;
  /* Optional per-puzzle presses use the same primitive as memo/exec and
     multiphase. With them off, the first press ends the whole relay. */
  timer.cfg.phaseSplits = bldSplitOn() ? 1
    : relayOn() ? (app.settings.relaySplitEach ? Math.max(0, relayList().length - 1) : 0)
    : multiphaseOn() ? phaseCount() - 1
    : 0;
}

/** Hides the whole multiphase zone on a blind event or with the setting off. */
function syncPhaseZoneVisibility() {
  const zone = $('#phase-zone');
  if (!zone) return;
  zone.hidden = !multiphaseOn();
  if (zone.hidden) $('#phase-panel').replaceChildren();
}

function wirePhaseZone() {
  const panel = $('#phase-panel');
  const toggle = $('#btn-phase-toggle');
  if (!panel || !toggle) return;
  const applyCollapsed = (collapsed) => {
    panel.hidden = collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.textContent = collapsed ? t('Show breakdown') : t('Hide breakdown');
  };
  applyCollapsed(app.settings.phasesCollapsed !== false);
  toggle.addEventListener('click', () => {
    const collapsed = !panel.hidden;
    applyCollapsed(collapsed);
    app.setSetting('phasesCollapsed', collapsed);
  });
}

/* The cube preview parks in a corner the open panel can reach into, and only
   measureLayout() knows how to move it, so a breakdown that appears or goes
   away is a layout change like any other. */
function renderBld() { renderBldInner(); bldFit(); app.refreshLayout?.(); }

function renderBldInner() {
  const zone = $('#bld-zone');
  if (!zone) return;
  zone.hidden = !bldEvent();
  if (zone.hidden) return;

  const btn = $('#btn-bld-toggle');
  const panel = $('#bld-panel');
  btn.textContent = bldOpen ? t('Hide breakdown') : t('Show breakdown');
  btn.setAttribute('aria-expanded', String(bldOpen));
  panel.hidden = !bldOpen;
  if (!bldOpen) return;

  const rows = [$('#bld-edges').closest('.bld-row'), $('#bld-corners').closest('.bld-row')];
  const note = $('#bld-note');
  const setup = $('#bld-setup');
  const show = (on) => rows.forEach(r => { if (r) r.hidden = !on; });

  if (!bldTraceable()) {
    show(false);
    setup.hidden = true;
    $('#bld-parity').hidden = true;
    note.hidden = false;
    // Two different reasons, and saying the wrong one is worse than saying
    // nothing: multi-blind is 3x3 cubes but several scrambles at once, while
    // the big blind events have pieces this app does not model at all.
    note.textContent = app.settings.event === '333mbf'
      ? t('Multi-blind hands you several scrambles at once, and a breakdown of one of them is not the memo you are building. Trace an attempt on 3BLD instead.')
      : eventOf(app.settings.event).name + t(' is not traced: only the 3x3 is modelled, and inventing wing and centre cycles would be worse than saying so.');
    return;
  }

  /* Rule 2 taken to its end: if the buffers and the hold are settings, then
     the defaults are a guess, and a guessed letter is indistinguishable from
     a real one on screen. Ask once, then never again. */
  if (!app.settings.bld?.configured) {
    show(false);
    setup.hidden = false;
    $('#bld-parity').hidden = true;
    note.hidden = true;
    const b = app.settings.bld || {};
    const letters = { ...DEFAULT_SPEFFZ_MAP, ...(b.letters || {}) };
    const name = (st) => `${letters[st] || '?'} (${st})`;
    const colour = (f) => `${t(FACE_COLOURS[f] || '?')} (${f})`;
    $('#bld-setup-now').textContent =
      `${name(b.edgeBuffer || 'UF')} / ${name(b.cornerBuffer || 'UFR')}, `
      + t('{up} on top with {front} in front, ', { up: colour(b.orientation?.up || 'U'), front: colour(b.orientation?.front || 'F') })
      + `${b.scheme === 'custom' ? t('your own letters') : 'Speffz'}`;
    return;
  }
  setup.hidden = true;

  const tr = bldOf(app.scramble);
  show(true);
  if (!tr) {
    $('#bld-edges').textContent = '';
    $('#bld-corners').textContent = '';
    $('#bld-parity').hidden = true;
    note.hidden = false;
    note.textContent = t('This scramble could not be read as 3x3 notation.');
    return;
  }

  bldChips($('#bld-edges'), tr.edges);
  bldChips($('#bld-corners'), tr.corners);
  $('#bld-parity').hidden = !tr.parity;
  const odd = (tr.edges.targets.length % 2) || (tr.corners.targets.length % 2);
  note.hidden = !odd;
  if (odd) {
    note.textContent = t('The odd target needs your own parity algorithm. Which one that is depends on your buffer and scheme, so the timer flags it rather than guessing.');
  }
}

/**
 * Keep the open breakdown off the digits.
 *
 * Above the mobile breakpoint the timer is pinned to the middle of the
 * viewport (base.css), so a breakdown opened under a two-line blind scramble
 * lands straight on top of it. Move the timer down by exactly the overlap and
 * not a pixel more — the same "only when it actually collides" rule the cube
 * preview already follows in tiles.js.
 *
 * The nudge is capped at the room actually left below the timer, so a short
 * window pushes the averages and the hint off the bottom of the screen rather
 * than moving them there. On the rare viewport with no room at all the two do
 * overlap, and the panel is stacked above the digits so it stays readable.
 */
let bldFitFrame = 0, bldFitTimer = 0;
function bldFit() {
  bldFitOnce();
  // Same settle pass measureLayout() uses: the scramble is still being fitted
  // and the webfont may still be loading when the first measurement lands.
  cancelAnimationFrame(bldFitFrame);
  clearTimeout(bldFitTimer);
  bldFitFrame = requestAnimationFrame(bldFitOnce);
  bldFitTimer = setTimeout(bldFitOnce, 360);
}

function bldFitOnce() {
  const core = $('#timer-core'), digits = $('#timer-display');
  if (!core || !digits) return;
  const set = (px) => document.documentElement.style.setProperty('--bld-shift', px + 'px');
  const zone = $('#bld-zone'), panel = $('#bld-panel');
  set(0);
  if (!zone || zone.hidden || !panel || panel.hidden) return;
  // Measured after clearing the old value, or each pass would be measuring
  // the nudge the last one applied and the timer would walk down the screen.
  const vh = innerHeight || document.documentElement.clientHeight;
  if (!vh) return;                    // measured before the window has a size
  const coreBox = core.getBoundingClientRect(), digitsBox = digits.getBoundingClientRect();
  // The panel, not the zone: the panel hangs out of the flow under the bar, so
  // the zone's own box stops at the button and says nothing about the overlap.
  const over = panel.getBoundingClientRect().bottom + 18 - digitsBox.top;

  /* How far down there is to go. Below the desktop breakpoint the rails stack
     under the timer rather than sitting beside it — and already overlap it
     there by design — so pushing the digits down trades one collision for a
     worse one. A panel is in the way only if it shares the timer's column and
     starts below the digits: the same "does it actually clash" test
     placePreview() uses in tiles.js, and the reason a full-height rail
     alongside the digits does not count. With nothing in the way the window
     edge is the only limit.

     Where that leaves no room at all the shift comes out 0 and the panel
     simply sits over the digits, which is why it is stacked above them. */
  const floor = ['sidebar', 'sidebar-right', 'dock-bottom']
    .map(id => document.getElementById(id))
    .filter(n => n && !n.hidden && getComputedStyle(n).display !== 'none')
    .map(n => n.getBoundingClientRect())
    .filter(q => q.width > 2 && q.height > 2
      && q.top >= digitsBox.top                      // below, not merely alongside
      && q.left < digitsBox.right && q.right > digitsBox.left)   // and in the way
    .reduce((a, q) => Math.min(a, q.top), vh);

  set(Math.round(Math.max(0, Math.min(over, floor - 12 - coreBox.bottom))));
}

/**
 * One chip per memorised pair, one <b> per target.
 *
 * Pairs run across the whole list rather than restarting at each cycle,
 * because that is how the memo is actually said out loud; a break shows as a
 * divider on the letter that opens the new cycle instead of as a new row.
 */
function bldChips(host, group) {
  host.textContent = '';
  if (!group.targets.length) {
    host.append(el('span', { class: 'bld-none', text: t('nothing to shoot') }));
    return;
  }
  const breaks = new Set(group.breaks);
  for (let i = 0; i < group.targets.length; i += 2) {
    const pair = group.targets.slice(i, i + 2);
    const chip = el('button', { class: 'bld-chip' + (pair.length < 2 ? ' odd' : ''), type: 'button' });
    pair.forEach((tg, k) => {
      const cls = ['bld-l'];
      if (tg.inPlace) cls.push('inplace');
      if (breaks.has(i + k)) cls.push('brk');
      chip.append(el('b', {
        class: cls.join(' '),
        text: tg.letter,
        title: [
          t('target ') + (i + k + 1),
          breaks.has(i + k) ? t('starts a new cycle - a break, which costs an extra target') : null,
          tg.inPlace ? t('second shot at the same piece: a flip or twist put right in place') : null,
        ].filter(Boolean).join(t('  -  ')),
      }));
    });
    const key = pair.map(t => t.letter).join('');
    chip.addEventListener('click', () => bldPairPopover(chip, key));
    host.append(chip);
  }
}

/** Letter-pair recall, without leaving the timer. */
async function bldPairPopover(anchor, pair) {
  const single = pair.length !== 2;
  let rec = null;
  if (!single) { try { rec = await LetterPairs.get(pair); } catch { /* not worth failing over */ } }

  const items = [{ title: single ? pair + t(' - odd target') : pair }];
  if (rec?.word) items.push({ label: rec.word });
  if (rec?.imageUrl) items.push({ node: el('img', { class: 'pop-img', src: rec.imageUrl, alt: rec.word || pair }) });
  if (rec?.alg) items.push({ label: rec.alg, badge: 'alg' });
  if (rec?.notes) items.push({ label: rec.notes });

  if (single) {
    items.push({ label: t('Pairs with the next leftover, or needs parity') });
  } else if (!rec || (!rec.word && !rec.alg && !rec.notes && !rec.imageUrl)) {
    items.push({ label: t('No memo saved for this pair yet') });
  }
  if (!single) {
    items.push({ sep: true });
    items.push({
      label: rec ? t('Edit this pair') : t('Add a memo'),
      onSelect: () => openPanel('Letter pairs', 'buildLetterPairs', { wide: true }, app, pair),
    });
  }
  popover(anchor, items);
}

/* ---------------- memo/exec split, and the generic N-phase split ---------------- */
function phaseReset() {
  $('#timer-display').classList.remove('phase-memo', 'phase-exec');
  const r = $('#phase-readout');
  if (r) { r.hidden = true; $('#phase-times').textContent = ''; }
  const live = $('#phase-live');
  if (live) { live.hidden = true; live.replaceChildren(); }
  const now = $('#relay-now');
  if (now) { now.hidden = true; now.textContent = ''; }
}

/** "on 4x4 · 3 of 5" — which puzzle the clock is counting, under the digits. */
function relayNow() {
  const now = $('#relay-now');
  const list = relayList();
  if (!now || !list) return;
  now.hidden = false;
  if (!app.settings.relaySplitEach) {
    now.textContent = t('Relay · press Space once when all puzzles are solved');
    return;
  }
  now.textContent = t('on {event} · {i} of {n}', { event: eventOf(list[relayPos])?.short, i: relayPos + 1, n: list.length });
}

function phaseStart() {
  /* A relay always starts its run on the first puzzle, whichever one you were
     looking at while scrambling. */
  if (relayOn()) {
    relayPos = 0;
    relaySplits = [];
    if (app.scramble) showScramble(app.scramble, true);
    const live = $('#phase-live');
    if (live) { live.replaceChildren(); live.hidden = false; }
    relayNow();
    return;
  }
  if (bldSplitOn()) {
    $('#timer-display').classList.add('phase-memo');
    const r = $('#phase-readout');
    r.hidden = false;
    $('#phase-name').textContent = t('memo');
    $('#phase-times').textContent = '';
    return;
  }
  if (multiphaseOn()) {
    const live = $('#phase-live');
    if (live) { live.replaceChildren(); live.hidden = false; }
  }
}

/** One line in the live readout — "=" for the first phase, "+" after. */
function phaseLiveRow(ms, first) {
  return el('div', { class: 'phase-live-row' },
    el('span', { class: 'sign', text: first ? '=' : '+' }),
    el('span', { class: 'val', text: fmt(ms) }));
}

function phaseSplit({ atMs, phaseMs, index }) {
  /* A split ends one puzzle and starts the next: the chip that just finished
     takes its time, the next becomes active, and the scramble and the preview
     follow it. showScramble is the one path that does all of that, so the
     mid-run swap cannot drift from the one you get with `>`. */
  if (relayOn()) {
    relaySplits[index] = phaseMs;
    relayPos = index + 1;
    if (app.scramble) showScramble(app.scramble, true);
    const live = $('#phase-live');
    if (live) live.append(phaseLiveRow(phaseMs, index === 0));
    relayNow();
    return;
  }
  if (bldSplitOn()) {
    const d = $('#timer-display');
    d.classList.remove('phase-memo');
    d.classList.add('phase-exec');
    $('#phase-name').textContent = t('exec');
    $('#phase-times').textContent = t('memo ') + fmt(atMs);
    return;
  }
  if (multiphaseOn()) {
    const live = $('#phase-live');
    if (live) live.append(phaseLiveRow(phaseMs, index === 0));
  }
}

/** memo/exec numbers for a finished BLD solve, from the raw split list. */
function phasesOf(splits, timeMs) {
  if (!splits || !splits.length) return null;
  const memoMs = Math.min(splits[0], timeMs);
  return { memoMs, execMs: Math.max(0, timeMs - memoMs) };
}

/** Every phase of a finished multiphase solve, as one delta per phase. */
function multiphaseSplitsOf(splits, timeMs) {
  if (!splits || !splits.length) return null;
  const out = [];
  let prev = 0;
  for (const s of splits) { out.push(Math.max(0, Math.round(s - prev))); prev = s; }
  out.push(Math.max(0, Math.round(timeMs - prev)));
  return out;
}

/** The last solve's per-phase breakdown, inside the (possibly collapsed) zone. */
function renderPhaseBreakdown(phasesMs, timeMs) {
  const panel = $('#phase-panel');
  if (!panel || !phasesMs?.length) return;
  panel.replaceChildren(
    el('div', { class: 'phase-row' }, ...phasesMs.map((ms, i) =>
      el('div', { class: 'phase-chip' },
        el('b', { text: `P${i + 1}` }),
        el('i', { text: fmt(ms) }))),
    ),
    el('div', { class: 'phase-total', text: t('total {time}', { time: fmt(timeMs) }) }),
  );
}

/* =========================================================
   Recording a solve
   ========================================================= */
let pendingMisfire = null;

async function onSolveFinished(res) {
  const virtualTurns = virtualLive() ? vcube?.turns || null : null;
  const context = { sessionId: app.session.id, event: app.settings.event,
    mode: app.settings.mode, scramble: app.scramble };
  // Synchronous, inside the timer's 'stop': the clip of this attempt, if it was
  // filmed. It is only saved if the solve below is actually recorded.
  const clip = takeClip(res);
  resetBgColors();
  const main = $('#time-main');
  main.textContent = fmt(res.timeMs);
  $('#time-penalty').textContent = res.penalty === '+2' ? '+2' : res.penalty === 'DNF' ? 'DNF' : '';

  // The stopping press closes the last phase, which never gets a 'split' event
  // of its own — so its line is added here, once, from the finished result.
  // The last puzzle of a relay is closed by that same press, for the same reason.
  if ((multiphaseOn() || relayOn()) && res.splits?.length) {
    const live = $('#phase-live');
    if (live) {
      const lastMs = Math.max(0, res.timeMs - res.splits[res.splits.length - 1]);
      live.append(phaseLiveRow(lastMs, false));
    }
  }

  /* Today's Scramble of the Day has its own misfire rule, whatever
     confirmShortSolves says: under 2 s the solve is thrown away and the
     backup scramble comes up; under 5 s you are asked; a backup solve is
     always kept. It replaces the generic question below rather than joining
     it — the generic "discard" put today's main scramble straight back up for
     a free second go. */
  const daily = dailyCtl();
  const sotd = daily?.misfireCheck(res.timeMs) || null;
  if (sotd === 'discard' || sotd === 'ask') {
    const held = daily.holdMisfire(res);
    let backup = sotd === 'discard';
    if (!backup) {
      // No answer means keep, and so does leaving the window (see enterSotd).
      // The timer stays shut until it is answered — see Daily#locked.
      pendingMisfire = confirmToast(t('{time} — misfire?', { time: fmt(res.timeMs) }), t('Use backup'),
        { timeout: 5000, cancelLabel: t('Keep') });
      backup = await pendingMisfire;
      pendingMisfire = null;
    }
    const switched = backup && await daily.switchToBackup();
    /* Under 2 s nothing is ever kept, backup or not. When the backup cannot be
       claimed (firebase.rules.json not published yet) today's scramble comes
       back instead: a sub-2 s "solve" was never a solve, and that scramble is
       public anyway, so a second go at it gives nothing away. Submitting it
       instead is how a 0.62 landed at the top of the board. */
    if (switched || sotd === 'discard') {
      clip?.discard?.();
      if (!switched) daily.releaseMisfire();
      if (sotd === 'discard') {
        toast(switched ? t('Misfire — switched to your backup scramble')
                       : t('Misfire — thrown away. The backup scramble isn’t available yet, so today’s scramble is yours again'),
              { hold: true });
      }
      // Thrown away means off the digits too, not left there as though it counted.
      timer.reset(); syncTimerDisplay(); nextScramble(); return;
    }
    // Asked for the backup and could not have it: the time stands, and says so.
    if (backup) toast(t('Backup scramble isn’t available yet — your time was kept'), { kind: 'bad', hold: true });
    daily.releaseMisfire();
    // The scramble it was solved on, named: leaving the window has already
    // put a practice scramble on screen by the time a Keep gets here.
    await recordSolve({
      timeMs: res.timeMs, penalty: res.penalty,
      inspectionMs: res.inspectionMs, splits: res.splits, scramble: held.scramble, clip,
    });
    return;
  }

  if (sotd === 'dnf') {
    res = { ...res, penalty: 'DNF' };
    $('#time-penalty').textContent = 'DNF';
    toast(t('Misfire on your backup — that was the last attempt, so it counts as a DNF'), { kind: 'bad', hold: true });
  }

  if (virtualTurns == null && !sotd && !competitionTiming() && res.suspicious && app.settings.confirmShortSolves) {
    // A misfire is obvious the instant it happens — you felt the stack move.
    // No answer means keep the solve. It stays up long enough to read, and
    // starting the next solve closes it early (see the timer 'state' listener).
    pendingMisfire = confirmToast(t('{time} — misfire? Discard it?', { time: fmt(res.timeMs) }), t('discard'), { timeout: 5000 });
    const discard = await pendingMisfire;
    pendingMisfire = null;
    if (discard) {
      clip?.discard?.();
      if (app.session.id === context.sessionId && app.scramble === context.scramble) {
        timer.reset();
        nextScramble();
      }
      return;
    }
  }

  await recordSolve({
    timeMs: res.timeMs, penalty: res.penalty,
    inspectionMs: res.inspectionMs, splits: res.splits, clip, virtualTurns, context,
  });
}

// Let the timer and a ready scramble paint before rebuilding the side panels.
// The timeout also releases a solve if the tab goes into the background.
function paintSolveResult() {
  if (document.visibilityState !== 'visible') return Promise.resolve();
  return new Promise(resolve => {
    const timeout = setTimeout(() => {
      cancelAnimationFrame(frame);
      resolve();
    }, 80);
    const frame = requestAnimationFrame(() => {
      clearTimeout(timeout);
      setTimeout(resolve, 0);
    });
  });
}

/**
 * Store one solve against the scramble currently on screen, then do everything
 * that always follows: personal bests, the delta line, a redraw, next scramble.
 *
 * Split out of onSolveFinished so that a typed time and a Stackmat time land
 * in the database through exactly the same path as a spacebar one — there is
 * no second version of the PB logic to drift.
 */
async function recordSolve({ timeMs, penalty = 'none', inspectionMs = 0, splits = null,
                             scramble = null, fmcMoves = null, fmcSolution = '', fmcNotes = '', clip = null,
                             smartCapture = null, virtualTurns = null, context = null }) {
  if (smartCapture && app.solves.some(s => s.id === smartCapture.id)) {
    const existing=app.solves.find(s => s.id === smartCapture.id);
    existing.smartCube={...existing.smartCube,completeness:smartCapture.completeness};
    if (smartCapture.completeness !== 'complete') existing.penalty='DNF';
    await Solves.put(existing, smartCapture);
    renderAll();
    if (app.session.id === smartCapture.context.sessionId && app.scramble?.scramble === smartCapture.context.scramble) nextScramble();
    return;
  }
  const usedScramble = context ? context.scramble : app.scramble;
  const sameContext = !context || (context.sessionId === app.session.id && context.event === app.settings.event);
  const race = raceCtl();
  const racing = !smartCapture && !!(race?.inRoom && usedScramble?.race);

  /* The breakdown is computed once, here, and stored with the solve rather
     than recomputed during review: it is what the DNF post-mortem back-traces
     against, and a buffer changed next week must not silently rewrite the
     memo you actually used tonight. */
  let bld = null;
  if (sameContext && bldEvent()) {
    const rec = bldTraceable()
      ? traceRecord(app.scramble?.scramble || '', app.settings.bld)
      : null;
    const ph = phasesOf(splits, timeMs);
    if (rec || ph) {
      bld = { ...(rec || {}), ...(ph || {}), dnfPieces: null, dnfDiagnosis: null };
    }
  }

  const phasesMs = sameContext && multiphaseOn() ? multiphaseSplitsOf(splits, timeMs) : null;

  /* Every puzzle's own time, worked out from the same cumulative split list
     multiphase uses — the gaps between splits, with the last one being
     whatever is left of the total. They add up to timeMs exactly.
       +2 and DNF stay attributes of the whole attempt, as they are in a WCA
     relay; there is deliberately no per-puzzle penalty.
       With per-puzzle presses off, retain the scrambles without splitMs:
     no individual puzzle times were measured. When splits are requested,
     only save a complete matching breakdown. */
  const relay = sameContext && relayOn();
  const relaySplitMs = relay ? multiphaseSplitsOf(splits, timeMs) : null;
  const relayParts = (relay && usedScramble?.parts?.length &&
    (!app.settings.relaySplitEach || usedScramble.parts.length === relaySplitMs?.length))
    ? usedScramble.parts.map((p, i) => ({
        event: p.event, scramble: p.scramble,
        ...(app.settings.relaySplitEach ? { splitMs: relaySplitMs[i] } : {}),
      }))
    : null;

  const solve = {
    id: uid(),
    sessionId: context?.sessionId ?? app.session.id,
    event: context?.event ?? app.settings.event,
    mode: context?.mode ?? app.settings.mode,
    /* Normally whatever is on screen. An FMC attempt hands its own over
       instead: the scramble it froze an hour ago is the one the solution was
       written for, whatever the board has moved on to since. */
    scramble: scramble || usedScramble?.scramble || '',
    caseId: usedScramble?.caseId || null,
    caseName: usedScramble?.caseName || null,
    // Which cube it was done on, same shape as the case tag above. Null when
    // no gear is marked active, and absent entirely on every solve recorded
    // before the gear log existed — both mean "no evidence", not "any cube".
    cubeId: virtualTurns == null ? app.gear?.activeId || null : null,
    timeMs,
    penalty,
    inspectionMs,
    comment: '',
    createdAt: Date.now(),
    ...(virtualTurns != null ? { virtualTurns } : {}),
    // Tagged so a race time is always tellable from practice later, whichever
    // session it landed in.
    ...(racing ? { race: true, roomId: race.snap?.roomId || null } : {}),
    /* Fewest Moves. `fmcMoves` is the result (WCA E2d) and what eff() reads;
       `timeMs` above is how long the attempt took, kept for reference only. A
       DNF carries the solution that failed, because looking at it afterwards
       is most of how anyone gets better at this. */
    ...(fmcMoves !== null ? { fmcMoves } : {}),
    ...(fmcSolution ? { fmcSolution } : {}),
    ...(fmcNotes ? { fmcNotes } : {}),
    ...(bld ? { bld } : {}),
    ...(phasesMs ? { phases: phasesMs } : {}),
    ...(relayParts ? { relay: relayParts } : {}),
    ...(smartCapture ? {
      id: smartCapture.id, sessionId: smartCapture.context.sessionId, event: '333', mode: 'wca',
      scramble: smartCapture.context.scramble, createdAt: smartCapture.createdAt, caseId: null, caseName: null,
      smartCube: { schemaVersion: 1, captureId: smartCapture.id, source: smartCapture.simulated ? 'simulation' : smartCapture.connections[0]?.brand || 'gan',
        deviceModel: smartCapture.connections[0]?.deviceModel || 'Smart cube', completeness: smartCapture.completeness,
        timingMethod: smartCapture.timingMethod, timingQuality: smartCapture.timingQuality,
        qtm: smartCapture.moves.reduce((n,m)=>n+(m.move.endsWith('2') ? 2 : 1),0), analysisVersion: 1 },
    } : {}),
  };
  if (bld?.memoMs != null) {
    $('#phase-times').textContent = t('memo {m} · exec {e}', { m: fmt(bld.memoMs), e: fmt(bld.execMs) });
  }
  if (phasesMs) renderPhaseBreakdown(phasesMs, timeMs);
  // The last chip has been waiting for the stopping press to give it a time.
  if (relayParts) {
    relaySplits = relayParts.map(p => p.splitMs);
    renderRelayRail();
  }
  /* Records are worked out here, on the stopping press, from the list as it
     stood before this solve — and celebrated here too. Waiting for the
     database write, case grading, the next scramble and a full re-render first
     put the confetti a visible beat behind the digits, and a press that started
     the next attempt in that gap lost the celebration altogether. */
  const comparable = resultsFor(app.solves, isMoveResult(solve));
  const prevBest = bestSingle(comparable);
  const result = eff(solve);
  const bestSingleRecord = solve.sessionId === app.session.id && prevBest !== null && result < prevBest;
  const sizes = recordAverages(app.settings);
  if (solve.sessionId === app.session.id) celebrateAtStop(solve, result, bestSingleRecord, comparable, sizes);

  const song = app.settings.spotifyShareCard ? currentSolveSong() : null;
  // Membership and the solve commit atomically before any UI or replay keeps it.
  let inCompetition = false;
  try { if (!smartCapture && sameContext) inCompetition = await recordCompetitionSolve(solve); }
  catch (err) {
    // Concurrent tabs or a changed context cannot cost the measured time.
    // Preserve it as ordinary practice and ask the user to resume the set.
    delete solve.competitionSetId; delete solve.competitionAttempt; delete solve.competitionTiming;
    toast(err.message, { kind: 'bad', hold: true });
  }
  let locallySaved = true;
  if (!inCompetition) {
    try { await Solves.put(solve, smartCapture); }
    catch (error) { locallySaved = false; console.warn('[db] solve retained for recovery', error); }
  }
  if (locallySaved && song) {
    SolveSongs.set(solve.id, song).catch(err => console.warn('[spotify] song not saved', err));
  }
  if (locallySaved) supportSolves.dispatchEvent(new Event('solve'));
  const sameSession = () => solve.sessionId === app.session.id;
  if (!sameSession()) {
    if (locallySaved) app.sessionCounts.set(solve.sessionId, (app.sessionCounts.get(solve.sessionId) || 0) + 1);
    clip?.keep(solve, { pb: false });
    if (smartCapture && !locallySaved) throw new Error(t('Solve is unsaved. Retry or export recovery.'));
    return;
  }
  if (!app.solves.some(s => s.id === solve.id)) app.solves.push(solve);
  app.sessionCounts.set(solve.sessionId, app.solves.length);

  // Once saved, this list entry must not return if a reload interrupts the
  // remaining UI work before the next scramble is dealt.
  if (locallySaved && app.scramble === usedScramble && usedScramble?.custom && app.custom.current != null
      && solve.scramble === app.custom.list[app.custom.current]) {
    app.custom.current = null;
    await saveCustom();
  }

  // Its replay, if this attempt was filmed. A new best single's is kept for good.
  clip?.keep(solve, { pb: bestSingleRecord });
  if (!sameSession()) return;

  /* Submitted after the local write, never before: the solve is yours whatever
     the room makes of it, and a refused upload must not cost you the time. */
  if (locallySaved && racing) race.onSolveRecorded(solve).catch(err => console.warn('[race] submit failed', err));

  const daily = dailyCtl();
  if (locallySaved && daily?.attempting) daily.onSolveRecorded(solve).catch(err => console.warn('[daily] submit failed', err));
  /* Graded after the local write, so a case is judged on the solve as it was
     recorded -- penalties included -- and never on one that failed to save. */
  if (locallySaved) await learn.onSolve(solve);

  if (!sameSession()) return;
  // A round or a manual advance may already have replaced the previous scramble.
  if ((!smartCapture || locallySaved) && app.scramble === usedScramble) {
    const next = nextScramble();
    if (inCompetition) {
      await next;
      await app.competitionScrambleSaved;
    }
  }
  // The daily count includes all events and only runs when signed in.
  daily?.pushCount();

  const latest = () => sameSession() && app.solves.at(-1) === solve;
  await paintSolveResult();

  // You have just finished a solve, so you are looking at the timer, not at row
  // four thousand. Folding the times strip back to its top page keeps recording
  // a solve cheap however far back you had scrolled to read old ones.
  if (latest()) {
    resetHistoryWindow({ preserveRows: true });
    showDelta(solve);
    renderAll();
  }
  if (smartCapture && !locallySaved) throw new Error(t('Solve is unsaved. Retry or export recovery.'));
}

const solveMotion = createSolveMotion({
  element: () => $('#timer-display'),
  settings: () => app.settings,
  canPlay: () => timer && (timer.state === 'idle' || timer.state === 'cooldown')
    && !app.settings.scramblesOnly && !matchMedia('(pointer: coarse)').matches,
});

/**
 * Put the digits back to whatever the session now ends with.
 *
 * Deleting a solve used to leave its time sitting on screen — the one number
 * that is no longer in the session is the one you are looking at. Anything that
 * changes which solve is last calls this instead.
 */
function syncTimerDisplay({ fromMotion = false } = {}) {
  if (!fromMotion) solveMotion.cancel();
  if (timer && timer.state !== 'idle' && timer.state !== 'cooldown') return;
  const last = shownSolve();
  const v = last ? eff(last) : null;
  $('#time-main').style.opacity = '';
  // Per solve, not per session: the digits are showing one result, and which
  // unit it is in is a fact about that result rather than about the event
  // the app happens to be set to now.
  $('#time-main').textContent = last ? fmtResult(v, isMoveResult(last)) : (movesMode() ? '—' : '0.00');
  $('#time-penalty').textContent = last && last.penalty === '+2' ? '+2'
    : last && last.penalty === 'DNF' ? 'DNF' : '';
  $('#last-delta').hidden = true;
  syncLastActions();
  syncReplayPill();
}

/**
 * The solve the digits are showing, or null.
 *
 * Inside the Scramble of the Day window the digits start empty and stay
 * empty until today's attempt has actually been made. The number they would
 * otherwise carry in is the last solve of the practice session, which has
 * nothing to do with this scramble — and a time already sitting on the
 * display of a one-shot attempt reads as though the attempt were over.
 * Once it IS over, `submittedToday` is true and the last solve is that
 * attempt, so from then on the ordinary answer is exactly right.
 */
function shownSolve() {
  const sotdBlank = document.body.classList.contains('sotd') && !dailyCtl()?.submittedToday;
  return sotdBlank ? null : app.solves.at(-1) || null;
}

/**
 * A penalty changed after the solve was recorded: hand it to whichever shared
 * board already has this solve's time — a race room, a 1v1, today's Scramble
 * of the Day. Each one checks whether the solve is one of its own and
 * ignores it otherwise. Without this a +2 or DNF only ever reached your own
 * times list, and the room and the board kept the clean time.
 */
function sharePenalty(solve) {
  raceCtl()?.onPenalty?.(solve).catch?.(err => console.warn('[race] penalty not shared', err));
  dailyCtl()?.onPenalty?.(solve);
}

/**
 * The 2 / D / 0 keys, the touch row under the digits and the phone's swipe.
 * It acts on the solve the digits are showing, which the pills and the swipe
 * check for: in the Scramble of the Day before the attempt that is none at
 * all, not the practice session's last solve that happens to be in memory.
 */
async function penalizeLast(p) {
  const last = shownSolve();
  if (!last) return toast('No solves yet');
  if (last.competitionSetId) last.penaltyUpdatedAt=Date.now();
  const previousPenalty = last.penalty;
  last.penalty = last.penalty === p ? 'none' : p;
  await Solves.put(last).catch(error => console.warn('[db] penalty retained for recovery', error));
  sharePenalty(last);
  renderAll();
  if (shownSolve() === last && previousPenalty !== last.penalty) {
    void solveMotion.play(last.penalty === 'none' ? previousPenalty : last.penalty,
      () => syncTimerDisplay({ fromMotion: true }));
  } else syncTimerDisplay();
  toast(last.penalty === 'none' ? t('Penalty cleared') : t('{p} applied', { p: last.penalty }));
}

/** Which solve the touch row acts on, and which penalty it already carries. */
function syncLastActions() {
  const row = $('#last-actions');
  const last = shownSolve();
  const tps = virtualLive() ? virtualTps(last) : null;
  const pace = $('#virtual-tps');
  pace.hidden = tps === null;
  pace.textContent = tps === null ? '' : t('{turns} turns · {tps} TPS', { turns: last.virtualTurns, tps: tps.toFixed(2) });
  row.classList.toggle('empty', !last);
  const del = row.querySelector('[data-act="delete"]');
  if (del) del.hidden = !!last?.competitionSetId;
  for (const b of row.querySelectorAll('[data-act="+2"], [data-act="DNF"]')) {
    b.setAttribute('aria-pressed', String(last?.penalty === b.dataset.act));
  }
}

function wireLastActions() {
  $('#last-actions').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const last = shownSolve();
    if (!act || !last || (timer.state !== 'idle' && timer.state !== 'cooldown')) return;
    if (act === '+2' || act === 'DNF') penalizeLast(act);
    else if (act === 'comment') commentOn(last);
    else if (act === 'share') app.shareSolveCard(last);
    else if (act === 'delete') deleteThrottled(last);   // a double tap is one delete, not two
  });
  // Escape for a screen without one. The virtual cube also has to be put back
  // on the scramble, which is what its own Escape handler does.
  $('#inspect-cancel').addEventListener('click', () => {
    if (timer.cancel() && vcube && virtualLive()) vcube.restart();
  });
}

function showDelta(solve) {
  const node = $('#last-delta');
  const comparable = resultsFor(app.solves, isMoveResult(solve));
  const prev = comparable.length >= 2 ? eff(comparable.at(-2)) : null;
  const cur = eff(solve);
  if (prev === null || prev === DNF || cur === DNF) { node.hidden = true; return; }
  const d = cur - prev;
  node.hidden = false;
  node.className = d <= 0 ? 'better' : 'worse';
  node.textContent = t('{arrow} {d} vs last', { arrow: d <= 0 ? '▼' : '▲', d: fmtResult(Math.abs(d), isMoveResult(solve)) });
}

/** A goal target as typed: "12", "11.5", "1:05.2", or a move count. */
function goalTarget(v, moves = movesStats()) {
  return moves ? String(v) : fmt(v).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

/**
 * The result that beat the session goal for the first time, or null. Marks the
 * goal as hit on the session so it only fires once. `solves` is the session as
 * it is about to be — on the stopping press the new solve is not in it yet.
 */
function goalJustHit(solves = app.solves) {
  const s = app.session, g = s?.goal;
  const p = g && !g.hitAt && (g.moves ?? movesStats()) === movesStats()
    ? goalProgress(resultsFor(solves, movesStats()), g) : null;
  if (!p?.hit) return null;
  g.hitAt = Date.now();
  Sessions.put(s).catch(err => console.warn('[goal] not saved', err));
  return p.current;
}

function renderGoal() {
  const node = $('#goal-line');
  const g = app.session?.goal;
  node.hidden = !g || (g.moves ?? movesStats()) !== movesStats();
  if (node.hidden) return;
  const p = goalProgress(statsSolves(), g);
  const t = goalTarget(g.value);
  const parts = [`goal sub-${t} ${g.stat}`];
  if (p.current !== null) parts.push(`current ${fmtNow(p.current)}`);
  if (p.pct !== null) parts.push(`${p.pct}% of solves under ${t}`);
  node.textContent = parts.join(' · ');
  node.classList.toggle('hit', p.hit);
}

/**
 * Name and goal of one session, edited in the popover without switching to it.
 * Clearing the goal field removes the goal.
 */
function editSession(anchor, s) {
  const moves = !!eventOf(s.event).fmc;
  const name = el('input', { class: 'inp', type: 'text', value: s.name, maxlength: '120' });
  const target = el('input', {
    class: 'inp', type: 'text', inputmode: 'decimal',
    placeholder: moves ? t('moves, e.g. 30') : t('e.g. 12 or 1:05.2'),
    value: s.goal ? goalTarget(s.goal.value, moves) : '',
  });
  const stat = el('select', { class: 'inp' },
    ['single', 'ao5', 'ao12'].map(k => el('option', { value: k, text: k, selected: (s.goal?.stat || 'ao5') === k })));
  const err = el('div', { class: 'pf-err' });

  const save = async () => {
    const raw = target.value.trim();
    let goal = null;
    if (raw) {
      const value = parseGoal(raw, moves);
      if (value === null) { err.textContent = moves ? t('Type a move count, like 30') : t('Type a time, like 12 or 1:05.2'); return; }
      goal = { value, stat: stat.value, moves };
    }
    closePopover();
    s.name = name.value.trim() || s.name;
    if (!goal) delete s.goal;
    else {
      const same = s.goal && s.goal.value === goal.value && s.goal.stat === goal.stat && (s.goal.moves ?? moves) === moves;
      if (same) { if (s.goal.hitAt) goal.hitAt = s.goal.hitAt; }
      else {
        // Already beaten when set: nothing to celebrate on the next solve.
        const solves = resultsFor(s.id === app.session.id ? app.solves : await Solves.bySession(s.id), moves);
        const best = goal.stat === 'single' ? bestSingle(solves) : bestAvg(solves, goal.stat === 'ao12' ? 12 : 5).value;
        if (best !== null && best < goal.value) goal.hitAt = Date.now();
      }
      s.goal = goal;
    }
    await app.saveSession(s);
    renderGoal();
  };

  const form = el('div', { class: 'pop-form' },
    el('label', {}, 'Name', name),
    el('label', {}, moves ? t('Goal (moves)') : 'Goal', el('div', { class: 'pf-row' }, target, stat)),
    err,
    el('div', { class: 'pf-btns' },
      el('button', { class: 'btn small', type: 'button', text: t('Cancel'), onclick: closePopover }),
      el('button', { class: 'btn small primary', type: 'button', text: t('Save'), onclick: save })),
  );
  // Esc is the popover's own: it closes, which is cancel.
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  popover(anchor, [{ title: t('Edit session') }, { node: form }]);
  name.focus();
  name.select();
}

/**
 * The goal / personal-best celebration for a solve that has just stopped,
 * started on the stopping press itself rather than after the solve has been
 * saved, graded and re-rendered. Not awaited: nothing after it waits on it.
 */
async function celebrateAtStop(solve, result, bestSingleRecord, comparable, sizes) {
  const goalHit = goalJustHit([...app.solves, solve]);
  if (goalHit !== null) {
    const g = app.session.goal;
    celebratePB(g.stat, goalHit, `Goal hit: sub-${goalTarget(g.value)} ${g.stat}!`);
    return;
  }
  const fire = (averagePBs) => {
    const pbs = bestSingleRecord ? [['single', result], ...averagePBs] : averagePBs;
    if (!pbs.length) return false;
    if (app.settings.soundOnPB) chime();
    celebratePB(...pbs[0], undefined, pbs);
    return true;
  };
  /* The short averages are worked out right here, synchronously, so they are
     named in the same instant. Only a long session's ao50+ goes to the worker
     (see solve-records.js), and nothing waits for it: it can only start a
     celebration when nothing else already has. */
  const late = sizes.filter(n => n >= 50 && comparable.length - n >= 250);
  const now = sizes.filter(n => !late.includes(n));
  if (fire(averageRecordImprovements(comparable, solve, now)) || !late.length) return;
  const averagePBs = await solveAverageRecords(comparable, solve, late).catch(() => []);
  // Late, so only if it is still the result on screen and no attempt is under way.
  if (solve.sessionId === app.session.id && app.solves.at(-1) === solve && eff(solve) === result
      && (timer.state === 'idle' || timer.state === 'cooldown')) fire(averagePBs);
}

function celebratePB(kind, value, title, records = [[kind, value]]) {
  const c = themeColors();
  const intensity = kind === 'single' ? 1 : kind === 'ao5' ? 0.7 : 0.5;
  const motion = app.settings.motion;

  // The whole celebration is decoration, so it answers to the motion setting
  // like everything else does — off means off, reduced means fewer flakes.
  if (motion !== 'off') {
    shockwave(kind === 'single' ? c.gold : c.accent);
    confetti([c.accent, c.accent2, c.gold, c.ok, c.text],
      { count: Math.round((motion === 'reduced' ? 55 : 120) * intensity),
        power: 0.7 + intensity * 0.5 });
    flash(c.gold);
  }
  const averages = records.filter(([key]) => key !== 'single').map(([key]) => key);
  const label = title || [
    records.some(([key]) => key === 'single') ? t('New personal best!') : '',
    averages.length ? `Best ${averages.join(', ')} of the session!` : '',
  ].filter(Boolean).join(' ');
  toast(label, { kind: 'good', hold: true });
  const d = $('#timer-display');

  // A csTimer-style ticker above the digits, gone with the toast.
  d.querySelector('.pb-marquee')?.remove();
  const ticker = document.createElement('div');
  ticker.className = 'pb-marquee' + (motion === 'off' ? ' still' : '');
  ticker.setAttribute('aria-hidden', 'true');
  const line = document.createElement('span');
  line.textContent = title ? `${t('goal')} ${kind} · ${fmtNow(value)}`
    : records.map(([key, result]) => `${t('best')} ${key} · ${fmtNow(result)}`).join('  ·  ');
  ticker.append(line);
  d.append(ticker);
  setTimeout(() => ticker.remove(), 5000);
  if (motion !== 'off') {
    d.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.09)' }, { transform: 'scale(1)' }],
      { duration: 640, easing: 'cubic-bezier(.34,1.56,.64,1)' });
  }
}

/* =========================================================
   Rendering
   ========================================================= */
/* The heatmap is the one chart fed by the whole store rather than the open
   session, so it is the one that can contradict what you just did — delete a
   day's solves and the grid kept showing them until the drawer was reopened.
   Debounced because refreshing it means re-reading every solve on record, and
   a session with the stats drawer open would otherwise do that on every solve
   that lands. */
const refreshHeatmap = debounce(() => document.querySelector('.heat-host')?.refresh?.(), 400);

function renderAll() {
  renderStats();
  renderGoal();
  renderHistory();
  updateLabels();
  updateHint();
  refreshHeatmap();
  syncLastActions();
  syncReplayPill();
  phoneShell?.render();
}
app.renderAll = renderAll;

let lastStats = {};
function renderStatsAverageHeadings() {
  const sizes = statisticsAverages(app.settings);
  $$('#stat-grid .stat[data-avg-slot], #bests-grid .bst[data-avg-slot]').forEach(cell => {
    const slot = Number(cell.dataset.avgSlot), n = sizes[slot];
    const key = `ao${n}`;
    const best = cell.classList.contains('bst');
    const heading = cell.querySelector(best ? 'span' : '.stat-k');
    const field = best ? 'b' : 'k';
    if (cell.dataset[field] === key && heading.querySelector('.avg-heading, input')) return;
    cell.dataset[field] = key;
    if (!best) delete lastStats[key];
    heading.replaceChildren(averageHeading(n, () => editAverage(heading, n, {
      getValues: () => statisticsAverages(app.settings),
      onCommit: value => {
        const next = statisticsAverages(app.settings);
        next[slot] = value;
        app.setSetting('statsAvgCols', next);
      },
    }), { best }));
  });
}

function renderStats() {
  const solves = statsSolves();
  const st = summarize(solves);
  const f = fmtNow;
  renderStatsAverageHeadings();
  const map = { best: st.best, mean: st.mean, mo3: st.mo3 };
  for (const cell of $$('#stat-grid .stat[data-avg-slot]')) {
    const n = Number(cell.dataset.k.slice(2));
    map[cell.dataset.k] = currentAvg(solves, n);
  }

  for (const [k, v] of Object.entries(map)) {
    const node = document.querySelector(`#stat-grid .stat[data-k="${k}"] .stat-v`);
    if (!node) continue;
    const txt = f(v);
    if (node.textContent !== txt) {
      node.textContent = txt;
      const cell = node.closest('.stat');
      const prev = lastStats[k];
      if (cell && typeof prev === 'number' && typeof v === 'number' && isFinite(v)) {
        cell.classList.remove('flash-up', 'flash-down');
        void cell.offsetWidth;
        cell.classList.add(v < prev ? 'flash-up' : 'flash-down');
      }
    }
    lastStats[k] = v;
  }

  $('#stat-count').textContent = t(st.count === 1 ? '{n} solve' : '{n} solves', { n: st.count });
  const cons = st.consistency;
  $('#cons-fill').style.width = cons === null ? '0%' : Math.round(cons * 100) + '%';
  $('#cons-val').textContent = cons === null ? '—' : Math.round(cons * 100) + '%';
  void 0;
  renderMiniTrend($('#mini-trend'), solves);

  /* Collapsed peek. Two rows: the three averages you watch while a session is
     running, and the three that say how the session has gone. */
  const sizes = statisticsAverages(app.settings);
  for (const [id, slot] of [['peek-ao5', 0], ['peek-ao12', 1], ['peek-ao50', 2]]) {
    const node = $('#' + id), n = sizes[slot];
    node.textContent = f(currentAvg(solves, n));
    node.parentElement.querySelector('b').textContent = `ao${n}`;
  }
  $('#peek-mo3').textContent  = f(st.mo3);
  $('#peek-best').textContent = f(st.best);
  $('#peek-mean').textContent = f(st.mean);

  // ...and the two of them again under the timer, where you are already looking.
  // Hidden outright until there is an average to print, rather than sitting
  // there as a pair of dashes.
  $('#live-ao5').textContent  = f(st.ao5);
  $('#live-ao12').textContent = f(st.ao12);
  const avgs = $('#timer-avgs');
  if (avgs) {
    const bw = app.settings.showBpa !== false && bpaWpa(solves);
    const noAvg = st.ao5 === null || st.ao5 === undefined;
    avgs.hidden = noAvg && !bw;
    avgs.classList.toggle('no-avg', noAvg);
    avgs.classList.toggle('solo', st.ao12 === null || st.ao12 === undefined);
    $('#timer-bpa').hidden = !bw;
    if (bw) { $('#live-bpa').textContent = f(bw.bpa); $('#live-wpa').textContent = f(bw.wpa); }
  }

  app.layoutStatsReady = true;
  app.layoutEditor?.refresh();

  // Session bests are O(n x len) to compute, so only when they are on screen.
  if ($('#panel-stats')?.dataset.collapsed === 'false') {
    const b = sessionBests(solves, sizes.slice(0, 4));
    for (const cell of $$('#bests-grid .bst[data-b]')) {
      cell.querySelector('b').textContent = f(b[cell.dataset.b]);
    }
  }
}

/* ---------------- the times strip ----------------
   The strip used to stop dead at the last 60 solves, so the rest of a session
   simply could not be reached from the sidebar. It now runs all the way back to
   solve #1 — but a session can be five figures long, so it is windowed: a page
   of rows is built at a time and more are *appended* as you reach the bottom,
   rather than rebuilding thousands of nodes on every scroll. */

const HIST_PAGE = 80;
let histShown = HIST_PAGE;
// Recomputed once per full render and reused while appending, because nothing
// about the data changes between one page of scrolling and the next.
let histCtx = null;
// The solve ids currently on screen, newest first, and what each of those rows
// last rendered as. Renders diff against these rather than assuming the list has
// to be thrown away — and they live here rather than on the elements because
// reading 5,000 data-attributes back off the DOM costs more than the render.
let histIds = [];
let histSigs = [];

/* Which averages the list shows beside each solve, in column order. The ao5
   used to be the only one and it was written into the markup, the grid and the
   render; it is a setting now, edited from the column heading, so the column
   next to your times can be the average you are actually chasing. Capped at
   three because the fourth has nowhere to go in a sidebar this wide. */
function avgCols() {
  /* A Fewest Moves round is a mean of 3 (WCA 9b4a), so that is the column
     worth having beside the attempts — and the only one. A rolling ao12 of
     one-hour attempts is not a statistic anybody keeps, and three columns of
     them invite reading the session as a speed session in the wrong unit.
     An "average" of three trims nothing (trimCount is 0 below five), so the
     ao3 the list already knows how to compute IS the mean of 3; only its
     name has to change, which avgHeading() does. */
  if (movesStats()) return [3];
  return historyAverages(app.settings);
}

/* How many of them the panel is wide enough to draw. A phone's times list, and
   a sidebar dragged down to its narrowest, have room for the times and one
   average — and a time squeezed to nothing is a worse list than one average
   fewer. Measured after layout by syncHistFit() rather than guessed from a
   breakpoint, because the panel's width is a setting as well as a screen size.
   The columns you chose are untouched: this only decides how many of them fit
   right now, and the rest come back when there is room. */
let histFit = 3;
const HIST_MIN_TIME = 58;                  // px — "1:03.45" at the default scale

/** The average columns actually on screen. */
function shownCols() { return avgCols().slice(0, Math.max(1, histFit)); }

function syncHistFit() {
  /* An empty session has no row to measure, but it still draws every heading,
     and on a phone three of them squeezed "time" into a 7px track that printed
     "TIMEAO5". The heading row sits on the same grid, so it answers too. */
  const chip = $('#hist-list')?.querySelector('.solve-chip') || document.querySelector('.hist-cols');
  if (!chip) return;
  const time = chip.querySelector('.t, [data-sort="time"]');
  const avg = chip.querySelector('.avg, .col-avg');
  if (!time || !avg) return;
  const shown = chip.querySelectorAll('.avg, .col-avg').length;
  const w = time.getBoundingClientRect().width;
  // What one more column would cost: its track, and the gap in front of it.
  const step = avg.getBoundingClientRect().width + 5;
  let next;
  if (w < HIST_MIN_TIME && shown > 1) next = shown - 1;
  else if (shown < avgCols().length && w - step >= HIST_MIN_TIME) next = shown + 1;
  else return;
  histFit = next;
  renderHistory();
}

/* How the list is ordered. `null` is solve order, newest first — the ordinary
   list, rendered incrementally. A sort key orders the whole session by that
   column instead, fastest first, exactly like clicking a column heading in
   csTimer: the solve numbers stay with their solves, so #7 is still #7 wherever
   it lands. Rows with no value for that column (an ao12 before the twelfth
   solve, a DNF single) sort to the bottom rather than pretending to be zero.

   An average column is keyed by its length — 'avg12', not 'the third column' —
   so editing a *different* column does not silently re-sort the list by
   something you never clicked. */
let histSort = null;                       // null | 'time' | `avg${n}`

/** The series behind the current sort, or null if that column is gone. */
function sortedSeries() {
  if (!histSort || histSort === 'time') return null;
  const n = Number(histSort.slice(3));
  return histCtx?.series.find(s => s.n === n) || null;
}

/** Indices into app.solves, in display order. */
function histOrder() {
  const n = app.solves.length;
  const order = new Array(n);
  for (let i = 0; i < n; i++) order[i] = n - 1 - i;      // newest first
  if (!histSort) return order;

  const series = sortedSeries();
  if (histSort !== 'time' && !series) return order;     // its column was edited away
  const value = histSort === 'time'
    ? (i) => eff(app.solves[i])
    : (i) => series.values[i];
  // A stable sort with the no-value rows parked at the end. Ties keep the
  // newest-first order they came in with, which is what Array#sort guarantees.
  return order.sort((a, b) => {
    const va = value(a), vb = value(b);
    const na = va === null || va === undefined || va === DNF;
    const nb = vb === null || vb === undefined || vb === DNF;
    if (na || nb) return na && nb ? 0 : na ? 1 : -1;
    return va - vb;
  });
}

/** A new solve keeps its existing rows; changing sessions starts a new list. */
function resetHistoryWindow({ preserveRows = false } = {}) {
  histShown = HIST_PAGE;
  if (!preserveRows) {
    histIds = [];
    histSigs = [];
  }
  const list = $('#hist-list');
  if (list) list.scrollTop = 0;
}

/** Everything one row displays, as one string, so rows can be diffed cheaply. */
function historyRowData(i) {
  const s = app.solves[i];
  const { best, trim, series } = histCtx;
  const v = eff(s);
  return {
    solve: s,
    cls: [
      'solve-chip',
      s.competitionSetId ? 'competition-member' : '',
      s.penalty === 'DNF' ? 'dnf' : '',
      s.penalty === '+2' ? 'plus2' : '',
      v === best[isMoveResult(s) ? 'moves' : 'time'] && v !== DNF ? 'pb' : '',
      trim.best.has(i) ? 'best-in-avg' : '',
      s.phases?.length ? 'has-phases' : '',
    ].filter(Boolean).join(' '),
    idx: String(i + 1),
    time: v === DNF ? 'DNF' : fmtResult(v, isMoveResult(s)) + (s.penalty === '+2' ? '+' : ''),
    replay: hasReplay(s.id),
    // One entry per average column, in column order.
    avgs: series.map(({ n, values, best: bestAvgN }) => {
      const a = values[i];
      const isBest = a !== null && a === bestAvgN[isMoveResult(s) ? 'moves' : 'time'];
      return {
        n,
        text: a === null ? '·' : fmtResult(a, isMoveResult(s)),
        has: a !== null,
        best: isBest,
        title: a === null ? t('needs {n} solves', { n })
          : t('{avg} after solve {i}{best} — click for the {n} solves', {
            avg: movesStats() && n === 3 ? 'mo3' : 'ao' + n, i: i + 1, n,
            best: isBest ? t(' — best of the session') : '',
          }),
      };
    }),
  };
}

const rowSig = (d) =>
  `${d.cls}|${d.idx}|${d.time}|` + d.avgs.map(a => `${a.n}:${a.text}:${a.best ? 1 : 0}`).join(',');

function historyReplayButton(id) {
  return el('button', {
    class: 'chip-replay', title: t('Watch replay'), 'aria-label': t('Watch replay'),
    html: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
    onclick: (e) => { e.stopPropagation(); openReplay(app.solves.find(s => s.id === id) || id); },
  });
}

/* Replay availability changes independently of solve results. Patch just the
   play buttons so saving or pruning a clip never rebuilds the list or restarts
   its rows' entry animations, including sorted and Competition history. */
function syncHistoryReplays() {
  for (const chip of $('#hist-list')?.querySelectorAll('.solve-chip') || []) {
    const id = chip.dataset.solveId;
    const button = chip.querySelector('.chip-replay');
    if (hasReplay(id)) {
      if (!button) chip.querySelector('.t').append(historyReplayButton(id));
    } else button?.remove();
  }
}

/** One row. `i` is the index into app.solves, so #1 is always #1. */
function historyChip(i, data, grouped = false) {
  const d = data || historyRowData(i);
  if (grouped) { d.idx = String(d.solve.competitionAttempt); d.avgs = []; }
  /* One click from the times list into the reconstruction. The solve menu
     still carries the same entry, which is the only way in on a touch screen,
     where this column is dropped entirely. */
  const recon = el('button', {
    class: 'chip-recon', title: t('Reconstruct this solve  (Y)'),
    html: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 108-8"/><path d="M12 4L9 7l3 3"/></svg>'
        + `<i>${t('reconstruct')}</i>`,
  });
  recon.addEventListener('click', (e) => { e.stopPropagation(); reconstructSolve(d.solve); });

  /* Each average opens the solves behind it. Until now only two averages in a
     session had a door — the current one and the session best — so an average
     you set an hour ago could be read in this column and then not looked at.
     Any of them can be opened and shared now; the cell stops the click so the
     solve menu does not open underneath the drawer. */
  const cells = d.avgs.map((a) => {
    const cell = el('span', {
      class: `avg ${a.best ? 'best' : ''} ${a.has ? 'open' : ''}`,
      title: a.title, text: a.text,
    });
    if (!a.has) return cell;
    cell.tabIndex = 0;
    cell.setAttribute('role', 'button');
    const open = (e) => {
      e.stopPropagation();
      openPanel(t('Average of {n} · to solve #{i}', { n: a.n, i: i + 1 }), 'buildStatDetail', { wide: true },
        app, `ao${a.n}@${i}`);
    };
    cell.addEventListener('click', open);
    cell.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } });
    return cell;
  });

  const timeCell = el('span', {
    class: 't', text: d.time,
    title: d.solve.phases?.length ? t('Has a phase breakdown — click for the split') : '',
  });
  if (d.solve.smartCube) {
    timeCell.tabIndex = 0; timeCell.setAttribute('role','button'); timeCell.title = t('Open smart cube analysis');
    const open = e => { e.stopPropagation(); app.openSmartAnalysis(d.solve); };
    timeCell.addEventListener('click',open);
    timeCell.addEventListener('keydown',e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } });
  }
  if (d.solve.competitionSetId && !grouped) timeCell.append(el('button', {
    class: 'competition-badge', text: `C${d.solve.competitionAttempt}`, title: t('Competition Mode · attempt {n}', { n:d.solve.competitionAttempt }),
    onclick: e => { e.stopPropagation(); app.openCompetitionSet(d.solve.competitionSetId); },
  }));
  /* Filmed: a play button right after the time, inside its own (flexible)
     column, so no row changes shape. Its click stops here, not at the menu. */
  if (d.replay) timeCell.append(historyReplayButton(d.solve.id));
  const chip = el('div', { class: `${d.cls}${grouped ? ' competition-set-attempt' : ''}`, role: 'listitem', dataset: { solveId: d.solve.id } },
    el('span', { class: 'idx', text: d.idx }),
    timeCell,
    ...cells,
    recon,
  );
  chip.addEventListener('click', (e) => solveMenu(d.solve, e.currentTarget));
  chip.addEventListener('contextmenu', (e) => { e.preventDefault(); solveMenu(d.solve, e.currentTarget); });
  return chip;
}

/**
 * Add rows for indices `from` (higher) down to `to`, both inclusive.
 * `sigs`, when given, is filled in with each new row's signature.
 */
function appendHistoryRows(list, from, to, sigs = null, sigAt = 0) {
  // One fragment, one reflow, however many rows.
  const frag = document.createDocumentFragment();
  for (let i = from; i >= to; i--) {
    const d = historyRowData(i);
    if (sigs) sigs[sigAt + (from - i)] = rowSig(d);
    frag.append(historyChip(i, d));
  }
  list.querySelector('.hist-end')?.remove();
  list.append(frag);
  if (to === 0) {
    list.append(el('div', { class: 'hist-end', text: t('start of the session') }));
  }
}

/* The order the sorted list is currently showing, so scrolling can append the
   next page of it without sorting the session again. */
let histOrdered = null;

/** Rows `from` .. `to` of the sorted order. */
function appendSortedRows(list, from, to) {
  const frag = document.createDocumentFragment();
  for (let k = from; k < to; k++) frag.append(historyChip(histOrdered[k]));
  list.querySelector('.hist-end')?.remove();
  list.append(frag);
  if (to >= histOrdered.length) {
    list.append(el('div', { class: 'hist-end', text: t('all {n} solves, by {sort}', { n: histOrdered.length, sort: histSort === 'time' ? t('time') : 'ao' + histSort.slice(3) }) }));
  }
}

/**
 * Keep the heading row's right edge over the rows' right edge.
 *
 * The rows live inside the scroller and the headings sit above it, so the
 * scrollbar takes its width out of the rows and nothing else — which put the
 * "ao5" label a scrollbar to the right of the numbers it names as soon as a
 * session was long enough to scroll. Measured rather than guessed: the width
 * differs between platforms, and on an overlay scrollbar it is zero.
 *
 * Measured on the last column of each, whichever that now is.
 */
function syncScrollbarGutter() {
  const list = $('#hist-list'), panel = $('#panel-times');
  if (!list || !panel) return;
  // Measured against the rows themselves rather than computed from a model of
  // where the scrollbar goes — the model was wrong by exactly the list's own
  // padding, and a measurement cannot be. Runs after layout, so it reads the
  // list that was just built and never forces a reflow inside the render.
  requestAnimationFrame(() => {
    // Same frame, same measurement: how many columns fit is read off the list
    // that was just laid out, and a change re-renders before the gutter is
    // measured against a row that is about to be replaced.
    const before = histFit;
    syncHistFit();
    if (histFit !== before) return;
    const heads = panel.querySelectorAll('.hist-cols .col-avg');
    const cell = heads[heads.length - 1];
    const cells = list.querySelector('.solve-chip')?.querySelectorAll('.avg');
    const row = cells && cells[cells.length - 1];
    if (!cell || !row) return;
    const prev = parseFloat(panel.style.getPropertyValue('--hist-sbw')) || 0;
    const delta = cell.getBoundingClientRect().right - row.getBoundingClientRect().right;
    if (Math.abs(delta) < 0.5) return;
    panel.style.setProperty('--hist-sbw', `${Math.max(0, Math.round(prev + delta))}px`);
  });
}

function renderCompetitionHistoryGroups(list, order) {
  const prevScroll = list.scrollTop;
  const visible = order.slice(0, histShown), groups = new Map();
  for (const i of visible) {
    const s = app.solves[i];
    if (s.competitionSetId && !groups.has(s.competitionSetId)) groups.set(s.competitionSetId, []);
    if (s.competitionSetId) groups.get(s.competitionSetId).push(i);
  }
  const members = new Map();
  for (const s of app.solves) if (s.competitionSetId) {
    if (!members.has(s.competitionSetId)) members.set(s.competitionSetId, new Map());
    members.get(s.competitionSetId).set(s.id, s);
  }
  const frag = document.createDocumentFragment(), added = new Set();
  const box = (id, indices) => {
    const c = app.competitionSets?.get(id), mine = members.get(id) || new Map();
    const ss = c ? c.solveIds.map(sid => mine.get(sid)) : [];
    const r = c ? competitionResult(c, ss) : { complete: false };
    const title = c ? `Ao${c.size} · ${t('Set {n}', { n: c.sequence })}` : t('Competition average');
    const summary = c ? (r.complete ? fmtResult(r.value) : `${mine.size}/${c.size}`) : t('Syncing…');
    const head = el('button', { class: 'competition-set-heading', onclick: () => app.openCompetitionSet(id), 'aria-label': `${title} · ${summary}` },
      el('span', { class: 'competition-set-title', text: title }),
      el('strong', { class: 'competition-set-result', text: summary }));
    const rows = el('div', { class: 'competition-set-rows', role: 'list' });
    for (const i of indices.sort((a,b) => app.solves[a].competitionAttempt - app.solves[b].competitionAttempt)) {
      const d = historyRowData(i);
      if (r.trimmed?.has(d.solve.competitionAttempt-1)) { d.time = `(${d.time})`; d.cls += ' competition-trimmed'; }
      rows.append(historyChip(i, d, true));
    }
    if (!indices.length) rows.removeAttribute('role');
    const note = c && c.solveIds.length > indices.length ? t('{n} attempts · open set for all results', { n:c.solveIds.length })
      : c?.status === 'active' ? t('In progress') : r.complete ? t('Completed') : t('Syncing…');
    return el('div', { class: 'competition-set-box', role: 'listitem', dataset: { setId:id } }, head, rows,
      el('button', { class:'competition-set-footer', text:note, onclick:()=>app.openCompetitionSet(id) }));
  };
  // Show an empty new round, so its boundary exists before attempt one.
  for (const c of app.competitionSets?.values() || []) if (c.status === 'active' && c.sessionId === app.session.id && !c.solveIds.length) {
    frag.append(box(c.id, [])); added.add(c.id);
  }
  for (const i of visible) {
    const id = app.solves[i].competitionSetId;
    if (!id) { frag.append(historyChip(i)); continue; }
    if (added.has(id)) continue;
    added.add(id); frag.append(box(id, groups.get(id)));
  }
  if (histShown >= order.length && order.length) frag.append(el('div', { class:'hist-end', text:t('start of the session') }));
  list.replaceChildren(frag); list.scrollTop = prevScroll;
  histIds = []; histSigs = []; histOrdered = null;
}

function renderHistory() {
  const list = $('#hist-list');
  const n = app.solves.length;
  syncHistCols();
  syncScrollbarGutter();
  /* A list only while there are solves in it. role="list" over the lone "no
     times yet" line is a list with no listitem in it, which assistive tech
     (and Lighthouse's aria-required-children) rightly calls broken. */
  if (!n) list.removeAttribute('role');
  else list.setAttribute('role', 'list');
  const grouped = app.solves.some(s => s.competitionSetId) || [...(app.competitionSets?.values() || [])].some(c => c.status === 'active' && c.sessionId === app.session.id);
  const setOnly = grouped && app.solves.every(s => s.competitionSetId);
  const headings = document.querySelector('.hist-cols');
  if (headings) headings.hidden = setOnly;
  if (setOnly) histSort = null;
  list.classList.toggle('has-competition-sets', grouped);
  if (!n && !grouped) {
    histShown = HIST_PAGE;
    histIds = [];
    histSigs = [];
    list.innerHTML = '';
    // Same device test as the hint under the digits: a phone has no spacebar.
    list.append(el('div', { class: 'hist-empty', text: movesMode()
      ? t('No attempts yet — press Start attempt.')
      : COARSE.matches ? t('No times yet — tap anywhere and go.')
      : t('No times yet — hold space and go.') }));
    return;
  }

  // Deleting solves must not leave the window pointing past the end, and a new
  // solve must not silently drop the oldest row you had scrolled to.
  histShown = Math.min(Math.max(histShown, HIST_PAGE), n);

  /* One rolling series per average column. rollingSeries is O(n x len) and this
     runs on every solve, so the columns are capped at three and nothing is
     computed for a column that is not on screen. */
  const cols = shownCols();
  histCtx = {
    best: { time: bestSingle(resultsFor(app.solves, false)), moves: bestSingle(resultsFor(app.solves, true)) },
    // The green edge marks the counting solves of the first average column —
    // the one nearest your times, and the one people read as "the" average.
    trim: trimmedIndices(app.solves, cols[0] || 5),
    series: cols.map((len) => {
      const values = rollingSeries(app.solves, len);
      const best = { time: null, moves: null };
      values.forEach((v, i) => {
        const key = isMoveResult(app.solves[i]) ? 'moves' : 'time';
        if (v !== null && (best[key] === null || v < best[key])) best[key] = v;
      });
      return { n: len, values, best };
    }),
  };
  if (grouped) {
    list.setAttribute('role', 'list');
    renderCompetitionHistoryGroups(list, histOrder());
    return;
  }

  /* A sorted list is rebuilt rather than diffed. The incremental path exists
     because solve order only ever changes at one end — which is exactly what
     sorting breaks — and the bookkeeping is cleared with it so the next
     unsorted render does not try to diff against a shuffled list. */
  if (histSort) {
    histIds = [];
    histSigs = [];
    histOrdered = histOrder();
    list.innerHTML = '';
    appendSortedRows(list, 0, Math.min(histShown, n));
    return;
  }
  histOrdered = null;

  const lo = n - histShown;
  const target = [];
  for (let i = n - 1; i >= lo; i--) target.push(app.solves[i].id);

  /* Reuse what is already on screen wherever the same solves are still in the
     same order. Once you have scrolled back through a few thousand rows, tearing
     the list down and rebuilding it for a penalty toggle cost two whole seconds;
     almost every row renders identically, so the honest amount of work is to
     find the handful that changed.

     The window only ever moves one way: new solves arrive at the top, and the
     oldest rows fall off the bottom when the window is already at its full
     length. So the check is "does the old list appear inside the new one,
     shifted down by `added` rows" — which covers a new solve, a penalty edit,
     and both at once. Anything else (a deletion in the middle, a different
     session) renumbers the rows and honestly does need rebuilding. */
  let added = histIds.length ? target.indexOf(histIds[0], 0) : -1;
  // A shift bigger than a page means the list has moved on entirely.
  if (added < 0 || added > HIST_PAGE) added = -1;
  const reusable = added >= 0 &&
    histIds.every((id, j) => j + added >= target.length || target[j + added] === id);

  const sigs = new Array(target.length);
  if (!reusable) {
    // Reading scrollTop forces a layout of every row on screen, which on a
    // five-thousand-row list is half a second on its own — so it is only ever
    // read on the path that actually destroys the scroll position.
    const prevScroll = list.scrollTop;
    const atTop = prevScroll < 8;
    list.innerHTML = '';
    appendHistoryRows(list, n - 1, lo, sigs);
    list.scrollTop = atTop ? 0 : prevScroll;
  } else {
    if (added > 0) {
      const frag = document.createDocumentFragment();
      for (let i = n - 1; i >= n - added; i--) {
        const d = historyRowData(i);
        sigs[n - 1 - i] = rowSig(d);
        frag.append(historyChip(i, d));
      }
      list.prepend(frag);
    }
    // Rows pushed off the bottom by the new arrivals.
    let spare = histIds.length + added - target.length;
    for (let k = list.children.length - 1; k >= 0 && spare > 0; k--) {
      const node = list.children[k];
      if (!node.classList.contains('solve-chip')) continue;
      node.remove();
      spare--;
    }

    // `children` is live and indexable, and the chips always come before the
    // end marker, so no second query is needed to reach row j.
    const kids = list.children;
    for (let j = added; j < target.length; j++) {
      const i = n - 1 - j;
      const d = historyRowData(i);
      const sig = rowSig(d);
      sigs[j] = sig;
      if (histSigs[j - added] === sig) continue;      // renders identically
      kids[j]?.replaceWith(historyChip(i, d));
    }
  }
  histIds = target;
  histSigs = sigs;

  // The marker only belongs there while the window really does reach solve #1.
  const end = list.querySelector('.hist-end');
  if (lo === 0 && !end) list.append(el('div', { class: 'hist-end', text: t('start of the session') }));
  else if (lo !== 0 && end) end.remove();
}

/* The panel gets narrower when the window does, or when the sidebar slider is
   dragged — so how many columns fit is re-measured then too, not only when a
   solve lands. */
let historyFitFrame = 0;
const remeasureHistory = () => {
  if (historyFitFrame) return;
  historyFitFrame = requestAnimationFrame(() => {
    historyFitFrame = 0;
    syncHistFit();
  });
};

/** Grow the window when the scroll reaches the oldest row on screen. */
function wireHistoryScroll() {
  const list = $('#hist-list');
  if (!list) return;
  let width = 0;
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    if (width) remeasureHistory();
  }).observe(list);
  list.addEventListener('scroll', () => {
    const n = app.solves.length;
    if (histShown >= n) return;
    if (list.scrollHeight - list.scrollTop - list.clientHeight > 300) return;
    if (list.classList.contains('has-competition-sets')) {
      histShown = Math.min(histShown + HIST_PAGE, n); renderHistory(); return;
    }
    if (histSort) {
      const from = histShown;
      histShown = Math.min(histShown + HIST_PAGE, n);
      appendSortedRows(list, from, histShown);
      return;
    }
    const from = n - histShown - 1;
    histShown = Math.min(histShown + HIST_PAGE, n);
    const to = n - histShown;
    appendHistoryRows(list, from, to, histSigs, histIds.length);
    for (let i = from; i >= to; i--) histIds.push(app.solves[i].id);
  }, { passive: true });
}

/** Mark which column the list is ordered by. */
function syncSortHeaders() {
  document.querySelectorAll('.hist-cols [data-sort]').forEach((b) => {
    b.classList.toggle('sorted', b.dataset.sort === histSort);
    b.setAttribute('aria-pressed', String(b.dataset.sort === histSort));
  });
}

/* The grid is shared by the heading row and every solve chip, and the number of
   average columns is now a setting — so the template lives in a custom property
   rather than being written out twice in the stylesheet. The touch variant
   drops the reconstruct column, which has no hover to reveal it. */
function applyHistGrid(count) {
  const panel = $('#panel-times');
  if (!panel) return;
  const avg = t(' var(--ao-col)').repeat(count);
  // Wide enough for the longest solve number: a flat 24px holds three digits,
  // and "10000" ran into the time beside it. .45rem is one .68rem mono digit
  // plus a little slack.
  const idx = `max(24px, ${String(app.solves.length).length * .45}rem)`;
  // --idx-col: the stylesheet folds the solve-number column away on the narrowest phones.
  panel.style.setProperty('--hist-grid', `var(--idx-col, ${idx}) minmax(0, 1fr)${avg} 20px`);
  panel.style.setProperty('--hist-grid-touch', `var(--idx-col, ${idx}) minmax(0, 1fr)${avg}`);
}

/** One average column heading: a sort button, and a pencil that changes it. */
function avgHeading(n) {
  // A three-solve "average" trims nothing, so in an event scored by mean of
  // three it is the mo3 and is named as one.
  const name = (movesStats() && n === 3) ? 'mo3' : `ao${n}`;
  const sort = el('button', {
    type: 'button', class: 'col-sort', 'data-sort': `avg${n}`,
    title: t('Sort by {name} — click again for solve order', { name }), text: name,
  });
  const edit = el('button', {
    type: 'button', class: 'col-edit', 'data-edit': String(n),
    title: t('Show a different average here — anything from ao{n} up', { n: AVG_MIN }),
    'aria-label': t('Change the ao{n} column', { n }), text: '✎',
  });
  return el('span', { class: 'col-avg' }, sort, edit);
}

/**
 * Swap a heading for a number box, so the column can be any average you like.
 *
 * The list was born with one hard-coded ao5 beside the times; an ao12 next to
 * it covers most people and nobody else, so which averages are shown is asked
 * rather than assumed. Enter commits, Escape and clicking away put the heading
 * back, and a number that is not an average at all is refused rather than
 * quietly rounded into one.
 */
function editAvgColumn(cell, n) {
  editAverage(cell, n, {
    getValues: avgCols,
    onCommit: value => {
      // Keep the chosen sort attached to the column that was edited.
      if (histSort === `avg${n}`) histSort = `avg${value}`;
      app.setSetting('histAvgCols', avgCols().map(c => c === n ? value : c));
    },
  });
}

/* Which columns the heading row is currently showing, so a render only rebuilds
   it when the answer has changed — restoring settings or importing a backup can
   change it without going through the editor. */
let histColsSig = null;
// The digit count is in it too, so the number column widens at 1000, 10000…
const histColsKey = () => `${shownCols().join(',')}|${String(app.solves.length).length}`;

function syncHistCols() {
  if (histColsKey() === histColsSig) { syncSortHeaders(); return; }
  renderHistCols();
}

/** Build the heading row from the columns the settings ask for. */
function renderHistCols() {
  const host = document.querySelector('.hist-cols');
  if (!host) return;
  const cols = shownCols();
  histColsSig = histColsKey();
  applyHistGrid(cols.length);
  // Sorting by a column someone has edited away falls back to solve order.
  if (histSort && histSort !== 'time' && !cols.includes(Number(histSort.slice(3)))) histSort = null;
  host.replaceChildren(
    el('span'),
    el('button', {
      type: 'button', 'data-sort': 'time',
      title: t('Sort by time — click again for solve order'), text: 'time',
    }),
    ...cols.map(avgHeading),
    el('span'),
  );
  syncSortHeaders();
}

function wireHistorySort() {
  const cols = document.querySelector('.hist-cols');
  if (!cols) return;
  cols.addEventListener('click', (e) => {
    const pencil = e.target.closest('[data-edit]');
    if (pencil) {
      editAvgColumn(pencil.parentElement, Number(pencil.dataset.edit));
      return;
    }
    const btn = e.target.closest('[data-sort]');
    if (!btn) return;
    // Pressing the column the list is already sorted by puts it back in solve
    // order, which is the way out and the same gesture that got you here.
    histSort = btn.dataset.sort === histSort ? null : btn.dataset.sort;
    resetHistoryWindow();
    renderHistory();
  });
  renderHistCols();
}

/* Plugging a keyboard into a tablet, or the browser's own device emulation,
   changes the answer after boot — so the hint is re-read rather than baked in
   once. */
const COARSE = matchMedia('(pointer: coarse)');
COARSE.addEventListener('change', () => { updateHint(); renderHistory(); });

/** The hint under the digits states what starts a solve on this device. */
function updateHint() {
  const node = $('#timer-hint');
  if (!node) return;
  // renderAll calls this after every solve, so the virtual cube's hint has to
  // live here too or the first solve replaces it with a spacebar one.
  if (virtualLive()) { node.innerHTML = VIRTUAL_HINT; return; }
  // On a touch screen there is no spacebar, so naming one is worse than saying
  // nothing. Same two states, described with the input the device actually has.
  if (COARSE.matches) {
    node.innerHTML = app.settings.holdTime > 0
      ? t('hold anywhere, release to start')
      : t('tap anywhere, release to start');
    return;
  }
  node.innerHTML = app.settings.holdTime > 0
    ? t('hold <kbd>space</kbd>, release to start')
    : t('tap <kbd>space</kbd>, release to start');
}

function updateLabels() {
  const ev = eventOf(app.settings.event);
  const mode = modeOf(app.settings.mode);
  $('#event-label').textContent = ev.name;
  $('#mode-label').textContent = mode.name;
  $('#session-label').textContent = app.session.name;
  $('#btn-mode').classList.toggle('active-mode', app.settings.mode !== 'wca');
  $('#hist-title').textContent = t('Times · {event}', { event: ev.short });
  // With no WebGL the preview is always the flat drawing (cube.js), whatever the setting says.
  const shown = hasWebGL() ? app.settings.cubeView : '2D';
  $$(t('#view-toggle button')).forEach(b => b.classList.toggle('on', b.dataset.view === shown));
}

/* =========================================================
   Solve context menu
   ========================================================= */
function solveMenu(solve, anchor) {
  // A phone gets the whole menu as a sheet from the bottom of the screen.
  if (phoneShell?.on()) return phoneShell.openSolveSheet(solve);
  const setPenalty = async (p) => {
    if (solve.competitionSetId) solve.penaltyUpdatedAt=Date.now();
    solve.penalty = solve.penalty === p ? 'none' : p;
    await Solves.put(solve).catch(error => console.warn('[db] edit retained for recovery', error));
    sharePenalty(solve);
    renderAll();
    syncTimerDisplay();
  };
  const tps = virtualTps(solve);
  popover(anchor, [
    ...(solve.competitionSetId ? [{ title: t('Competition Mode · attempt {n}', {n:solve.competitionAttempt}) }] : []),
    { title: `#${app.solves.indexOf(solve) + 1} · ${fmtResult(eff(solve), isMoveResult(solve))}` },
    ...(tps === null ? [] : [{ title: t('{turns} turns · {tps} TPS', { turns: solve.virtualTurns, tps: tps.toFixed(2) }) }]),
    { label: t('No penalty'), on: solve.penalty === 'none', onSelect: () => setPenalty('none') },
    { label: '+2', badge: '2', on: solve.penalty === '+2', onSelect: () => setPenalty('+2') },
    { label: 'DNF', badge: 'D', on: solve.penalty === 'DNF', onSelect: () => setPenalty('DNF') },
    { sep: true },
    /* A Fewest Moves result is a solution, not a time, so the solution is
       the thing this menu is opened to look at — including on a DNF, where
       it is the only way to find out what went wrong. */
    ...(solve.fmcSolution ? [
      { sep: true },
      { title: solve.fmcNotes ? t('Solution · {notes}', { notes: solve.fmcNotes }) : t('Solution') },
      { node: el('div', { class: 'pop-solution', text: solve.fmcSolution }) },
      { label: t('Copy solution'), onSelect: () => copyToast(solve.fmcSolution, 'Solution') },
      { sep: true },
    ] : []),
    ...(solve.smartCube ? [{ label: t('Open smart cube analysis'), onSelect: () => app.openSmartAnalysis(solve) }] : []),
    { label: t('Copy scramble'), badge: '', onSelect: () => copyToast(solve.scramble, 'Scramble') },
    { label: t('Share as a card'), badge: 'S', onSelect: () => app.shareSolveCard(solve) },
    ...(hasReplay(solve.id) ? [{ label: t('Watch replay'), badge: 'W', onSelect: () => openReplay(solve) }] : []),
    { label: solve.comment ? t('Edit comment') : t('Add comment'), badge: 'C', onSelect: () => commentOn(solve) },
    { label: t('Repeat this scramble'), badge: 'R', onSelect: () => repeatScramble(solve) },
    /* Reconstruction only understands a 3x3, so a relay offers its 3x3 legs
       one by one and nothing else — a "reconstruct" that opened a 5x5
       scramble in a 3x3 workbench would just be broken. */
    ...(solve.relay?.length
      ? solve.relay
          .map((p, i) => ({ p, i }))
          .filter(({ p }) => p.event === '333' || p.event === '333oh')
          .map(({ p, i }) => ({
            label: t('Reconstruct puzzle {i} ({event})', { i: i + 1, event: eventOf(p.event).short }),
            onSelect: () => reconstructSolve(solve, p.scramble),
          }))
      : [{ label: solve.recon ? t('Open the reconstruction') : t('Reconstruct this solve'), badge: 'Y', onSelect: () => reconstructSolve(solve) }]),
    // Offered, never automatic: a DNF you already know the cause of does not
    // need a dialog thrown at it the moment you press D.
    ...(solve.penalty === 'DNF' && solve.bld?.edges ? [{
      label: t('Diagnose this DNF'),
      onSelect: () => openPanel(t('DNF post-mortem'), 'buildPostMortem', { wide: true }, app, solve),
    }] : []),
    // Any solve with phases recorded gets its breakdown right here — the zone
    // under the clock only ever shows the one you just did, so this is the
    // only way back into an older solve's split.
    ...(solve.phases?.length ? [
      { sep: true },
      { title: t('Phase breakdown') },
      { node: el('div', { class: 'phase-row pop-phases' }, ...solve.phases.map((ms, i) =>
          el('div', { class: 'phase-chip' }, el('b', { text: `P${i + 1}` }), el('i', { text: fmt(ms) })))) },
    ] : []),
    /* Expanding a relay solve: what each puzzle took, and the scramble it was
       done on. The scrambles are here rather than one dialog away because the
       joined copy above is the only other place they exist. */
    ...(solve.relay?.length ? [
      { sep: true },
      { title: t('Relay · {events}', { events: solve.relay.map(p => eventOf(p.event).short).join(' · ') }) },
      { node: el('div', { class: 'relay-legs' }, ...solve.relay.map((p, i) =>
          el('div', { class: 'relay-leg' },
            el('div', { class: 'rl-head' },
              el('b', { text: `${i + 1}. ${eventOf(p.event).short}` }),
              el('i', { text: Number.isFinite(p.splitMs) ? fmt(p.splitMs) : '—' })),
            el('div', { class: 'rl-scramble', text: p.scramble })))) },
    ] : []),
    { sep: true },
    ...(solve.competitionSetId ? [{ label: t('Open Competition average · whole-set deletion only'), onSelect: () => app.openCompetitionSet(solve.competitionSetId) }] : [{ label: t('Delete solve'), badge: 'Del', onSelect: () => deleteThrottled(solve) }]),
  ]);
}
app.solveMenu = solveMenu;

/**
 * Put an old scramble back on the board so it can be solved again. The next
 * solve records this scramble, which is the whole point — "show it" without
 * arming it would just be a picture.
 */
async function repeatScramble(solve) {
  if (competitionTiming()) { toast(t('Leave the Competition view before repeating another scramble')); return; }
  if (!solve.scramble) { toast('That solve has no scramble saved'); return; }
  timer.reset();
  /* A skewb trainer scramble is written in its algorithms' notation, and the
     preview needs it translated — which needs that set's puzzle loaded. */
  await loadSetFor(solve.mode);
  const preview = previewOf(solve.mode, solve.scramble) || undefined;
  showScramble({
    scramble: solve.scramble, caseId: solve.caseId, caseName: solve.caseName, preview,
    /* A relay solve stores one scramble per puzzle, so repeating it has to put
       the legs back as legs — handing the joined text over as a single
       scramble would leave the rail empty and the preview on the wrong puzzle. */
    ...(solve.relay?.length
      ? { parts: solve.relay.map(p => ({ event: p.event, scramble: p.scramble })) }
      : {}),
  });
  toast(t('Repeating solve #{n}', { n: app.solves.indexOf(solve) + 1 }), { kind: 'good' });
}
app.repeatScramble = repeatScramble;

function commentOn(solve) {
  const text = prompt(t('Comment on this solve'), solve.comment || '');
  if (text === null) return;
  solve.comment = text;
  Solves.put(solve).then(() => toast('Comment saved')).catch(error => console.warn('[db] comment retained for recovery', error));
}

/**
 * Deleting is one key away from the times list, and holding the key down used
 * to walk backwards through the session a solve per keyrepeat — a whole run
 * gone before your finger came off. One deletion per cooldown, and a held key
 * simply does nothing after the first.
 */
const DELETE_COOLDOWN_MS = 600;
let lastDeleteAt = 0;

function deleteThrottled(solve) {
  const now = performance.now();
  if (now - lastDeleteAt < DELETE_COOLDOWN_MS) return false;
  lastDeleteAt = now;
  deleteSolve(solve);
  return true;
}

async function deleteSolve(solve) {
  if (solve.competitionSetId) { toast(t('Competition attempts belong to a set. Delete the entire average.'), { hold: true }); return; }
  const i = app.solves.indexOf(solve);
  if (i === -1) return;
  const capture = solve.smartCube ? await SmartCaptures.get(solve.id) : null;
  try { await Solves.del(solve.id); } catch (error) { console.warn('[db] deletion retained for retry', error); return; }
  const wasShown = shownSolve() === solve;
  app.solves.splice(i, 1);
  app.lastDeleted = { solves: [solve], captures: capture ? [capture] : [], sessionId: app.session.id, label: t('1 solve') };
  app.sessionCounts.set(app.session.id, app.solves.length);
  renderAll();
  if (wasShown) void solveMotion.play('delete', () => syncTimerDisplay({ fromMotion: true }));
  else syncTimerDisplay();
  toast(t('Deleted {what} — Ctrl+Z', { what: eff(solve) === DNF ? 'DNF' : fmt(eff(solve)) }), {
    action: 'undo',
    onAction: undoDelete,
  });
}

/**
 * Put back whatever was last removed — one solve or a whole cleared session.
 *
 * The record lives on `app`, not inside the toast that announces it, so the
 * message can disappear in a second while the undo itself stays available for
 * as long as you have not deleted something else.
 */
async function undoDelete() {
  const rec = app.lastDeleted;
  if (!rec) { toast('Nothing to undo'); return; }
  // Smart replay undo is a copy with a fresh identity: durable cloud deletion
  // markers continue to reject delayed uploads of the deleted original.
  for (const capture of rec.captures || []) {
    const solve = rec.solves.find(s => s.id === capture.id); if (!solve) continue;
    const id = uid(); solve.id = id; solve.smartCube = { ...solve.smartCube, captureId:id };
    capture.id = capture.solveId = id;
    try { await Solves.put(solve,capture); } catch(error) { console.warn('[db] restore retained for retry',error); return; }
  }
  try { await Solves.putMany(rec.solves); } catch (error) { console.warn('[db] restore retained for retry', error); return; }
  app.lastDeleted = null;
  // Restoring into a session you have since navigated away from would silently
  // do nothing on screen, so only splice it back in when it belongs here.
  if (rec.sessionId === app.session.id) {
    app.solves = app.solves.concat(rec.solves).sort((a, b) => a.createdAt - b.createdAt);
    lastStats = {};
    resetHistoryWindow();
    renderAll();
    syncTimerDisplay();
  }
  app.sessionCounts.set(rec.sessionId, (app.sessionCounts.get(rec.sessionId) || 0) + rec.solves.length);
  toast(t('Restored {what}', { what: rec.label }));
}

/* =========================================================
   Sessions
   ========================================================= */
async function refreshCounts() {
  app.sessionCounts = await Solves.countsBySession();
}

let loadingSession = null;
async function loadSessionSolves(session) {
  const request = loadingSession = {};
  app.solves = [];
  try {
    const solves = await Solves.bySession(session.id);
    if (loadingSession !== request || app.session.id !== session.id) return false;
    app.solves = solves;
    lastStats = {};
    resetHistoryWindow();
    syncTimerDisplay();
    return true;
  } finally {
    if (loadingSession === request) loadingSession = null;
  }
}

app.switchSession = async (id, { keepVirtual = false } = {}) => {
  smartCube?.interrupt('Session changed');
  let s = app.sessions.find(x => x.id === id);
  if (!s || (s.virtual && competing())) return;
  if (keepVirtual && !s.virtual && app.settings.inputMode === 'virtual' && virtualSize(s.event || app.settings.event)) {
    s = sessionFor(s.event || app.settings.event, true);
    id = s.id;
  }
  /* Whether the scramble on screen is about to become the wrong one. Read
     before the switch, because after it app.settings.event is already the new
     session's — and a relay set takes seconds to make, so leaving the previous
     session's scramble sitting there invites you to solve it. */
  if (competitionTiming() && id !== app.session.id) await leaveCompetition();
  const changedEvent = !!s.event && s.event !== app.settings.event;
  const wasRelay = relayOn();
  const wasVirtual = document.body.dataset.input === 'virtual' || virtualLive();
  if (s.virtual) {
    if (!app.session.virtual) app.settings.virtualReturnSession = app.session.id;
    app.settings.inputMode = 'virtual';
  } else if (!competing() && app.settings.inputMode === 'virtual' && virtualSize(s.event || app.settings.event)) {
    app.settings.inputMode = 'timer';
  }
  if (wasVirtual || s.virtual) timer?.reset();
  selectSession(app, s);
  if (s.event) { app.settings.event = s.event; syncEventConfig(); }
  if (wasVirtual || s.virtual || document.body.dataset.input !== inputMode()) applyInputMode(false);
  if (!await loadSessionSolves(s)) return;
  if (changedEvent) {
    timer.reset();
    app.scrambleHistory = [];
    const ev = eventOf(s.event);
    cube.configure(ev.puzzle, modeOf(app.settings.mode).view || app.settings.cubeView);
    if (dailyCtl()?.engaged) dailyCtl().setEvent(s.event);
  }
  const saved = persist({ immediate: true });
  // Two relay sessions are the same event and different puzzle lists, so the
  // event alone does not settle whether the scramble has to be thrown away.
  refreshQueue(); nextScramble({ clear: changedEvent || wasRelay || relayOn() });
  renderAll();
  await saved;
  await app.competitionContextChanged?.();
  if (app.session.id === id) toast(t('Switched to {name}', { name: s.name }));
};

app.toggleSessionPin = id => {
  const pins = new Set(app.settings.pinnedSessions);
  if (!pins.delete(id)) pins.add(id);
  app.settings.pinnedSessions = app.sessions.filter(s => pins.has(s.id)).map(s => s.id);
  persist({ immediate: true });
};

app.newSession = async (event = app.settings.event, virtual = virtualLive()) => {
  const prefix = (virtual ? 'Virtual · ' : '') + eventOf(event).short;
  const names = new Set(app.sessions.map(s => s.name));
  let n = app.sessions.filter(s => s.event === event && !!s.virtual === virtual).length + 1;
  while (names.has(prefix + ' · ' + n)) n++;
  const s = {
    id: uid(), name: prefix + ' · ' + n, event,
    createdAt: Date.now(), order: app.sessions.length,
    ...(virtual ? { virtual: true } : {}),
    ...(eventOf(event).relay && relayList() ? { relay: [...relayList()] } : {}),
  };
  await Sessions.put(s);
  app.sessions.push(s);
  await app.switchSession(s.id);
};

/**
 * Put a relay on a session and go there.
 *
 * The list belongs to the session and nowhere else, which is what makes two
 * relays impossible to average together. Editing one in place is only allowed
 * while it has no solves — past that the times on record were done against a
 * different set of puzzles, and quietly relabelling them would be a lie — so
 * every other case gets a session of its own, named after the relay.
 */
app.startRelay = async (list, { reuse = false, name: given = '' } = {}) => {
  const relay = [...list];
  // A preset's own name ("2–5 relay") when the builder recognised one.
  const name = given || relayLabel(relay);
  let s = app.session;
  if (reuse && eventOf(s.event).relay && !app.solves.length) {
    s.relay = relay;
    s.name = name;
    await Sessions.put(s);
  } else {
    s = {
      id: uid(), name, event: 'custom', relay,
      createdAt: Date.now(), order: app.sessions.length,
    };
    await Sessions.put(s);
    app.sessions.push(s);
  }
  app.settings.event = 'custom';
  relayPos = 0; relaySplits = []; relayShown = null; relayAll = false;
  app.scrambleHistory = [];
  await app.switchSession(s.id);
  updateLabels();
  return s;
};

/** Can the session in front of you have its relay edited, or does it need a new one? */
app.relayEditable = () => eventOf(app.session?.event).relay && !app.solves.length;

app.saveSession = async (s) => { await Sessions.put(s); updateLabels(); };

/* ---------------- race mode plumbing ----------------
   Four small favours race.js asks of the app, kept here rather than reaching
   into main.js's internals from the other side of the lazy import. */

/**
 * Park a room's solves in a session of their own.
 *
 * A race is somebody else's scramble at somebody else's pace, and folding it
 * into the averages you are trying to read is how a practice session stops
 * meaning anything. The times are still saved, still browsable, still yours —
 * just filed under the room they happened in.
 */
app.enterRaceSession = async (roomId, name = `Race · ${roomId}`) => {
  if (!app.settings.raceOwnSession || !roomId) return;
  let s = app.sessions.find(x => x.name === name && x.event === app.settings.event);
  if (!s) {
    s = { id: uid(), name, event: app.settings.event, createdAt: Date.now(), order: app.sessions.length, race: true };
    await Sessions.put(s);
    app.sessions.push(s);
  }
  if (app.session.id !== s.id) {
    /* In settings, not on the app object. A reload wipes anything held in
       memory, and the session itself survives it — so the tab came back up
       still filed under "Race · XXXX", with no room, no panel and no way back
       to your own session except finding it in the drawer by hand. Persisting
       where you came from is what lets restoreFromRace put you back. */
    app.setSetting('raceReturnSession', app.session.id);
    await app.switchSession(s.id);
  }
};

/** ...and put you back where you were when you leave. */
app.leaveRaceSession = async () => {
  const back = app.settings.raceReturnSession;
  app.setSetting('raceReturnSession', null);
  if (back && back !== app.session.id && app.sessions.some(x => x.id === back)) {
    await app.switchSession(back, { keepVirtual: true });
    return true;
  }
  return false;
};

/**
 * A reload is not a race.
 *
 * Nothing rejoins a room on its own — the invite link is stripped from the
 * address bar precisely so it cannot — so a tab that comes back up in a race
 * session is in the leftovers of a race, not in one. Put it back where it
 * started before anything is drawn, so "reload" means what people expect it
 * to mean: out.
 *
 * Runs while the session is still only being chosen, before anything has been
 * loaded off the back of it — so it is a change of mind about which session to
 * open, not a switch away from one, and it costs nothing and says nothing. A
 * ?race= link later in the boot joins its room and takes the tab back into the
 * room's session, this time with a room behind it.
 */
function restoreFromRace() {
  if (!app.session?.race) return;
  const back = app.settings.raceReturnSession;
  const target = (back && app.sessions.find(x => x.id === back))
    || app.sessions.find(x => !x.race);
  app.settings.raceReturnSession = null;
  if (!target || target.id === app.session.id) return;
  selectSession(app, target);
  if (target.event) app.settings.event = target.event;
}

/** The race panel builds itself on first use, so the tile system meets it late. */
app.registerRaceTile = () => { applyTiles(app.settings); applyTheme(app.settings); measureLayout(); };

/* Debounced: the race panel re-renders on a one-second tick, and measureLayout
   is three passes plus a settle timer every time it runs. */
app.refreshLayout = debounce(() => measureLayout(), 200);

/** Open a room by code, fetching race.js on the way. */
app.joinRace = async (code) => {
  let m;
  try { m = await loadRace(); }
  catch (err) { return lazyFailed(t('race mode'), err); }
  const ctl = m.getRace(app);
  try {
    const id = await ctl.join(code);
    toast(t('Joined {room}', { room: id }), { kind: 'good' });
  } catch (err) {
    console.error('[race] join failed:', err);
    toast(err?.message === 'room-full' ? t('That room is full')
      : err?.message === 'banned' ? ctl.matchErrorText(err)
      : err?.message === 'race-off' ? (getConfig('race', 'message') || t('New race rooms are switched off for now'))
        : err?.message === 'read-only' ? (readOnlyText() || 'Could not join that room')
          : 'Could not join that room', { kind: 'bad' });
  }
};

app.deleteSession = async (id) => {
  const sets = (await (await import('./db.js')).CompetitionSets.all()).filter(c => c.sessionId === id);
  if (sets.length && !await confirmToast(t('Deleting this session also removes {n} Competition sets and all their local replays. This cannot be undone.', { n: sets.length }), t('Delete session'), { timeout: 15000 })) return false;
  if (competitionTiming()) await leaveCompetition();
  await Solves.clearSession(id);
  await Sessions.del(id);
  if (sets.length) { await app.competitionRefresh(); await (await import('./competition-replay.js')).cleanupCompetitionMedia(); }
  if (app.settings.pinnedSessions?.includes(id)) app.toggleSessionPin(id);
  app.sessions = app.sessions.filter(s => s.id !== id);
  app.sessionCounts.delete(id);
  if (app.session.id === id) await app.switchSession(app.sessions[0].id);
};

async function clearSession() {
  const sessionSets = (await (await import('./db.js')).CompetitionSets.all()).filter(c=>c.sessionId===app.session.id);
  if (!app.solves.length && !sessionSets.length) { toast('Session is already empty'); return; }
  if (!await confirmToast(t('Delete all {n} solves in "{name}"?', { n: app.solves.length, name: app.session.name }), t('clear it'))) return;
  const hasCompetition = app.solves.some(s => s.competitionSetId) || sessionSets.length > 0;
  if (hasCompetition && !await confirmToast(t('This also removes every Competition set and its local replays. Whole-set deletion cannot be undone.'), t('Clear session'), { timeout: 15000 })) return;
  if (hasCompetition) await leaveCompetition();
  const backup = [...app.solves];
  const captures = (await Promise.all(backup.filter(s=>s.smartCube).map(s=>SmartCaptures.get(s.id)))).filter(Boolean);
  await Solves.clearSession(app.session.id);
  app.solves = [];
  app.sessionCounts.set(app.session.id, 0);
  resetHistoryWindow();
  lastStats = {};
  renderAll();
  syncTimerDisplay();
  app.lastDeleted = hasCompetition ? null : {
    solves: backup,
    sessionId: app.session.id,
    label: t('{n} solves', { n: backup.length }),
  };
  if (hasCompetition) {
    await app.competitionRefresh();
    await (await import('./competition-replay.js')).cleanupCompetitionMedia();
    toast(t('Session and Competition sets cleared'));
  } else toast(t('Cleared {n} solves — Ctrl+Z', { n: backup.length }), { action: 'undo', onAction: undoDelete });
}


/* =========================================================
   Input source — spacebar, typed, or a Stackmat on the aux jack
   ========================================================= */

/**
 * True when the keyboard/touch timer should be live at all.
 *
 * Race mode holds this shut between submitting your time and the next round
 * opening. Both the keyboard and the pointer path go through here, so it is
 * the one place that has to know — and it is also what stops a second attempt
 * being timed against a scramble you have already sent a result for.
 *
 * Fewest Moves has no spacebar timer at all: the result is a move count, and
 * a stray press that recorded a 0.4-second "solve" in the middle of an hour's
 * work would be the worst possible way to lose an attempt.
 */
const timerInputLive = () => !app.layoutEditor?.editing && inputMode() === 'timer' && !movesMode()
  && !loadingSession && !raceCtl()?.locked() && !dailyCtl()?.locked();

/* The virtual cube is only a cube for 2x2 to 7x7. Chosen on any other event it
   falls back to the spacebar, rather than leaving that event with no way to time. */
function inputMode() {
  /* The Scramble of the Day and a race take a timed solve only — a typed time
     there would be a time nobody did — so in either it is the spacebar, or a
     Stackmat when that place's own Stackmat button says so. inputMode itself
     is never touched: leaving puts your usual input back. */
  const where = competing();
  if (where) return competeInputMode(where) === 'stackmat' && featureOn('stackmat') ? 'stackmat' : 'timer';
  const m = app.settings.inputMode || 'timer';
  // A Stackmat switched off from the admin console (features.stackmat): the keyboard, until it is back.
  if (m === 'stackmat' && !featureOn('stackmat')) return 'timer';
  return m === 'virtual' && !virtualSize(app.settings.event) ? 'timer' : m;
}
app.inputMode = () => inputMode();
app.stackmatOff = () => featureOff('stackmat', t('Stackmat input is switched off for now'));

/** Where a timed-only attempt is under way: the SOTD window ('sotd'), a race room ('race'), or null. */
const competing = () => (dailyCtl()?.engaged ? 'sotd' : raceCtl()?.inRoom ? 'race' : null);
/* Each keeps its own choice: a mat for the daily attempt says nothing about races. */
const COMPETE_INPUT = { sotd: 'sotdInput', race: 'raceInput' };
/** That place's choice from its Stackmat button, or else a Stackmat if that is what you use anyway. */
const competeInputMode = (where) => app.settings[COMPETE_INPUT[where]]
  || (app.settings.inputMode === 'stackmat' ? 'stackmat' : 'timer');
/* A Stackmat ignores timerInputLive, so the windows that shut the timer have
   to shut the mat too: in the SOTD window after your time is in, a mat solve
   was otherwise an ordinary solve on top of the "already done" line. */
const stackmatShut = () => !!(loadingSession || $('.sotd-intro') || app.layoutEditor?.editing || raceCtl()?.locked() || dailyCtl()?.locked());

/** Re-apply the input source only when the one running is not the one there should be. Never mid-solve. */
function syncInputMode() {
  if (document.body.dataset.input === inputMode()) { syncStackmatButtons(); return; }
  if (timerIdle()) applyInputMode(false);
  else timer.addEventListener('state', function again() {
    if (!timerIdle()) return;
    timer.removeEventListener('state', again);
    syncInputMode();
  });
}
// race.js: entering or leaving a room.
app.syncInputMode = syncInputMode;

/* The Stackmat buttons — the SOTD bar's pill and the race panel's: lit when
   that place times on a mat, hidden where there is no mat to be had (switched
   off, or no audio input at all), and shut mid-attempt like the camera. */
function syncStackmatButtons() {
  const usable = featureOn('stackmat') && !!navigator.mediaDevices?.getUserMedia;
  const b = $('#sotd-stackmat');
  if (b) {
    b.hidden = !usable;
    const on = competeInputMode('sotd') === 'stackmat';
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = !timerIdle();
    b.title = on ? t('Timing today’s scramble on a Stackmat') : t('Time today’s scramble on a Stackmat');
    const label = b.querySelector('.sotd-sm-label');
    if (label) label.textContent = on ? t('Stackmat on') : t('Stackmat');
  }
  for (const r of document.querySelectorAll('.race-stackmat')) {
    r.hidden = !usable;
    const on = competeInputMode('race') === 'stackmat';
    r.classList.toggle('on', on);
    r.setAttribute('aria-pressed', String(on));
    r.disabled = !timerIdle();
    r.textContent = on ? t('Stackmat on') : t('Stackmat');
    r.title = on ? t('Racing on a Stackmat') : t('Race on a Stackmat');
  }
}
app.syncStackmatButtons = syncStackmatButtons;

const STACKMAT_PANEL = {
  sotd: { blurb: 'Time today’s scramble on a Stackmat plugged into a mic socket.', sub: 'for today’s scramble. Off, it is the spacebar', off: 'Today’s scramble is on the spacebar' },
  race: { blurb: 'Race on a Stackmat plugged into a mic socket.', sub: 'for races. Off, it is the spacebar', off: 'Racing on the spacebar' },
};

/* Like the camera, the button opens a small panel: that place's Stackmat on
   or off, and which input its cable is in. */
async function openStackmatPanel(where, anchor) {
  if (!timerIdle()) return;
  let m;
  try { m = await loadPanels(); }
  catch (err) { return lazyFailed(t('the Stackmat settings'), err); }
  const words = STACKMAT_PANEL[where];
  const node = el('div', { class: 'cam-panel' },
    el('div', { class: 'cam-panel-head' },
      el('b', { text: t('Stackmat') }),
      el('span', { text: t(words.blurb) })),
    m.stackmatControls(app, { place: {
      sub: t(words.sub),
      on: () => competeInputMode(where) === 'stackmat',
      set: (v) => {
        app.setSetting(COMPETE_INPUT[where], v ? 'stackmat' : 'timer');
        if (!v) toast(t(words.off));
      },
    } }));
  setTimeout(() => popover(anchor, [{ node }], { minWidth: 360 }), 0);
}
// race.js: its panel's button.
app.openRaceStackmat = (anchor) => openStackmatPanel('race', anchor);

function wireSotdStackmat() {
  const b = $('#sotd-stackmat');
  b?.addEventListener('click', () => openStackmatPanel('sotd', b));
  timer.addEventListener('state', syncStackmatButtons);
  syncStackmatButtons();
}
const virtualLive = () => inputMode() === 'virtual';

const VIRTUAL_HINT = 'turn to start &middot; <kbd>space</kbd> inspection &middot; <kbd>esc</kbd> reset';

/** What the timer area shows for the input in use. Also runs on every event change. */
function applyInputView() {
  const mode = inputMode();
  document.body.dataset.input = mode;
  const form = $('#manual-entry');
  const bar = $('#stackmat-bar');
  if (form) form.hidden = mode !== 'manual';
  if (bar) bar.hidden = mode !== 'stackmat';
  if (timer) {
    syncGanTimer ??= ganTimerInput(timer, () => inputMode() === 'gan' && !movesMode()
      && !stackmatShut() && !modalOpen() && !!app.scramble?.scramble);
    syncGanTimer(mode === 'gan' && !movesMode());
  }
  const hint = $('#timer-hint');
  if (hint) hint.hidden = mode !== 'timer' && mode !== 'virtual';
  updateHint();
  syncStackmatButtons();
  $('#vcube-wrap').hidden = mode !== 'virtual';
  if (mode !== 'virtual' && drawerOpen() && $('#drawer .vcube-settings')) closeDrawer();
  $('#smart-cube-wrap').hidden = mode !== 'smart';
  if (mode === 'smart') loadSmartCube().then(c => c.sync()).catch(err => toast(err.message, { kind: 'bad' }));
  else smartCube?.sync();
  if (mode === 'virtual') {
    loadVcube().then(resetVcube).catch((err) => {
      console.warn('[vcube] could not start', err);
      toast('The virtual cube could not load', { kind: 'bad' });
    });
  } else dropVcube();
}

function applyInputMode(changed) {
  const mode = inputMode();
  const sessionUpdate = syncVirtualSession();
  applyInputView();

  // Anything half-armed on the old source has to go, or a stale hold survives
  // the switch and starts a solve nobody asked for.
  smartCube?.sync();
  timer?.reset();

  if (mode === 'stackmat') startStackmat();
  else stackmat?.stop();
  syncReplay();                       // replay sound chooses its mic again, Stackmat or not

  if (mode === 'manual') setTimeout(() => $('#manual-input')?.focus(), 0);
  else $('#manual-input')?.blur();

  if (changed && app.settings.inputMode === 'virtual' && mode !== 'virtual' && !competing()) {
    toast(t('The virtual cube is 2x2 to 7x7 — {event} stays on the spacebar', { event: eventOf(app.settings.event).short }), { long: true });
  }
  sessionUpdate.then((moved) => {
    if (!moved) return;
    renderAll();
    if (changed) toast(t(virtualLive() ? 'Virtual solves go in {name}' : 'Back to {name}', { name: app.session.name }));
  }).catch(err => console.warn('[vcube] session switch failed', err));
}
app.applyInputMode = applyInputMode;

let smartCube = null;
const loadSmartCube = lazy(async () => {
  const { SmartCubeController } = await import('./smart-cube.js');
  const { currentUser } = await import('./sync-auth.js');
  smartCube = new SmartCubeController({ host: $('#smart-cube-wrap'), timer, scrambleHost: $('#scramble-text'),
    preferences: () => app.settings,
    openSettings: () => app.openSmartCubeSettings(),
    context: () => ({ sessionId: app.session.id, event: app.settings.event, mode: app.settings.mode,
      scramble: app.scramble?.scramble || '', inspection: timer.inspectionEnabled, ownerUid: currentUser()?.uid || null,
      allowed: inputMode() === 'smart' && app.settings.event === '333' && app.settings.mode === 'wca'
        && !competitionTiming() && !competitionOpen() && !raceCtl()?.inRoom && !dailyCtl()?.engaged
        && !relayOn() && !multiphaseOn() && !app.settings.scramblesOnly && !app.layoutEditor?.editing && !app.session.virtual && !app.session.race }),
    save: async capture => {
      await recordSolve({ timeMs: capture.measuredDurationMs, penalty: capture.penalty,
        inspectionMs: capture.inspectionMs || 0, smartCapture: capture });
      syncTimerDisplay();
    },
    notice: message => toast(message, { kind: 'bad', hold: true }),
    switchInput: () => { app.settings.inputMode = 'timer'; persist(); applyInputMode('inputMode'); },
  });
  await smartCube.load();
  return smartCube;
});
app.smartCubeController = () => smartCube;
// Warm the protocol when a connection row opens. The Connect click can then
// call requestDevice immediately, while its browser activation is still live.
app.prepareSmartCube = async () => {
  const controller = await loadSmartCube();
  if (!controller.protocol) await controller.load();
  return controller;
};
let smartCubeInputRequested = false;
document.addEventListener('smart-cube-connection-change', event => {
  if (!smartCubeInputRequested || !event.detail.connected) return;
  smartCubeInputRequested = false;
  if (app.settings.inputMode !== 'smart') app.setSetting('inputMode', 'smart');
});
app.connectSmartCube = brand => {
  if (!(brand === 'moyu' ? smartCube?.moyu : smartCube?.protocol)) return Promise.reject(new Error(t('Bluetooth is still loading. Try again.')));
  smartCubeInputRequested = true;
  return smartCube.connect(brand).finally(() => {
    // FACELETS can arrive after the initial command resolves. Keep the intent
    // until that verified state arrives, or until pairing has failed/cancelled.
    if (!smartCube.connection || smartCube.connectionState === 'connected') smartCubeInputRequested = false;
  });
};
app.disconnectSmartCube = () => {
  if (!smartCube) return;
  smartCubeInputRequested = false;
  const pending = smartCube.disconnect();
  if (app.settings.inputMode === 'smart') smartCube.switchInput();
  return pending;
};
app.openSmartCubeSettings = () => openPanel('Settings', 'buildSmartCubeSettings', undefined, app);
app.openSmartAnalysis = async solve => {
  try {
    const { openSmartAnalysis } = await import('./smart-cube-analysis.js');
    await openSmartAnalysis(solve, { details: anchor => solveMenu(solve, anchor) });
  } catch (e) { toast(e.message, { kind:'bad', hold:true }); }
};

/* ---------------- virtual cube ----------------
   Loaded the first time it is switched on: a second twisty-player and the
   sticker simulator are nothing anyone on the spacebar needs. */
let vcube = null, vcubeReq = null;
/* Made each time virtual mode is entered and released on leaving it: a
   second twisty-player kept for the rest of the visit is a scene and canvases
   (WebGL contexts, too, when the preview is off) for a mode you have left. */
const loadVcube = () => {
  if (vcubeReq) return vcubeReq;
  const req = vcubeReq = makeVcube().then((v) => {
    if (vcubeReq === req) vcube = v; else v.release();   // left before it was ready
    return v;
  }, (err) => { if (vcubeReq === req) vcubeReq = null; throw err; });
  return req;
};
function dropVcube() {
  if (!vcubeReq) return;
  vcubeReq = null;
  vcube?.release();
  vcube = null;
}
const makeVcube = async () => {
  const { VirtualCube } = await import('./vcube.js');
  const view = new CubeView($('#vcube-holder'), null);
  view.backView = 'none';     // csTimer shows the one cube, no floating rear view
  if (!await view.init()) throw new Error(t('twisty-player unavailable'));
  view.setHints(false);
  view.colors = app.settings.cubeColors;
  // The preview is static on purpose (tempo 0); this one has to show each turn.
  view.player.setAttribute('tempo-scale', '4');
  const controller = new VirtualCube(view, timer);
  controller.configure(app.settings);
  const cameraEvents = new AbortController();
  let press = null, captureDelay;
  view.host.addEventListener('pointerdown', e => { press = [e.clientX, e.clientY]; }, { signal: cameraEvents.signal });
  window.addEventListener('pointerup', e => {
    if (!press) return;
    const dragged = Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 4;
    press = null;
    if (!dragged) return;
    clearTimeout(captureDelay);
    captureDelay = setTimeout(() => app.captureVirtualView(), 650);
  }, { signal: cameraEvents.signal });
  controller.disposeCamera = () => { clearTimeout(captureDelay); cameraEvents.abort(); };
  return controller;
};

app.openVirtualCubeSettings = (section = 'cube') => {
  if (!virtualLive()) return;
  return openPanel('Settings', 'buildVirtualCubeSettings', undefined, app, section);
};
app.captureVirtualView = async () => {
  if (!vcube || !virtualLive()) return;
  const target = vcube;
  const orbit = await target.view.getOrbit();
  if (!orbit || vcube !== target || !virtualLive()) return;
  const longitude = ((orbit.longitude + 180) % 360 + 360) % 360 - 180;
  await app.setSetting('virtualCamera', {
    latitude: Math.round(Math.max(-85, Math.min(85, orbit.latitude))), longitude: Math.round(longitude),
  });
};

/** Put the scramble on screen onto the virtual cube. */
function resetVcube() {
  if (!vcube || !virtualLive()) return;
  const ev = eventOf(app.settings.event);
  const s = app.scramble;
  vcube.reset({
    puzzle: ev.puzzle,
    n: virtualSize(app.settings.event),
    orientation: virtualOrientation(app.settings, previewOrientation(modeOf(app.settings.mode), ev)),
    scramble: s && !s.hold ? s.scramble : '',
  });
  vcube.configure(app.settings);
}

/**
 * Virtual solves live in a session of their own, one per event.
 *
 * A keyboard cube is a different skill at a different pace, and its times folded
 * into a real session would drag every average in it down. Same idea as a
 * race's session; the triggers are the input switch and the event picker.
 */
function sessionFor(eventId, virtual) {
  const mine = app.sessions.filter(s => s.event === eventId && !!s.virtual === virtual && !s.race);
  const back = !virtual && mine.find(s => s.id === app.settings.virtualReturnSession);
  if (back || mine[0]) return back || mine[0];
  const short = eventOf(eventId).short;
  const s = {
    id: uid(), event: eventId, createdAt: Date.now(), order: app.sessions.length,
    name: virtual ? `Virtual · ${short}` : `${short} · 1`,
    ...(virtual ? { virtual: true } : {}),
  };
  app.sessions.push(s);
  Sessions.put(s).catch(err => console.warn('[vcube] session not saved', err));
  return s;
}

/** Move into the kind of session the input calls for. True if it moved. */
async function syncVirtualSession() {
  if (!app.session) return false;
  const want = virtualLive();
  const ev = app.settings.event;
  if (want ? (app.session.virtual && app.session.event === ev) : !app.session.virtual) return false;
  if (!app.session.virtual && !app.session.race) app.settings.virtualReturnSession = app.session.id;
  // Assigned before the first await, so a race or daily attempt that switches
  // session straight after this remembers the right one to come back to.
  const s = sessionFor(ev, want);
  selectSession(app, s);
  void persist({ immediate: true });
  return loadSessionSolves(s);
}

/* ---------------- typed times ---------------- */
function wireManualEntry() {
  const form = $('#manual-entry');
  const input = $('#manual-input');
  if (!form || !input) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (loadingSession || app.layoutEditor?.editing) return;
    const parsed = parseTimeInput(input.value);
    if (!parsed) {
      input.classList.remove('bad'); void input.offsetWidth; input.classList.add('bad');
      toast('Could not read that as a time — try 12.34, 1:05.67 or DNF', { kind: 'bad' });
      return;
    }
    input.value = '';
    input.classList.remove('bad');
    $('#time-main').textContent = fmt(parsed.timeMs);
    $('#time-penalty').textContent = parsed.penalty === 'none' ? '' : parsed.penalty;
    await recordSolve(parsed);
    input.focus();
  });

  // Escape clears the field rather than closing something behind it.
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    if (input.value) { input.value = ''; return; }
    input.blur();
  });
}

/* ---------------- Stackmat on the aux jack ----------------
   The driver is only built the first time the input mode is switched to it,
   which for almost everyone is never. Everything below that touches it is
   null-safe for that reason. */
let stackmat = null;
let stackmatWired = false;

const loadStackmatModule = lazy(() => import('./stackmat.js'), m => m);

async function getStackmat() {
  if (!stackmat) {
    const { Stackmat } = await loadStackmatModule();
    stackmat = new Stackmat();
  }
  return stackmat;
}

async function wireStackmat() {
  const stackmat = await getStackmat();
  if (stackmatWired) return stackmat;
  stackmatWired = true;
  const msg = $('#stackmat-msg');
  const dot = $('#stackmat-dot');
  // ?smdebug swaps the friendly status for the decoder's own numbers, so a
  // tester's screenshot says which link of the chain is broken.
  const debug = new URLSearchParams(location.search).has('smdebug');
  const say = (text, cls) => {
    if (msg && !debug) msg.textContent = text;
    if (dot) dot.className = `sm-dot ${cls || ''}`;
  };
  if (debug && msg) {
    msg.style.cssText = 'font: 11px/1.4 ui-monospace, monospace; white-space: normal; word-break: break-all; user-select: text';
    setInterval(() => { msg.textContent = stackmat.debugLine(); }, 300);
  }

  stackmat.addEventListener('signal', (e) => {
    if (e.detail.ok) say(t('Stackmat connected'), 'live');
    else say(t('listening — no signal yet, check the cable and the input level'), 'wait');
  });

  stackmat.addEventListener('time', (e) => {
    if (app.layoutEditor?.editing) return;
    if (timer.state !== 'running' && stackmatShut()) return;
    // The mat starting is the solve starting: going through the Timer is what
    // ends a spacebar inspection with its penalty, and what focus mode, hidden
    // digits and the rest of the running-state UI all key off.
    if (timer.state !== 'running') timer.start();
    // Mirror the mat's own display rather than running a second clock; the mat
    // is the source of truth and the two would visibly disagree. The Timer's
    // own tick is muted in this mode for the same reason.
    $('#time-main').textContent = fmtLive(e.detail.timeMs, app.settings.precision);
    $('#time-penalty').textContent = '';
  });

  stackmat.addEventListener('state', (e) => {
    const hands = e.detail.hands;
    $('#timer-display').classList.toggle('state-ready', hands === 'both');
  });

  stackmat.addEventListener('ready', () => {
    // Reset mid-solve abandons it. A reset during inspection is just the mat
    // being zeroed for this attempt, so the countdown carries on.
    if (timer.state === 'running') timer.reset();
    if (timer.state !== 'idle') return;
    $('#timer-display').className = 'state-idle';
    syncTimerDisplay();
  });

  stackmat.addEventListener('solve', (e) => {
    if (app.layoutEditor?.editing) return;
    // Normally already running from the first 'time' packet; a solve that
    // arrives without one (timer reset mid-solve) still gets recorded.
    if (timer.state !== 'running') {
      if (stackmatShut()) return;
      timer.start();
    }
    timer.stop(e.detail.timeMs);   // -> 'stop' -> onSolveFinished, with the inspection penalty
  });

  return stackmat;
}

async function startStackmat() {
  let stackmat;
  try { stackmat = await wireStackmat(); }
  catch (err) { return lazyFailed(t('the Stackmat driver'), err); }
  try {
    await stackmat.start({ deviceId: app.settings.stackmatMic, label: app.settings.stackmatMicLabel });
    syncReplay();                     // now its input is known, replay sound keeps off it
    dispatchEvent(new Event('tdt-stackmat-started'));   // an open input picker can show names now
    const name = stackmat.stream?.getAudioTracks()[0]?.label;
    if (stackmat.fellBack) {
      toast(t('{name} is not connected — listening on the default input', { name: app.settings.stackmatMicLabel || t('The Stackmat’s input') }), { long: true });
    } else toast(name ? t('Listening on {name}', { name }) : t('Listening on the microphone input'));
  } catch (err) {
    console.warn('[stackmat] could not start', err);
    toast(t('Could not open the audio input: {err}', { err: err.message }), { kind: 'bad' });
    // In the SOTD window or a race it was that place's button that asked: put that back, not your usual input.
    if (competing()) app.settings[COMPETE_INPUT[competing()]] = 'timer';
    else app.settings.inputMode = 'timer';
    persist();
    applyInputMode();
  }
}

/* =========================================================
   Cloud sync
   ========================================================= */

/**
 * Called once at boot. A visitor who has never signed in never pays for the
 * Firebase Auth SDK — see sync-auth.js's hasPersistedSession() for how that
 * is checked without loading it. Opening Settings or clicking the top-bar
 * account icon (see wireAccountButton below) starts sync regardless, this
 * just means someone already signed in resumes syncing — and the top-bar
 * icon shows their avatar — without having to touch either one.
 */
async function startCloudSync() {
  const { hasPersistedSession, hasPendingRedirect, takeRedirectError } = await import('./sync-auth.js');
  // hasPendingRedirect() is the other half, and without it the redirect
  // sign-in path was dead on arrival: signInWithRedirect() sends the whole
  // page to Google and back, and on the way back nothing is in localStorage
  // yet — the account only exists once getRedirectResult() has run, and
  // that only runs if this module gets loaded. Checking persistence alone
  // meant we returned here, never loaded it, and the user landed back on a
  // timer that looked exactly as signed-out as when they left.
  if (!hasPersistedSession() && !hasPendingRedirect()) {
    /* Nobody is signed in on this browser, so nobody has an attempt in and
       the gold chip should be inviting whoever is here to sign in and take
       one. The note is browser-wide, not per-account, so it outlives the
       session that wrote it — including a sign-out that happened on some
       other device, which this one only ever finds out about by not having
       a session any more. */
    clearSotdDone();
    return;
  }
  const { wireAccountButton } = await import('./sync-ui.js');
  wireAccountButton($('#btn-account'), { setSetting: app.setSetting, viewDataHealth: app.viewDataHealth });
  const err = takeRedirectError();
  if (err) toast('Could not finish signing in — try again', { kind: 'bad' });
}

/**
 * Wired at boot for everyone, not only a browser resuming a session: a first
 * sign-in in this tab never runs startCloudSync()'s signed-in half, so the
 * account's settings and solves landed in IndexedDB and stayed off screen
 * until a reload.
 */
function adoptCloudChanges() {
  addEventListener('sync:remote', refreshFromCloud);
  // sync.js applies the account's settings straight into IndexedDB, which
  // this module's in-memory `app.settings` knows nothing about — and
  // persist() writes that copy back over the whole 'settings' key. Without
  // this, a username (or theme, or any other setting) arriving from another
  // device would live in the database for as long as it took anything at
  // all to trigger a save, and then be overwritten by the stale copy from
  // this page's boot. Adopting the keys as they land keeps the two in step;
  // it's a no-op for the writes this page made itself, which are already
  // the same values.
  onWrite('kv', ({ key, value }) => {
    if (key !== 'settings' || !value || value === app.settings) return;
    // A local snapshot may finish saving after another event/theme choice.
    // Only its transaction's inspection conflict resolution needs adoption;
    // its other keys describe the past, not a new choice from another device.
    if (isOwnSettingsWrite(value)) value = {
      inspection: value.inspection, inspectionUpdatedAt: value.inspectionUpdatedAt,
    };
    value = protectBackgroundEdits(app.settings, mergeInspection(app.settings, value));
    // Our own push comes back as a new object with the same contents; applying
    // that would reset a multi-phase solve already under way for nothing.
    if (JSON.stringify({ ...app.settings, ...value }) === JSON.stringify(app.settings)) return;
    const backgroundChanged = backgroundSettingsChanged(app.settings, value);
    Object.assign(app.settings, value);
    // Adopted but not applied, a theme changed on the phone only showed up
    // here after a reload.
    applyAll();
    if (backgroundChanged) dispatchEvent(new Event('tt-background-settings'));
  });
}

/**
 * Solves and sessions from another device (or from the merge on sign-in) land
 * in IndexedDB behind this page's back; re-read them so they show up without a
 * reload. Never mid-solve, and read again if a solve was recorded while the
 * read was in flight, so a solve just finished cannot drop off the list.
 */
const refreshFromCloud = debounce(async () => {
  if (loadingSession || (timer && timer.state !== 'idle' && timer.state !== 'cooldown')) { refreshFromCloud(); return; }
  const sessionId = app.session.id;
  const before = app.solves.length;
  const sessions = await Sessions.all();
  if (loadingSession || app.session.id !== sessionId) { refreshFromCloud(); return; }
  app.sessions = sessions;
  const here = app.sessions.find(s => s.id === sessionId);
  if (!here && app.sessions.length) { await app.switchSession(app.sessions[0].id); return; }
  if (here) app.session = here;
  const solves = await Solves.bySession(sessionId);
  if (loadingSession || app.session.id !== sessionId || app.solves.length !== before) { refreshFromCloud(); return; }
  app.solves = solves;
  await refreshCounts();
  lastStats = {};
  renderAll();
  syncTimerDisplay();
}, 300);

/**
 * The top-bar account icon needs to work on the very first click for a
 * visitor who has never signed in — hasPersistedSession() above only covers
 * someone resuming a session, so this is the other half: a plain listener
 * that costs nothing until actually clicked, then loads sync-ui.js and
 * replays the click into its real handler (registered by then) so the
 * click that triggered the import is also the one that opens the Google
 * popup, rather than needing a second click to "wake up" the button.
 */
function wireAccountButtonOnFirstClick() {
  const btn = $('#btn-account');
  btn.addEventListener('click', async function boot() {
    btn.removeEventListener('click', boot);
    // If startCloudSync() already wired this button (a signed-in user
    // resuming, which races this listener at boot) don't replay the click —
    // the real handler it attached already saw this same click.
    const alreadyWired = !!btn.dataset.wired;
    const { wireAccountButton } = await import('./sync-ui.js');
    wireAccountButton(btn, { setSetting: app.setSetting, viewDataHealth: app.viewDataHealth });
    if (!alreadyWired) btn.click(); // now caught by the real handler just attached
  }, { once: true });

  // Warm the Firebase Auth SDK *and* sync-ui.js itself on hover/focus/
  // touch-down — i.e. on the signal that arrives just before the click, not
  // on the click itself. The click handler above awaits `import('./sync-ui.js')`
  // before replaying the click, and on a fresh, uncached page load (a real
  // deploy, not a warm dev-server cache) that fetch is slow enough that
  // Chrome drops popup permission across the gap — the very first "sign in"
  // click reliably fails with auth/popup-blocked instead of opening
  // anything. Preloading both modules here means the click handler's
  // `import()` calls resolve from cache, so nothing async stands between
  // the click and signInWithPopup.
  const preload = async () => {
    const [{ preloadAuth }] = await Promise.all([
      import('./sync-auth.js'),
      import('./sync-ui.js'),
    ]);
    preloadAuth();
  };
  btn.addEventListener('mouseenter', preload, { once: true });
  btn.addEventListener('focus', preload, { once: true });
  btn.addEventListener('pointerdown', preload, { once: true });

  // …and on the first interaction anywhere on the page, because the three
  // signals above are not reliably early enough. `pointerdown` in
  // particular fires about a frame before the `click` it precedes, nowhere
  // near long enough to fetch two modules plus the Firebase Auth SDK off
  // gstatic — so the click handler above still had to await an unresolved
  // import(), the replayed btn.click() landed outside the user gesture, and
  // the popup was blocked. Blocked is exactly what sends sign-in down the
  // full-page redirect path, so warming this early is also what keeps the
  // redirect the exception rather than the normal case.
  //
  // Not requestIdleCallback: that would download the Auth SDK for every
  // visitor, including the one who reads the page and leaves, which is the
  // cost startCloudSync() goes out of its way to avoid. Anyone who has
  // touched the timer at all — pressed space once — is a plausible
  // sign-in, and has minutes of head start rather than one frame.
  const warm = () => preload().catch(() => {});
  addEventListener('pointerdown', warm, { once: true, passive: true });
  addEventListener('keydown', warm, { once: true });
}

/* =========================================================
   Album theming
   ========================================================= */

/**
 * Bring the link up if there is one to bring up.
 *
 * Called once at boot. Does nothing at all — no import, no network — unless a
 * client ID has been entered, so the cost to everyone else is one string check.
 */
async function startAlbumTheming() {
  /* Now that a client ID always exists, "is one configured" no longer says
     whether anyone has linked anything — so ask the question that does. Both
     of these are cheap and neither pulls in the OAuth client, which is the
     point: a visitor who never presses Connect never downloads any of it. */
  const returning = new URLSearchParams(location.search).has('code')
                 || new URLSearchParams(location.search).has('error');
  const stored = await KV.get('spotifyTokens', null);
  if (!returning && !stored) return;
  // Switched off: nothing polls Spotify through the built-in app.
  if (builtInOff()) return;

  const id = clientId();
  const { Spotify } = await loadSpotify();
  if (!spotify) { spotify = new Spotify(); wireSpotify(); wireControls(); }

  // A redirect back from the consent page carries ?code=; consume it before
  // trying to restore, because it is what creates the tokens to restore.
  const fresh = await spotify.completeRedirect(id);
  if (!fresh) await spotify.restore(id);

  if (spotify.connected) spotify.start();
  /* Both of these, not just spotifyChanged. `spotifyChanged` is assigned only
     while the Spotify panel is open, and even then it redraws that panel's own
     body — it has never had anything to do with the sidebar card. Without the
     sync here the card stayed hidden after connecting until something else
     happened to call it, which is why toggling "Now playing panel" appeared to
     be what summoned it. */
  syncSpotifyPanel();
  syncControls();
  app.spotifyChanged?.();
}

/* The cover on screen and the palette pulled from it, for "Save colours as a
   theme". Saved under album + artist, so saving the same record twice (a
   second track off it) updates the one card rather than adding another. */
let npAlbum = null;

function saveAlbumTheme() {
  const now = app.albumNow();
  if (!now) return;
  const { palette, track } = now;
  const name = track.album || track.title;
  const theme = {
    id: `${name}|${track.artist}`, name, artist: track.artist, art: track.artUrl,
    theme: app.settings.theme,
    accent: palette.accent, accent2: palette.accent2, bg2: palette.bg2,
  };
  const list = (app.settings.albumThemes || []).filter(x => x.id !== theme.id);
  app.setSetting('albumThemes', [...list, theme]);
  toast(t('Saved “{name}” to your themes — find it in Appearance', { name }), { kind: 'good' });
}

app.albumNow = () => npAlbum;
app.saveAlbumTheme = saveAlbumTheme;

function wireSpotify() {
  spotify.addEventListener('track', async (e) => {
    const { artUrl, title, artist } = e.detail;
    showNowPlaying(title, artist);
    paintNowPlaying(e.detail);

    /* One decode per cover, cached by URL. This used to be three — a CORS
       probe, then the extraction, then the <img> in the card — and three
       decodes of a 640px JPEG landing in the same tick is what made changing
       track feel heavy. The probe is gone: the extraction reports whether the
       pixels were readable from the decode it already had to do. */
    const pal = await loadPalette();
    const dark = document.documentElement.dataset.bgLuma !== 'light';
    const { palette, blocked } = await pal.paletteForUrl(artUrl, { dark });
    if (blocked) artworkReadable = false;
    else if (palette) artworkReadable = true;
    artworkMono = !!palette?.mono;

    if (app.settings.spotifyTint !== 'accent' || blocked) {
      // What CORS cannot block: the artwork itself, behind the blur and dim
      // already in settings. Also the whole fallback when pixels are refused.
      bg.setMedia(`center/cover no-repeat url("${artUrl}")`);
    }
    npAlbum = palette ? { palette, track: e.detail } : null;
    app.spotifyChanged?.();   // the Spotify drawer's save row names this album
    if (!palette) return;

    paintSwatches(palette);
    paintBarTint(palette);
    queueTint(app.settings.spotifyTint === 'background' ? null : palette);
  });

  spotify.addEventListener('progress', (e) => setProgress(e.detail));

  /* A control that could not be carried out. Each of these is an ordinary
     situation rather than a failure, so each gets a sentence saying what to do
     rather than a generic error. */
  spotify.addEventListener('blocked', (e) => {
    const { reason, detail } = e.detail;
    const msg = {
      premium:     t('Spotify only allows apps to control playback on Premium accounts.'),
      nodevice:    t('No active Spotify device — start playing something on your phone or desktop app first.'),
      reconnect:   t('Reconnect Spotify to allow playback control (the controls were added after you linked).'),
      ratelimited: t('Spotify is rate limiting — try again in a moment.'),
    }[reason] || `Spotify could not do that${detail ? ` — ${detail}` : ''}.`;
    // A permanent limitation belongs in the card, not in a toast that vanishes.
    if (reason === 'premium' || reason === 'reconnect') {
      npBlocked = { reason, msg };
      syncControls();
    } else {
      toast(msg, { kind: 'bad' });
    }
    // The optimistic icon flip was a guess; the poll that follows will correct
    // it, but until then put it back rather than lying about the state.
    drawPlayIcon(npAt?.playing);
  });

  spotify.addEventListener('idle', () => {
    artworkMono = false;
    showNowPlaying(null);
    paintNowPlaying(null);
    queueTint(null);
  });

  spotify.addEventListener('status', (e) => {
    const { state, detail } = e.detail;
    if (state === 'error' && npAt) npAt.stale = true;
    if (state === 'disconnected' && detail) toast('Spotify disconnected — link it again in Appearance', { kind: 'bad' });
    if (state === 'error' && detail) console.warn('[spotify]', detail);
    /* The allowlist refusal. This used to fall through to the generic error
       path, which only console.warn()s — so a visitor who was not on the list
       saw "Connected", an empty card, and no explanation anywhere. */
    if (state === 'denied') {
      accessDenied = true;
      showNowPlaying(null);
      paintNowPlaying(null);
      queueTint(null);
      toast('Spotify linked, but this account is not on the app’s user list — open the Spotify panel', { kind: 'bad' });
    }
    if (state === 'connected') accessDenied = false;
    syncSpotifyPanel();
    syncControls();
    app.spotifyChanged?.();
  });
}

/**
 * Apply a palette, but never in the middle of an attempt.
 *
 * A theme that shifts while you are inspecting or solving is exactly the
 * distraction a timer must not have, so anything arriving mid-attempt waits
 * for the next return to idle. See SPOTIFY.md §5.2.
 */
function queueTint(colors) {
  if (timer && timer.state !== 'idle' && timer.state !== 'cooldown') {
    pendingTint = { colors };
    return;
  }
  setAlbumTint(colors, app.settings);
  bgFromTheme();
}

/** Push whatever the palette now resolves to into the shader. */
function bgFromTheme() {
  paintBackgroundColors(bg, app.settings);
}

/* ---------------- the now-playing panel ----------------
   The sidebar card. Its job is to make the link between the record and the
   interface visible: the cover, the track, and the two colours actually pulled
   out of that cover sitting right next to it. Without the swatches the tint
   just looks like the theme changed on its own. */

let npClock = null;                 // interval that walks the bar between polls
let npAt = null;                    // {progressMs, durationMs, playing, stamp}
let npTrack = null;

function currentSolveSong() {
  // The palette can fail or arrive late. Use the player directly and skip
  // stale polls or a track that has already reached its end.
  if (!spotify?.connected || accessDenied || !npTrack?.title || !npAt?.playing || npAt.stale ||
      performance.now() - npAt.stamp > 10000 ||
      (npAt.durationMs && currentProgress() >= npAt.durationMs)) return null;
  const { title, artist, artUrl } = npTrack;
  return { title, artist, artUrl };
}
// A standing reason the controls cannot work, as {reason, msg}. Kept as the
// reason and not just the sentence, so it can be re-evaluated rather than
// lingering after the thing it complained about has been fixed.
let npBlocked = null;

const mmss = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/* What the Spotify panel looked like last time, so a poll that changed nothing
   does not drag a full theme re-application through the frame the timer is
   trying to paint in. */
let npShown = '';

/** Show/hide the whole panel according to the setting and the link state. */
function syncSpotifyPanel() {
  const panel = $('#panel-spotify');
  if (!panel) return;
  /* Shown once there is something to show. A denied link is "connected" in
     the sense that tokens exist, but Spotify will never answer it, so the card
     would sit there empty forever — the Spotify panel says why instead. */
  const live = !!spotify?.connected && !accessDenied;
  const on = app.settings.showSpotifyPanel && live;
  panel.hidden = !on;

  const st = $('#np-state');
  if (st) {
    st.textContent = !spotify?.connected ? t('not connected')
      : npAt?.playing ? t('playing') : npAt ? t('paused') : t('nothing playing');
    st.classList.toggle('live', !!npAt?.playing);
  }

  /* Either of those two can be the only thing in a rail, so whether a rail
     earns a column can change here — applyTheme is what decides that, and it
     reads the DOM this function just rewrote. Only when it actually changed:
     this runs on every five-second poll, and a needless theme re-application
     is a forced style recalculation on the whole document. */
  const shown = String(panel.hidden);
  if (shown !== npShown) {
    npShown = shown;
    applyTheme(app.settings);
  }
}
app.syncSpotifyPanel = syncSpotifyPanel;

function paintNowPlaying(track) {
  npTrack = track;
  const art = $('#np-art'), title = $('#np-title'), artist = $('#np-artist');
  const card = $('#np-card'), prog = $('#np-progress');
  if (!art) return;

  if (!track) {
    art.removeAttribute('src');
    art.hidden = true;
    title.textContent = t('Nothing playing');
    artist.textContent = '';
    if (card) { card.removeAttribute('href'); card.classList.remove('has-track'); }
    if (prog) prog.hidden = true;
    $('#np-controls').hidden = true;
    npAlbum = null;
    paintSwatches(null);
    paintBarTint(null);
    npAt = null;
    stopNpClock();
    syncSpotifyPanel();
    return;
  }

  art.src = track.artUrl;
  art.hidden = false;
  art.alt = track.album ? `${track.album} cover` : '';
  title.textContent = track.title;
  artist.textContent = track.artist;
  if (card) {
    card.classList.add('has-track');
    if (track.url) card.href = track.url; else card.removeAttribute('href');
  }
  if (prog) prog.hidden = false;
  $('#np-duration').textContent = mmss(track.durationMs || 0);
  // A new track clears a "no active device" style complaint; the device is
  // plainly alive if it just started something.
  if (npBlocked && npBlocked.reason !== 'premium' && npBlocked.reason !== 'reconnect') npBlocked = null;
  syncSpotifyPanel();
  syncControls();
}

/** The two colours this cover produced, shown next to the cover. */
/** The play/pause glyph, kept in one place so the optimistic flip and the
    correction from the next poll cannot disagree about which path is which. */
function drawPlayIcon(playing) {
  const icon = $('#np-play-icon');
  if (!icon) return;
  icon.innerHTML = playing
    ? '<path d="M8 5.2h3.1v13.6H8zM12.9 5.2H16v13.6h-3.1z" fill="currentColor" stroke="none"/>'
    : '<path d="M8 5.5l10 6.5-10 6.5V5.5z" fill="currentColor" stroke="none"/>';
  $('#np-play')?.setAttribute('aria-label', playing ? 'Pause' : 'Play');
}

/** Show the transport only when this link is actually allowed to use it. */
function syncControls() {
  const row = $('#np-controls'), note = $('#np-note');
  if (!row) return;

  /* Re-check the standing complaint before acting on it. "Reconnect to enable
     the controls" is exactly the sort of note that would otherwise outlive the
     reconnect that fixed it, leaving the buttons hidden for the rest of the
     session with a stale explanation underneath them. */
  if (npBlocked?.reason === 'reconnect' && spotify?.canControl) npBlocked = null;
  if (npBlocked && !spotify?.connected) npBlocked = null;

  const usable = !!spotify?.connected && spotify.canControl && !npBlocked;
  row.hidden = !usable;
  if (note) {
    note.hidden = !npBlocked;
    note.textContent = npBlocked?.msg || '';
  }
}
app.syncSpotifyControls = syncControls;

function wireControls() {
  const on = (id, fn) => $(id)?.addEventListener('click', (e) => { e.preventDefault(); fn(); });
  on('#np-next', () => spotify?.next());
  on('#np-prev', () => spotify?.previous());
  on('#np-play', () => {
    const playing = !!npAt?.playing;
    // Flip immediately: a transport button that waits for a network round trip
    // before acknowledging the press feels broken even when it works.
    drawPlayIcon(!playing);
    if (npAt) npAt = { ...npAt, playing: !playing, progressMs: currentProgress(), stamp: performance.now() };
    (playing ? spotify?.pause() : spotify?.play());
    if (npAt?.playing) startNpClock(); else stopNpClock();
    syncSpotifyPanel();
  });
}

/**
 * Wash the now-playing panel in the cover's own colours.
 *
 * Separate from the theme tint on purpose: `spotifyTint` decides whether the
 * artwork is allowed to move the *interface* accent, and someone who has that
 * switched off (or set to background-only) should still get a player that
 * looks like the record it is playing. Only spent while the panel is docked
 * across the bottom (see components.css); in a rail it stays a plain card.
 * Cleared back to the accent pair when there is nothing playing or the artwork
 * could not be read.
 */
function paintBarTint(colors) {
  const panel = $('#panel-spotify');
  if (!panel) return;
  if (!colors) {
    panel.style.removeProperty('--sb-1');
    panel.style.removeProperty('--sb-2');
    return;
  }
  panel.style.setProperty('--sb-1', colors.accent);
  panel.style.setProperty('--sb-2', colors.accent2);
}

function paintSwatches(colors) {
  const host = $('#np-swatches');
  if (!host) return;
  host.innerHTML = '';
  if (!colors) return;
  for (const c of [colors.accent, colors.accent2]) {
    const dot = el('i');
    dot.style.background = c;
    dot.title = c;
    host.append(dot);
  }
}

/**
 * Spotify is polled every five seconds, so the bar has to walk itself in
 * between or it jumps in five-second steps and reads as broken rather than
 * live. Each poll re-anchors it, so drift never accumulates.
 */
function setProgress({ progressMs, durationMs, playing }) {
  npAt = { progressMs, durationMs, playing, stamp: performance.now() };
  drawProgress();
  drawPlayIcon(playing);
  syncSpotifyPanel();
  syncControls();
  if (playing) startNpClock(); else stopNpClock();
}

/** Where the track is right now, interpolated since the last poll. */
function currentProgress() {
  if (!npAt) return 0;
  const since = npAt.playing ? performance.now() - npAt.stamp : 0;
  return Math.min(npAt.durationMs, npAt.progressMs + since);
}

function drawProgress() {
  if (!npAt) return;
  const fill = $('#np-fill'), elapsed = $('#np-elapsed');
  if (!fill) return;
  const at = currentProgress();
  const pct = npAt.durationMs ? (at / npAt.durationMs) * 100 : 0;
  fill.style.width = pct.toFixed(2) + '%';
  if (elapsed) elapsed.textContent = mmss(at);
}

function startNpClock() {
  if (npClock) return;
  // 500ms, not a frame loop: this is a progress bar in a sidebar, and it has no
  // business competing with the timer for frames. It also stops entirely while
  // a solve is running.
  npClock = setInterval(() => {
    if (timer && (timer.state === 'running' || timer.state === 'inspecting')) return;
    if (document.hidden) return;
    drawProgress();
  }, 500);
}

function stopNpClock() { clearInterval(npClock); npClock = null; }

function showNowPlaying(title, artist) {
  const el = $('#now-playing');
  if (!el) return;
  const on = app.settings.spotifyNowPlaying && !!title;
  el.hidden = !on;
  if (on) el.textContent = `${title} — ${artist}`;
}

/** Drop the link and put the user's own theme back. */
app.disconnectSpotify = async () => {
  await spotify?.disconnect();
  artworkReadable = null;
  artworkMono = false;
  accessDenied = false;
  pendingTint = null;
  paintBarTint(null);
  setAlbumTint(null, app.settings);
  bgFromTheme();
  showNowPlaying(null);
  paintNowPlaying(null);
  app.spotifyChanged?.();
};

app.connectSpotify = async () => {
  if (builtInOff()) { toast(builtInOffText(), { long: true }); return; }
  const id = clientId();
  const { Spotify } = await loadSpotify();
  if (!spotify) { spotify = new Spotify(); wireSpotify(); wireControls(); }
  npBlocked = null;               // a fresh consent may grant what the last one did not
  accessDenied = false;           // the dashboard may have been fixed since
  await spotify.connect(id);      // leaves the page
};

// Exposed like the other subsystems on `app` are: handy in the console, and
// the only way to watch what the poller is doing without a network tab open.
Object.defineProperty(app, 'spotify', { get: () => spotify });
Object.defineProperty(app, 'pendingTint', { get: () => pendingTint });

app.spotifyState = () => {
  const base = location.origin + location.pathname.replace(/index\.html$/, '');
  const u = new URL(location.href);
  // Spotify allows http only on a loopback IP, never on `localhost`. Surfacing
  // it here rather than letting the consent page reject them with
  // INVALID_CLIENT: Invalid redirect URI, which says nothing about the cause.
  let problem = null;
  if (u.protocol !== 'https:' && u.hostname !== '127.0.0.1') {
    problem = (u.hostname === 'localhost' || u.hostname === '[::1]')
      ? { reason: t('Spotify rejects localhost — it only allows http on a loopback IP.'),
          openInstead: `http://127.0.0.1:${u.port || 80}${u.pathname}` }
      : { reason: `Spotify needs https for redirect URIs; this page is ${u.protocol}//`, openInstead: null };
  }
  return {
    configured: true,               // there is always an app to connect to now
    usingOwnApp: usingOwnApp(),
    builtInOff: builtInOff() ? builtInOffText() : null,
    devModeLimit: DEV_MODE_LIMIT,
    connected: !!spotify?.connected,
    canControl: !!spotify?.canControl,
    blocked: npBlocked?.msg || null,
    denied: accessDenied,
    ownerNeedsPremium: OWNER_NEEDS_PREMIUM,
    artworkReadable,
    artworkMono,
    redirectUri: base,
    problem,
  };
};

/* =========================================================
   Sharing
   ========================================================= */
/* The card renderer and the cube-net drawing it needs are ~26KB that only
   matter once someone actually asks for a card, so they arrive on the click. */
async function shareSingle(m, solve, index) {
  const song = app.settings.spotifyShareCard ? await SolveSongs.get(solve.id).catch(() => null) : null;
  return m.shareSolve(solve, { index, song });
}

app.shareSolveCard = async (solve) => {
  let m;
  try { m = await loadShare(); } catch (err) { return lazyFailed(t('the share card'), err); }
  return shareSingle(m, solve, app.solves.indexOf(solve) + 1);
};

/**
 * Share a statistic as a card. `kind` is a stat key — best | mean | aoN — or
 * its `best-` prefixed form, which shares the fastest such average anywhere in
 * the session rather than the one ending on the last solve. Both come from the
 * same window the stat-detail drawer shows, so the picture and the panel can
 * never disagree about which solves counted.
 */
app.shareAverageCard = async (kind) => {
  let m;
  try { m = await loadShare(); } catch (err) { return lazyFailed(t('the share card'), err); }

  const source = kind.includes('@') ? app.solves : statsSolves();
  const w = statWindow(source, kind);
  if (!w.list.length || w.value === null || w.value === undefined) {
    const n = parseInt(kind.replace(/^best-/, '').slice(2), 10);
    toast(n ? t('Needs {n} solves', { n }) : t('No solves yet'));
    return;
  }

  // A single has no window of its own to show — it is one solve, so it gets
  // the solve card.
  if (kind === 'best' || kind === 'best-single') {
    return shareSingle(m, w.list[0], app.solves.indexOf(w.list[0]) + 1);
  }

  // The session mean is every solve there has ever been; a card with four
  // hundred rows on it is not a card. The last twelve stand for it.
  const list = kind === 'mean' ? w.list.slice(-12) : w.list;
  const base = kind === 'mean' ? source.length - list.length : w.start;
  const trimmed = new Set([...w.trimmed].map(i => i - base).filter(i => i >= 0 && i < list.length));

  /* `aoN@i` has no entry in STAT_LABELS — it is a window, not a named stat —
     so fall back to the one the window itself carries rather than printing the
     key on the card. */
  return m.shareAverage(list, {
    label: (STAT_LABELS[kind] || w.label || kind).toLowerCase(),
    value: fmtResult(w.value, isMoveResult(w.list[0])),
    trimmed: trimmed.size ? trimmed : null,
  });
};

/* =========================================================
   Settings plumbing
   ========================================================= */
function persist(options) { return saveSettings(app.settings, options); }
app.persist = persist;

/* Settings the reset deliberately keeps. Which event you are on, which session
   you are in and which cases you have picked are where you *are*, not how the
   app looks; and re-entering a Spotify client ID to undo a colour change would
   be a nasty surprise. Nothing in the database is touched either way. */
const RESET_KEEPS = [
  'event', 'mode', 'sessionId', 'pinnedSessions', 'recentSessionIds', 'returnSessionId', 'allowedCases', 'multiCount',
  // The reset is a new inspection choice, newer than even a device whose
  // clock was ahead of ours when its last choice synced.
  'inspectionUpdatedAt',
  'spotifyClientId', 'featuredReel', 'settingsPresets',
  // A buffer and a letter scheme are years of memorisation, not a look.
  'bld',
  // Learn mode is where you are in a set, not how the app looks. Its schedule
  // lives outside settings entirely, so resetting these would only desync the
  // switch from the progress the strip is still showing.
  'learn', 'learnNewPerSession', 'learnSlowFactor',
  // Which camera this machine films with, how far behind its picture runs, and
  // where in it the cube sits.
  'webcamDevice', 'webcamLabel', 'webcamSync', 'webcamCrop',
  // And which socket its Stackmat is plugged into.
  'stackmatMic', 'stackmatMicLabel',
];

/** Put every look-and-feel setting back to the value it shipped with. */
app.resetSettings = () => {
  const kept = {};
  for (const k of RESET_KEEPS) kept[k] = app.settings[k];
  // Same object, not a new one: initTiles and the drag helpers closed over it
  // at boot, and handing them a replacement would leave them writing into a
  // settings object nothing else reads.
  for (const k of Object.keys(app.settings)) delete app.settings[k];
  Object.assign(app.settings, structuredClone(DEFAULTS), kept);
  BACKGROUND_KEYS.forEach(key => noteBackgroundEdit(app.settings, key));
  chooseInspection(app.settings, app.settings.inspection);
  persist({ immediate: true, replace: true });
  applyAll();
  app.syncStatsCollapsed?.();
  // cubePos and mascotPos are settings, but where those two widgets actually
  // sit is written onto the elements — without this the preview stays pinned
  // wherever it was last dragged while the setting says it is back in its
  // corner, and the rails reserve room in the wrong place.
  cubeDrag?.apply();
  app.applyMascot?.();
  app.applyMetro?.();
  renderStats();
  measureLayout();
  toast('Settings back to their defaults', { kind: 'good' });
};

// Reload after a confirmed local save so every subsystem uses the restored preferences.
app.applySettingsPreset = async (id) => {
  if (!timerIdle()) throw new Error('Finish the current attempt before applying a preset.');
  const restored = restorePreset(app.settings, DEFAULTS, id);
  chooseInspection(restored, restored.inspection);
  await saveSettings(restored, { immediate: true, throwOnError: true });
  location.reload();
};

app.setSetting = (k, v) => {
  if (k === 'inputMode') smartCubeInputRequested = false;
  if (k === 'inspection') chooseInspection(app.settings, v);
  else app.settings[k] = v;
  noteBackgroundEdit(app.settings, k);
  if (k === 'inputMode') {
    applyAll(k);
    return persist({ immediate: true });
  }
  const saved = persist({ immediate: k === 'inspection' || String(k).startsWith('virtual') || ['histAvgCols','statsAvgCols','interactiveResizing','smartCubeSize','smartCubeHints','smartCubeNet','smartCubeGyro'].includes(k) });
  applyAll(k);
  return saved;
};

function applyAll(changed) {
  if (!changed || changed === 'keybinds') setKeybinds(app.settings.keybinds);
  // Tiles first: applyTheme decides whether each rail earns a column by looking
  // at what is actually in it, so the panels have to be in their homes by then.
  applyTiles(app.settings);
  applyTheme(app.settings);
  bg.setSat(app.settings.bgSat ?? 1);
  // bgSolid and bgGradient were missing here, so editing the background colour
  // or the gradient string did nothing at all until some unrelated setting
  // happened to trigger a re-apply.
  if (!changed || changed === 'reduceEffects' || changed === 'glass') applyLite();
  if (!changed || ['bgMode','bgShader','bgSpeed','bgAmount','theme','accent','accent2','bg2',
                   'bgDim','bgSolid','bgGradient','autoContrast',
                   'spotifyGradient','spotifyTint'].includes(changed)) {
    applyBackground(bg, app.settings);
  }
  if (timer) {
    timer.cfg.inspection = app.settings.inspection;
    timer.cfg.holdTime = app.settings.holdTime;
    timer.cfg.precision = app.settings.precision;
    timer.cfg.minSolveMs = app.settings.misfireMs;
    timer.cfg.useInspection = !eventOf(app.settings.event).noInspection;
    timer.cfg.off = !!app.settings.scramblesOnly;
  }
  if (!changed || ['motion', 'reduceEffects', 'solveAnimations'].includes(changed)) solveMotion.cancel();
  if (!changed || changed === 'callouts') setCalloutMode(app.settings.callouts);
  if (changed === 'scramblesOnly') { timer?.reset(); measureLayout(); }
  if (changed === 'showBpa') renderStats();
  if (changed === 'statsAvgCols') renderStats();
  if (changed === 'histAvgCols') { resetHistoryWindow(); renderHistory(); }
  if (changed === 'hintFacelets') cube.setHints(app.settings.hintFacelets);
  if (!changed || String(changed).startsWith('virtual')) vcube?.configure(app.settings);
  if (changed === 'virtualOrientation' && timer?.state === 'idle') resetVcube();
  if (!changed || changed === 'showCube') syncPreviewCube();
  if (!changed || ['smartCubeSize','smartCubeHints','smartCubeNet','smartCubeGyro'].includes(changed)) smartCube?.configurePreview();
  if (!changed || changed === 'cubeColors') {
    cube.setColors(app.settings.cubeColors);
    vcube?.view.setColors(app.settings.cubeColors);
  }
  // Turning the cube over is a re-render of the same scramble, not a new one.
  if (changed === 'yellowTop' && app.scramble) showScramble(app.scramble, true);
  // A bigger preview can push a dragged widget off screen, so re-clamp it —
  // and it also takes more room away from the rail beside it.
  if (changed === 'cubeSize') { cubeDrag?.apply(); measureLayout(); }
  if (!changed || ['timerFont', 'timerWeight'].includes(changed)) measureWidgetClock();
  if (!changed || ['scrambleSize', 'scrambleFont', 'density', 'sidebarWidth', 'panelStyle'].includes(changed)) {
    fitScrambleToLine($('#scramble-text'));
  }
  // Anything that changes how wide the times list is, or how big its type is,
  // changes how many average columns fit beside the times.
  if (!changed || ['sidebarWidth', 'timesSize', 'density', 'panelStyle'].includes(changed)) {
    remeasureHistory();
  }
  if (changed === 'cubeView') { updateLabels(); if (app.scramble) showScramble(app.scramble, true); }
  if (!changed || changed === 'inputMode') applyInputMode(changed);
  if (changed === 'sotdInput' || changed === 'raceInput') syncInputMode();
  // Another input picked: listen on that one instead, now.
  if (changed === 'stackmatMic' && inputMode() === 'stackmat' && timerIdle()) { stackmat?.stop(); startStackmat(); }
  if (!changed || String(changed).startsWith('webcam')) syncReplay();
  if (!changed || changed === 'bld') { bldEpoch++; syncBldTimer(); renderBld(); }
  if (!changed || changed === 'multiphase') { syncBldTimer(); syncPhaseZoneVisibility(); phaseReset(); }
  if (changed === 'relaySplitEach') syncBldTimer();
  // The window shows the same bpm the settings slider writes, so a change in
  // either place has to reach the other one.
  if (!changed || changed === 'metroOpen' || changed === 'metronomeBpm') app.applyMetro?.();
  if (changed === 'metronome') metroExternal(0);   // switched off mid-solve
  app.layoutEditor?.update();
  if (timer) timer.cfg.off = !!app.settings.scramblesOnly || !!app.layoutEditor?.editing;
}
app.applyAll = () => applyAll();

/* The scramble preview only exists while "Show cube" is on. Hidden with
   display:none it still held twisty's 3D engine, a scene and (being the first
   cube on the page) two WebGL contexts, for a cube nobody could see. Made at
   the end of boot, so the first screen never waits on it. */
function syncPreviewCube() {
  if (!previewBooted) return;
  if (!app.settings.showCube) { cube.release(); return; }
  if (cube.ready || previewStarting) return;
  cube.orbit = app.settings.cubeOrbit;
  previewStarting = cube.init().then((ok) => {
    previewStarting = null;
    // Switched off again while twisty was still loading.
    if (!app.settings.showCube) return cube.release();
    if (!ok) return;
    cube.setHints(app.settings.hintFacelets);
    if (app.scramble) showScramble(app.scramble, true);
  }).catch((err) => {
    previewStarting = null;
    console.warn('[cube] failed to initialise', err);
    cube.showFallback(t('preview unavailable'));
  });
}
app.refreshBackground = () => applyBackground(bg, app.settings);

/* =========================================================
   Fewest Moves

   The workspace does the attempt; everything it needs from the app it is
   handed, so nothing in fmcmode.js knows about sessions, the database or
   the preview. A finished attempt goes through recordSolve() like every
   other result, which is what keeps personal bests, the times list and
   cloud sync from needing a second version of themselves.
   ========================================================= */
const FMC_HOOKS = {
  scramble: () => app.scramble?.scramble || '',
  /* The preview is the one on the timer screen, driven with the scramble
     plus however much of the solution has been typed. `null` puts the
     scramble back on its own, which is what ending an attempt means. */
  preview: (alg) => {
    if (!app.scramble) return;
    cube.set(alg === null ? app.scramble.scramble : alg);
  },
  record: async (res) => {
    await recordSolve(res);
    /* recordSolve leaves the digits to whoever called it — the spacebar
       path writes them as the solve stops. Nothing writes them here, so
       the result of the attempt you just submitted would sit off screen
       while the times list showed it. */
    syncTimerDisplay();
  },
};

/** Show the workspace for 333fm, put it away for everything else. */
async function syncFmc() {
  const canShow = () => movesMode() && !dailyCtl()?.engaged;
  if (!canShow() && !_fmc) { document.body.classList.remove('fmc', 'fmc-attempting'); return; }
  try { await loadFmcModule(); }
  catch (err) { return lazyFailed(t('the Fewest Moves workspace'), err); }
  // The user can change event while the first module import is pending.
  await _fmc.getFmc(app, FMC_HOOKS).sync(canShow());
  updateHint();
}

function syncEventConfig() {
  const ev = eventOf(app.settings.event);
  if (timer) timer.cfg.useInspection = !ev.noInspection;
  // An hour-long attempt is not a solve the spacebar can start, so the timer
  // is stood down entirely for this event — see timerInputLive().
  syncFmc();
  // a trainer mode belongs to its events — fall back if the event changed
  if (!modesForEvent(app.settings.event).includes(app.settings.mode)) app.settings.mode = 'wca';
  // Leaving a blind event puts the panel away; arriving at one opens it only
  // if the solver asked for that in settings. Never forced open either way.
  bldOpen = bldEvent() && !!app.settings.bld?.showBreakdownByDefault;
  syncBldTimer();
  syncPhaseZoneVisibility();
  if (!bldSplitOn() && !multiphaseOn()) phaseReset();
  renderBld();
  // A relay always opens on its first puzzle, and the rail goes away entirely
  // when the event that owns it does.
  relayPos = 0;
  relaySplits = [];
  relayShown = null;
  renderRelayRail();
  // The virtual cube comes and goes with the event: a 3x3 has one, a clock does not.
  applyInputView();
}

/** The relay builder — which puzzles, in which order. */
const openRelayBuilder = () => openPanel('Relay', 'buildRelay', {}, app);
app.openRelayBuilder = openRelayBuilder;

async function setEvent(id) {
  if (id === app.settings.event) return true;
  if (!eventOf(id).relay) {
    if (document.querySelector('.event-session[open]')) return false;
    const virtual = app.settings.inputMode === 'virtual' && !!virtualSize(id);
    const current = app.session.id;
    const choice = await chooseEventSession(app, id, virtual);
    if (!choice || current !== app.session.id) return false;
    if (choice === 'new') await app.newSession(id, virtual);
    else if (choice !== 'continue') await app.switchSession(choice.id);
    if (choice !== 'continue') return app.settings.event === id;
  }
  await applyEvent(id);
  return app.settings.event === id;
}

async function applyEvent(id) {
  smartCube?.interrupt('Event changed');
  if (competitionTiming()) await leaveCompetition();
  /* Relay is not an event you can simply switch to: it is a relay, and a
     relay is a list of puzzles that has to exist before there is anything to
     scramble. Picking it opens the builder instead. */
  if (eventOf(id).relay && !relayList()) { openRelayBuilder(); return; }
  // Retain a legacy goal's units before this session is relabelled.
  if (app.session.goal && app.session.goal.moves == null) app.session.goal.moves = movesMode();
  app.settings.event = id;
  // A virtual session belongs to one event: changing event moves you to that
  // event's virtual session rather than relabelling this one.
  const moved = await syncVirtualSession();
  if (app.settings.event !== id) return;
  if (!moved) {
    app.session.event = id;
    await Sessions.put(app.session);
  }
  syncEventConfig();
  // The digits carry the last result of the session, and what that result
  // MEANS has just changed — 28 moves where a time used to be, or a dash
  // where a Fewest Moves session has nothing yet.
  syncTimerDisplay();
  // Swap the preview puzzle straight away. A 4x4 random-state scramble takes a
  // few seconds, and leaving the old puzzle on screen until it lands looks broken.
  const ev = eventOf(id);
  cube.configure(ev.puzzle, modeOf(app.settings.mode).view || app.settings.cubeView);
  timer.reset();
  persist();
  app.scrambleHistory = [];
  // Inside the window the day's scramble follows the timer — see Daily#engage.
  if (dailyCtl()?.engaged) dailyCtl().setEvent(id);
  refreshQueue(); nextScramble({ clear: true });
  renderAll();
}

/**
 * The session a trainer mode's solves go in — "OLL", "Pyra L4E" — made the
 * first time and reused after, so drilling OLL again lands back among your OLL
 * times instead of in whatever session happened to be open. Race and virtual
 * sessions are never picked up.
 */
function trainerName(modeId, event) {
  const mode = MODES[modeId];
  const short = eventOf(event).short;
  return event === '333' || mode.name.startsWith(short) ? mode.name : `${short} ${mode.name}`;
}

/** Whether a session is one trainingSession() made, judged the way it finds them. */
const isTrainerSession = (s) => !s.race && !s.virtual &&
  modesForEvent(s.event).some(id => MODES[id].kind === 'case' && trainerName(id, s.event) === s.name);

async function trainingSession(modeId, event) {
  const name = trainerName(modeId, event);
  let s = app.sessions.find(x => x.name === name && x.event === event && !x.race && !x.virtual);
  if (!s) {
    s = { id: uid(), name, event, createdAt: Date.now(), order: app.sessions.length };
    await Sessions.put(s);
    app.sessions.push(s);
  }
  return s;
}

let modeWanted = null;
async function setMode(id) {
  if (competitionTiming()) await leaveCompetition();
  modeWanted = id;
  await loadSetFor(id);
  const trainer = !virtualLive() && MODES[id]?.kind === 'case' ? await trainingSession(id, app.settings.event) : null;
  /* Two picks whose case lists load at different speeds: the last one clicked
     wins, not the last one to arrive. */
  if (modeWanted !== id) return;
  if (trainer && trainer.id !== app.session.id) {
    /* Remember where you came from, in settings so a reload keeps it. Leaving
       the trainer used to leave you in its session, doing ordinary solves in
       "OLL" with your own session's times nowhere to be seen. */
    if (!isTrainerSession(app.session)) app.settings.returnSessionId = app.session.id;
    await app.switchSession(trainer.id);
  } else if (!trainer && isTrainerSession(app.session)) {
    const back = app.settings.returnSessionId;
    app.settings.returnSessionId = null;
    if (back && back !== app.session.id && app.sessions.some(x => x.id === back)) await app.switchSession(back);
  }
  app.settings.mode = id;
  persist();
  timer.reset();
  app.scrambleHistory = [];
  refreshQueue(); nextScramble({ clear: true });
  updateLabels();
}

/**
 * `algs.html?…` hands a trainer mode and a list of case ids over in the
 * address bar: `index.html?train=pll&cases=T,Y,V`.
 *
 * Nothing here is a second way to configure the trainer. It writes the same
 * three settings the mode picker and the case picker write — event, mode,
 * allowedCases — and then gets out of the way, so a hand-off is
 * indistinguishable from having set it up by hand. The address bar is cleared
 * straight after for the same reason the race invite is: a reload should not
 * silently re-apply a choice you have since changed.
 */
/**
 * Take one parameter out of the address bar and leave the rest. Clearing the
 * whole query also took ?emu=1 with it, so every module loaded after an
 * invite thought it was on the real site (sync-auth.js EMULATED).
 */
function dropParam(name) {
  const u = new URL(location.href);
  u.searchParams.delete(name);
  history.replaceState(null, '', u.pathname + u.search + u.hash);
}

async function applyTrainerHandoff() {
  const p = new URLSearchParams(location.search);
  const modeId = p.get('train');
  if (!modeId) return;
  dropParam('train');

  const mode = MODES[modeId];
  const set = await loadSetFor(modeId);
  if (!mode || !set) { toast('That trainer set is not one this timer has'); return; }

  /* A mode belongs to its events; pick the first one it lists rather than
     leaving the timer on an event where syncEventConfig would drop straight
     back to a random-state scramble. */
  const event = mode.events === '*' ? app.settings.event : mode.events[0];
  if (EVENTS[event]) {
    app.settings.event = event;
    /* Straight into this trainer's own session. This runs before the timer
       and the solve list exist, so it only points at the session — boot loads
       its solves next. */
    const s = await trainingSession(modeId, event);
    // Same as setMode: picking Random state afterwards puts you back here.
    if (app.session && s.id !== app.session.id && !isTrainerSession(app.session)) app.settings.returnSessionId = app.session.id;
    selectSession(app, s);
  }
  app.settings.mode = modeId;

  /* Case ids that this set does not have are dropped rather than trusted: the
     link may be older than the set, and an allowedCases list with nothing
     matching in it would filter every case out. */
  const known = new Set(set.map(c => c.id));
  const wanted = (p.get('cases') || '').split(',').map(s => s.trim()).filter(id => known.has(id));
  if (wanted.length) app.settings.allowedCases[modeId] = wanted;
  else delete app.settings.allowedCases[modeId];

  persist();
  toast(wanted.length
    ? t(wanted.length === 1 ? '{mode} — {n} case loaded' : '{mode} — {n} cases loaded', { mode: mode.name, n: wanted.length })
    : t('{mode} — all {n} cases', { mode: mode.name, n: set.length }), { kind: 'good' });
}

app.setEvent = applyEvent;
app.requestEvent = setEvent;
app.setMode = setMode;

app.reload = async () => {
  app.sessions = await Sessions.all();
  await refreshCounts();
  app.solves = await Solves.bySession(app.session.id);
  lastStats = {};
  resetHistoryWindow();
  renderAll();
  closeDrawer();
};

app.allSolves = () => Solves.all();

app.exportSessionCSV = () => {
  /* Fewest Moves gets two columns of its own rather than a "time" column
     holding a move count: the seconds an attempt took are still worth having,
     and 28 moves is not 28 seconds. */
  const fmc = movesMode();
  /* One extra column rather than one per puzzle: a relay list is up to ten
     long, the column count would then change with the session, and a
     spreadsheet splits "2x2 4.210 | 3x3 9.870" on the pipe in one step
     anyway. Absent on every non-relay solve, and on every solve recorded
     before relays existed. */
  const hasRelay = app.solves.some(s => s.relay?.length);
  const rows = [fmc
    ? ['#', 'moves', 'penalty', 'scramble', 'solution', 'notes', 'seconds', 'comment', 'date']
    : ['#', 'time', 'penalty', 'scramble', 'case', 'comment', 'date',
       ...(hasRelay ? ['splits'] : [])]];
  app.solves.forEach((s, i) => rows.push(fmc ? [
    i + 1, Number.isFinite(s.fmcMoves) ? s.fmcMoves : '', s.penalty,
    s.scramble.replace(/\n/g, ' '), s.fmcSolution || '', s.fmcNotes || '',
    (s.timeMs / 1000).toFixed(1), s.comment || '', new Date(s.createdAt).toISOString(),
  ] : [
    i + 1, (s.timeMs / 1000).toFixed(3), s.penalty, s.scramble.replace(/\n/g, ' '),
    s.caseName || '', s.comment || '', new Date(s.createdAt).toISOString(),
    ...(hasRelay ? [(s.relay || []).map(p =>
      `${eventOf(p.event).short}${Number.isFinite(p.splitMs) ? ` ${(p.splitMs / 1000).toFixed(3)}` : ''}`).join(' | ')] : []),
  ]));
  download(`${app.session.name.replace(/\W+/g, '-')}.csv`, toCSV(rows), 'text/csv');
  toast(app.solves.some(s=>s.smartCube) ? t('CSV includes results only. Use a native backup or capture JSON to keep timed moves.') : t('CSV downloaded'), { kind: 'good', long:true });
};

/* ---------------- csTimer import ----------------
   csTimer's "export to file" writes JSON with a .txt extension, which is why
   a plain .json picker never sees it. We take the file, not the extension.

   Shape:
     { "session1": [ [[penalty, ms], scramble, comment, unixSeconds], ... ],
       "properties": { "sessionData": "<JSON string of names and options>" } }
   penalty is 0, 2000 (+2) or -1 (DNF); ms is already milliseconds.
   --------------------------------------------------- */

/** csTimer names its scramble types; map the ones that are really an event. */
function eventFromScrType(scrType = '', name = '') {
  const t = String(scrType || '').toLowerCase();
  const n = String(name || '').toLowerCase();
  const probe = t || n;
  const table = [
    ['333ni', '333bf'], ['333bf', '333bf'], ['333fm', '333fm'], ['333oh', '333oh'],
    ['444bld', '444bf'], ['444bf', '444bf'], ['555bld', '555bf'], ['555bf', '555bf'],
    ['333mbf', '333mbf'], ['mlt', '333mbf'],
    ['222', '222'], ['444', '444'], ['555', '555'], ['666', '666'], ['777', '777'],
    ['clk', 'clock'], ['clock', 'clock'], ['mgm', 'minx'], ['minx', 'minx'],
    ['pyr', 'pyram'], ['pyram', 'pyram'], ['skb', 'skewb'], ['skewb', 'skewb'],
    ['sq1', 'sq1'], ['sqr', 'sq1'], ['fto', 'fto'], ['8p', '8puzzle'], ['333', '333'],
  ];
  for (const [key, ev] of table) if (probe.includes(key)) return ev;
  return '333';
}

/** Names and per-session options, which csTimer stores as JSON inside JSON. */
function csTimerSessionMeta(data) {
  const out = {};
  try {
    const props = data.properties?.sessionData;
    if (!props) return out;
    const parsed = typeof props === 'string' ? JSON.parse(props) : props;
    for (const [k, v] of Object.entries(parsed)) {
      out[k] = { name: v?.name ? String(v.name) : '', scrType: v?.opt?.scrType || '' };
    }
  } catch { /* names and options are a bonus, never a requirement */ }
  return out;
}

app.importCsTimer = async (data, { onProgress } = {}) => {
  if (typeof data === 'string') data = JSON.parse(data);
  const meta = csTimerSessionMeta(data);

  const keys = Object.keys(data)
    .filter(k => /^session\d+$/.test(k) && Array.isArray(data[k]) && data[k].length)
    .sort((a, b) => (+a.slice(7)) - (+b.slice(7)));
  if (!keys.length) throw new Error(t('no csTimer sessions in that file'));

  let imported = 0;
  let order = app.sessions.length;
  const added = [];

  for (const key of keys) {
    const num = key.slice(7);
    const info = meta[num] || {};
    const event = eventFromScrType(info.scrType, info.name);
    const sess = {
      id: uid(),
      // csTimer stores the session number as the name until you rename it,
      // and a sidebar full of bare digits tells you nothing.
      name: (info.name && !/^\d+$/.test(info.name)) ? info.name : `csTimer ${num}`,
      event,
      createdAt: Date.now(),
      order: order++,
    };

    const solves = [];
    for (const item of data[key]) {
      if (!Array.isArray(item) || !Array.isArray(item[0])) continue;
      const [pen, ms] = item[0];
      if (!isFinite(ms)) continue;
      solves.push({
        id: uid(),
        sessionId: sess.id,
        event,
        mode: 'wca',
        scramble: item[1] || '',
        timeMs: ms,
        penalty: pen === -1 ? 'DNF' : pen === 2000 ? '+2' : 'none',
        /* csTimer keeps a Fewest Moves result in the same field as a time,
           as moves x 1000 — a 28 is stored as 28000. Without this the import
           lands a shelf of "28.00 second" solves in an event that has never
           been scored in seconds. */
        ...(event === '333fm' && pen !== -1 && isFinite(ms)
          ? { fmcMoves: Math.round(ms / 1000) } : {}),
        comment: typeof item[2] === 'string' ? item[2] : '',
        caseId: null, caseName: null,
        createdAt: item[3] ? item[3] * 1000 : Date.now(),
      });
    }
    if (!solves.length) continue;

    await Sessions.put(sess);
    // Written in blocks: a full csTimer history is tens of thousands of solves,
    // and one transaction holding all of them is where the browser gives up.
    for (let i = 0; i < solves.length; i += 1000) {
      await Solves.putMany(solves.slice(i, i + 1000));
      onProgress?.(imported + Math.min(i + 1000, solves.length), sess.name);
    }
    app.sessions.push(sess);
    added.push(sess);
    imported += solves.length;
  }

  if (!imported) throw new Error(t('those sessions had no readable solves'));
  await refreshCounts();
  return { solves: imported, sessions: added.length, first: added[0] };
};

/* ---------------- CubeDesk import ----------------
   CubeDesk's data export is also JSON in a .txt:
     { "sessions": [ { id, name, order, created_at } ],
       "solves":   [ { raw_time, time, cube_type, session_id, scramble,
                       dnf, plus_two, created_at, started_at, ended_at } ] }
   raw_time is seconds without the penalty (time is -1 on a DNF), and
   created_at is when the row was written, so a bulk upload stamps its whole
   history with one day; ended_at is when the solve actually happened.
   ------------------------------------------------ */

app.importCubeDesk = async (data, { onProgress } = {}) => {
  const bySess = new Map();
  for (const s of data.solves) {
    if (!s || !isFinite(s.raw_time)) continue;
    const k = s.session_id || '';
    if (!bySess.has(k)) bySess.set(k, []);
    bySess.get(k).push(s);
  }
  // Re-importing the same export would double every session; a solve with the
  // same moment and time as one already here is that solve.
  // ponytail: loads every solve once; fine for an import button.
  const seen = new Set((await Solves.all()).map(s => `${s.createdAt}|${s.timeMs}`));
  const meta = new Map((data.sessions || []).map(s => [s.id, s]));
  const keys = [...bySess.keys()].sort((a, b) => (meta.get(a)?.order ?? 1e9) - (meta.get(b)?.order ?? 1e9));

  let imported = 0, skipped = 0;
  let order = app.sessions.length;
  const added = [];

  for (const key of keys) {
    const rows = bySess.get(key);
    const counts = {};
    for (const r of rows) counts[r.cube_type] = (counts[r.cube_type] || 0) + 1;
    const event = eventFromScrType(Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0]);
    const name = String(meta.get(key)?.name || '').trim();
    const sess = {
      id: uid(),
      // CubeDesk users often name a session "3" for 3x3; bare digits say nothing here.
      name: name && !/^\d+$/.test(name) ? name : `CubeDesk ${name || eventOf(event).short}`,
      event,
      createdAt: Date.now(),
      order: order++,
    };

    const solves = [];
    for (const r of rows) {
      const timeMs = Math.round(r.raw_time * 1000);
      const createdAt = r.ended_at || Date.parse(r.created_at) || Date.now();
      if (seen.has(`${createdAt}|${timeMs}`)) { skipped++; continue; }
      solves.push({
        id: uid(),
        sessionId: sess.id,
        event: eventFromScrType(r.cube_type),
        mode: 'wca',
        scramble: r.scramble || '',
        timeMs,
        penalty: r.dnf ? 'DNF' : r.plus_two ? '+2' : 'none',
        comment: '',
        caseId: null, caseName: null,
        createdAt,
      });
    }
    if (!solves.length) continue;

    await Sessions.put(sess);
    for (let i = 0; i < solves.length; i += 1000) {
      await Solves.putMany(solves.slice(i, i + 1000));
      onProgress?.(imported + Math.min(i + 1000, solves.length), sess.name);
    }
    app.sessions.push(sess);
    added.push(sess);
    imported += solves.length;
  }

  if (!imported) throw new Error(skipped
    ? t('every solve in that file is already here')
    : t('those sessions had no readable solves'));
  await refreshCounts();
  return { solves: imported, sessions: added.length, skipped, first: added[0] };
};

/**
 * One importer for every file type. csTimer exports are JSON in a .txt, and a
 * Tagda backup is JSON in a .json, so sniffing the contents is both simpler
 * and more forgiving than trusting the extension.
 */
app.importFile = async (file, { onProgress } = {}) => {
  const text = (await file.text()).replace(/^\uFEFF/, '').trim();
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error(t('that file is not a timer export — it is not readable as JSON')); }

  if (data && data.app === 'tagdatimer' && Array.isArray(data.solves)) {
    const n = await importAll(data);
    await app.reload();
    return { kind: 'backup', solves: n, sessions: (data.sessions || []).length };
  }
  if (data && Object.keys(data).some(k => /^session\d+$/.test(k))) {
    const res = await app.importCsTimer(data, { onProgress });
    await app.reload();
    return { kind: 'cstimer', ...res };
  }
  if (data && Array.isArray(data.solves) && Array.isArray(data.sessions)
      && data.solves.some(s => s && 'raw_time' in s)) {
    const res = await app.importCubeDesk(data, { onProgress });
    await app.reload();
    return { kind: 'cubedesk', ...res };
  }
  throw new Error(t('unrecognised export — expected a Tagda backup, a csTimer or a CubeDesk file'));
};

/* =========================================================
   Input — keyboard + touch
   ========================================================= */
const isTyping = () => {
  const a = document.activeElement;
  if (!a) return false;
  const editable = a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable;
  // A focused field inside a closed overlay must not count as typing, or the
  // whole keyboard — spacebar included — goes dead.
  return editable && a.offsetParent !== null;
};
const modalOpen = () => wrappedOpen || !!app.layoutEditor?.editing || !!$('.event-session[open], .sotd-intro') || competitionOpen() || drawerOpen() || paletteOpen() || popoverOpen() || shareOpen() || reconOpen() || xp1Open() || announcementModal() || replayOpen();

/* Swipe the scramble on a touch screen, the way csTimer does: left for the
   next one, right for the one before. Only on #scramble-zone, which is outside
   #stage, so a swipe can never reach the timer; and only a clearly sideways
   move, so a vertical drag still scrolls a long scramble (touch-action: pan-y in
   base.css hands vertical moves to the browser and horizontal ones to us). A
   mouse is left alone: dragging across the text selects it. */
function wireScrambleSwipe() {
  const zone = $('#scramble-zone');
  const text = $('#scramble-text');
  let start = null;
  zone.addEventListener('pointerdown', (e) => {
    start = e.isPrimary && e.pointerType !== 'mouse' ? { x: e.clientX, y: e.clientY } : null;
  });
  zone.addEventListener('pointercancel', () => { start = null; });
  zone.addEventListener('pointerup', (e) => {
    if (!start || !e.isPrimary) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    if (timer.state !== 'idle' && timer.state !== 'cooldown') return;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) {
      if (scrambleIsSpokenFor()) { toast(spokenForWhy()); return; }
      if (dx < 0) forwardScramble(); else prevScramble();
      // The new scramble comes in from the side the finger is moving away from.
      if (app.settings.motion === 'full' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        text.animate([{ transform: `translateX(${dx < 0 ? 20 : -20}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
          { duration: 150, easing: 'ease-out' });
      }
      return;
    }
    // Scrambles only has no timer under the scramble: a tap beside it is "next".
    if (app.settings.scramblesOnly && Math.hypot(dx, dy) < 10 && !e.target.closest('button, a, .scramble')) forwardScramble();
  });
  $('#exit-scrambles-only').addEventListener('click', () => app.setSetting('scramblesOnly', false));
}

function wireInput() {
  // The editor owns keyboard gestures before any timer/input-mode listener.
  document.addEventListener('keydown', e => {
    if (!app.layoutEditor?.editing) return;
    app.layoutEditor.keydown(e);
    e.stopImmediatePropagation();
    if (e.code === 'Space' && !e.target.closest('input, textarea, button, select')) e.preventDefault();
  }, true);
  document.addEventListener('keyup', e => {
    if (app.layoutEditor?.editing) e.stopImmediatePropagation();
  }, true);
  /* Scrambles only: Space deals the next scramble and nothing else hears it.
     First listener on the document, so the virtual cube, the Stackmat and the
     timer below never see the press. The arrows and N still work from the
     shortcut handler. */
  document.addEventListener('keydown', (e) => {
    if (!app.settings.scramblesOnly || e.code !== 'Space' || isTyping() || modalOpen() || e.target.closest?.('[data-wrapped-launch]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) forwardScramble();
  }, true);

  let spaceDown = false;
  // Keys that stopped a running solve. Their keyup belongs to that same press
  // and must be swallowed too, or it lands on whatever the key normally does.
  const stopKeys = new Set();

  /* The virtual cube owns the letter block while it is on screen: a key csTimer
     turns a face with is a turn here, and never also a shortcut. Modifier
     chords and Shift go on to shortcuts. Arrow keys adjust the camera;
     controls in the Settings links keep their native keyboard behaviour. */
  let vSpace = false;
  document.addEventListener('keydown', (e) => {
    if (!vcube || !virtualLive() || !app.session.virtual || loadingSession || isTyping() || modalOpen() || e.target.closest('#vcube-tools, [data-wrapped-launch]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!e.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) {
      e.preventDefault(); e.stopImmediatePropagation();
      const view = virtualView(app.settings);
      const latitude = Math.max(-85, Math.min(85, view.latitude + (e.code === 'ArrowUp' ? 5 : e.code === 'ArrowDown' ? -5 : 0)));
      const longitude = ((view.longitude + (e.code === 'ArrowRight' ? 5 : e.code === 'ArrowLeft' ? -5 : 0) + 540) % 360) - 180;
      app.setSetting('virtualCamera', { latitude, longitude });
      return;
    }
    if (e.code === 'Escape') {
      // Nothing to reset, or a solve already recorded: Esc means what it always did.
      if (!vcube.armed || (timer.state === 'idle' && !vcube.moved)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      timer.reset();
      vcube.restart();
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat || timer.state !== 'idle' || !timer.inspectionEnabled || !vcube.armed) return;
      vSpace = true;
      timer.down(e.timeStamp);             // -> inspecting; the first turn starts the solve
      return;
    }
    if (e.shiftKey || !vcube.key(e.code, e.repeat)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !vSpace) return;
    vSpace = false;
    e.preventDefault();
    timer.up(e.timeStamp);
  }, true);

  /* On a Stackmat the spacebar only starts inspection, the same as on the
     virtual cube: the mat itself starts the solve when your hands come off it
     (see wireStackmat), and Escape cancels as usual. */
  let smSpace = false;
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !['stackmat', 'gan'].includes(inputMode()) || isTyping() || modalOpen() || e.target.closest?.('[data-wrapped-launch]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat || timer.state !== 'idle' || !timer.inspectionEnabled || stackmatShut()) return;
    smSpace = true;
    timer.down(e.timeStamp);               // -> inspecting
  }, true);
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !smSpace) return;
    smSpace = false;
    e.preventDefault();
    timer.up(e.timeStamp);                 // swallowed by the Timer: it was the inspection press
  }, true);

  /**
   * Both listeners run in the CAPTURE phase, before anything else on the
   * document, and stop the event dead when it was the key that ended a solve.
   *
   * Bubble-phase listeners could not do this. The shortcut handler is also on
   * document, so stopping a solve with `d` used to stop the solve *and* mark it
   * DNF, `h` opened the history, `f` went fullscreen — the timer had already
   * moved to `cooldown` by the time the shortcut handler looked at the state,
   * so its own guard let everything through. Killing the event here means one
   * keystroke is one instruction: stop.
   */
  document.addEventListener('keydown', (e) => {
    // Typed times and a Stackmat both own the timer outright; leaving the
    // spacebar live alongside them is how you get two records for one solve.
    // Locks prevent a new attempt, never the stop of an existing attempt.
    if (inputMode() !== 'timer' || movesMode()) return;
    if (timer.state === 'running') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) {
        stopKeys.add(e.code || e.key);
        spaceDown = false;
        timer.down(e.timeStamp);         // -> stop
      }
      return;
    }
    if (!timerInputLive() || e.repeat || stopKeys.has(e.code || e.key)) return;
    if (isTyping() || e.metaKey || e.ctrlKey || e.altKey) return;
    // Metronome and Wrapped controls keep their native Space activation.
    if (wrappedOpen || e.target?.closest?.('#metro, [data-wrapped-launch]')) return;
    if (e.code !== 'Space') return;
    e.preventDefault();
    if (modalOpen()) return;
    if (spaceDown) return;
    spaceDown = true;
    timer.down(e.timeStamp);
  }, true);

  /**
   * A release is delivered whenever the press was ours, and the input gate is
   * not consulted again to decide it.
   *
   * `timerInputLive()` is not a constant across a single keystroke. Stopping a
   * race solve records it, and recording it locks the timer for the rest of the
   * round — so the spacebar that ended the solve went DOWN while the timer was
   * live and came UP while it was not. Asking the gate again here threw that
   * keyup away, and it took two things with it: the timer only leaves
   * `cooldown` on a release, so it sat there, and `spaceDown` was left set, so
   * the next press was swallowed as a repeat. The visible result was the one
   * people reported — the round ends, you press space for the next scramble,
   * and nothing happens until you press again or click the timer.
   *
   * `stopKeys` and `spaceDown` already answer the only question that matters:
   * did the keydown handler act on this press. Both are set on the far side of
   * every check the keydown makes, so trusting them is not a relaxation of the
   * gate — it is the same decision, remembered rather than re-taken against
   * state that has since moved.
   */
  document.addEventListener('keyup', (e) => {
    const key = e.code || e.key;
    if (stopKeys.has(key)) {
      stopKeys.delete(key);
      e.preventDefault();
      e.stopImmediatePropagation();
      if (key === 'Space') spaceDown = false;
      timer.up(e.timeStamp);             // cooldown -> idle
      return;
    }
    if (e.code !== 'Space') return;
    const wasOurs = spaceDown;
    spaceDown = false;
    if (!wasOurs) return;
    e.preventDefault();
    timer.up(e.timeStamp);
  }, true);

  // Touch / pen always drive the timer — on a phone there is no other way to
  // start it. A mouse click does not, unless you ask for it: reaching for the
  // mouse mid-session, or a stray click anywhere on the stage, would otherwise
  // start or stop a solve you never meant to touch.
  //
  // ONE listener, on #stage only. #timer-zone lives inside #stage, so binding
  // both meant a single tap on the digits ran the handler twice as it bubbled:
  // down() took idle -> inspecting (swallowing the matching up), then the
  // second down() took inspecting -> holding -> ready, and the second up()
  // started the solve. On a phone -- the one place touch is the only input --
  // inspection was therefore skipped entirely and the timer just ran.
  const pointerOK = (e) => (timerInputLive() || (timer.state === 'running' && inputMode() === 'timer' && !movesMode()))
    && ((e.pointerType !== 'mouse') || app.settings.mouseTimer);
  /* On a phone the whole empty screen is the timer, not only the stage — but
     never a control, a sheet, the dock, the recent strip, the scramble card or
     another tab. Above that the stage is the timer, exactly as it always was. */
  const PHONE_NOT = 'button, a, input, select, textarea, label, [role="button"], [contenteditable], .solve-chip, .panel, '
    + '#topbar, #scramble-zone, #timer-avgs, #timer-hint, #last-actions, #ph-recent, #ph-dock, .ph-screen, .sheet, .sheet-scrim, #panel-cube';
  /* Once an attempt is under way (inspection, the hold, the solve) the phone
     has hidden everything but the clock, and any tap is the timer's — bar the
     ✕ that cancels inspection and a sheet somebody opened from a shortcut. */
  const phoneOK = (e) => (FOCUS_STATES.has(timer.state)
    ? !e.target.closest('#inspect-cancel, .sheet, .sheet-scrim')
    : phoneShell.tab() === 'timer' && !e.target.closest(PHONE_NOT));
  const touchOK = (e) => !modalOpen() && (e.target.closest('#layout-viewport')
    ? !!e.target.closest('[data-widget="timer"]') && !e.target.closest('button, a, input, select')
    : phoneShell?.on()
    ? phoneOK(e)
    : (!!e.target.closest('#stage') && !e.target.closest('button, a, input, select, .solve-chip, .panel, #topbar')));

  // A second finger landing mid-solve must not count as a stop, and its release
  // must not count as the release of the first. `isPrimary` is exactly that
  // distinction and the browser maintains it for us: one primary pointer at a
  // time, extra fingers arrive non-primary. Deliberately not a pointer id we
  // latch onto — a press whose release never comes back (capture stolen,
  // inspection abandoned with Esc, the page backgrounded mid-hold) would leave
  // the id set and every later tap ignored, i.e. a screen dead to touch until
  // reload.
  //
  // `tracking` gates only the release, never the press, so it cannot wedge. It
  // says "the press this release belongs to was one we acted on", which is what
  // stops a pointerup that began life on a panel from starting a solve.
  let tracking = false;

  /* Swipe to edit (js/swipe-edit.js): on a touch screen, a press on the digits right
     after a solve may be a swipe, so it asks first and may hold the press back
     for a moment. Only with the timer idle, a solve on the digits, touch the
     thing that times (not a Stackmat, typed times, the virtual cube or Fewest
     Moves), and nothing open over the timer tab. It is not refused in a race,
     a 1v1 or the Scramble of the Day: the +2 and DNF pills work there once the
     time is in, the late-penalty sync carries the edit to the board, and an
     attempt under way is never idle. Cooldown does not count: that is the
     press that stopped the solve, still down. */
  const swipeEditOK = (e) => touchOK(e) && app.settings.swipeEdit !== false
    && e.pointerType !== 'mouse'
    && timer.state === 'idle' && !!shownSolve() && !modalOpen()
    && !app.settings.scramblesOnly && inputMode() === 'timer' && !movesMode();
  const swipe = wireSwipeEdit({
    eligible: swipeEditOK,
    penalty: () => shownSolve()?.penalty || 'none',
    act: (dir) => {
      const s = shownSolve();
      if (!s || timer.state !== 'idle') return;
      if (dir === 'left') deleteThrottled(s);
      else penalizeLast(dir === 'up' ? '+2' : dir === 'down' ? 'DNF' : 'none');
    },
    // Not a swipe after all: the press the timer would have had, as it landed.
    handoff: (at) => {
      if (timer.state !== 'idle') return;
      tracking = true;
      timer.down(at);
    },
    tap: (at, upAt) => {
      if (timer.state !== 'idle') return;
      timer.down(at);
      timer.up(upAt);
    },
  });

  const down = (e) => {
    if (!e.isPrimary) return;
    const ours = pointerOK(e) && touchOK(e);
    if (swipe.press(e, ours)) { tracking = false; return; }
    if (!ours) { tracking = false; return; }
    tracking = true;
    e.preventDefault();
    timer.down(e.timeStamp);
  };
  const up = (e) => {
    if (!e.isPrimary || !tracking) return;
    tracking = false;
    /* `tracking` is the whole question — see the note on the keyup handler.
       Re-asking pointerOK here had the identical failure on touch, which is
       the one input where there is no other way to start the timer: the tap
       that stopped a race solve locked the timer as it landed, its release was
       discarded, and the first tap of the next round went nowhere. */
    timer.up(e.timeStamp);
  };

  // On #app rather than #stage so a phone can use the whole screen; touchOK
  // still keeps a desktop to the stage.
  $('#app').addEventListener('pointerdown', down);
  // The release goes on the window: a finger that slides off the stage mid-solve
  // would otherwise never deliver its pointerup to #stage, and the solve would
  // keep running with nothing left to stop it.
  addEventListener('pointerup', up);
  // A cancel is not a release. The browser cancels a touch it has taken for a
  // scroll, a palm or a system gesture, and treating that as the release
  // started a solve in the middle of inspection that nobody let go for.
  addEventListener('pointercancel', (e) => {
    if (!e.isPrimary || !tracking) return;
    tracking = false;
    timer.abortPress();
  });

  window.addEventListener('blur', () => {
    spaceDown = false;
    tracking = false;
    swipe.cancel();
    stopKeys.clear();
    if (timer.state !== 'running') timer.reset();
  });
}

/* =========================================================
   Chrome (top bar, history strip, scramble tools)
   ========================================================= */
/** Copy, then say what actually happened rather than assuming it worked. */
async function copyToast(text, label = 'Copied') {
  if (!text) { toast('Nothing to copy'); return; }
  if (await copy(text)) toast(t('{what} copied', { what: t(label) }), { kind: 'good' });
  else toast('Your browser blocked the clipboard', { kind: 'bad' });
}
app.copyToast = copyToast;

function wireChrome() {
  $('#btn-event').addEventListener('click', (e) => {
    popover(e.currentTarget, EVENT_ORDER.map(id => ({
      label: EVENTS[id].name,
      badge: EVENTS[id].short,
      on: id === app.settings.event,
      /* Relay has no scramble of its own until you say which puzzles are in
         it, so picking it opens the builder rather than switching to an event
         with nothing to generate. */
      onSelect: () => (EVENTS[id].relay ? openRelayBuilder() : setEvent(id)),
    })), { columns: 2, minWidth: 400 });
  });

  $('#btn-mode').addEventListener('click', (e) => {
    const list = modesForEvent(app.settings.event).map(id => ({
      label: MODES[id].name,
      badge: MODES[id].kind === 'wca' ? 'WCA' : '',
      on: id === app.settings.mode,
      onSelect: () => setMode(id),
    }));
    if (setFor(app.settings.mode)) {
      list.push({ sep: true }, { label: t('Pick cases…'), badge: 'K', onSelect: () => openPanel('Cases', 'buildCases', undefined, app) });
    }
    popover(e.currentTarget, [{ title: t('Scramble mode') }, ...list]);
  });

  $('#btn-session').addEventListener('click', e => showSessions(e.currentTarget));
  function showSessions(anchor, expanded = new Set()) {
    const refresh = () => {
      const scroll = $('#popover').scrollTop;
      showSessions(anchor, expanded);
      $('#popover').scrollTop = scroll;
    };
    const list = pickerGroups(app, expanded, refresh, 'pop-title').flatMap(({ heading, rows, pinned }) => [
      { node: heading },
      ...rows.map(s => ({
          label: s.name,
          pin: pinButton(app, s),
          badge: (pinned ? (EVENTS[s.event]?.short || '') + ' · ' : '') + (app.sessionCounts.get(s.id) || 0),
          on: s.id === app.session.id,
          onSelect: () => app.switchSession(s.id),
          action: {
            title: t('Edit {name}', { name: s.name }),
            icon: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
            onClick: () => editSession(anchor, s),
          },
      })),
    ]);
    popover(anchor, [
      { label: t('Start Competition Mode'), onSelect: () => app.openCompetition() },
      { label: t('Competition history'), onSelect: () => app.competitionHistory() },
      { sep: true },
      { label: t('+ New session'), onSelect: () => app.newSession() },
      { label: 'Manage…', onSelect: () => openPanel('Sessions', 'buildSessions', undefined, app) },
      ...list,
    ], { minWidth: 270 });
  }

  $('#btn-stats').addEventListener('click', () => openPanel('Statistics', 'buildStats', { wide: true }, app));
  $('#btn-gear').addEventListener('click', () => openPanel('Your cubes', 'buildGear', { wide: true }, app));
  $('#btn-theme').addEventListener('click', () => openPanel('Appearance', 'buildAppearance', undefined, app));
  $('#btn-settings').addEventListener('click', () => openPanel('Settings', 'buildSettings', undefined, app));
  $('#btn-vcube-angle')?.addEventListener('click', () => app.openVirtualCubeSettings('view'));
  $('#btn-vcube-settings')?.addEventListener('click', () => app.openVirtualCubeSettings('cube'));
  $('#vcube-tools')?.addEventListener('keydown', e => e.stopPropagation());
  $('#btn-spotify').addEventListener('click', () => openPanel('Spotify', 'buildSpotify', undefined, app));
  $('#btn-race').addEventListener('click', () => openPanel('Race', 'buildRace', undefined, app));
  syncSotdChip();
  // daily.js fires this the moment a result lands, so the chip goes without
  // waiting for the window to be closed.
  window.addEventListener('sotd-done', syncSotdChip);
  $('#btn-about').addEventListener('click', () => openPanel('About', 'buildAbout', undefined, app));
  const wrappedBtn = $('#btn-wrapped-top');
  wrappedBtn?.addEventListener('click', e => app.openWrapped(e.currentTarget));
  // A week in the bar, then Settings and the palette keep it.
  if (!wrappedFeatured()) wrappedBtn?.remove();
  // Fetch the recap while the pointer is on its way, so it opens with the music.
  for (const type of ['pointerenter', 'focus']) wrappedBtn?.addEventListener(type, () => {
    if (!timerIdle()) return;
    import('./wrapped.js').catch(() => {});
    loadWidgetStyle('wrapped').catch(() => {});
  }, { once: true });
  $('#btn-open-history').addEventListener('click', () => openPanel(t('All solves'), 'buildHistory', { wide: true }, app));

  /* Compact topbar menu. The panel is the icon row itself (see the CSS at the
     bottom of components.css), so there is nothing to build here — only the
     three ways it should close: picking something, pressing Escape, or
     touching anything else. */
  const menuBtn = $('#btn-menu');
  const menuRow = $('#topbar-right');
  const closeMenu = () => {
    menuRow.classList.remove('open');
    menuBtn.classList.remove('on');
    menuBtn.setAttribute('aria-expanded', 'false');
  };
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menuRow.classList.toggle('open');
    menuBtn.classList.toggle('on', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  });
  menuRow.addEventListener('click', closeMenu);
  document.addEventListener('click', (e) => {
    if (menuRow.classList.contains('open') && !menuRow.contains(e.target)) closeMenu();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  // stats stay folded away until you ask for them
  const statsPanel = $('#panel-stats');
  const statsToggle = $('#stats-toggle');
  const applyStatsCollapsed = (collapsed) => {
    if (collapsed) setAverageEditing(statsPanel, false);
    statsPanel.dataset.collapsed = String(collapsed);
    statsToggle.setAttribute('aria-expanded', String(!collapsed));
    statsToggle.title = collapsed ? t('Show statistics') : t('Hide statistics');
  };
  applyStatsCollapsed(app.settings.statsCollapsed !== false);
  statsToggle.addEventListener('click', () => {
    const collapsed = statsPanel.dataset.collapsed !== 'true';
    applyStatsCollapsed(collapsed);
    app.setSetting('statsCollapsed', collapsed);
    if (!collapsed) renderStats();
  });
  app.expandStats = () => { applyStatsCollapsed(false); app.setSetting('statsCollapsed', false); renderStats(); };
  $('#stats-edit-toggle').addEventListener('click', () => {
    const editing = statsPanel.dataset.avgEditing !== 'true';
    if (editing) app.expandStats();
    setAverageEditing(statsPanel, editing);
  });
  // Restoring defaults can change `statsCollapsed` without going through the
  // toggle, and the panel's own data attribute is what the CSS reads.
  app.syncStatsCollapsed = () => applyStatsCollapsed(app.settings.statsCollapsed !== false);
  // Every statistic opens the solves behind it — times, scrambles, and a copy
  // button for pasting the lot somewhere else.
  $$('.stat[data-k]').forEach((cell) => {
    cell.title = t('See the solves behind this');
    cell.addEventListener('click', () => {
      if (cell.querySelector('input')) return;
      const k = cell.dataset.k;
      openPanel(STAT_LABELS[k] || k, 'buildStatDetail', { wide: true }, app, k);
    });
  });
  /* And the session bests, which until now were figures you could read but not
     open — so the fastest ao5 of a session was the one average there was no way
     to share a card of. Same drawer, same share button, `best-` window. */
  $$('.bst[data-b]').forEach((cell) => {
    cell.title = t('See the solves behind this — and share it');
    cell.addEventListener('click', () => {
      if (cell.querySelector('input')) return;
      const k = 'best-' + cell.dataset.b;
      openPanel(STAT_LABELS[k] || k, 'buildStatDetail', { wide: true }, app, k);
    });
  });

  $('#mini-chart-btn')?.addEventListener('click', () =>
    openPanel('Statistics', 'buildStats', { wide: true }, app));
  // Consistency is a whole-session figure, so it opens Statistics at the card that works it out.
  const consTile = $('#stat-cons');
  consTile.title = t('How this is worked out');
  consTile.addEventListener('click', async () => {
    await openPanel('Statistics', 'buildStats', { wide: true }, app);
    $('#cons-card')?.scrollIntoView({ block: 'start' });
  });

  $('#btn-clear-session').addEventListener('click', clearSession);

  $('#drawer-close').addEventListener('click', closeDrawer);
  $('#scrim').addEventListener('click', closeDrawer);

  $('#btn-next-scramble').addEventListener('click', forwardScramble);
  $('#btn-prev-scramble').addEventListener('click', prevScramble);
  $('#btn-copy-scramble').addEventListener('click', () => copyToast(app.scramble?.scramble || '', 'Scramble'));
  $('#btn-custom-scramble').addEventListener('click', () => openPanel(t('Your scrambles'), 'buildCustomScrambles', undefined, app));
  $('#btn-custom-exit').addEventListener('click', () => app.clearCustomScrambles());
  $('#scramble-text').addEventListener('click', () => copyToast(app.scramble?.scramble || '', 'Scramble'));

  $$(t('#view-toggle button[data-view="3D"], #view-toggle button[data-view="2D"]')).forEach(b =>
    b.addEventListener('click', () => app.setSetting('cubeView', b.dataset.view)));
  // A 3D button that cannot draw anything, and an angle to reset that does not exist.
  if (!hasWebGL()) for (const b of $$(t('#view-toggle button[data-view="3D"], #btn-reset-orbit'))) b.hidden = true;

  /* Hide the preview from the preview itself. The same switch the settings
     panel writes, so it is not a second piece of state — and the toast says
     where it went, because a widget that vanishes with no way back is worse
     than one that was in the way. */
  $('#cube-close')?.addEventListener('click', () => {
    app.setSetting('showCube', false);
    toast('Preview hidden — Appearance › Layout › Scramble preview brings it back', { long: true });
  });

  // Drag the preview anywhere on screen; the 2D/3D buttons inside it stay
  // clickable, and the position survives a reload.
  cubeDrag = makeDraggable($('#panel-cube'), {
    handle: '#cube-grip',
    enabled: () => !app.layoutEditor?.active,
    get: () => app.settings.cubePos,
    // Where the preview sits decides how far up the rails have to stop, so the
    // rails are re-measured the moment it lands somewhere new.
    set: (pos) => { app.settings.cubePos = pos; persist(); measureLayout(); },
  });
  app.resetCubePosition = () => {
    if (app.layoutEditor?.active) { app.layoutEditor.resetWidget('cube'); return; }
    cubeDrag.reset(); toast('Preview back in its corner');
  };

  /* Drag any of the panels by the grip on its top edge. The left rail, the
     right rail and the bar across the bottom light up while one is in the air
     and it clicks into whichever you drop it on; drop it anywhere else and it
     stays there, floating. */
  initTiles({
    settings: app.settings,
    save: (id, cfg) => {
      app.settings.tiles = { ...(app.settings.tiles || {}), [id]: cfg };
      persist();
    },
    // After the panel is back in the document, not before — applyTheme decides
    // whether each rail earns a column by looking at what is in it.
    onPlaced: () => {
      applyTheme(app.settings);
      // A rail that just appeared or vanished changes the stage's column count,
      // and with it the width the scramble has to fit into.
      fitScrambleToLine($('#scramble-text'));
    },
  });

  app.layoutEditor = initInteractiveLayout(app, {
    busy: () => FOCUS_STATES.has(timer.state) || fmcAttempting() || competitionTiming(),
    ready: () => !!app.layoutStatsReady,
    beforeEdit: () => { closeDrawer(); closePopover(); timer.abortPress(); },
    onEditing: editing => {
      timer.cfg.off = !!app.settings.scramblesOnly || editing;
      smartCube?.sync();
    },
    onLayout: () => {
      applyTiles(app.settings); applyTheme(app.settings);
      measureWidgetClock();
      remeasureHistory(); fitScrambleToLine($('#scramble-text'));
    },
    notice: message => toast(message),
  });
  timer.cfg.off = !!app.settings.scramblesOnly || app.layoutEditor.editing;

  app.resetTiles = () => {
    if (app.layoutEditor.active) { app.layoutEditor.reset(); return; }
    app.settings.tiles = null;
    app.settings.widgetLayouts = null;
    persist();
    applyAll();
    toast('Panels back where they started');
  };

  // Spinning the cube only helps if the angle survives the next scramble and
  // the next visit, so read it back whenever a drag on the cube itself ends.
  const rememberOrbit = debounce(async () => {
    const orbit = await cube.getOrbit();
    if (!orbit) return;
    app.settings.cubeOrbit = orbit;
    persist();
  }, 400);
  for (const ev of ['pointerup', 'pointercancel', 'wheel']) {
    $('#cube-holder').addEventListener(ev, rememberOrbit, { passive: true });
  }

  app.resetCubeOrbit = () => {
    cube.clearOrbit();
    app.settings.cubeOrbit = null;
    persist();
    toast('Cube angle reset');
  };
  $('#btn-reset-orbit').addEventListener('click', (e) => { e.stopPropagation(); app.resetCubeOrbit(); });

  wireMascot();
  // Same window as the algorithm library's, built by the same module.
  const metro = mountMetro(app.settings, persist, $('#app'));
  app.layoutEditor.refresh();
  app.applyMetro = metro.apply;
}

/* =========================================================
   Phones — the dock, the tabs and the sheets (js/phoneshell.js)
   ========================================================= */
function wirePhoneShell() {
  const setPenalty = async (solve, p) => {
    if (solve.competitionSetId) solve.penaltyUpdatedAt=Date.now();
    solve.penalty = p;
    await Solves.put(solve).catch(error => console.warn('[db] edit retained for recovery', error));
    sharePenalty(solve);
    renderAll();
    syncTimerDisplay();
  };
  phoneShell = initPhoneShell(app, {
    cube,
    setEvent, setMode, openRelayBuilder,
    openPanel: (title, builder, opts, ...rest) => openPanel(title, builder, opts, app, ...rest),
    reconstructSolve, repeatScramble, openReplay, hasReplay, copyToast, setPenalty,
    deleteSolve: (solve) => deleteThrottled(solve),
    saveNote: (solve, text) => {
      // The live record, found by id, so a solve deleted since the sheet
      // opened is never written back.
      const live = app.solves.find(s => s.id === solve.id);
      if (!live || (live.comment || '') === text) return;
      live.comment = solve.comment = text;
      Solves.put(live).then(() => toast(t('Note saved'))).catch(error => console.warn('[db] note retained for recovery', error));
    },
    hasCases: () => !!setFor(app.settings.mode),
    shownSolve, timerIdle, remeasureHistory, tabChanged,
    sessionSolves: (id) => Solves.bySession(id),
    spotifyLinked: () => !!spotify?.connected && !accessDenied,
    click: (sel) => $(sel)?.click(),
  });
}

/* =========================================================
   Mascot — the brand cube, let loose on the page
   ========================================================= */
function wireMascot() {
  const box = $('#mascot');
  const img = $('#mascot-img');
  if (!box) return;

  const clampSize = (n) => Math.max(90, Math.min(460, Math.round(n)));
  const applySize = () => {
    const n = clampSize(app.settings.mascotSize);
    box.style.width = `${n}px`;
    box.style.height = `${n}px`;
    mascotDrag?.apply();          // a bigger cube can end up off screen
  };

  const mascotDrag = makeDraggable(box, {
    enabled: () => getComputedStyle(box).position === 'fixed',
    get: () => app.settings.mascotPos,
    set: (pos) => { app.settings.mascotPos = pos; persist(); },
    ignore: t('#mascot-bar button'),
  });

  const show = (on) => {
    box.hidden = !on;
    app.settings.mascotOpen = on;
    persist();
    if (on) { applySize(); mascotDrag.apply(); }
  };

  // Restoring defaults changes mascotOpen/mascotPos/mascotSize underneath him;
  // this is how those settings reach the element.
  app.applyMascot = () => {
    box.hidden = !app.settings.mascotOpen;
    if (!box.hidden) { applySize(); mascotDrag.apply(); }
  };

  $('#brand').addEventListener('click', () => show(box.hidden));
  $('#mascot-close').addEventListener('click', (e) => { e.stopPropagation(); show(false); });
  $('#mascot-bigger').addEventListener('click', (e) => {
    e.stopPropagation();
    app.settings.mascotSize = clampSize(app.settings.mascotSize * 1.25);
    persist(); applySize();
  });
  $('#mascot-smaller').addEventListener('click', (e) => {
    e.stopPropagation();
    app.settings.mascotSize = clampSize(app.settings.mascotSize / 1.25);
    persist(); applySize();
  });
  // Scroll over him to resize, which is what everyone tries first.
  box.addEventListener('wheel', (e) => {
    if (app.layoutEditor?.active) return;
    e.preventDefault();
    app.settings.mascotSize = clampSize(app.settings.mascotSize * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    persist(); applySize();
  }, { passive: false });

  applySize();
  if (app.settings.mascotOpen) show(true);
  app.closeMascot = () => show(false);
  void img;
}

/* =========================================================
   Keyboard shortcuts
   ========================================================= */
const STRAY_KEY_MS = 400;
function wireShortcuts() {
  document.addEventListener('keydown', async (e) => {
    if (wrappedOpen || isTyping()) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    // Which named action this key is bound to (keybinds.js); null for none.
    const action = mod || e.altKey ? null : actionFor(e);

    // palette — its key works over an open panel too, so it is asked first
    if (mod && k.toLowerCase() === 'k') { e.preventDefault(); return openPaletteWithCommands(); }
    if (action === 'palette' && !paletteOpen()) { e.preventDefault(); return openPaletteWithCommands(); }
    if (mod && k.toLowerCase() === 'c' && !window.getSelection().toString()) {
      e.preventDefault(); return copyToast(app.scramble?.scramble || '', 'Scramble');
    }
    if (mod && k.toLowerCase() === 'z') { e.preventDefault(); return undoDelete(); }
    if (mod && e.shiftKey && (k === 'Delete' || k === 'Backspace')) { e.preventDefault(); return clearSession(); }

    if (k === 'Escape') {
      // The trainer handles its own Escape first when an attempt is in flight,
      // and stops the event there; reaching here means it wants to close.
      if (xp1Open()) return void closeXp1();
      if (reconOpen()) return void closeRecon();
      if (shareOpen()) return closeShare();
      if (paletteOpen()) return closePalette();
      if (!$('#mascot').hidden) return app.closeMascot();
      if (drawerOpen()) return closeDrawer();
      if (popoverOpen()) return closePopover();
      if (timer.cancel()) return;
      if (document.body.classList.contains('zen')) document.body.classList.remove('zen');
      return;
    }

    if (mod || e.altKey || modalOpen()) return;
    if (timer.state !== 'idle' && timer.state !== 'cooldown') return;
    // Slapping the keyboard to stop a solve often lands a second key a beat
    // after the one that stopped it. That key is part of the stop, not an
    // instruction, so plain-key shortcuts wait out a short grace window.
    if (performance.now() - (timer.stoppedAt ?? -Infinity) < STRAY_KEY_MS) return;

    const last = app.solves.at(-1);

    switch (action) {
      case 'deleteLast':
        e.preventDefault();
        if (e.repeat) break;                   // a held key is one intent, not many
        if (!last) toast('No solves yet');
        else if (!deleteThrottled(last)) toast('One at a time — undo is Ctrl+Z');
        break;
      case 'plus2': e.preventDefault(); if (!e.repeat) penalizeLast('+2'); break;
      case 'dnf': e.preventDefault(); if (!e.repeat) penalizeLast('DNF'); break;
      case 'noPenalty': e.preventDefault(); if (!e.repeat) penalizeLast('none'); break;
      case 'comment': e.preventDefault(); if (last) commentOn(last); break;
      case 'replay':
        e.preventDefault();
        if (last && hasReplay(last.id)) openReplay(last);
        else toast(replayEnabled() ? t('No replay for the last solve') : t('Webcam replay is off. Turn it on in Settings'));
        break;
      case 'repeat':
        e.preventDefault();
        if (last) repeatScramble(last); else toast('No solves yet');
        break;

      case 'ownScrambles':
        e.preventDefault();
        /* Pasting your own scrambles in here is the same instruction as the
           arrow keys, one step further round: it replaces today's scramble
           with one of your choosing, on the one attempt that counts. */
        if (scrambleIsSpokenFor()) { toast(spokenForWhy()); break; }
        // A relay needs one scramble per puzzle; a pasted list is a queue of
        // single ones, so there is nothing sensible to do with it here.
        if (relayOn()) { toast('Your own scrambles are not available on a relay'); break; }
        openPanel(t('Your scrambles'), 'buildCustomScrambles', undefined, app);
        break;
      case 'prevScramble': e.preventDefault(); prevScramble(); break;
      case 'nextScramble': e.preventDefault(); forwardScramble(); break;

      case 'relayPrev': e.preventDefault(); relayGoto(relayPos - 1); break;
      case 'relayNext': e.preventDefault(); relayGoto(relayPos + 1); break;

      case 'event': e.preventDefault(); $('#btn-event').click(); break;
      case 'mode': e.preventDefault(); $('#btn-mode').click(); break;
      case 'sessions': e.preventDefault(); $('#btn-session').click(); break;
      case 'stats': e.preventDefault(); $('#btn-stats').click(); break;
      case 'history': e.preventDefault(); $('#btn-open-history').click(); break;
      case 'appearance': e.preventDefault(); $('#btn-theme').click(); break;
      case 'settings': e.preventDefault(); $('#btn-settings').click(); break;
      case 'shortcuts': e.preventDefault(); openShortcuts(); break;
      case 'about': e.preventDefault(); $('#btn-about').click(); break;
      case 'recon': e.preventDefault(); $('#btn-recon').click(); break;
      case 'xp1':        e.preventDefault(); $('#btn-xp1').click(); break;
      case 'spotify': e.preventDefault(); $('#btn-spotify').click(); break;
      case 'gear': e.preventDefault(); $('#btn-gear').click(); break;
      case 'learn':
        e.preventDefault();
        learn.setEnabled(!learn.enabled);
        break;
      case 'peek':
        e.preventDefault();
        if (learn.enabled) learn.peek();
        break;
      case 'cases':
        e.preventDefault();
        if (setFor(app.settings.mode)) openPanel('Cases', 'buildCases', undefined, app);
        else toast('Current mode has no case list');
        break;

      case 'zen':
        e.preventDefault(); document.body.classList.toggle('zen'); break;
      case 'fullscreen':
        e.preventDefault();
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen?.().catch(() => {});
        break;
      case 'cubeView':
        e.preventDefault();
        app.setSetting('cubeView', app.settings.cubeView === '3D' ? '2D' : '3D');
        if (app.scramble) showScramble(app.scramble, true);
        break;
      case 'inspection':
        e.preventDefault();
        app.setSetting('inspection', !app.settings.inspection);
        toast(t(app.settings.inspection ? 'Inspection on' : 'Inspection off'));
        break;
      default: break;
    }
  });
}

/* =========================================================
   Command palette contents
   ========================================================= */
function openPaletteWithCommands() {
  openPalette(() => {
    const out = [];
    for (const id of EVENT_ORDER) {
      out.push({
        kind: 'event', label: EVENTS[id].name, keywords: EVENTS[id].short,
        run: () => (EVENTS[id].relay ? openRelayBuilder() : setEvent(id)),
      });
    }
    for (const id of modesForEvent(app.settings.event)) {
      out.push({ kind: 'mode', label: MODES[id].name, keywords: MODES[id].desc, run: () => setMode(id) });
    }
    for (const s of app.sessions) {
      out.push({ kind: 'session', label: s.name, run: () => app.switchSession(s.id) });
    }
    out.push(
      { kind: 'go', label: 'Statistics', key: keyLabel('stats'), run: () => $('#btn-stats').click() },
      { kind: 'go', label: 'Tagda Wrapped 2026', keywords: t('year in cubing recap'), run: () => app.openWrapped() },
      { kind: 'go', label: t('All solves'), key: keyLabel('history'), run: () => $('#btn-open-history').click() },
      { kind: 'go', label: 'Appearance', key: keyLabel('appearance'), run: () => $('#btn-theme').click() },
      { kind: 'go', label: 'Settings', key: keyLabel('settings'), run: () => $('#btn-settings').click() },
      { kind: 'go', label: 'Gear', key: keyLabel('gear'), keywords: t('cube lube tension magnets hardware collection'), run: () => $('#btn-gear').click() },
      { kind: 'go', label: t('Keyboard shortcuts'), key: keyLabel('shortcuts'), run: () => openShortcuts() },
      { kind: 'go', label: t('Webcam replay'), keywords: t('webcam video camera recording film replay'), run: () => openCameraPanel() },
      { kind: 'go', label: 'About', key: keyLabel('about'), run: () => $('#btn-about').click() },
      { kind: 'go', label: t('Reconstruct a scramble'), key: keyLabel('recon'), run: () => $('#btn-recon').click() },
      { kind: 'go', label: t('Cross + 1 trainer'), key: keyLabel('xp1'), keywords: t('cross plus one f2l lookahead first pair'), run: () => $('#btn-xp1').click() },
      { kind: 'go', label: 'Race', keywords: t('room multiplayer versus head to head'), run: () => $('#btn-race').click() },
      { kind: 'go', label: 'Scramble of the Day', keywords: t('leaderboard daily global scramble competition single sotd'), run: () => $('#btn-daily').click() },
      { kind: 'go', label: t('Daily leaderboards'), keywords: t('board times solves ranking daily'), run: () => openPanel('Scramble of the Day', 'buildDaily', undefined, app) },
      { kind: 'do', label: t('Reconstruct the last solve'), run: () => app.solves.at(-1) ? reconstructSolve(app.solves.at(-1)) : toast('No solves yet') },
      { kind: 'go', label: t('Pick trainer cases'), key: keyLabel('cases'), run: () => setFor(app.settings.mode) ? openPanel('Cases', 'buildCases', undefined, app) : toast('Current mode has no case list') },
      { kind: 'do', key: keyLabel('learn'), keywords: t('learn spaced repetition algorithm memorise drill teach'),
        label: learn.enabled ? t('Turn off learn mode') : t('Learn mode — teach me these cases'),
        run: () => learn.setEnabled(!learn.enabled) },
      { kind: 'do', label: t('New session'), run: () => app.newSession() },
      { kind: 'do', label: t('New scramble'), key: keyLabel('nextScramble'), run: forwardScramble },
      ...(app.solves.length && hasReplay(app.solves.at(-1).id)
        ? [{ kind: 'do', label: t('Watch the last solve’s replay'), key: keyLabel('replay'), keywords: t('webcam video camera recording'), run: () => openReplay(app.solves.at(-1)) }]
        : []),
      { kind: 'do', label: t('Copy scramble'), run: () => copyToast(app.scramble?.scramble || '', 'Scramble') },
      { kind: 'do', label: t('Enter your own scrambles'), key: keyLabel('ownScrambles'), run: () => openPanel(t('Your scrambles'), 'buildCustomScrambles', undefined, app) },
      { kind: 'do', label: t('Share last solve as a card'), run: () => app.solves.at(-1) ? app.shareSolveCard(app.solves.at(-1)) : toast('No solves yet') },
      { kind: 'do', label: t('Share current ao5 as a card'), run: () => app.shareAverageCard('ao5') },
      { kind: 'do', label: t('Share current ao12 as a card'), run: () => app.shareAverageCard('ao12') },
      { kind: 'do', label: t('Share best ao5 as a card'), run: () => app.shareAverageCard('best-ao5') },
      { kind: 'do', label: t('Share best ao12 as a card'), run: () => app.shareAverageCard('best-ao12') },
      { kind: 'do', label: t('Share best single as a card'), run: () => app.shareAverageCard('best-single') },
      { kind: 'do', label: t('Reset panel layout'), run: () => app.resetTiles?.() },
      { kind: 'do', label: t('Restore default settings'), run: () => app.resetSettings?.() },
      { kind: 'do', label: t('Toggle inspection'), key: keyLabel('inspection'), run: () => { app.setSetting('inspection', !app.settings.inspection); toast(t(app.settings.inspection ? 'Inspection on' : 'Inspection off')); } },
      { kind: 'do', label: t('Zen mode'), key: keyLabel('zen'), run: () => document.body.classList.toggle('zen') },
      { kind: 'do', label: 'Fullscreen', key: keyLabel('fullscreen'), run: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.() },
      { kind: 'do', label: t('Export backup'), run: () => $('#btn-settings').click() },
      { kind: 'do', label: t('Clear this session'), run: clearSession },
      { kind: 'do', label: t('Start Competition Mode'), run: () => app.openCompetition() },
      { kind: 'do', label: t('Competition history'), run: () => app.competitionHistory() },
    );
    for (const [id, p] of Object.entries({
      nebula: 'Nebula', carbon: 'Carbon', vaporwave: 'Vaporwave', ice: 'Ice',
      terminal: 'Terminal', speedcube: 'Speedcube', paper: 'Paper',
    })) {
      out.push({ kind: 'theme', label: p, run: () => { app.setSetting('accent', ''); app.setSetting('accent2', ''); for (const k of TEXT_COLOR_KEYS) app.setSetting(k, ''); app.setSetting('theme', id); toast(t('{name} theme', { name: p })); } });
    }
    return out;
  });
}

/* keep unused imports honest */
void Assets; void KV; void beep; void byCase;


// Small integration surface for Competition Mode; reuse the normal queue and timer.
app.restoreCompetitionScramble = scramble => {
  if (!app.scramble) app.initialCompetitionScramble = scramble;
  else showScramble(scramble);
};
app.prepareCompetition = async event => {
  timer.reset();
  app.settings.event = event; app.settings.mode = 'wca';
  app.custom = { list: [], pos: 0 }; await KV.del('customScrambles'); updateCustomBar();
  syncEventConfig(); refreshQueue(); await nextScramble({ clear: true });
  persist(); renderAll();
};
app.redrawCompetition = () => { renderAll(); syncTimerDisplay(); };
app.reloadCompetitionSolves = async () => {
  app.solves = await Solves.bySession(app.session.id);
  await refreshCounts(); lastStats = {}; resetHistoryWindow(); renderAll(); syncTimerDisplay();
};
