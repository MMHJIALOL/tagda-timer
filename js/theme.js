import { updatePuzzleColors } from './puzzle-colors.js';
import { VIRTUAL_DEFAULTS } from './vcube-settings.js';
import { t } from './i18n.js';
/* ===========================================================
   Tagda Timer — settings model + live theme application

   The whole look is CSS custom properties, so applying a theme is
   just writing variables on <html>. Nothing re-renders.
   =========================================================== */

import { KV, Assets } from './db.js';
import { signedInSettings, saveAccountSettings, useSettingsAccount } from './settings-sync.js';
import { backgroundEdits, commitBackgroundEdits, protectBackgroundEdits } from './appearance-sync.js';
import { DEFAULT_BLD } from './bldtrace.js';
import { applyContrast, hexLuma } from './contrast.js';
import { afterLayout } from './util.js';
import { mergeInspection, pendingInspection, inspectionCommitted } from './inspection-setting.js';

export const PRESETS = {
  nebula:    { name: 'Nebula',    dots: ['#7c5cff', '#35e6c5', '#12102a'] },
  carbon:    { name: 'Carbon',    dots: ['#ffffff', '#7c7c7c', '#0d0d0d'] },
  vaporwave: { name: 'Vaporwave', dots: ['#ff5ed2', '#4de8ff', '#3d0a5c'] },
  ice:       { name: 'Ice',       dots: ['#4cc9ff', '#a0f0ff', '#0a2036'] },
  terminal:  { name: 'Terminal',  dots: ['#39ff6a', '#b9ffc4', '#031a05'] },
  speedcube: { name: 'Speedcube', dots: ['#ff5800', '#00a651', '#141414'] },
  paper:     { name: 'Paper',     dots: ['#1b1a17', '#c2410c', '#e6e2d9'] },
};

export const TIMER_FONTS = {
  'JetBrains Mono': "'JetBrains Mono', ui-monospace, monospace",
  'Chivo Mono':     "'Chivo Mono', ui-monospace, monospace",
  'Space Grotesk':  "'Space Grotesk', system-ui, sans-serif",
  'Inter':          "'Inter', system-ui, sans-serif",
  'System':         "system-ui, -apple-system, sans-serif",
};

/* A scramble is read move by move down a fixed grid, so only monospace faces. */
export const SCRAMBLE_FONTS = {
  'JetBrains Mono': "'JetBrains Mono', ui-monospace, monospace",
  'Chivo Mono':     "'Chivo Mono', ui-monospace, monospace",
  'System mono':    "ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, monospace",
};

/* The top bar, the panels and the drawers. */
export const UI_FONTS = {
  'Inter':          "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  'Space Grotesk':  "'Space Grotesk', system-ui, sans-serif",
  'System':         "system-ui, -apple-system, 'Segoe UI', sans-serif",
};

/**
 * The background gradient as something pickers can edit: linear or radial,
 * two or three #rrggbb stops, an angle (linear) or a position (radial). null
 * for anything else, such as a string typed by hand — that is left alone.
 */
