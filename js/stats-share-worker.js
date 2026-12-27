/* The bounded projection lives only in the per-owner Durable Object. Firebase
 * reads with no credentials can see only a marker at an exact random digest;
 * that marker is invalidated by rotation, revoke, or account deletion. */
import { LIMITS, SNAPSHOT_TTL_MS, MAX_PROJECTION_BYTES, GuardUnavailable, ingressAllowed, spendLimit,
  beginShare, sharePublished, sharePublication, shareResult, revokePublication,
  registerRoute, readRoute, revokeRoute } from './stats-share-guard.js';
export const MAX_ROWS = 2000;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_SHARE_BYTES = 1024 * 1024;
const UID = /^[A-Za-z0-9]{1,128}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const TOKEN = /^tt1\.[a-f0-9]{64}$/;
const EVENTS = new Set('333 222 444 555 666 777 333bf 333fm 333oh clock minx pyram skewb sq1 444bf 555bf 333mbf fto 8puzzle custom'.split(' '));
const SHARE = '/api/v1/stats/share';
const READ = '/api/v1/stats';
const REFRESH = '/api/v1/stats/refresh';
/* One Firebase snapshot read per public read, and one source read plus one
 * write per refresh: that is the load these limits exist to bound. The counters
 * live in a Durable Object (js/stats-share-guard.js), so the limit is global
 * rather than per isolate. */
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
export async function digest(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}
function issueToken() {
  return `tt1.${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
}
function headers(cors = false) {
  return { 'cache-control': 'private, no-store, max-age=0', 'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    ...(cors ? { 'access-control-allow-origin': '*' } : {}) };
}
function json(status, body, cors = false, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers(cors), ...extra } });
}
function fail(status, error, cors = false, extra = {}) {
  return json(status, { error }, cors, extra);
}
class TooLarge extends Error {}
async function limitedJson(response, max) {
  const stated = Number(response.headers.get('content-length'));
  if (stated > max) { await response.body?.cancel(); throw new TooLarge(); }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let count = 0, str = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > max) { await reader.cancel(); throw new TooLarge(); }
      str += decoder.decode(value, { stream: true });
    }
    return JSON.parse(str + decoder.decode());
  } finally { reader.releaseLock(); }
}
function validNumber(x, max) { return Number.isFinite(x) && x >= 0 && x <= max; }
/* Never spread a solve or expose free text, IDs, timestamps other than the
 * solve date, or nested objects. Apply this allowlist again at the read edge. */
export function projectSolve(s) {
  if (!s || !EVENTS.has(s.event) || !Number.isSafeInteger(s.createdAt) || s.createdAt < 0) return null;
  const penalty = s.penalty ?? 'none';
  if (!['none', '+2', 'DNF'].includes(penalty)) return null;
  const moves = s.event === '333fm';
  const value = moves ? s.fmcMoves : s.timeMs;
  const valid = moves ? Number.isSafeInteger(value) && validNumber(value, 1000000) : validNumber(value, 36000000);
  if (!valid && penalty !== 'DNF') return null;
  return { event: s.event, createdAt: s.createdAt, penalty,
    ...(moves ? { fmcMoves: valid ? value : null } : { timeMs: valid ? value : null }) };
}
export function projectSource(source) {
  if (source !== null && (typeof source !== 'object' || Array.isArray(source))) throw new Error('invalid source');
  const records = Object.entries(source || {}).filter(([, row]) => row && Number.isFinite(row.createdAt));
  records.sort(([a, x], [b, y]) => x.createdAt - y.createdAt || (a < b ? -1 : a > b ? 1 : 0));
  const rows = records.slice(-MAX_ROWS).map(([, row]) => projectSolve(row)).filter(Boolean);
  return { truncated: records.length > MAX_ROWS, rows };
}
export function responseSnapshot(snapshot) {
  if (!snapshot || !Number.isSafeInteger(snapshot.updatedAt) || snapshot.updatedAt < 0 ||
      typeof snapshot.payload !== 'string' || snapshot.payload.length > MAX_SHARE_BYTES) return null;
  let data;
  try { data = JSON.parse(snapshot.payload); } catch { return null; }
  if (!data || typeof data.truncated !== 'boolean' || !Array.isArray(data.rows) || data.rows.length > MAX_ROWS) return null;
  const solves = data.rows.map(projectSolve).filter(Boolean).map(s => {
    const unit = s.event === '333fm' ? 'moves' : 'ms';
    const value = unit === 'moves' ? s.fmcMoves : s.timeMs;
    return { event: s.event, createdAt: s.createdAt, unit, value, penalty: s.penalty,
      result: s.penalty === 'DNF' ? null : value + (unit === 'ms' && s.penalty === '+2' ? 2000 : 0) };
  });
  return { schemaVersion: 1, updatedAt: snapshot.updatedAt, truncated: data.truncated, solves };
}
/* Keep Firebase ID tokens in ?auth= (never an admin OAuth bearer). The URL
 * comes from trusted deployment config, not the request. Never log it. */
function database(env, path, token, init = {}, query = {}, fetcher = fetch) {
  const base = String(env.RTDB_URL || '').replace(/\/+$/, '');
  if (!base) throw new Error('missing database');
  const q = new URLSearchParams(token ? { auth: token, ...query } : query);
  if (env.RTDB_NS) q.set('ns', env.RTDB_NS);
  // Refuse redirects at the caller via !r.ok without forwarding bearer material.
  // 'manual' works with this Worker's pinned compatibility date.
  return fetcher(`${base}/${path}.json?${q}`, { ...init, headers: { 'content-type': 'application/json', ...init.headers }, redirect: 'manual' });
}
function denied(r) { return r.status === 401 || r.status === 403; }
function sharePath(uid) { return `users/${uid}/statsShare`; }
function activeDigest(share) { return typeof share?.digest === 'string' && DIGEST.test(share.digest) ? share.digest : null; }
async function readShare(db, uid, token) {
  const r = await db(sharePath(uid), token, { headers: { 'X-Firebase-ETag': 'true' } });
  if (denied(r)) return { denied: true };
  if (!r.ok) throw new Error('share read');
  const etag = r.headers.get('etag');
  if (!etag) throw new Error('missing etag');
  return { value: await limitedJson(r, MAX_SHARE_BYTES), etag };
}
async function publish(db, uid, token, etag, hash, seq) {
  const r = await db(`users/${uid}/solves`, token, {}, { orderBy: '"createdAt"', limitToLast: String(MAX_ROWS + 1) });
  if (!r.ok) throw new Error('source read');
  const payload = JSON.stringify(projectSource(await limitedJson(r, MAX_SOURCE_BYTES)));
  if (new TextEncoder().encode(payload).byteLength > MAX_PROJECTION_BYTES) throw new TooLarge();
  const value = { digest: hash, gates: { [hash]: { seq, updatedAt: { '.sv': 'timestamp' } } } };
  const w = await db(sharePath(uid), token, { method: 'PUT', headers: { 'If-Match': etag }, body: JSON.stringify(value) });
  if (w.status === 412) return false;
  if (!w.ok) throw new Error('share write');
  return payload;
}
/* A refresh that fails after the owner deleted a solve must not keep serving
 * the copy that still has it. Drop the published snapshot and keep the digest,
 * so the same token still names the same share and the owner is told it is out
 * of date. A refused conditional write means someone else wrote first, and
 * their state stands. */
async function unpublish(db, uid, token, etag, hash) {
  const r = await db(sharePath(uid), token, { method: 'PUT', headers: { 'If-Match': etag },
    body: JSON.stringify({ digest: hash, stale: true }) });
  return r.ok;
}
async function publishOrPause(db, uid, token, etag, hash, seq, staleDigest = hash) {
  try {
    return await publish(db, uid, token, etag, hash, seq);
  } catch (error) {
    // Nothing was ever served, so there is no copy to stop serving.
    if (staleDigest) await unpublish(db, uid, token, etag, staleDigest).catch(() => {});
    throw error;
  }
}
/* Firebase CAS protects the marker during concurrent updates/revocation.
 * Sequence-bound private projection plus route prevent a missing or failed
 * update from reopening the old data. */
async function tracked(env, uid, hash, newKey, run) {
  const seq = await beginShare(env, uid, hash, newKey);
  if (seq === null) return false;
  const payload = await run(seq);
  if (payload === false) return false;
  const publication = await sharePublished(env, uid, seq, hash, payload);
  return !!publication && await registerRoute(env, uid, publication);
}
function matchingGate(snapshot, publication, now = Date.now()) {
  return !!publication && now < publication.expiresAt && snapshot?.seq === publication.seq &&
    Number.isSafeInteger(snapshot?.updatedAt) && snapshot.updatedAt >= 0 &&
    snapshot.updatedAt <= now + 5000 && now < snapshot.updatedAt + SNAPSHOT_TTL_MS;
}
function limited(cors, seconds) {
  return fail(429, 'rate-limited', cors, { 'retry-after': String(seconds) });
}
/* Dependency injection keeps the Worker route independently testable without
 * Firebase credentials. claims() is only a routing hint until rules accept
 * the exact same token on the owner's private share path. */
export async function statsShare(request, env, { claims, fetcher = fetch }) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  const cors = path === READ;
  const db = (p, t, i, q) => database(env, p, t, i, q, fetcher);
  try {
    if (path !== READ && path !== SHARE && path !== REFRESH) return fail(404, 'not-found');
    // Bound unauthenticated work before token hashing, Durable Object lookups,
    // or Firebase calls. Keep independent source budgets for reads and changes.
    if (!await ingressAllowed(env, request, cors ? 'read' : 'manage')) return limited(cors, 60);
    if (url.search) return fail(400, 'query-not-supported', cors);
    if (path === READ && method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      ...headers(true), 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': 'Authorization', 'access-control-max-age': '0' } });
    if (path === READ) {
      if (method !== 'GET') return fail(405, 'method', true, { allow: 'GET, OPTIONS' });
      const supplied = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '')?.[1];
      if (!supplied || !TOKEN.test(supplied)) return fail(401, 'share-token-required', true);
      const hash = await digest(supplied);
      const route = await readRoute(env, hash);
      if (!route) return fail(404, 'share-not-found', true);
      const publication = await sharePublication(env, route.uid);
      if (publication?.digest !== hash || publication.seq !== route.seq) return fail(404, 'share-not-found', true);
      const wait = await spendLimit(env, 'read', hash, LIMITS.READ);
      if (wait) return limited(true, wait);
      // No Firebase credential is sent. The exact digest gate reveals only
      // its revision and server timestamp, never solves or account data.
      const r = await db(`${sharePath(route.uid)}/gates/${hash}`, null);
      if (denied(r)) return fail(404, 'share-not-found', true);
      if (!r.ok) throw new Error('share gate read');
      const gate = await limitedJson(r, 1024);
      if (!matchingGate(gate, publication)) return fail(404, 'share-not-found', true);
      const payload = await shareResult(env, route.uid, publication.seq, hash);
      const value = responseSnapshot({ updatedAt: gate.updatedAt, payload });
      return value ? json(200, value, true) : fail(404, 'share-not-found', true);
    }
    const allowed = path === SHARE ? ['GET', 'POST', 'DELETE'] : ['POST'];
    if (!allowed.includes(method)) return fail(405, 'method', false, { allow: allowed.join(', ') });
    const token = /^Bearer ([\w.-]{20,4096})$/.exec(request.headers.get('authorization') || '')?.[1];
    const who = token && claims(token);
    const uid = who?.sub;
    if (typeof uid !== 'string' || !UID.test(uid) || who?.firebase?.sign_in_provider !== 'google.com') return fail(401, 'account-required');
    // Reject cross-origin management calls; never authorize by cookies.
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return fail(403, 'origin');
    if (method === 'POST') {
      // Claims only route the request. Firebase verifies the credential with
      // a small owner-only read before spending the owner's quota. Rejected
      // requests never fetch the large snapshot or the private solve source.
      const proof = await db(`${sharePath(uid)}/digest`, token);
      if (denied(proof)) return fail(401, 'account-required');
      if (!proof.ok) throw new Error('owner authentication read');
      await proof.body?.cancel();
      const wait = await spendLimit(env, 'refresh', uid, LIMITS.REFRESH);
      if (wait) return limited(false, wait);
    }
    const state = await readShare(db, uid, token);
    if (state.denied) return fail(401, 'account-required');
    const hash = activeDigest(state.value);
    if (path === SHARE && method === 'GET') {
      const pub = hash && await sharePublication(env, uid);
      const snap = hash && state.value.gates?.[hash];
      const route = pub?.digest === hash ? await readRoute(env, hash) : null;
      const stale = !!hash && (pub?.digest !== hash || route?.seq !== pub?.seq || route?.uid !== uid ||
        state.value?.stale === true || !matchingGate(snap, pub));
      return json(200, { enabled: !!hash, stale,
        updatedAt: !stale && Number.isSafeInteger(snap?.updatedAt) ? snap.updatedAt : null });
    }
    if (path === SHARE && method === 'DELETE') {
      const r = await db(sharePath(uid), token, { method: 'DELETE' });
      if (!r.ok) throw new Error('revoke');
      // Do not reset the guard sequence: an older in-flight attempt must not
      // be able to publish again after revocation and re-enabling. Firebase's
      // conditional write and the absence of an active digest enforce revoke.
      // Drop matching guard metadata too; do not alter a concurrent new key.
      if (hash) await Promise.allSettled([revokePublication(env, uid, hash), revokeRoute(env, uid, hash)]);
      return json(200, { enabled: false });
    }
    if (path === SHARE) {
      const secret = issueToken();
      const candidate = await digest(secret);
      if (!await tracked(env, uid, candidate, true, seq =>
        publishOrPause(db, uid, token, state.etag, candidate, seq, hash))) {
        return fail(409, 'share-changed-retry');
      }
      if (hash && hash !== candidate) await revokeRoute(env, uid, hash).catch(() => {});
      return json(200, { enabled: true, stale: false, token: secret });
    }
    if (!hash) return json(200, { enabled: false });
    // A stale refresh cannot resurrect revoked or rotated credentials. A CAS
    // failure is retried by the signed-in client using fresh cloud state.
    if (!await tracked(env, uid, hash, false, seq => publishOrPause(db, uid, token, state.etag, hash, seq))) {
      return fail(409, 'share-changed-retry');
    }
    return json(200, { enabled: true, stale: false });
  } catch (error) {
    // Do not log error strings: fetch exceptions can contain a credential URL.
    if (error instanceof GuardUnavailable) return fail(503, 'sharing-unavailable', cors);
    return fail(error instanceof TooLarge ? 413 : 502, error instanceof TooLarge ? 'snapshot-too-large' : 'upstream', cors);
  }
}
