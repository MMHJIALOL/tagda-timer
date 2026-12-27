/* A read-only view of the timer's existing local history. Signed-in users
   already receive their cloud history in these same stores. Don't bootstrap
   Firebase or fetch accounts for the recap. The only optional write is one
   unique-view marker once a signed-in user's real recap has been displayed. */
import { KV, Sessions, Solves } from './db.js';
import { currentUser } from './sync-auth.js';
import { computeWrapped } from './wrapped-metrics.js';
import { openWrapped } from './wrapped-ui.js';
import { recordWrappedView } from './wrapped-views.js';
import { createWrappedCard, downloadWrappedCard, shareWrappedCard } from './wrapped-share.js';

const WORKER_THRESHOLD = 5_000;
const WORKER_TIMEOUT_MS = 25_000;
const WORKER_BATCH_SIZE = 2_000;

function computeOffThread({ solves, sessions, ...calendar }, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./wrapped-worker.js', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = (callback, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker.terminate();
      callback(result);
    };
    const fail = () => finish(reject, new Error('Wrapped worker unavailable'));
    const abort = () => finish(reject, signal.reason);
    const timeout = setTimeout(fail, WORKER_TIMEOUT_MS);
    signal.addEventListener('abort', abort, { once: true });
    worker.addEventListener('error', event => { event.preventDefault(); fail(); }, { once: true });
    worker.addEventListener('messageerror', fail, { once: true });
    worker.addEventListener('message', ({ data }) => {
      if (data?.metrics) finish(resolve, data.metrics);
      else fail();
    }, { once: true });

    // Never clone a whole busy year's object graph in one UI task.
    // Send only the values the calculation reads, without names, comments,
    // scrambles, replays or any account information.
    async function sendSnapshot() {
      for (let i = 0; i < solves.length; i += WORKER_BATCH_SIZE) {
        if (settled) return;
        worker.postMessage({
          solves: solves.slice(i, i + WORKER_BATCH_SIZE).map(s => s && ({
            id: s.id, sessionId: s.sessionId, event: s.event, mode: s.mode,
            createdAt: s.createdAt, timeMs: s.timeMs, penalty: s.penalty,
            penaltyUpdatedAt: s.penaltyUpdatedAt, fmcMoves: s.fmcMoves,
            inspectionMs: s.inspectionMs, caseId: !!s.caseId, relay: !!s.relay,
          })),
        });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (!settled) worker.postMessage({
        ...calendar, done: true,
        sessions: sessions.map(s => s && ({ id: s.id, event: s.event, relay: !!s.relay })),
      });
    }
    sendSnapshot().catch(err => finish(reject, err));
  });
}

// The username set in the app, else the first name on the signed-in account.
// Someone with neither gets "Your year". An email address is never used.
function cuberName(settings) {
  const chosen = String(settings?.raceName || '').trim();
  return (chosen || String(currentUser()?.displayName || '').trim().split(/\s+/)[0]).slice(0, 18);
}

async function readYear(signal) {
  const [solves, sessions, settings] = await Promise.all([Solves.all(), Sessions.all(), KV.get('settings', {})]);
  if (signal.aborted) return null;
  const input = {
    solves, sessions, year: 2026, now: Date.now(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  let metrics;
  if (solves.length >= WORKER_THRESHOLD && typeof Worker === 'function') {
    try {
      metrics = await computeOffThread(input, signal);
    } catch {
      // Older browsers, a failed module fetch, or a worker blocked by policy:
      // compute locally, unless the user closed the recap before it finished.
    }
    if (signal.aborted) return null;
  }
  return {
    metrics: metrics ?? computeWrapped(input),
    scope: currentUser() ? 'signed-in' : 'guest',
    name: cuberName(settings),
  };
}

export async function showWrapped({ canShow, onOpen, onClose, signal }) {
  if (signal.aborted) return;
  let view, pending, refresh, dirty = false, disposed = false;
  const viewerUid = currentUser()?.uid;
  let reported = false;

  // Called only after the renderer has shown the data, never for the invite,
  // an empty recap, a guest, a preview, or an account change mid-read.
  function reportView(data) {
    if (reported || disposed || signal.aborted || !view || !viewerUid ||
        currentUser()?.uid !== viewerUid || data.scope !== 'signed-in' ||
        !(data.metrics?.attemptCount > 0)) return;
    reported = true;
    void recordWrappedView({ uid: viewerUid, year: data.metrics.year,
      scope: data.scope, attemptCount: data.metrics.attemptCount });
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', invalidate);
    window.removeEventListener('sync:remote', schedule);
    clearTimeout(pending);
    refresh?.abort();
    view = null;
    onClose();
  }

  function invalidate() {
    if (view) view.close();
    else dispose();
  }

  // A sync can land during the first IDB read or while a slide is open.
  // Coalesce bursts and never repaint a newer snapshot with an older one.
  function schedule() {
    if (!view) { dirty = true; return; }
    refresh?.abort();
    clearTimeout(pending);
    pending = setTimeout(async () => {
      const request = refresh = new AbortController();
      try {
        const next = await readYear(request.signal);
        if (next && !request.signal.aborted && view) {
          view.update(next);
          reportView(next);
        }
      } catch (err) {
        if (!request.signal.aborted) console.warn('[wrapped] Could not refresh year', err);
      } finally {
        if (refresh === request) refresh = null;
      }
    }, 350);
  }

  signal.addEventListener('abort', invalidate, { once: true });
  window.addEventListener('sync:remote', schedule);
  try {
    const initial = await readYear(signal);
    if (!initial || disposed || !canShow()) return dispose();
    onOpen();
    view = openWrapped({
      ...initial,
      createCard: createWrappedCard,
      onDownload: downloadWrappedCard,
      onShare: shareWrappedCard,
      onClose: dispose,
    });
    reportView(initial);
    if (dirty) schedule();
  } catch (err) {
    if (disposed) return;
    dispose();
    throw err;
  }
}
