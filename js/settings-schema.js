import { SHADER_NAMES } from './bg.js';

// The allowlists are deliberately exhaustive. Unknown preferences stay in IndexedDB.
export const SHARED = [
  'inspection', 'holdTime', 'callouts', 'precision', 'runningDigits', 'paceGhost', 'paceRef',
  'confirmShortSolves', 'misfireMs', 'soundOnPB', 'metronome', 'metronomeBpm',
  'relaySplitEach', 'multiphase', 'fmcMinutes', 'multiCount', 'allowedCases', 'bld',
  'learn', 'learnNewPerSession', 'learnSlowFactor', 'pinnedSessions',
  'theme', 'accent', 'accent2', 'bg2', 'textColor', 'timerColor', 'scrambleColor', 'timesColor',
  'statsColor', 'textShadow', 'textShadowBlur', 'textShadowY', 'textShadowColor',
  'timesFont', 'statsFont', 'timerFont', 'scrambleFont', 'uiFont', 'timerWeight', 'timerGlow',
  'albumThemes', 'albumTheme', 'bgMode', 'bgShader', 'bgSpeed', 'bgAmount', 'bgBlur', 'bgDim',
  'bgSat', 'bgGradient', 'bgSolid', 'autoContrast', 'puzzleColors', 'cubeColors', 'yellowTop',
  'spotifyTint', 'spotifyGradient', 'featuredReel', 'raceName', 'raceOwnSession', 'avatar',
];
export const PROFILE = [
  'showHint', 'scramblesOnly', 'swipeEdit', 'showBpa', 'focusMode', 'phasesCollapsed',
  'metroOpen', 'metroPos', 'mouseTimer', 'density', 'timerSize', 'panelStyle', 'scrambleSize',
  'cubeSize', 'smartCubeSize', 'smartCubeHints', 'smartCubeNet', 'sidebarWidth', 'sidebarText',
  'timesSize', 'histAvgCols', 'statsAvgCols', 'tiles', 'widgetLayouts', 'cubePos', 'cubeOrbit',
  'mascotOpen', 'mascotPos', 'mascotSize', 'showStats', 'statsCollapsed', 'showCube',
  'showHistory', 'cubeView', 'hintFacelets', 'spotifyNowPlaying', 'showSpotifyPanel',
  'virtualCamera', 'virtualSize', 'virtualTilt', 'virtualOrientation', 'settingsPresets',
];
export const DEVICE = [
  'settingsVersion', 'inspectionUpdatedAt', 'sessionId', 'event', 'mode', 'raceReturnSession',
  'raceLastRoom', 'returnSessionId', 'virtualReturnSession', 'recentSessionIds', 'interactiveResizing',
  'reduceEffects', 'motion', 'glass', 'solveAnimations', 'solveAnimationSpeed', 'smartCubeGyro',
  'inputMode', 'sotdInput', 'raceInput', 'stackmatMic', 'stackmatMicLabel', 'keybinds',
  'virtualLayout', 'virtualBindings', 'racePrefer', 'spotifyClientId', 'spotifyShareCard',
  'webcamReplay', 'webcamDevice', 'webcamLabel', 'webcamQuality', 'webcamSync', 'webcamCrop',
  'webcamKeepOn', 'webcamKeep', 'webcamSound', 'webcamMic', 'webcamMicLabel', 'webcamUnmute',
  'sotdShareAuto', 'sotdShareSound',
];

export function formFactor(nav, screen, coarse = false) {
  const touch = nav.maxTouchPoints > 0 || coarse;
  return nav.userAgentData?.mobile || /Android|iPhone|iPod|iPad|Mobile/i.test(nav.userAgent)
    || (touch && (nav.platform === 'MacIntel' || Math.min(screen.width, screen.height) <= 820))
    ? 'mobile' : 'desktop';
}

export const scopeOf = (key, device) => SHARED.includes(key) ? 'shared' : PROFILE.includes(key) ? device : null;
const map = v => !!v && typeof v === 'object' && !Array.isArray(v);
const ranges = {
  bgSat: [0, 2], bgAmount: [0, 2], bgBlur: [0, 40], bgDim: [0, 1], bgSpeed: [0, 3],
  virtualSize: [50, 150], virtualTilt: [-180, 180],
  timerSize: [50, 300], scrambleSize: [60, 220], cubeSize: [50, 260], smartCubeSize: [65, 140],
  sidebarWidth: [170, 420], sidebarText: [70, 160], timesSize: [70, 160],
  textShadow: [0, 100], textShadowBlur: [0, 30], textShadowY: [-10, 10], timerWeight: [100, 1000],
  timerGlow: [0, 60], holdTime: [0, 5000], metronomeBpm: [30, 240], misfireMs: [0, 5000],
  multiphase: [0, 6], multiCount: [2, 20], learnNewPerSession: [1, 15], learnSlowFactor: [1, 3],
};
const choices = {
  theme: ['nebula', 'carbon', 'vaporwave', 'ice', 'terminal', 'speedcube', 'paper'],
  bgShader: SHADER_NAMES,
  bgMode: ['shader', 'gradient', 'solid', 'image', 'video'], panelStyle: ['widget', 'flat'],
  density: ['compact', 'comfortable', 'spacious'], cubeView: ['2D', '3D'],
  precision: [2, 3], callouts: ['beep', 'voice', 'off'], runningDigits: ['full', 'seconds', 'hidden'],
  paceRef: ['pb', 'ao5'], spotifyTint: ['background', 'accent', 'both'],
};
const boxes = v => map(v) && Object.values(v).every(b => map(b)
  && [b.x, b.y, b.w, b.h].every(Number.isSafeInteger) && b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0);
