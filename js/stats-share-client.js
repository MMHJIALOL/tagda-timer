/* Use the existing sync engine's acknowledgements and remote-change notices.
 * No sharing credential is persisted on the client and no offline share
 * management write is queued. Only an opted-in account gets refresh calls. */
const ROOT = '/api/v1/stats';
export async function statsShareRequest(user, path = '/share', method = 'GET', fetcher = fetch, signal) {
  if (!user || !user.uid) throw new Error('account-required');
  const token = await user.getIdToken();
  const r = await fetcher(ROOT + path, { method, headers: { authorization: `Bearer ${token}` }, cache: 'no-store', credentials: 'omit', signal });
  if (!r.ok) throw Object.assign(new Error(`stats-share-${r.status}`), { status: r.status });
  return r.json();
}
/* A refresh that fails leaves the public feed unserved (the Worker drops the
 * published snapshot), so the owner is told: an open settings row listens for
 * this, and the next successful refresh clears it. */
function staleNotice(stale) {
  try { globalThis.dispatchEvent?.(new CustomEvent('stats-share:stale', { detail: { stale } })); }
  catch { /* no window here: nothing to tell */ }
}
function authorizationLost(error) {
  return error?.status === 401 || ['auth/user-token-expired', 'auth/user-disabled',
    'auth/user-not-found', 'auth/invalid-user-token', 'auth/id-token-revoked'].includes(error?.code);
}
export function watchStatsSharing(sdk, user,
    { request = statsShareRequest, delay = 2000, retry = 5000, heartbeat = 8 * 60_000, notify = staleNotice } = {}) {
  let stopped = false, enabled = false, stale = false, timer = null, running = false, dirty = false, backoff = retry;
  let controller = null, renewal = null, needsSignIn = false;
  function stopRenewal() { clearInterval(renewal); renewal = null; }
  function setStale(next) {
    if (stale === next) return;
    stale = next;
    notify(next);
  }
  function schedule(wait = delay) {
    if (stopped || !enabled) return;
    dirty = true;
    if (running || timer !== null) return;
    timer = setTimeout(run, wait);
  }
  async function run() {
    timer = null;
    if (stopped || !enabled || sdk.auth.currentUser?.uid !== user.uid || !dirty) return;
    running = true; dirty = false;
    controller = new AbortController();
    try {
      await request(user, '/refresh', 'POST', fetch, controller.signal);
      backoff = retry;
      setStale(false);
    } catch (error) {
      if (!stopped && enabled) {
        setStale(true);
        if (authorizationLost(error)) {
          // The SDK may retain a stale User while the server already rejects
          // the session. Do not continue refreshing that account indefinitely.
          needsSignIn = true; enabled = false; dirty = false; stopRenewal();
        } else {
          dirty = true; backoff = Math.min(backoff * 2, 60000);
        }
      }
    } finally {
      controller = null; running = false;
      if (dirty) schedule(backoff === retry ? delay : backoff);
    }
  }
  const unsub = sdk.onValue(sdk.ref(sdk.db, `users/${user.uid}/statsShare/digest`), snap => {
    if (stopped || needsSignIn) return;
    enabled = typeof snap.val() === 'string' && /^[a-f0-9]{64}$/.test(snap.val());
    if (enabled) {
      schedule();
      if (renewal === null) renewal = setInterval(() => schedule(0), heartbeat);
    } else {
      stopRenewal(); setStale(false); clearTimeout(timer); timer = null; dirty = false; controller?.abort();
    }
  }, () => { enabled = false; stopRenewal(); setStale(false); dirty = false; clearTimeout(timer); timer = null; controller?.abort(); });
  const online = () => schedule(0);
  globalThis.addEventListener?.('online', online);
  globalThis.addEventListener?.('focus', online);
  return { changed: schedule, stop() {
    stopped = true; stopRenewal(); clearTimeout(timer); controller?.abort(); unsub();
    globalThis.removeEventListener?.('online', online);
    globalThis.removeEventListener?.('focus', online);
  } };
}
export function changesSolves(entry, uid) {
  const prefix = `users/${uid}/solves`;
  const match = path => path === prefix || (typeof path === 'string' && path.startsWith(prefix + '/'));
  return entry?.kind === 'update' ? Object.keys(entry.updates || {}).some(match) : match(entry?.path);
}