export function parseGradient(css) {
  const m = /^\s*(linear|radial)-gradient\((.*)\)\s*$/i.exec(css || '');
  if (!m) return null;
  const type = m[1].toLowerCase();
  const parts = m[2].split(',').map(p => p.trim());
  let angle = 180, pos = 'circle at 50% 50%';
  if (type === 'linear' && /^-?\d+(\.\d+)?deg$/.test(parts[0])) angle = parseFloat(parts.shift());
  else if (type === 'radial' && /^(circle|ellipse)\b/.test(parts[0])) pos = parts.shift();
  if (parts.length < 2 || parts.length > 3 || !parts.every(c => /^#[0-9a-f]{6}$/i.test(c))) return null;
  return { type, angle, pos, stops: parts.map(c => c.toLowerCase()) };
}

/** parseGradient's inverse. */
export const buildGradient = (g) => g.type === 'radial'
  ? `radial-gradient(${g.pos}, ${g.stops.join(', ')})`
  : `linear-gradient(${Math.round(g.angle)}deg, ${g.stops.join(', ')})`;

/**
 * Whether Liquid glass can actually be drawn: only Chromium (Chrome, Edge,
 * Opera, Brave) applies an SVG filter inside backdrop-filter. Asked of the
 * engine, not of CSS.supports(): Firefox says yes to `url()` there, then drops
 * the whole backdrop-filter, blur and all.
 */
export const liquidGlassOK = () =>
  !!globalThis.navigator?.userAgentData?.brands?.some(b => b.brand === 'Chromium');

/** The reel pinned in the About panel until someone pastes another one. */
export const FEATURED_REEL = 'https://www.instagram.com/reel/DZzyIGcBQjD/';

/**
 * Bumped whenever a default changes in a way that must reach people who
 * already have settings saved. `saveSettings` writes the whole object, so an
 * existing profile carries the OLD default forever and simply editing
 * DEFAULTS would never reach anyone who has used the app before.
 */
const SETTINGS_VERSION = 10;

const MIGRATIONS = {
  // v2 — the pace ghost is now opt-in rather than on by default.
  2: (s) => { s.paceGhost = false; },
  // v3 — voice callouts removed; anyone on them lands on the tone.
  3: (s) => { if (s.callouts === 'voice') s.callouts = 'beep'; },
  // v4 — the spacebar starts the solve on the press. Anyone still carrying the
  // old 300 ms arming hold is moved across; a hold they chose themselves is
  // left alone.
  4: (s) => {
    if (s.holdTime === 300 || s.holdTime === undefined) s.holdTime = 0;
    if (!s.featuredReel) s.featuredReel = FEATURED_REEL;
  },
  // v5 — album theming arrives switched off. Nothing polls, nothing tints,
  // until a client ID is entered and Connect is pressed.
  5: (s) => {
    s.spotifyClientId ??= '';
    s.spotifyTint ??= 'accent';
    s.spotifyNowPlaying ??= false;
    s.spotifyShareCard ??= false;
    s.showSpotifyPanel ??= true;
  },
  // v6 — panels became dockable tiles. They start where they always were, so
  // nothing moves under anyone.
  6: (s) => {
    s.tiles ??= null;
    // A short-lived second player widget lived here; the now-playing panel it
    // duplicated does the job, so the switch that hid it is dropped.
    delete s.showSpotifyBar;
  },
  // v7 — race mode. Nothing connects to anything until a room is joined by
  // hand, so all of this is inert for anyone who never opens the panel.
  7: (s) => {
    s.raceName ??= '';
    s.racePrefer ??= 'auto';
    s.raceLastRoom ??= '';
    s.raceOwnSession ??= true;
  },
  // v8 — the blindfolded workflow. Everything about it is off or
  // collapsed to begin with, so a 3x3 solver never sees a thing.
  8: (s) => { s.bld = { ...structuredClone(DEFAULT_BLD), ...(s.bld || {}) }; },
  // v9 — the times list can show any averages you like, not just the ao5 it
  // was born with. Everyone lands on ao5 + ao12, which is what the list showed
  // plus the one column people asked for.
  //
  // A second average column needs about 50px that the sidebar did not have, so
  // a sidebar still sitting on the old default is widened to fit it. A width
  // someone chose themselves is theirs and is left exactly where it is — they
  // can narrow the columns back down by editing them.
  9: (s) => {
    s.histAvgCols ??= [5, 12];
    if (s.sidebarWidth === 236 || s.sidebarWidth === undefined) s.sidebarWidth = 290;
  },
  // v10 — "Hide time while solving" became a three-way choice. Anyone who had
  // it on keeps the digits hidden.
  10: (s) => {
    if (s.hideWhileRunning) s.runningDigits = 'hidden';
    delete s.hideWhileRunning;
  },
};

export const DEFAULTS = {
  settingsPresets: {},
  // behaviour
  inspection: true,
  holdTime: 0,                  // 0 = the press starts the solve, no arming hold
  callouts: 'beep',             // beep | voice | off
  precision: 2,
  runningDigits: 'full',        // full | seconds | hidden — what the clock shows mid-solve
  showHint: true,               // "tap space, release to start" under the digits
  scramblesOnly: false,         // no timer at all: space / tap / swipe deal the next scramble
  swipeEdit: true,              // touch screens: swipe the last time ↑ +2, ↓ DNF, ← delete, → no penalty
  showBpa: true,                // best and worst possible ao5 once four solves are in
  focusMode: true,
  paceGhost: false,           // opt-in — see SETTINGS_VERSION below
  paceRef: 'pb',                // pb | ao5
  confirmShortSolves: true,
  webcamReplay: false,          // film each attempt (replay.js); asks for the camera when turned on
  webcamDevice: '',             // a deviceId; '' is whatever the browser calls the default camera
  webcamLabel: '',              // its name, to find it again if the id changes
  webcamQuality: 'sd',          // sd 640x480 | hd 1280x720 | fhd 1920x1080
  webcamSound: false,           // record sound with the picture; off by default, it hears voices too
  webcamMic: '',                // a mic's deviceId; '' picks one: the camera's own, else the default (never the Stackmat's)
  webcamMicLabel: '',           // its name, to find it again if the id changes
  webcamUnmute: false,          // the player plays with sound (it starts muted until you unmute once)
  webcamKeepOn: false,          // hold the camera between solves (else it goes after each one)
  webcamSync: {},               // camera name -> ms its picture runs behind the clock (the player's Sync)
  webcamCrop: {},               // camera name (+ '|wide' for Landscape) -> the part a video shows, as fractions { x, y, s }
  sotdShareAuto: false,         // share the Scramble of the Day clip after submitting, without pressing Share (sotd-replays.js)
  sotdShareSound: false,        // a shared clip keeps its sound; off, the sound track is left out of the copy
  misfireMs: 500,               // a solve under this is asked about (confirmShortSolves)
  soundOnPB: true,
  metronome: false,             // a click on the beat while the timer runs
  metronomeBpm: 60,             // shared by the solve-time click and the window
  metroOpen: false,             // the floating beat meter, for drilling algs
  metroPos: null,
  keybinds: {},                 // only the shortcuts somebody changed: { actionId: 'k1 k2' } (keybinds.js)
  solveAnimations: true,       // desktop penalty/delete motion
  solveAnimationSpeed: 1.75,   // desktop penalty/delete motion, 1x to 3x
  mouseTimer: false,            // click-to-time; off so a stray click cannot start a solve
  inputMode: 'timer',           // timer = spacebar/touch | manual = typed | stackmat = aux jack | virtual = keyboard cube
  stackmatMic: '',              // the input the Stackmat's cable is in; '' = the system default
  stackmatMicLabel: '',         // its name, for finding it again when the id changes
  sotdInput: '',                // the Scramble of the Day's own: '' = follow inputMode | 'stackmat' | 'timer'
  virtualReturnSession: null,   // the session to go back to when the virtual cube is switched off
  ...VIRTUAL_DEFAULTS,
  relaySplitEach: false,        // off: one stop records the whole relay
  /* 0/1 = off. 2-6 splits every solve into that many phases: the split key
     (same one that ends the solve) advances to the next phase instead, the
     way BLD's memo/exec split already does with a fixed count of 1 — this is
     that same timer.js primitive with the count exposed as a setting, for
     CFOP's cross/F2L/OLL/PLL or whatever else you press it. Off on a blind
     event, where the memo/exec split already owns the key. */
  multiphase: 0,
  /* How long a Fewest Moves attempt runs. 60 minutes is the WCA limit
     (E2b); the shorter ones are for practising under pressure, and for
     finding out what running out of time actually does without sitting
     through an hour to see it. */
  fmcMinutes: 60,
  phasesCollapsed: true,        // the post-solve phase breakdown starts folded away

  // appearance
  theme: 'nebula',
  density: 'comfortable',
  motion: 'full',               // full | reduced | off
  reduceEffects: null,          // still background, no glass blur; null = on when WebGL is software-rendered
  glass: 'off',                 // off | frosted | liquid — see body[data-glass] in components.css
  accent: '',                   // '' = use preset
  accent2: '',
  bg2: '',                      // '' = use preset; set by an album theme
  textColor: '',                // '' = use preset; the type colour, timer digits included
  /* The Text block in Appearance. Each area colour is '' = follow textColor
     (or the theme); a shadow strength of 0 is no shadow at all. */
  timerColor: '',
  scrambleColor: '',
  timesColor: '',
  statsColor: '',
  textShadow: 0,                // % strength; 0 = off
  textShadowBlur: 4,            // px
  textShadowY: 1,               // px, downwards
  textShadowColor: '#000000',
  timesFont: '',                // '' = the interface's own mono face
  statsFont: '',
  // Palettes saved from Spotify covers: [{id, name, artist, art, theme, accent, accent2, bg2}]
  albumThemes: [],
  albumTheme: '',               // id of the album theme last picked, for the card's highlight
  timerFont: 'JetBrains Mono',
  scrambleFont: 'JetBrains Mono',
  uiFont: 'Inter',
  timerWeight: 700,
  timerSize: 100,               // % of the fluid default
  timerGlow: 0,

  // background
  bgMode: 'shader',             // shader | image | video | gradient | solid
  bgShader: 'plasma',
  bgSpeed: 1,
  bgAmount: 1,
  bgBlur: 0,
  bgDim: 0.35,
  bgSat: 1,
  bgGradient: 'linear-gradient(135deg, #2b1055, #7597de)',
  bgSolid: '#07070c',

  // layout
  panelStyle: 'widget',         // widget = frosted card | flat = no card at all
  scrambleSize: 100,            // % of the responsive default
  cubeSize: 120,
  smartCubeSize: 100,
  smartCubeHints: true,
  smartCubeNet: false,
  smartCubeGyro: true,
  sidebarWidth: 290,            // px — wide enough for times + two averages
  sidebarText: 100,             // % — stats + panel labels
  timesSize: 100,               // % — the solve list
  /* Which rolling averages the times list shows beside each solve, in column
     order. Any window from 3 upwards, edited from the column heading itself;
     an empty list is a plain list of times. */
  histAvgCols: [5, 12],
  statsAvgCols: [5, 12, 50, 100, 1000],
  tiles: null,                  // { [tileId]: {dock, pos, w} } once anything has been dragged
  interactiveResizing: false,    // Show the grid editor; Done locks the saved layout.
  widgetLayouts: null,           // Separate desktop/tablet maps of {x,y,w,h} in grid cells.
  cubePos: null,                // {x,y} once the preview has been dragged
  cubeOrbit: null,              // {latitude,longitude,distance} once it has been spun
  mascotOpen: false,            // the brand cube, loose on the page
  mascotPos: null,
  mascotSize: 200,
  showStats: true,
  statsCollapsed: true,
  showCube: true,
  showHistory: true,
  cubeView: '3D',
  hintFacelets: true,
  puzzleColors: null,            // Per-puzzle face color overrides
  cubeColors: null,             // {U,L,F,R,B,D: '#rrggbb'} once edited; null = the stock colours
  yellowTop: true,              // trainer cases previewed with the cross on the bottom
  autoContrast: true,           // flip to dark text when the background is bright

  // album theming (see SPOTIFY.md)
  spotifyClientId: '',          // yours, from developer.spotify.com/dashboard
  spotifyTint: 'accent',        // accent | background | both
  spotifyNowPlaying: false,     // print the track under the scramble
  spotifyShareCard: false,      // save a local song snapshot for single-solve cards
  showSpotifyPanel: true,       // the now-playing card in the sidebar
  spotifyGradient: true,        // album colours drive the background (shader and gradient)
  featuredReel: FEATURED_REEL,  // an Instagram reel URL pinned in the About panel

  // race mode (see RACE.md)
  raceName: '',                 // what the room calls you; blank = a generated one
  racePrefer: 'auto',           // auto | firebase | local — 'local' is same-browser tabs
  raceLastRoom: '',             // offered back as the default the next time you join
  raceOwnSession: true,         // race solves land in a session of the room's own
  raceReturnSession: null,      // the session to put you back in when the race ends

  // blindfolded (see BLIND_WORKFLOW.md). Nested rather than flattened:
  // it is one coherent profile a solver would export and share whole.
  bld: structuredClone(DEFAULT_BLD),

  // session
  event: '333',
  mode: 'wca',
  sessionId: null,
  returnSessionId: null,        // the session to go back to when you leave a trainer's own
  multiCount: 3,
  allowedCases: {},             // { modeId: [caseId, ...] }

  // Learn mode. Off by default: the trainers still deal a random case until
  // you ask to be taught one. The two knobs are the ones worth arguing about
  // -- how fast new cases arrive, and how slow counts as "did not know it".
  learn: false,
  learnNewPerSession: 5,
  learnSlowFactor: 1.5,
  settingsVersion: SETTINGS_VERSION,
};

export async function loadSettings() {
  let saved = await KV.get('settings', {});
  const pending = pendingInspection();
  if (pending) {
    saved = await KV.update('settings', current => mergeInspection(current, pending));
    inspectionCommitted(saved);
  }
  const s = { ...DEFAULTS, ...saved };
  // The spread above is shallow, so a profile saved with an older `bld`
  // block would be missing any key added since. Fill the gaps rather than
  // letting the tracer read undefined off a half-built settings object.
  s.bld = { ...structuredClone(DEFAULT_BLD), ...(saved.bld || {}) };
  s.bld.orientation = { ...DEFAULT_BLD.orientation, ...(saved.bld?.orientation || {}) };
  s.bld.letters = { ...DEFAULT_BLD.letters, ...(saved.bld?.letters || {}) };
  const from = Number(saved.settingsVersion) || 0;
  if (from < SETTINGS_VERSION) {
    for (let v = from + 1; v <= SETTINGS_VERSION; v++) MIGRATIONS[v]?.(s);
    s.settingsVersion = SETTINGS_VERSION;
    Object.assign(s, await KV.update('settings', current => mergeInspection(current, s)));
  }
  const uid = (await import('./sync-auth.js')).persistedAccountId();
  if (uid && !signedInSettings()) await useSettingsAccount(uid, DEFAULTS).loaded;
  return s;
}

let saveTimer = null;
// DB hooks fire after commit, possibly after a newer choice is already on
// screen. Keep provenance outside the stored record so that echo cannot undo it.
const ownSettingsWrites = new WeakSet();
export const isOwnSettingsWrite = value => ownSettingsWrites.has(value);
export function saveSettings(s, { immediate = false, replace = false, throwOnError = false, keys = [] } = {}) {
  clearTimeout(saveTimer);
  if (signedInSettings()) {
    const written = backgroundEdits(s);
    // Navigation is device-local. All portable keys are supplied explicitly.
    const local = ['event', 'mode', 'sessionId', 'recentSessionIds', 'returnSessionId', 'virtualReturnSession',
      'raceReturnSession', 'inputMode', 'inspectionUpdatedAt'];
    return saveAccountSettings(s, [...new Set([...keys, ...local])]).then(saved => {
      if (saved) inspectionCommitted(saved);
      commitBackgroundEdits(s, written);
    }).catch(error => {
      console.warn('[db] settings save failed', error);
      if (throwOnError) throw error;
    });
  }
  const save = async () => {
    if (signedInSettings()) return;
    try {
      const pendingBackground = backgroundEdits(s);
      const snapshot = structuredClone(protectBackgroundEdits(s, s));
      const saved = await KV.update('settings', current => {
        const merged = mergeInspection(mergeInspection(current, pendingInspection() || {}), snapshot);
        const value = replace ? { ...snapshot, inspection: merged.inspection,
          inspectionUpdatedAt: merged.inspectionUpdatedAt } : merged;
        ownSettingsWrites.add(value);
        return value;
      });
      inspectionCommitted(saved);
      commitBackgroundEdits(s, pendingBackground);
    } catch (error) {
      console.warn('[db] settings save failed', error);
      if (throwOnError) throw error;
    }
  };
  if (immediate) return save();
  saveTimer = setTimeout(save, 220);
}

/* ---------------------------------------------------------
   Apply
   --------------------------------------------------------- */

/** One pending --on-accent read at a time; applyTheme is called in bursts. */
let onAccentPending = false;

export function applyTheme(s) {
  updatePuzzleColors(s);
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.density = s.density;
  root.dataset.motion = s.motion;

  const st = root.style;
  st.setProperty('--font-timer', TIMER_FONTS[s.timerFont] || TIMER_FONTS['JetBrains Mono']);
  st.setProperty('--font-scramble', SCRAMBLE_FONTS[s.scrambleFont] || SCRAMBLE_FONTS['JetBrains Mono']);
  st.setProperty('--font-ui', UI_FONTS[s.uiFont] || UI_FONTS.Inter);
  st.setProperty('--timer-weight', s.timerWeight);
  st.setProperty('--timer-size', `clamp(3rem, ${(15 * s.timerSize / 100).toFixed(2)}vw, ${(11.5 * s.timerSize / 100).toFixed(2)}rem)`);
  st.setProperty('--timer-glow', `${s.timerGlow}px`);
  st.setProperty('--scramble-scale', (s.scrambleSize / 100).toFixed(3));
  st.setProperty('--timer-scale', (s.timerSize / 100).toFixed(3));
  st.setProperty('--cube-scale', (s.cubeSize / 100).toFixed(3));
  st.setProperty('--smart-cube-scale', (Math.min(140, Math.max(65, Number(s.smartCubeSize) || 100)) / 100).toFixed(2));
  st.setProperty('--sidebar-w', `${s.sidebarWidth}px`);
  st.setProperty('--sidebar-text', (s.sidebarText / 100).toFixed(3));
  st.setProperty('--times-scale', (s.timesSize / 100).toFixed(3));
  root.dataset.panels = s.panelStyle;
  st.setProperty('--bg-blur', `${s.bgBlur}px`);
  st.setProperty('--bg-dim', s.bgDim);
  st.setProperty('--bg-sat', s.bgSat);
  st.setProperty('--bg-shader-fx', s.bgBlur > 0 ? `blur(${s.bgBlur}px)` : 'none');

  if (s.accent)  st.setProperty('--accent', s.accent);  else st.removeProperty('--accent');
  if (s.accent2) st.setProperty('--accent-2', s.accent2); else st.removeProperty('--accent-2');
  if (s.bg2)     st.setProperty('--bg-2', s.bg2);         else st.removeProperty('--bg-2');

  /* The font colour replaces the theme's whole type ramp, not just --text:
     the dim and faint tones and the idle digits are separate values in every
     preset, and leaving them on the theme's tint reads as half applied. They
     are mixed toward the background so the hierarchy survives any pick. */
  const TEXT_VARS = ['--text', '--text-dim', '--text-faint', '--t-idle'];
  if (s.textColor) {
    st.setProperty('--text', s.textColor);
    st.setProperty('--text-dim', `color-mix(in srgb, ${s.textColor} 68%, var(--bg))`);
    st.setProperty('--text-faint', `color-mix(in srgb, ${s.textColor} 42%, var(--bg))`);
    st.setProperty('--t-idle', s.textColor);
  } else for (const v of TEXT_VARS) st.removeProperty(v);

  paintTextAreas(s);

  // Anything printed *on* an accent — a primary button, a selection, the avatar
  // initial — used to be white no matter what, which is invisible on Carbon's
  // white accent and on any pale colour picked in the appearance editor.
  // Read the accent that actually resolved and pick the side that reads.
  //
  // After the next layout rather than here: read straight after the writes
  // above, getComputedStyle forced a whole-page style recalculation on every
  // call (over 100ms of the boot on a throttled phone). The answer still lands
  // before that frame is painted, and is only written when it differs, so the
  // default theme costs no second recalculation at all.
  if (!onAccentPending) {
    onAccentPending = true;
    afterLayout(() => {
      onAccentPending = false;
      const cs = getComputedStyle(root);
      const on = (hexLuma(cs.getPropertyValue('--accent').trim()) ?? 0) > 0.6 ? '#0b0b12' : '#ffffff';
      if (cs.getPropertyValue('--on-accent').trim() !== on) st.setProperty('--on-accent', on);
    });
  }

  document.body.classList.toggle('no-stats', !s.showStats);
  // visibility, not display: the digits must not move when the hint goes.
  document.body.classList.toggle('no-hint', s.showHint === false);
  document.body.classList.toggle('scrambles-only', !!s.scramblesOnly);
  // The right-hand rail reserves room at its foot for the preview floating in
  // that corner. With the preview switched off there is nothing to reserve for,
  // and `display: none` is not something a stylesheet can ask about.
  document.body.classList.toggle('no-cube', !s.showCube);
  const stats = document.getElementById('panel-stats');
  const cube  = document.getElementById('panel-cube');
  const hist  = document.getElementById('panel-times');
  if (stats) stats.style.display = s.showStats ? '' : 'none';
  if (cube)  cube.style.display  = s.showCube ? '' : 'none';
  if (hist)  hist.style.display  = s.showHistory ? '' : 'none';

  /* Each rail only earns its column when something is in it. The times list
     and Now playing are on the left, the numbers on the right, so the two are
     switched off independently. */
  const stage = document.getElementById('stage');
  const sidebar = document.getElementById('sidebar');
  const railRight = document.getElementById('sidebar-right');
  /* Which rail is on is now a question about the DOM, not about settings: a
     panel can be dragged from one rail to the other, or out of both, so
     `showStats` no longer tells you whether the right-hand column has anything
     in it. Ask the column. */
  const occupied = (rail) => !!rail && [...rail.children].some(n =>
    !n.hidden && n.style.display !== 'none');
  const leftOn = occupied(sidebar);
  const rightOn = occupied(railRight);
  if (sidebar) sidebar.style.display = leftOn ? '' : 'none';
  if (railRight) railRight.style.display = rightOn ? '' : 'none';
  if (stage) {
    // Only state which rails exist. Writing grid-template-columns inline here
    // outranks the responsive media queries and broke the mobile layout.
    stage.dataset.left = leftOn ? 'on' : 'off';
    stage.dataset.right = rightOn ? 'on' : 'off';
    stage.dataset.sidebar = (leftOn || rightOn) ? 'on' : 'off';
  }

  // The album tint is an override on top of whatever the theme just wrote, so
  // it has to go back on after every theme application or switching themes
  // (or any settings change at all) would silently drop it.
  paintAlbumTint(root, s);

  // Last line on purpose: everything above may have moved the palette, and the
  // accent overrides are written near the end of it.
  invalidateThemeColors();
}

/* The Text block: per-area colours and fonts, written as one stylesheet
   because they are scoped to a widget rather than to <html>. Overriding the
   type variables on the widget itself carries into everything inside it, so no
   rule in components.css has to know this exists. Values come from synced
   settings, so only a plain #rrggbb and a known font name ever reach the CSS. */
const HEX = /^#[0-9a-f]{6}$/i;
const TEXT_AREAS = [
  ['scrambleColor', '#scramble-zone', null],
  ['timesColor', '#panel-times', 'timesFont'],
  ['statsColor', '#panel-stats', 'statsFont'],
];
const typeRamp = (c) =>
  `--text:${c};--text-dim:color-mix(in srgb, ${c} 68%, var(--bg));--text-faint:color-mix(in srgb, ${c} 42%, var(--bg));`;

function paintTextAreas(s) {
  const st = document.documentElement.style;
  // After the global colour, so a timer colour of its own wins over it.
  if (HEX.test(s.timerColor || '')) st.setProperty('--t-idle', s.timerColor);
  else if (!s.textColor) st.removeProperty('--t-idle');

  const pct = Math.max(0, Math.min(100, Number(s.textShadow) || 0));
  if (pct) {
    const colour = HEX.test(s.textShadowColor || '') ? s.textShadowColor : '#000000';
    const y = Math.max(-10, Math.min(10, Number(s.textShadowY) || 0));
    const blur = Math.max(0, Math.min(30, Number(s.textShadowBlur) || 0));
    st.setProperty('--text-shadow', `0 ${y}px ${blur}px color-mix(in srgb, ${colour} ${pct}%, transparent)`);
  } else st.removeProperty('--text-shadow');

  let css = '';
  for (const [colorKey, sel, fontKey] of TEXT_AREAS) {
    let rule = '';
    if (HEX.test(s[colorKey] || '')) rule += typeRamp(s[colorKey]);
    if (fontKey && TIMER_FONTS[s[fontKey]]) rule += `--font-mono:${TIMER_FONTS[s[fontKey]]};`;
    if (rule) css += `${sel}{${rule}}\n`;
  }
  let tag = document.getElementById('text-areas-style');
  if (!css) { tag?.remove(); return; }
  if (!tag) {
    tag = document.createElement('style');
    tag.id = 'text-areas-style';
    document.head.append(tag);
  }
  if (tag.textContent !== css) tag.textContent = css;
}

/** Every setting the Text block owns, for its reset and for a theme preset. */
export const TEXT_COLOR_KEYS = ['textColor', 'timerColor', 'scrambleColor', 'timesColor', 'statsColor'];

/* ---------------------------------------------------------
   Album tint

   Deliberately *not* stored in settings. Writing it there would mean three
   minutes of listening permanently overwrites the accent the user picked,
   and disconnecting would strand them on the last album's colours. It lives
   here, on top of the theme, and vanishing is the whole recovery path.
   --------------------------------------------------------- */
let _albumTint = null;

/* A colour picked by hand in Appearance beats the cover: the tint used to
   repaint over it on every apply, so the pickers looked broken while anything
   was playing. An album theme's colours are not a hand pick (albumTheme is set),
   and a theme preset clears them, which hands the accents back to the tint. */
const pickedByHand = (s, key) => !!s?.[key] && !s.albumTheme;

function paintAlbumTint(root, s) {
  if (!_albumTint) return;
  const st = root.style;
  if (_albumTint.accent && !pickedByHand(s, 'accent'))   st.setProperty('--accent', _albumTint.accent);
  if (_albumTint.accent2 && !pickedByHand(s, 'accent2')) st.setProperty('--accent-2', _albumTint.accent2);
  if (_albumTint.bg2)     st.setProperty('--bg-2', _albumTint.bg2);
  // Type printed on the accent has to follow it, or a pale album colour gets
  // white text on it and disappears.
  const accent = getComputedStyle(root).getPropertyValue('--accent').trim();
  st.setProperty('--on-accent', (hexLuma(accent) ?? 0) > 0.6 ? '#0b0b12' : '#ffffff');
}

/**
 * Apply (or with null, clear) the album-derived colours.
 *
 * Only ever touches --accent, --accent-2 and --bg-2. The status colours
 * (--warn, --danger, --ok, --gold) are load-bearing for inspection feedback
 * and are never written from artwork — see SPOTIFY.md §5.1.
 */
export function setAlbumTint(colors, settings) {
  _albumTint = colors;
  const root = document.documentElement;
  if (!colors) {
    // Hand the theme back its own values rather than guessing them.
    if (settings?.bg2) root.style.setProperty('--bg-2', settings.bg2);
    else root.style.removeProperty('--bg-2');
    if (settings?.accent) root.style.setProperty('--accent', settings.accent);
    else root.style.removeProperty('--accent');
    if (settings?.accent2) root.style.setProperty('--accent-2', settings.accent2);
    else root.style.removeProperty('--accent-2');
    const accent = getComputedStyle(root).getPropertyValue('--accent').trim();
    root.style.setProperty('--on-accent', (hexLuma(accent) ?? 0) > 0.6 ? '#0b0b12' : '#ffffff');
  } else {
    paintAlbumTint(root, settings);
  }
  invalidateThemeColors();
}

export const albumTint = () => _albumTint;

/**
 * Hand the background its colours: the shader's three, and in gradient mode the
 * gradient itself. The album's, unless `spotifyGradient` is off — then the
 * theme's own, read with the tint lifted for a moment so the rest of the
 * interface can keep its album accent.
 *
 * Only the 'accent' tint builds a gradient: 'background' and 'both' already put
 * the artwork itself there, and a gradient on top would paint over it.
 */
export function paintBackgroundColors(bg, s) {
  const tint = _albumTint;
  const useAlbum = !!tint && s.spotifyGradient !== false;
  if (tint && !useAlbum) setAlbumTint(null, s);
  const c = { ...themeColors() };
  if (tint && !useAlbum) setAlbumTint(tint, s);

  bg.setColors(c.bg2, c.accent, c.accent2);
  if (s.bgMode !== 'gradient') return;
  bg.setMedia(useAlbum && s.spotifyTint === 'accent'
    ? `linear-gradient(135deg, ${c.bg2}, color-mix(in srgb, ${c.accent} 62%, ${c.bg2}) 55%, color-mix(in srgb, ${c.accent2} 62%, ${c.bg2}))`
    : s.bgGradient);
}

/* The palette is read from CSS on every inspection frame — the shader tint and
   the ring both want it — and getComputedStyle() there is a forced style
   recalc sixty-plus times a second for nine values that only ever change when
   the theme does. So resolve it once and hold it until something moves.

   Deliberately not a MutationObserver on <html>: the inspection heartbeat
   writes --breathe on that same element every frame, which would invalidate
   the cache on every frame and buy nothing. Both writers of the palette call
   invalidateThemeColors() directly instead. */
let _colors = null;

/** Drop the cached palette. Call after anything that rewrites theme CSS vars. */
export function invalidateThemeColors() { _colors = null; }

/** Resolve the current accent colours for shaders / confetti. */
export function themeColors() {
  if (_colors) return _colors;
  const cs = getComputedStyle(document.documentElement);
  const get = (n, fb) => (cs.getPropertyValue(n).trim() || fb);
  _colors = {
    bg:      get('--bg', '#07070c'),
    bg2:     get('--bg-2', '#12102a'),
    accent:  get('--accent', '#7c5cff'),
    accent2: get('--accent-2', '#35e6c5'),
    gold:    get('--gold', '#ffd166'),
    ok:      get('--ok', '#3ddc84'),
    danger:  get('--danger', '#ff4d6d'),
    warn:    get('--warn', '#ffb020'),
    text:    get('--text', '#fff'),
  };
  return _colors;
}

/* ---------------------------------------------------------
   Background wiring
   --------------------------------------------------------- */

/* The object URL behind an image or video background. Each apply made a new
   one and never let the last go, so every re-apply kept another full copy of
   the file alive until the tab closed. */
let mediaUrl = null;
function mediaUrlFor(blob) {
  if (mediaUrl) URL.revokeObjectURL(mediaUrl);
  mediaUrl = blob ? URL.createObjectURL(blob) : null;
  return mediaUrl;
}

export async function applyBackground(bg, s) {
  // Re-sample before anything else: the palette this resolves may itself be
  // about to flip, and the shaders read their colours from it.
  await applyContrast(s);
  // applyContrast stamps data-bg-luma on <html>, which the stylesheet answers
  // with a different palette — so the cached one is stale by definition here.
  invalidateThemeColors();
  bg.speed = s.bgSpeed;
  bg.amount = s.bgAmount;
  bg.setSat(s.bgSat ?? 1);
  bg.setShader(s.bgShader);

  if (s.bgMode === 'shader') { bg.setMode('shader'); paintBackgroundColors(bg, s); mediaUrlFor(null); return; }

  bg.setMode('media');
  if (s.bgMode === 'gradient') { paintBackgroundColors(bg, s); mediaUrlFor(null); }
  else if (s.bgMode === 'solid') { bg.setMedia(s.bgSolid); mediaUrlFor(null); }
  else if (s.bgMode === 'image') {
    const blob = await Assets.get('bg-image');
    if (blob) bg.setMedia(`url(${mediaUrlFor(blob)}) center/cover no-repeat`);
    else bg.setMedia(s.bgGradient);
  } else if (s.bgMode === 'video') {
    const blob = await Assets.get('bg-video');
    if (blob) bg.setMedia('', mediaUrlFor(blob));
    else bg.setMedia(s.bgGradient);
  }
}

/* ---------------------------------------------------------
   Theme export / import
   --------------------------------------------------------- */

export const THEME_KEYS = [
  'theme','density','motion','accent','accent2','bg2','textColor',
  'timerColor','scrambleColor','timesColor','statsColor','textShadow','textShadowBlur','textShadowY',
  'textShadowColor','timesFont','statsFont','timerFont','timerWeight','timerSize','timerGlow',
  'scrambleFont','uiFont','glass',
  'bgMode','bgShader','bgSpeed','bgAmount','bgBlur','bgDim','bgSat','bgGradient','bgSolid',
  'showStats','showCube','showHistory','cubeView','hintFacelets','autoContrast',
  'panelStyle','scrambleSize','cubeSize','sidebarWidth','sidebarText','timesSize',
];

export function exportTheme(s) {
  const out = { app: 'tagdatimer-theme', v: 1 };
  for (const k of THEME_KEYS) out[k] = s[k];
  return out;
}

export function importTheme(s, data) {
  if (!data || data.app !== 'tagdatimer-theme') throw new Error('Not a Tagda Timer theme file');
  for (const k of THEME_KEYS) if (k in data) s[k] = data[k];
  return s;
}
