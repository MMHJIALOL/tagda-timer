/* Real RTDB rules and route integration checks. Run only against a disposable
 * local Realtime Database emulator, never against a deployed Firebase project.
 * The emulator accepts unsigned test JWTs, as in verify-sync-rules.mjs. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { statsShare, digest } from '../js/stats-share-worker.js';
import { guardRuntime, testIngress } from '../js/stats-share-guard.fixture.mjs';

const base = new URL(process.env.RTDB || 'http://127.0.0.1:9000');
assert.ok(base.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(base.hostname)
  && base.pathname === '/' && !base.username && !base.password && !base.search && !base.hash,
  'Use a local disposable RTDB emulator only');
const namespace = `stats-share-${randomUUID()}`;
const rules = await readFile(new URL('../firebase.rules.json', import.meta.url), 'utf8');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (uid, provider = 'google.com') => `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
  sub: uid, user_id: uid, aud: 'tagda-timer', iss: 'https://securetoken.google.com/tagda-timer',
  iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  firebase: { sign_in_provider: provider, identities: {} },
})}.`;
const owner = token('alice'), other = token('bob');
const legacyIdentity = token('unrelated-custom-actor', 'custom');
const reader = undefined; // The gate must require no service credential.
const wrongProvider = token('unrelated-google-actor', 'google.com');
const anonymousOwner = token('alice', 'anonymous');
const url = path => new URL(`/${path}.json?ns=${namespace}`, base);
let checks = 0;
async function call(path, { method = 'GET', auth, body, headers = {}, allowed = true } = {}) {
  const target = url(path);
  if (auth) target.searchParams.set('auth', auth);
  const response = await fetch(target, { method, headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error' });
  assert.equal(response.ok, allowed, `${method} /${path}: ${response.status}`);
  checks++;
  return response;
}
const userPath = 'users/alice', sharePath = `${userPath}/statsShare`;
const solvePath = `${userPath}/solves/s1`;
const guard = guardRuntime();
// The real database, reached through a fetcher that can fail one class of
// write, to reproduce a refresh whose gate write fails while the database
// still holds and serves the previous marker.
let breakWrites = false;
const fetcher = async (url, init = {}) => {
  if (breakWrites && init.method === 'PUT' && String(url).includes('/statsShare')) throw new Error('database write failed');
  return fetch(url, init);
};
const env = { RTDB_URL: base.origin, RTDB_NS: namespace, STATS_GUARD: guard.namespace, STATS_INGRESS: testIngress };
const claims = jwt => {
  try { return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()); } catch { return null; }
};
// Private mutations are authorized by emulator Firebase rules. Public checks
// use only the exact marker, without a mint function or a database credential.
const route = (path = '', method = 'GET', auth) => statsShare(new Request(`https://tagda.invalid/api/v1/stats${path}`, {
  method, headers: auth ? { authorization: `Bearer ${auth}` } : {},
}), env, { claims, fetcher });
async function api(path, method, auth, status) {
  const r = await route(path, method, auth);
  assert.equal(r.status, status, `${method} API${path}: ${r.status}`);
  checks++;
  return r.json();
}
const solve = { id: 's1', event: '333', createdAt: 100, timeMs: 9000, penalty: '+2', comment: 'PRIVATE', scramble: 'R U' };
const h = 'f'.repeat(64);
const fixture = { digest: h, gates: { [h]: { seq: 1, updatedAt: 1 } } };
let loaded = false;
try {
  const r = await fetch(url('.settings/rules'), { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: rules, redirect: 'error' });
  assert.ok(r.ok, `Rules compilation failed: ${r.status} ${await r.text()}`);
  loaded = true;
  await call(solvePath, { method: 'PUT', auth: owner, body: solve });
  await call(solvePath, { auth: owner });
  for (const auth of [undefined, other, legacyIdentity]) {
    await call(solvePath, { auth, allowed: false });
    await call(solvePath, { method: 'PUT', auth, body: solve, allowed: false });
  }
  assert.deepEqual(await api('/share', 'GET', owner, 200), { enabled: false, stale: false, updatedAt: null });
  await api('', 'GET', `tt1.${'a'.repeat(64)}`, 404);
  for (const auth of [undefined, other, legacyIdentity, anonymousOwner]) {
    await call(sharePath, { method: 'PUT', auth, body: fixture, allowed: false });
  }
  for (const body of [
    { ...fixture, extra: true },
    { digest: h, gates: { [h]: { updatedAt: 1 } } },
    { ...fixture, digest: 'not-a-digest' },
    { digest: h, gates: { ['e'.repeat(64)]: fixture.gates[h] } },
    { digest: h, gates: { [h]: { seq: 1, updatedAt: 1, payload: 'x'.repeat(1000001) } } },
    { digest: h, gates: { [h]: { ...fixture.gates[h], private: 'no' } } },
  ]) await call(sharePath, { method: 'PUT', auth: owner, body, allowed: false });

  await call(sharePath, { method: 'PUT', auth: owner, body: fixture });
  await call(`${sharePath}/gates/${h}`, { auth: reader, allowed: false });
  await call(sharePath, { method: 'DELETE', auth: owner });

  const first = (await api('/share', 'POST', owner, 200)).token;
  const firstHash = await digest(first), exact = `${sharePath}/gates/${firstHash}`;
  assert.match(first, /^tt1\.[a-f0-9]{64}$/);
  const state = await (await call(sharePath, { auth: owner })).json();
  assert.equal(state.digest, firstHash);
  assert.ok(!JSON.stringify(state).includes(first));
  assert.ok(!JSON.stringify(state).includes('PRIVATE'));
  const gate = await (await call(exact, { auth: reader })).json();
  assert.deepEqual(Object.keys(gate).sort(), ['seq', 'updatedAt']);
  assert.ok(Number.isSafeInteger(gate.seq) && Number.isSafeInteger(gate.updatedAt));
  assert.ok(!JSON.stringify(state).includes('9000'));
  for (const auth of [other, wrongProvider, legacyIdentity]) await call(exact, { auth, allowed: false });
  for (const path of ['users', userPath, `${userPath}/solves`, sharePath, `${sharePath}/digest`,
    `${sharePath}/gates`, `${sharePath}/gates/${h}`, `${sharePath}/snapshots/${firstHash}`]) {
    await call(path, { auth: reader, allowed: false });
  }
  await call(exact, { method: 'DELETE', auth: reader, allowed: false });
  await call(sharePath, { method: 'PUT', auth: other, body: fixture, allowed: false });
  await call(sharePath, { method: 'DELETE', auth: other, allowed: false });
  const response = await api('', 'GET', first, 200);
  assert.deepEqual(response.solves, [{ event: '333', createdAt: 100, unit: 'ms', value: 9000, penalty: '+2', result: 11000 }]);
  await call(solvePath, { method: 'DELETE', auth: owner });
  await api('/refresh', 'POST', owner, 200);
  assert.deepEqual((await api('', 'GET', first, 200)).solves, []);
  const second = (await api('/share', 'POST', owner, 200)).token;
  await api('', 'GET', first, 404);
  await call(exact, { auth: reader, allowed: false });
  await api('', 'GET', second, 200);

  // A refresh that fails writes the out-of-date marker instead of a snapshot
  // (the Worker drops the published copy). The rules accept that record and
  // no caller can read the old marker any more.
  const secondHash = await digest(second), secondPath = `${sharePath}/gates/${secondHash}`;
  await call(sharePath, { method: 'PUT', auth: owner, body: { digest: secondHash, stale: true } });
  assert.deepEqual(await api('/share', 'GET', owner, 200), { enabled: true, stale: true, updatedAt: null });
  await call(secondPath, { auth: reader, allowed: false });
  await api('', 'GET', second, 404);
  await call(sharePath, { method: 'PUT', auth: other, body: { digest: secondHash, stale: true }, allowed: false });
  // A good refresh publishes again and clears the marker.
  const republished = (await api('/share', 'POST', owner, 200)).token;
  assert.equal((await api('/share', 'GET', owner, 200)).stale, false);
  await call(`${sharePath}/gates/${await digest(republished)}`, { auth: reader });

  // A refresh whose gate write fails, with the database otherwise healthy:
  // the marker remains readable, but it has never contained any solve data
  // and the private projection has been invalidated independently.
  const livePath = `${sharePath}/gates/${await digest(republished)}`;
  await call(livePath, { auth: reader });
  breakWrites = true;
  const failedRefresh = await route('/refresh', 'POST', owner);
  assert.equal(failedRefresh.status, 502, `a failed refresh answers 502, not ${failedRefresh.status}`);
  checks++;
  await call(livePath, { auth: reader });
  await api('', 'GET', republished, 404);
  assert.deepEqual(await api('/share', 'GET', owner, 200), { enabled: true, stale: true, updatedAt: null });
  breakWrites = false;
  await api('/refresh', 'POST', owner, 200);
  await call(livePath, { auth: reader });
  await api('', 'GET', republished, 200);
  assert.equal((await api('/share', 'GET', owner, 200)).stale, false);

  // A second consenting owner: a key reads only the account it names, on that
  // account's exact active digest, and never another account's share.
  const carol = token('carol'), carolShare = 'users/carol/statsShare';
  await call('users/carol/solves/c1', { method: 'PUT', auth: carol, body: { id: 'c1', event: '333', createdAt: 200, timeMs: 8000, penalty: 'none' } });
  const carolToken = (await api('/share', 'POST', carol, 200)).token;
  const carolHash = await digest(carolToken);
  await call(`${carolShare}/gates/${carolHash}`, { auth: reader });
  await call(`${carolShare}/gates/${await digest(republished)}`, { auth: reader, allowed: false });
  assert.deepEqual((await api('', 'GET', carolToken, 200)).solves,
    [{ event: '333', createdAt: 200, unit: 'ms', value: 8000, penalty: 'none', result: 8000 }]);
  await call(carolShare, { auth: reader, allowed: false });

  // Capture a real ETag, revoke, and verify that the stale conditional write
  // cannot resurrect the revoked record under the real rules/REST engine.
  const held = await call(sharePath, { auth: owner, headers: { 'X-Firebase-ETag': 'true' } });
  const etag = held.headers.get('etag'), old = await held.json();
  assert.ok(etag);
  await api('/share', 'DELETE', owner, 200);
  const stale = await call(sharePath, { method: 'PUT', auth: owner, body: old, headers: { 'If-Match': etag }, allowed: false });
  assert.equal(stale.status, 412);
  await api('', 'GET', second, 404);
  const third = (await api('/share', 'POST', owner, 200)).token;
  const accountGate = `${sharePath}/gates/${await digest(third)}`;
  await call(accountGate, { auth: reader });
  await call(userPath, { method: 'DELETE', auth: owner });
  await call(accountGate, { auth: reader, allowed: false });
  await api('', 'GET', third, 404);
  console.log(`PASS: rules compiled; ${checks} RTDB/API authorization, schema, sync and revocation checks`);
} finally {
  // Namespace is random and local; do not touch any existing namespace.
  if (loaded) await fetch(url(''), { method: 'DELETE', headers: { Authorization: 'Bearer owner' }, redirect: 'error' });
}
