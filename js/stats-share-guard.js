/* The two things about the statistics API that must not live in a Worker
 * isolate: the rate-limit counters and the "stop serving this share" flag.
 * A Durable Object is the one place every isolate, every colo and every deploy
 * of the Worker agrees on, so a limit counted here is one global limit and a
 * marker written here survives a failed Realtime Database write.
 *
 * Objects are named by what they guard, so unrelated credentials and shares
 * never queue behind each other:
 *   read:<token digest>  private expiring routing and public-read window
 *   refresh:<uid>        one fixed one-minute window of refreshes
 *   share:<uid>          the expiring projection and refresh ordering
 *
 * State is kept in the object's own durable storage (SQLite-backed, the only
 * kind the Workers Free plan offers), so an evicted or restarted object keeps
 * counting and keeps the flag. */

export const LIMITS = { READ: 60, REFRESH: 30, WINDOW_MS: 60_000 };
export const SNAPSHOT_TTL_MS = 15 * 60_000;
const HEX_DIGEST = /^[a-f0-9]{64}$/;
const UID = /^[A-Za-z0-9]{1,128}$/;
export const MAX_PROJECTION_BYTES = 1_000_000;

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
function active(value, now = Date.now()) {
  return !!value && Number.isSafeInteger(value.seq) && value.seq > 0 &&
    HEX_DIGEST.test(value.digest) && Number.isSafeInteger(value.expiresAt) && now < value.expiresAt;
}
function projectionRef(state) {
  return state.published?.seq === state.seq && active(state.published) ? state.published : null;
}
function metadata({ digest, seq, expiresAt }) { return { digest, seq, expiresAt }; }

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
          const state = await shareState(storage);
          if (!HEX_DIGEST.test(body.digest) || (!body.newKey && state.digest !== body.digest)) {
            return reply(200, { seq: null });
          }
          const next = { seq: state.seq + 1, digest: state.digest ?? null,
            pending: { digest: body.digest, expiresAt: Date.now() + SNAPSHOT_TTL_MS } };
          // Durable and atomic: any prior projection is gone before a new
          // Firebase publication is attempted.
          await storage.put('share', next);
          return reply(200, { seq: next.seq });
        }
        case 'ok': {
          const state = await shareState(storage), pending = state.pending;
          if (body.seq !== state.seq || !pending || pending.digest !== body.digest || pending.expiresAt <= Date.now() ||
              typeof body.payload !== 'string' || new TextEncoder().encode(body.payload).byteLength > MAX_PROJECTION_BYTES) {
            return reply(200, { publication: null });
          }
          const info = { seq: state.seq, digest: body.digest, expiresAt: pending.expiresAt };
          await storage.setAlarm(info.expiresAt);
          await storage.put('share', { seq: state.seq, digest: body.digest, published: { ...info, payload: body.payload } });
          return reply(200, { publication: info });
        }
        case 'state': {
          const pub = projectionRef(await shareState(storage));
          return reply(200, { publication: pub ? metadata(pub) : null });
        }
        case 'result': {
          const pub = projectionRef(await shareState(storage));
          const payload = pub?.seq === body.seq && pub.digest === body.digest ? pub.payload : null;
          return reply(200, { payload });
        }
        case 'revoke': {
          const state = await shareState(storage);
          if (state.digest === body.digest || state.pending?.digest === body.digest) {
            await storage.put('share', { seq: state.seq + 1 });
          }
          return reply(200, {});
        }
        case 'route-set': {
          const prior = await storage.get('route');
          if (!UID.test(body.uid) || !active(body) || body.expiresAt > Date.now() + SNAPSHOT_TTL_MS ||
              (active(prior) && (prior.uid !== body.uid || prior.seq > body.seq))) return reply(200, { accepted: false });
          await storage.setAlarm(body.expiresAt);
          await storage.put('route', { ...metadata(body), uid: body.uid });
          return reply(200, { accepted: true });
        }
        case 'route-read': {
          const route = await storage.get('route');
          return reply(200, { route: active(route) ? route : null });
        }
        case 'route-revoke': {
          const route = await storage.get('route');
          if (route?.uid === body.uid) await storage.delete('route');
          return reply(200, {});
        }
        default:
          return reply(400, { error: 'op' });
      }
    } catch {
      return reply(500, { error: 'guard' });
    }
  }

  // The read boundary already enforces the lease. Alarms additionally remove
  // expired data from storage, even if this account never returns.
  async alarm() {
    const storage = this.state.storage;
    const state = await shareState(storage);
    const route = await storage.get('route');
    const now = Date.now(), next = [];
    if (state.published) {
      if (state.published.expiresAt <= now) await storage.put('share', { seq: state.seq, digest: state.digest });
      else next.push(state.published.expiresAt);
    }
    if (route) {
      if (route.expiresAt <= now) await storage.delete('route');
      else next.push(route.expiresAt);
    }
    if (next.length) await storage.setAlarm(Math.min(...next));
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
export async function beginShare(env, uid, digest, newKey) {
  const out = await ask(env, `share:${uid}`, { op: 'begin', digest, newKey });
  if (out?.seq !== null && !Number.isSafeInteger(out?.seq)) throw new GuardUnavailable('seq');
  return out.seq;
}
function checkedPublication(publication) {
  if (publication === null) return null;
  if (!active(publication)) return null;
  return publication;
}
export async function sharePublished(env, uid, seq, digest, payload) {
  return checkedPublication((await ask(env, `share:${uid}`, { op: 'ok', seq, digest, payload })).publication);
}
export async function sharePublication(env, uid) {
  return checkedPublication((await ask(env, `share:${uid}`, { op: 'state' })).publication);
}
export async function shareResult(env, uid, seq, digest) {
  const out = await ask(env, `share:${uid}`, { op: 'result', seq, digest });
  return typeof out?.payload === 'string' ? out.payload : null;
}
export async function revokePublication(env, uid, digest) {
  await ask(env, `share:${uid}`, { op: 'revoke', digest });
}
export async function registerRoute(env, uid, publication) {
  const out = await ask(env, `read:${publication.digest}`, { op: 'route-set', ...publication, uid });
  return out.accepted === true;
}
export async function readRoute(env, digest) {
  const { route } = await ask(env, `read:${digest}`, { op: 'route-read' });
  return active(route) && UID.test(route.uid) && route.digest === digest ? route : null;
}
export async function revokeRoute(env, uid, digest) {
  await ask(env, `read:${digest}`, { op: 'route-revoke', uid });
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
