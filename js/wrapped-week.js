/* Tagda Wrapped is out in the open (top bar, More, Statistics, its popup) for
   a week from the first visit on this browser. After that, and for everyone
   once January is over, it lives in Settings and the command palette. */
const KEY = 'tagda-wrapped-2026-since';
const WEEK = 7 * 24 * 60 * 60 * 1000;
export const WRAPPED_ENDS = Date.UTC(2027, 1, 1);

export function wrappedFeatured(now = Date.now(), store) {
  if (now >= WRAPPED_ENDS) return false;
  try {
    store ??= localStorage;
    const since = Number(store.getItem(KEY));
    if (since > 0) return now - since < WEEK;
    store.setItem(KEY, String(now));
  } catch { /* storage is off: it stays until January is over */ }
  return true;
}
