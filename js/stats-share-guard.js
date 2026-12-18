/* The two things about the statistics API that must not live in a Worker
 * isolate: the rate-limit counters and the "stop serving this share" flag.
 * A Durable Object is the one place every isolate, every colo and every deploy
 * of the Worker agrees on, so a limit counted here is one global limit and a
 * marker written here survives a failed Realtime Database write.
 *
 * Objects are named by what they guard, so unrelated credentials and shares
 * never queue behind each other:
 *   read:<token digest>  one fixed one-minute window of public reads
 *   refresh:<uid>        one fixed one-minute window of refreshes
 *   share:<uid>          the share's out-of-date flag and refresh ordering
 *
 * State is kept in the object's own durable storage (SQLite-backed, the only
 * kind the Workers Free plan offers), so an evicted or restarted object keeps
 * counting and keeps the flag. */

export const LIMITS = { READ: 60, REFRESH: 30, WINDOW_MS: 60_000 };
export const SNAPSHOT_TTL_MS = 15 * 60_000;
const HEX_DIGEST = /^[a-f0-9]{64}$/;

/* Thrown when the binding is missing or the object cannot answer. Callers fail
 * closed: a request that cannot be counted or cannot learn whether the share is
 * out of date is refused rather than served. */
export class GuardUnavailable extends Error {
  constructor(cause) { super('stats-guard-unavailable', { cause }); this.name = 'GuardUnavailable'; }
}

const reply = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});
const seconds = ms => Math.max(1, Math.ceil(ms / 1000));

/* Fixed one-minute window. One object holds one window, so the object is the
 * window: no per-isolate map, no shard to merge, nothing to reconcile. */
async function spend(storage, { limit, windowMs }) {
  const now = Date.now();
  const size = Number.isSafeInteger(limit) && limit > 0 ? limit : LIMITS.READ;
  const span = Number.isSafeInteger(windowMs) && windowMs > 0 ? windowMs : LIMITS.WINDOW_MS;
  let window = await storage.get('window');
  if (!window || typeof window.reset !== 'number' || now >= window.reset) window = { reset: now + span, count: 0 };
  if (window.count >= size) return { allowed: false, retryAfter: seconds(window.reset - now) };
  window.count += 1;
  await storage.put('window', window);
  return { allowed: true, retryAfter: 0 };
}

// Only the last begun publication can become visible. Beginning a new one
// durably removes the old lease before relying on any Firebase operation.
async function shareState(storage) {
  const held = await storage.get('share');
  return held && Number.isSafeInteger(held.seq) ? held : { seq: 0 };
}
function active(state, now = Date.now()) {
  const value = state.published;
  return value?.seq === state.seq && HEX_DIGEST.test(value.digest) &&
    Number.isSafeInteger(value.expiresAt) && now < value.expiresAt ? value : null;
}

export class StatsGuard {
  constructor(state) { this.state = state; }

  async fetch(request) {
    let body;
    try { body = await request.json(); } catch { return reply(400, { error: 'body' }); }
    const storage = this.state.storage;
    try {
      switch (body?.op) {
        case 'limit':
          return reply(200, await spend(storage, body));
        case 'begin': {
          const { seq } = await shareState(storage);
          const next = { seq: seq + 1, expiresAt: Date.now() + SNAPSHOT_TTL_MS };
          await storage.put('share', next);
          return reply(200, { seq: next.seq });
        }
        case 'ok': {
          const state = await shareState(storage);
          if (body.seq !== state.seq || !HEX_DIGEST.test(body.digest) ||
              !Number.isSafeInteger(state.expiresAt) || state.expiresAt <= Date.now()) {
            return reply(200, { accepted: false });
          }
          state.published = { seq: state.seq, digest: body.digest, expiresAt: state.expiresAt };
          await storage.put('share', state);
          return reply(200, { accepted: true });
        }
        case 'state':
          return reply(200, { publication: active(await shareState(storage)) });
        case 'revoke': {
          const state = await shareState(storage);
          if (state.published?.digest === body.digest) await storage.put('share', { seq: state.seq + 1 });
          return reply(200, {});
        }
        default:
          return reply(400, { error: 'op' });
      }
    } catch {
      return reply(500, { error: 'guard' });
    }
  }
}

function namespace(env) {
  const ns = env?.STATS_GUARD;
  if (!ns || typeof ns.idFromName !== 'function' || typeof ns.get !== 'function') throw new GuardUnavailable('no-binding');
  return ns;
}

async function ask(env, name, body) {
  let response;
  try {
    const ns = namespace(env);
    response = await ns.get(ns.idFromName(name)).fetch('https://stats-guard.invalid/', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch (error) { throw new GuardUnavailable(error); }
  if (!response.ok) throw new GuardUnavailable(`status-${response.status}`);
  try { return await response.json(); } catch (error) { throw new GuardUnavailable(error); }
}

/* Seconds to wait, or 0 when the call may proceed. */
export async function spendLimit(env, kind, key, limit, windowMs = LIMITS.WINDOW_MS) {
  const out = await ask(env, `${kind}:${key}`, { op: 'limit', limit, windowMs });
  return Number.isSafeInteger(out?.retryAfter) && out.retryAfter > 0 ? out.retryAfter : 0;
}
export async function beginShare(env, uid) {
  const out = await ask(env, `share:${uid}`, { op: 'begin' });
  if (!Number.isSafeInteger(out?.seq)) throw new GuardUnavailable('seq');
  return out.seq;
}
export async function sharePublished(env, uid, seq, digest) {
  return (await ask(env, `share:${uid}`, { op: 'ok', seq, digest })).accepted === true;
}
export async function sharePublication(env, uid) {
  const { publication } = await ask(env, `share:${uid}`, { op: 'state' });
  if (publication === null) return null;
  if (!Number.isSafeInteger(publication?.seq) || !HEX_DIGEST.test(publication?.digest) ||
      !Number.isSafeInteger(publication?.expiresAt)) throw new GuardUnavailable('publication');
  return publication.expiresAt > Date.now() ? publication : null;
}

export async function revokePublication(env, uid, digest) {
  await ask(env, `share:${uid}`, { op: 'revoke', digest });
}

/* The runtime supplies this source address. Do not trust user-supplied proxy
 * chains or account IDs for the ingress budget. A shared fallback is safe if
 * the address is unavailable (e.g. a non-production runtime). */
export async function ingressAllowed(env, request, group) {
  const ip = request.headers.get('cf-connecting-ip');
  const source = ip && ip.length <= 45 && /^[0-9a-f:.]+$/i.test(ip) ? ip : 'unknown';
  try {
    const out = await env.STATS_INGRESS.limit({ key: group + ':' + source });
    if (typeof out?.success !== 'boolean') throw new Error('limiter result');
    return out.success;
  } catch (error) { throw new GuardUnavailable(error); }
}