function layout(v) {
  return map(v) && ['desktop', 'tablet'].every(p => {
    const grid = v.grids?.[p], manual = v.manual?.[p];
    return (!v[p] || boxes(v[p])) && (!v.bases?.[p] || boxes(v.bases[p]))
      && (!grid || [grid.columns, grid.row].every(n => Number.isSafeInteger(n) && n > 0))
      && (!manual || (Array.isArray(manual) && manual.every(s => typeof s === 'string')));
  });
}

export function validSetting(key, v, defaults) {
  if (key === 'avatar') return typeof v === 'string' && v.length <= 40000;
  if (key === 'pinnedSessions') return Array.isArray(v) && v.every(id => typeof id === 'string');
  if (!Object.hasOwn(defaults, key)) return false;
  if (v === null) return defaults[key] === null;
  if (choices[key]) return choices[key].includes(v);
  if (key === 'widgetLayouts') return layout(v);
  if (['cubePos', 'mascotPos', 'metroPos'].includes(key)) return map(v) && [v.x, v.y].every(Number.isFinite);
  if (key === 'virtualCamera' || key === 'cubeOrbit') return map(v) && [v.latitude, v.longitude].every(Number.isFinite);
  if (key === 'tiles') return map(v) && Object.values(v).every(tile =>
    map(tile) && ['left', 'right', 'bottom', 'float'].includes(tile.dock));
  if (key === 'albumThemes') return Array.isArray(v) && v.every(p => map(p) && typeof p.id === 'string');
  if (Array.isArray(defaults[key])) return Array.isArray(v) && v.every(n => Number.isInteger(n) && n >= 3 && n <= 1000);
  if (typeof defaults[key] === 'object') return map(v);
  if (typeof v !== typeof defaults[key]) return false;
  if (typeof v === 'number') {
    const [min, max] = ranges[key] || [-10000, 10000];
    return Number.isFinite(v) && v >= min && v <= max;
  }
  if (/Color$|^(accent2?|bg2|bgSolid)$/.test(key)) return v === '' || /^#[a-f\d]{6}$/i.test(v);
  return true;
}

// Desktop geometry cannot be interpreted as a phone layout. Legacy scalar controls
// (including explicit false, zero and custom percentages) work on both renderers.
const desktopOnly = ['widgetLayouts', 'tiles', 'cubePos', 'mascotPos', 'metroPos'];
export function portable(source, scope, defaults, legacyMobile = false) {
  const out = {};
  for (const key of scope === 'shared' ? SHARED : PROFILE) {
    if (legacyMobile && desktopOnly.includes(key)) continue;
    const value = source?.[key];
    if (!validSetting(key, value, defaults)) continue;
    if (key === 'settingsPresets') {
      // A named preset is a nested snapshot. Never smuggle hardware or camera
      // preferences into a profile through a preset.
      out[key] = Object.fromEntries(Object.entries(value).flatMap(([id, preset]) => {
        if (!map(preset?.settings) || typeof preset.name !== 'string') return [];
        const { settingsPresets, ...prefs } = preset.settings;
        const settings = { ...portable(prefs, 'shared', defaults), ...portable(prefs, scope, defaults, legacyMobile) };
        return [[id, { name: preset.name, settings }]];
      }));
    } else out[key] = value;
  }
  return out;
}

// Firebase drops empty collections and null children. Store a JSON value per
// field, with an independent CAS revision and an idempotency key.
export function valuesOf(doc, scope, defaults) {
  const values = {};
  for (const key of scope === 'shared' ? SHARED : PROFILE) {
    const field = doc?.fields?.[key];
    if (!field) continue;
    try { values[key] = JSON.parse(field.json); } catch { /* invalid fields use the fallback */ }
  }
  return portable(values, scope, defaults);
}

export function applyPatch(current, edits, seed) {
  if (current && (current.version !== 2 || !Number.isSafeInteger(current.revision))) {
    throw new Error('Unsupported account settings');
  }
  const revision = (current?.revision || 0) + 1;
  const fields = { ...current?.fields };
  if (!current?.initialized) {
    for (const [key, value] of Object.entries(seed)) {
      fields[key] ??= { rev: 0, op: 'legacy', json: JSON.stringify(value) };
    }
  }
  let changed = false;
  for (const [key, edit] of Object.entries(edits)) {
    const field = fields[key];
    if (field?.op === edit.id) continue;
    if ((field?.rev ?? 0) !== edit.base && !edit.parents.includes(field?.op)) continue;
    fields[key] = { rev: revision, op: edit.id, json: JSON.stringify(edit.value) };
    changed = true;
  }
  return changed ? { ...current, initialized: true, version: 2, revision, fields } : undefined;
}
