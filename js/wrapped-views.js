/* Wrapped 2026 analytics: one private boolean per Google account, not one
   event per open. No account bootstrap, guest tracking or timer hot-path work. */
export const WRAPPED_YEAR = 2026;
export const wrappedViewsPath = (year = WRAPPED_YEAR) => `wrappedViews/${year}`;

export function createWrappedViewRecorder({
  loadAuth = () => import('./sync-auth.js'),
  hostname = () => globalThis.location?.hostname,
  search = () => globalThis.location?.search,
} = {}) {
  const sent = new Set();
  const pending = new Map();
  return async function recordWrappedView({ uid, year = WRAPPED_YEAR, scope, attemptCount } = {}) {
    const host = hostname();
    const production = host === 'tagdatimer.me' || host === 'www.tagdatimer.me';
    const emulator = (host === 'localhost' || host === '127.0.0.1') &&
      new URLSearchParams(search()).get('emu') === '1';
    if ((!production && !emulator) || year !== WRAPPED_YEAR ||
        scope !== 'signed-in' || !(attemptCount > 0) || !uid) return false;

    const path = `${wrappedViewsPath(year)}/${uid}`;
    if (sent.has(path)) return true;
    if (pending.has(path)) return pending.get(path);

    const write = (async () => {
      try {
        const auth = await loadAuth();
        // Do not initialize auth for a guest or attribute an old view to a
        // newly signed-in account.
        if (auth.currentUser()?.uid !== uid) return false;
        const sdk = await auth.getDatabaseHandle();
        const user = sdk.auth.currentUser;
        if (user?.uid !== uid || !user.providerData?.some(p => p.providerId === 'google.com')) return false;
        await sdk.set(sdk.ref(sdk.db, path), true);
        sent.add(path);
        return true;
      } catch (err) {
        // A refused/offline write must never break the recap. Retry on a later
        // open if the first write failed; Firebase deduplicates across devices.
        console.warn('[wrapped] view not recorded', err?.code || err?.message || err);
        return false;
      }
    })().finally(() => pending.delete(path));
    pending.set(path, write);
    return write;
  };
}

export const recordWrappedView = createWrappedViewRecorder();

/** One admin-only read of a small collection, never a live listener. */
export async function getWrappedViewCount(sdk, year = WRAPPED_YEAR) {
  const snapshot = await sdk.get(sdk.ref(sdk.db, wrappedViewsPath(year)));
  return Object.values(snapshot.val() || {}).filter(value => value === true).length;
}
