/* Keep explicit background edits until their debounced local write has
   committed. The normal server-wins merge still applies to every other field,
   and to subsequent background updates after the write. */
export const BACKGROUND_KEYS = [
  'theme', 'accent', 'accent2', 'bg2', 'albumTheme',
  'bgMode', 'bgShader', 'bgSpeed', 'bgAmount', 'bgBlur', 'bgDim', 'bgSat',
  'bgGradient', 'bgSolid', 'autoContrast', 'reduceEffects', 'glass',
];

const edits = new WeakMap();
export function noteBackgroundEdit(settings, key) {
  if (!BACKGROUND_KEYS.includes(key)) return;
  if (!edits.has(settings)) edits.set(settings, new Map());
  edits.get(settings).set(key, {});
}
export function backgroundEdits(settings) {
  return new Map(edits.get(settings));
}
export function protectBackgroundEdits(settings, incoming) {
  const protectedSettings = { ...incoming };
  for (const key of backgroundEdits(settings).keys()) protectedSettings[key] = settings[key];
  return protectedSettings;
}
export function commitBackgroundEdits(settings, written) {
  const pending = edits.get(settings);
  // A newer edit can arrive during the IndexedDB transaction.
  for (const [key, edit] of written) {
    if (pending?.get(key) === edit) pending.delete(key);
  }
}
export function backgroundSettingsChanged(before, after) {
  return BACKGROUND_KEYS.some(key => before[key] !== after[key]);
}
