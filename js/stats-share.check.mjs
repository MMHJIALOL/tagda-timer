import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import worker from '../worker.js';
import { statsShare, digest, projectSolve, projectSource, responseSnapshot, MAX_ROWS } from './stats-share-worker.js';
import { LIMITS, SNAPSHOT_TTL_MS } from './stats-share-guard.js';
import { guardRuntime, testIngress } from './stats-share-guard.fixture.mjs';
import { watchStatsSharing, changesSolves } from './stats-share-client.js';

const owner = 'owner000000000000000000';
const other = 'other000000000000000000';
const forged = 'forged00000000000000000';
const reader = null;
const uid = 'owner1';
const user = { uid };

/* The fake database and the Worker's calls into it. One backend can be shared
 * by several Worker module instances, which is how the cross-isolate test
 * gives two isolates one account and one database. */
function backend() {
  let state = null, version = 0, failGate = false, beforeGate = null, beforePut = null, failSource = false, failWrite = false;
  let source = { a: { id: 'a', event: '333', createdAt: 100, timeMs: 9000, penalty: '+2', comment: 'PRIVATE', scramble: 'PRIVATE', sessionId: 'PRIVATE' } };
  const calls = [];
  const response = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });
  const fetcher = async (url, init = {}) => {
    const u = new URL(url), path = u.pathname.slice(1, -5), token = u.searchParams.get('auth'), method = init.method || 'GET';
    calls.push({ path, method, token, query: u.searchParams, init });
    if (token === reader) {
      if (failGate) return response(null, 500);
      // Mirror the intended rules: the published snapshot, of the active digest,
      // and only while the share is not marked out of date.
      const prefix = `users/${uid}/statsShare/gates/`;
      const hash = path.startsWith(prefix) ? path.slice(prefix.length) : '';
      const published = hash && !state?.stale && hash === state?.digest && state.gates?.[hash];
      const result = method === 'GET' && published ? response(published) : response(null, 401);
      if (beforeGate) { const f = beforeGate; beforeGate = null; await f(); }
      return result;
    }
    // Emulate the intended owner-only rules, not Firebase's rule engine.
    if (token !== owner || !path.startsWith(`users/${uid}/`)) return response(null, 401);
    if (path === `users/${uid}/solves` && method === 'GET') return failSource ? response(null, 500) : response(source);
    if (path === `users/${uid}/statsShare/digest` && method === 'GET') return response(state?.digest ?? null);
    if (path !== `users/${uid}/statsShare`) return response(null, 401);
    if (method === 'GET') return response(state, 200, { etag: `"${version}"` });
    if (method === 'DELETE') { state = null; version++; return response(null); }
    if (method === 'PUT') {
      if (beforePut) { const f = beforePut; beforePut = null; await f(); }
      // The whole database refuses writes, as it would when it is down.
      if (failWrite) return response(null, 500);
      if (init.headers['If-Match'] !== `"${version}"`) return response(null, 412);
      state = JSON.parse(init.body);
      if (state.gates?.[state.digest]) state.gates[state.digest].updatedAt = Date.now();
      version++;
      return response(state);
    }
    return response(null, 405);
  };
  return {
    fetcher, calls,
    get state() { return state; }, set failGate(x) { failGate = x; },
    set source(x) { source = x; }, set beforeGate(x) { beforeGate = x; }, set beforePut(x) { beforePut = x; },
    set failSource(x) { failSource = x; }, set failWrite(x) { failWrite = x; },
  };
}
const fixture = ({ share = statsShare, guard = guardRuntime(), binding = true, store = backend() } = {}) => {
  const claims = token => ({ sub: token === other ? 'other1' : uid, firebase: { sign_in_provider: 'google.com' } });
  const env = { RTDB_URL: 'https://example.invalid', RTDB_NS: 'test', STATS_INGRESS: testIngress, ...(binding ? { STATS_GUARD: guard.namespace } : {}) };
  const req = (path, method = 'GET', token, headers = {}) => share(new Request(`https://tagda.invalid/api/v1/stats${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } }), env, { claims, fetcher: store.fetcher });
  return { req, calls: store.calls, guard, env, store,
    get state() { return store.state; }, set source(x) { store.source = x; }, set failGate(x) { store.failGate = x; },
    set beforeGate(x) { store.beforeGate = x; }, set beforePut(x) { store.beforePut = x; }, set failSource(x) { store.failSource = x; }, set failWrite(x) { store.failWrite = x; } };
};
async function enable(f) { const r = await f.req('/share', 'POST', owner); assert.equal(r.status, 200); return (await r.json()).token; }

test('default off; malformed and missing bearer rejected without database access', async () => {
  const f = fixture();
  for (const t of [undefined, 'bad', owner]) assert.equal((await f.req('', 'GET', t)).status, 401);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await (await f.req('/share', 'GET', owner)).json(), { enabled: false, stale: false, updatedAt: null });
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 200);
  assert.equal(f.calls.filter(c => c.path.endsWith('/solves')).length, 0);
});
test('opt-in publishes hash only, read-only credential returns allowlisted results', async () => {
  const f = fixture(), token = await enable(f), hash = await digest(token);
  assert.match(token, /^tt1\.[0-9a-f]{64}$/);
  assert.equal(f.state.digest, hash);
  assert.deepEqual(Object.keys(f.state.gates[hash]).sort(), ['seq', 'updatedAt']);
  assert.ok(!JSON.stringify(f.state).includes('9000'));
  assert.equal(f.guard.store('share:' + uid).get('share').published.digest, hash);
  assert.ok(!JSON.stringify(f.state).includes(token));
  assert.ok(!JSON.stringify(f.state).includes('PRIVATE'));
  const r = await f.req('', 'GET', token);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual((await r.json()).solves, [{ event:'333', createdAt:100, unit:'ms', value:9000, penalty:'+2', result:11000 }]);
  assert.equal(f.calls.at(-1).token, reader);
  assert.equal(f.calls.at(-1).init.redirect, 'manual');
  assert.equal(f.calls.at(-1).path, `users/${uid}/statsShare/gates/${hash}`);
  assert.equal((await f.req('', 'POST', token)).status, 405);
  assert.equal((await f.req('/share', 'POST', token)).status, 401);
});
test('forged Google claims and another account cannot publish for owner', async () => {
  const f = fixture();
  assert.equal((await f.req('/share', 'POST', forged)).status, 401);
  assert.equal((await f.req('/share', 'POST', other)).status, 401);
  assert.equal(f.state, null);
  assert.equal(f.calls.filter(c => c.method === 'PUT').length, 0);
});
test('management is same origin only and refuses credentials in URLs', async () => {
  const f = fixture();
  assert.equal((await f.req('/share', 'POST', owner, {Origin:'https://bad.invalid'})).status, 403);
  assert.equal((await f.req('?token=bad', 'GET', owner)).status, 400);
  assert.equal(f.calls.length, 0);
  const r = await f.req('', 'OPTIONS');
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-headers'), 'Authorization');
  assert.equal((await f.req('/share','OPTIONS')).status,405);
});
test('rotation and revocation invalidate old tokens and status never reveals secret', async () => {
  const f = fixture(), a = await enable(f), b = await enable(f);
  assert.notEqual(a,b);
  assert.equal((await f.req('', 'GET', a)).status,404);
  assert.equal((await f.req('', 'GET', b)).status,200);
  const status = await (await f.req('/share','GET',owner)).json();
  assert.deepEqual(Object.keys(status).sort(), ['enabled','stale','updatedAt']);
  assert.equal((await f.req('/share','DELETE',owner)).status,200);
  assert.equal((await f.req('', 'GET', b)).status,404);
  assert.equal(f.state,null);
});
test('stale refresh loses its conditional write after revoke', async () => {
  const f = fixture(), token = await enable(f);
  f.beforePut = async () => { assert.equal((await f.req('/share','DELETE',owner)).status,200); };
  assert.equal((await f.req('/refresh','POST',owner)).status,409);
  assert.equal(f.state,null);
  assert.equal((await f.req('', 'GET', token)).status,404);
});
test('refresh updates data and keeps token; empty history is valid', async () => {
  const f = fixture(), token = await enable(f);
  f.source = null;
  assert.equal((await f.req('/refresh','POST',owner)).status,200);
  const r = await f.req('', 'GET', token);
  assert.deepEqual((await r.json()).solves, []);
  assert.equal(f.calls.find(c => c.path.endsWith('/solves')).query.get('limitToLast'), String(MAX_ROWS+1));
});
test('a gate response held during rotation cannot serve a stale private projection', async () => {
  const f = fixture(), oldKey = await enable(f);
  let replacement;
  f.beforeGate = async () => { replacement = await enable(f); };
  const inFlight = await f.req('', 'GET', oldKey);
  assert.equal(inFlight.status, 404);
  assert.equal((await f.req('', 'GET', replacement)).status, 200);
});

test('an unavailable Firebase gate never serves a held projection', async () => {
  const f = fixture(), token = await enable(f);
  assert.equal((await f.req('', 'GET', token)).status, 200);
  f.failGate = true;
  const unavailable = await f.req('', 'GET', token);
  assert.equal(unavailable.status, 502);
  assert.deepEqual(await unavailable.json(), { error: 'upstream' });
  f.failGate = false;
  assert.equal((await f.req('', 'GET', token)).status, 200);
});

test('FMC, DNF, invalid data and deterministic capped history', () => {
  const rows = { a: { event:'333fm', createdAt:2, fmcMoves:27, timeMs:1800000, penalty:'none' }, b: { event:'333', createdAt:1, penalty:'DNF' }, c: { event:'PRIVATE', createdAt:0, timeMs:100 } };
  const output = responseSnapshot({updatedAt:5,payload:JSON.stringify(projectSource(rows))});
  assert.deepEqual(output.solves.map(s => [s.unit,s.value,s.result]), [['ms',null,null],['moves',27,27]]);
  assert.equal(projectSolve({event:'333',createdAt:3,timeMs:-1}),null);
  const many = Object.fromEntries(Array.from({length:MAX_ROWS+1},(_,i)=>[String(i),{event:'333',createdAt:i,timeMs:1000}]));
  const p = projectSource(many);
  assert.equal(p.truncated,true); assert.equal(p.rows.length,MAX_ROWS); assert.equal(p.rows[0].createdAt,1);
  assert.equal(responseSnapshot({updatedAt:1,payload:'not json'}),null);
});
test('reader projects untrusted snapshot again; does not echo nested or arbitrary fields', () => {
  const s = responseSnapshot({ updatedAt:5, payload:JSON.stringify({truncated:false, rows:[{event:'333',createdAt:1,timeMs:1000,private:'SECRET',recon:{secret:'SECRET'}}]}) });
  assert.ok(!JSON.stringify(s).includes('SECRET'));
  assert.equal(s.solves[0].result,1000);
});
test('sync notifications detect only owner solve paths', () => {
  assert.equal(changesSolves({kind:'update',updates:{'users/owner1/solves/a':null}},uid),true);
  assert.equal(changesSolves({kind:'update',updates:{'users/owner1/sessions/a':null}},uid),false);
  assert.equal(changesSolves({kind:'remove',path:'users/other1/solves/a'},uid),false);
  assert.equal(changesSolves({kind:'set',path:'users/owner1/solves'},uid),true);
});
test('watcher waits for opt-in, coalesces refresh and stops on revocation or sign-out', async () => {
  let listener, unsub = false, calls = 0;
  const sdk = {auth:{currentUser:user}, db:{}, ref:(_,p)=>p, onValue:(p,fn)=>{ assert.equal(p,`users/${uid}/statsShare/digest`); listener=fn; return ()=>{unsub=true;}; }};
  const w = watchStatsSharing(sdk,user,{delay:5,retry:5,request:async()=>{calls++;}});
  const wait = () => new Promise(resolve=>setTimeout(resolve,30));
  try {
    listener({val:()=>null}); w.changed(); await wait(); assert.equal(calls,0);
    listener({val:()=> 'a'.repeat(64)}); w.changed(); w.changed(); await wait(); assert.equal(calls,1);
    w.changed(); listener({val:()=>null}); await wait(); assert.equal(calls,1);
    listener({val:()=> 'b'.repeat(64)}); sdk.auth.currentUser=null; await wait(); assert.equal(calls,1);
  } finally { w.stop(); }
  assert.equal(unsub,true);
});

test('stale refresh cannot restore a rotated token', async () => {
  const f = fixture(), first = await enable(f);
  let rotated;
  f.beforePut = async () => { rotated = await enable(f); };
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 409);
  assert.equal(f.state.digest, await digest(rotated));
  assert.equal((await f.req('', 'GET', first)).status, 404);
  assert.equal((await f.req('', 'GET', rotated)).status, 200);
});

test('large private record fails closed without publishing any snapshot', async () => {
  const f = fixture();
  f.source = { a: { event: '333', createdAt: 100, timeMs: 9000, comment: 'x'.repeat(8 * 1024 * 1024) } };
  assert.equal((await f.req('/share', 'POST', owner)).status, 413);
  assert.equal(f.state, null);
});

test('forged claim with wrong provider and unsupported management paths are denied', async () => {
  const f = fixture();
  assert.equal((await f.req('/rotate', 'POST', owner)).status, 404);
  const r = await statsShare(new Request('https://tagda.invalid/api/v1/stats/share', {
    method: 'POST', headers: { authorization: `Bearer ${owner}` },
  }), f.env, { claims: () => ({ sub: uid, firebase: { sign_in_provider: 'anonymous' } }),
    fetcher: async () => assert.fail('unexpected database call') });
  assert.equal(r.status, 401);
});


test('actual Worker dispatch protects API routes and preserves static asset fallback', async () => {
  const env = { STATS_INGRESS: testIngress, ASSETS: { fetch: async () => new Response('asset') } };
  const req = (path, method = 'GET', headers = {}) =>
    worker.fetch(new Request('https://tagda.invalid' + path, { method, headers }), env);
  const missing = await req('/api/v1/stats');
  assert.equal(missing.status, 401);
  assert.match(missing.headers.get('cache-control'), /no-store/);
  const preflight = await req('/api/v1/stats', 'OPTIONS', { origin: 'https://dashboard.invalid' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.equal((await req('/api/v1/stats/share')).status, 401);
  assert.equal((await req('/api/v1/stats/unknown')).status, 404);
  assert.equal(await (await req('/')).text(), 'asset');
  // The entrypoint routes a well-formed key through the STATS_GUARD binding,
  // and refuses the read when the binding is absent instead of serving it.
  const unbound = await req('/api/v1/stats', 'GET', { authorization: `Bearer tt1.${'a'.repeat(64)}` });
  assert.equal(unbound.status, 503);
});

test('actual service worker never intercepts or caches statistics requests', async () => {
  const listeners = new Map();
  const context = {
    URL,
    self: {
      location: { origin: 'https://tagda.invalid' },
      addEventListener(type, handler) { listeners.set(type, handler); },
    },
  };
  const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const cacheable = runInNewContext(source + '\n;isCacheable', context);
  for (const path of ['/api/v1/stats', '/api/v1/stats/share', '/api/v1/stats/refresh']) {
    const request = new Request('https://tagda.invalid' + path);
    assert.equal(cacheable(new URL(request.url), request), false);
    listeners.get('fetch')({ request, respondWith: () => assert.fail('API request intercepted') });
  }
  assert.equal(cacheable(new URL('https://tagda.invalid/js/stats.js'), { method: 'GET' }), true);
});

/* Two consenting owners: a token must reach its own active gate and nothing else. */
function multi() {
  const response = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });
  const states = new Map(), versions = new Map();
  const sources = new Map([
    ['alice0000000000000001', { a: { id: 'a', event: '333', createdAt: 10, timeMs: 8000, comment: 'ALICE-PRIVATE' } }],
    ['bob000000000000000001', { b: { id: 'b', event: '333', createdAt: 20, timeMs: 9000, comment: 'BOB-PRIVATE' } }],
  ]);
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const u = new URL(url), path = u.pathname.slice(1, -5), auth = u.searchParams.get('auth'), method = init.method || 'GET';
    calls.push({ path, method, auth });
    if (auth === reader) {
      const m = /^users\/([A-Za-z0-9]+)\/statsShare\/gates\/([a-f0-9]{64})$/.exec(path);
      if (!m) return response(null, 401);
      const state = states.get(m[1]);
      if (!state || state.stale || state.digest !== m[2] || !state.gates?.[m[2]]) return response(null, 401);
      return response(state.gates[m[2]]);
    }
    // Owner-only, exactly as the rules are: the token's own uid, its own subtree.
    if (!auth || !sources.has(auth) || !path.startsWith(`users/${auth}/`)) return response(null, 401);
    if (path === `users/${auth}/solves`) return response(sources.get(auth));
    if (path === `users/${auth}/statsShare/digest` && method === 'GET') return response(states.get(auth)?.digest ?? null);
    if (path !== `users/${auth}/statsShare`) return response(null, 401);
    if (method === 'GET') return response(states.get(auth) ?? null, 200, { etag: `"${versions.get(auth) ?? 0}"` });
    if (method === 'PUT') {
      if (init.headers['If-Match'] !== `"${versions.get(auth) ?? 0}"`) return response(null, 412);
      const next = JSON.parse(init.body);
      if (next.gates?.[next.digest]) next.gates[next.digest].updatedAt = Date.now();
      states.set(auth, next); versions.set(auth, (versions.get(auth) ?? 0) + 1);
      return response(next);
    }
    return response(null, 405);
  };
  const claims = token => (sources.has(token) ? { sub: token, firebase: { sign_in_provider: 'google.com' } } : null);
  const env = { RTDB_URL: 'https://example.invalid', STATS_GUARD: guardRuntime().namespace, STATS_INGRESS: testIngress };
  const req = (path, method = 'GET', token) => statsShare(new Request(`https://tagda.invalid/api/v1/stats${path}`, {
    method, headers: token ? { Authorization: `Bearer ${token}` } : {} }), env, { claims, fetcher });
  return { req, calls };
}
const until = async (check, ms = 500) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await new Promise(r => setTimeout(r, 5)); }
  return check();
};

test('a share token reads only the consenting owner\'s published results', async () => {
  const f = multi();
  const alice = (await (await f.req('/share', 'POST', 'alice0000000000000001')).json()).token;
  const bob = (await (await f.req('/share', 'POST', 'bob000000000000000001')).json()).token;
  assert.match(alice, /^tt1\.[a-f0-9]{64}$/);
  assert.match(bob, /^tt1\.[a-f0-9]{64}$/);
  const a = await (await f.req('', 'GET', alice)).json();
  assert.deepEqual(a.solves, [{ event: '333', createdAt: 10, unit: 'ms', value: 8000, penalty: 'none', result: 8000 }]);
  const b = await (await f.req('', 'GET', bob)).json();
  assert.deepEqual(b.solves.map(s => s.createdAt), [20]);
  assert.ok(!JSON.stringify(a).includes('BOB-PRIVATE') && !JSON.stringify(a).includes('ALICE-PRIVATE'));
  assert.ok(!JSON.stringify(b).includes('ALICE-PRIVATE') && !JSON.stringify(b).includes('BOB-PRIVATE'));
  // Each read used no Firebase identity and checked only its own active gate.
  const reads = f.calls.filter(c => c.auth === reader);
  assert.deepEqual(reads.map(c => c.path), [
    `users/alice0000000000000001/statsShare/gates/${await digest(alice)}`,
    `users/bob000000000000000001/statsShare/gates/${await digest(bob)}`,
  ]);
  // A key that names one account cannot reach another account's share, even
  // when the other account's digest is pasted into it.
  const borrowed = alice.slice(0,-1) + (alice.endsWith('a') ? 'b' : 'a');
  const before = f.calls.length;
  assert.equal((await f.req('', 'GET', borrowed)).status, 404);
  assert.equal(f.calls.length, before, 'a nonmatching key does not reach the database');
});

test('rotation and revocation remove old snapshots and promptly refuse their keys', async () => {
  const f = fixture();
  const first = await enable(f), firstHash = await digest(first);
  assert.deepEqual(Object.keys(f.state.gates), [firstHash]);
  const second = await enable(f), secondHash = await digest(second);
  assert.notEqual(first, second);
  assert.deepEqual(Object.keys(f.state.gates), [secondHash]);
  const before = f.calls.length;
  assert.equal((await f.req('', 'GET', first)).status, 404);
  assert.equal(f.calls.length, before, 'a rotated key does not reach the database');
  assert.equal((await f.req('', 'GET', second)).status, 200);
  assert.equal((await f.req('/share', 'DELETE', owner)).status, 200);
  assert.equal(f.state, null);
  assert.equal(f.guard.store('share:' + uid).get('share').published, undefined);
  assert.equal(f.guard.store('read:' + secondHash).get('route'), undefined);
  assert.equal((await f.req('', 'GET', second)).status, 404);
});

test('deleting a solve removes it from the shared feed on the next refresh', async () => {
  const f = fixture();
  f.source = {
    a: { id: 'a', event: '333', createdAt: 100, timeMs: 9000, penalty: '+2' },
    b: { id: 'b', event: '333', createdAt: 200, timeMs: 12000, penalty: 'none' },
  };
  const token = await enable(f);
  assert.deepEqual((await (await f.req('', 'GET', token)).json()).solves.map(s => s.createdAt), [100, 200]);
  f.source = { b: { id: 'b', event: '333', createdAt: 200, timeMs: 12000, penalty: 'none' } };
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 200);
  const feed = await (await f.req('', 'GET', token)).json();
  assert.deepEqual(feed.solves.map(s => s.createdAt), [200]);
  assert.ok(!JSON.stringify(f.state).includes('9000'), 'the deleted solve is not left in the shared record');
});

test('a failed refresh stops serving the old copy and reports the share out of date', async () => {
  const f = fixture();
  const token = await enable(f);
  assert.equal((await f.req('', 'GET', token)).status, 200);
  f.source = {};          // the owner deleted the solve
  f.failSource = true;    // and this refresh cannot read the source
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 502);
  assert.equal((await f.req('', 'GET', token)).status, 404, 'the stale copy is no longer served');
  assert.deepEqual(await (await f.req('/share', 'GET', owner)).json(), { enabled: true, stale: true, updatedAt: null });
  assert.equal(f.state.stale, true);
  assert.equal(f.state.gates, undefined);
  assert.ok(!JSON.stringify(f.state).includes('9000'));
  // The owner keeps the same token; the next good refresh publishes again.
  f.failSource = false;
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 200);
  const status = await (await f.req('/share', 'GET', owner)).json();
  assert.equal(status.enabled, true);
  assert.equal(status.stale, false);
  assert.equal(typeof status.updatedAt, 'number');
  assert.deepEqual((await (await f.req('', 'GET', token)).json()).solves, []);
});

/* The property the database alone cannot provide: when the write that would
 * carry the out-of-date marker fails too, the old copy must still stop being
 * served. The fixture keeps the published snapshot in place, exactly as a
 * failed write would, so only the Durable Object can be what refuses it. */
test('a refresh that fails because the database write fails still stops the public read', async () => {
  const f = fixture();
  const token = await enable(f);
  assert.equal((await f.req('', 'GET', token)).status, 200);
  const stillPublished = JSON.stringify(f.state);
  f.source = { b: { id: 'b', event: '333', createdAt: 200, timeMs: 12000, penalty: 'none' } };
  f.failWrite = true;
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 502);
  assert.equal(JSON.stringify(f.state), stillPublished, 'the database still holds the old copy');
  assert.equal((await f.req('', 'GET', token)).status, 404, 'and it is not served');
  assert.deepEqual(await (await f.req('/share', 'GET', owner)).json(), { enabled: true, stale: true, updatedAt: null });
  // Nothing about the database changed, so a later successful refresh is what
  // brings the same token back.
  f.failWrite = false;
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 200);
  assert.deepEqual((await (await f.req('', 'GET', token)).json()).solves.map(s => s.createdAt), [200]);
  assert.equal((await (await f.req('/share', 'GET', owner)).json()).stale, false);
});

test('an unavailable guard fails closed instead of serving uncounted or maybe-stale data', async () => {
  const f = fixture({ binding: false });
  const token = `tt1.${'a'.repeat(64)}`;
  const read = await f.req('', 'GET', token);
  assert.equal(read.status, 503);
  assert.equal(read.headers.get('access-control-allow-origin'), '*');
  assert.equal(f.calls.length, 0, 'no database call before the guard answers');
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 503);
  // With no share at all there is nothing to be stale, so the status answer
  // does not need the object; with a live share it does.
  assert.deepEqual(await (await f.req('/share', 'GET', owner)).json(), { enabled: false, stale: false, updatedAt: null });
  const broken = fixture();
  const live = await enable(broken);
  broken.guard.break();
  const refused = await broken.req('', 'GET', live);
  assert.equal(refused.status, 503);
  assert.equal(refused.headers.get('retry-after'), null);
  assert.equal((await broken.req('/share', 'GET', owner)).status, 503);
});

test('a server-rejected session stops refresh and renewal even if the SDK still holds the user', async () => {
  let listener, calls = 0;
  const notices = [];
  const sdk = { auth: { currentUser: user }, db: {}, ref: (_, p) => p, onValue: (p, fn) => { listener = fn; return () => {}; } };
  const w = watchStatsSharing(sdk, user, { delay: 1, retry: 1, heartbeat: 5, notify: stale => notices.push(stale),
    request: async () => { calls++; throw Object.assign(new Error('unauthorized'), { status: 401 }); } });
  try {
    listener({ val: () => 'a'.repeat(64) });
    assert.equal(await until(() => notices.at(-1) === true), true);
    assert.equal(sdk.auth.currentUser, user);
    listener({ val: () => 'b'.repeat(64) });
    w.changed();
    assert.equal(await until(() => calls > 1, 30), false);
  } finally { w.stop(); }
});

test('the watcher reports a failed refresh as out of date and clears it after a good one', async () => {
  let listener, calls = 0, fail = true;
  const notices = [];
  const sdk = { auth: { currentUser: user }, db: {}, ref: (_, p) => p, onValue: (p, fn) => { listener = fn; return () => {}; } };
  const w = watchStatsSharing(sdk, user, { delay: 5, retry: 5, notify: stale => notices.push(stale),
    request: async () => { calls++; if (fail) throw new Error('refresh-failed'); } });
  try {
    listener({ val: () => 'a'.repeat(64) });
    assert.equal(await until(() => notices.at(-1) === true), true, 'a failed refresh is reported');
    assert.equal(calls > 0, true);
    fail = false;
    w.changed();
    assert.equal(await until(() => notices.at(-1) === false), true, 'a good refresh clears it');
  } finally { w.stop(); }
});

/* The rate limit is the property under test, so these use the real thresholds
 * from the Worker rather than a small injected one. */
test('the global limit holds across two Worker instances that share no memory', async () => {
  const isolateA = await import('../js/stats-share-worker.js?isolate=a');
  const isolateB = await import('../js/stats-share-worker.js?isolate=b');
  assert.notEqual(isolateA.statsShare, isolateB.statsShare, 'two module instances, two isolate states');
  assert.equal(isolateA.limiter, undefined, 'no per-isolate counter is left to bypass');
  assert.equal(isolateB.limiter, undefined);
  const store = backend(), guard = guardRuntime();
  const first = fixture({ share: isolateA.statsShare, guard, store });
  const second = fixture({ share: isolateB.statsShare, guard, store });
  const token = await enable(first);
  for (let i = 0; i < LIMITS.READ / 2; i++) {
    assert.equal((await first.req('', 'GET', token)).status, 200, `read ${i + 1} in the first instance`);
  }
  // A different module instance, a different isolate: the same counted window.
  for (let i = 0; i < LIMITS.READ / 2; i++) {
    assert.equal((await second.req('', 'GET', token)).status, 200, `read ${i + 1} in the second instance`);
  }
  const before = store.calls.length;
  const limited = await second.req('', 'GET', token);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('access-control-allow-origin'), '*');
  const retryAfter = Number(limited.headers.get('retry-after'));
  assert.ok(retryAfter > 0 && retryAfter <= 60, `retry-after is a whole window: ${retryAfter}`);
  assert.equal(store.calls.length, before, 'the limited read never reached Firebase');
  assert.equal((await first.req('', 'GET', token)).status, 429, 'the first instance is limited by the same count');
});

test('the counted window is durable, so an evicted object still holds it', async () => {
  const f = fixture();
  const token = await enable(f);
  for (let i = 0; i < LIMITS.READ; i++) assert.equal((await f.req('', 'GET', token)).status, 200);
  // Every object instance is gone; only its storage remains, as after eviction.
  f.guard.restart();
  const limited = await f.req('', 'GET', token);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('a second key, and refreshes for a second account, have their own windows', async () => {
  const f = fixture();
  const first = await enable(f);
  for (let i = 0; i < LIMITS.READ; i++) assert.equal((await f.req('', 'GET', first)).status, 200);
  assert.equal((await f.req('', 'GET', first)).status, 429);
  // Rotation gives a new digest and therefore a new read window.
  const second = await enable(f);
  assert.equal((await f.req('', 'GET', second)).status, 200);
  // Refreshes are counted per account: 30 a minute, and the two enables used two.
  let spent = 2;
  while (spent < LIMITS.REFRESH) {
    assert.equal((await f.req('/refresh', 'POST', owner)).status, 200, `refresh ${spent + 1}`);
    spent++;
  }
  const refreshLimited = await f.req('/refresh', 'POST', owner);
  assert.equal(refreshLimited.status, 429);
  const before = f.calls.length;
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 429);
  assert.deepEqual(f.calls.slice(before).map(r => r.path), [`users/${uid}/statsShare/digest`],
    'a limited refresh authenticates without reading any large/private data');
  // Another account is unaffected.
  const g = fixture();
  assert.equal((await g.req('/refresh', 'POST', owner)).status, 200);
});

test('the guard object itself: one window, and only the newest completed publication is visible', async () => {
  const g = guardRuntime();
  const call = (name, body) => g.namespace.get(g.namespace.idFromName(name))
    .fetch('https://guard.invalid/', { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
  for (let i = 0; i < 3; i++) assert.deepEqual(await call('read:h1', { op: 'limit', limit: 3 }), { allowed: true, retryAfter: 0 });
  const refused = await call('read:h1', { op: 'limit', limit: 3 });
  assert.equal(refused.allowed, false);
  assert.equal(refused.retryAfter, 60);
  assert.equal((await call('read:h2', { op: 'limit', limit: 3 })).allowed, true, 'another key has its own window');

  const hash = 'f'.repeat(64);
  const one = (await call('share:u', { op: 'begin', digest: hash, newKey: true })).seq;
  assert.equal((await call('share:u', { op: 'ok', seq: one, digest: hash, payload: '{}' })).publication.seq, one);
  assert.equal((await call('share:u', { op: 'state' })).publication.seq, one);
  const two = (await call('share:u', { op: 'begin', digest: hash, newKey: true })).seq;
  assert.deepEqual([one, two], [1, 2]);
  // Starting another refresh pauses reads, even if it never finishes.
  assert.equal((await call('share:u', { op: 'state' })).publication, null);
  assert.equal((await call('share:u', { op: 'ok', seq: one, digest: hash, payload: '{}' })).publication, null);
  g.restart();
  assert.equal((await call('share:u', { op: 'state' })).publication, null);
  assert.equal((await call('share:u', { op: 'ok', seq: two, digest: hash, payload: '{}' })).publication.seq, two);
  g.restart();
  assert.equal((await call('share:u', { op: 'state' })).publication.seq, two);
  await call('share:u', { op: 'revoke', digest: 'e'.repeat(64) });
  assert.equal((await call('share:u', { op: 'state' })).publication.seq, two);
  await call('share:u', { op: 'revoke', digest: hash });
  assert.equal((await call('share:u', { op: 'state' })).publication, null);
  assert.equal((await call('share:u', { op: 'ok', seq: two, digest: hash, payload: '{}' })).publication, null);
});

test('unrefreshed publication expires on the server and the same token can recover', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const f = fixture();
  const token = await enable(f);
  t.mock.timers.tick(SNAPSHOT_TTL_MS - 1);
  assert.equal((await f.req('', 'GET', token)).status, 200);
  t.mock.timers.tick(1);
  const reads = f.calls.length;
  assert.equal((await f.req('', 'GET', token)).status, 404);
  assert.equal(f.calls.length, reads, 'expired lease stops before Firebase');
  const hash = await digest(token);
  await f.guard.alarm('share:' + uid);
  await f.guard.alarm('read:' + hash);
  assert.equal(f.guard.store('share:' + uid).get('share').published, undefined);
  assert.equal(f.guard.store('read:' + hash).get('route'), undefined);
  assert.deepEqual(await (await f.req('/share', 'GET', owner)).json(), { enabled: true, stale: true, updatedAt: null });
  f.source = {};
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 200);
  assert.deepEqual((await (await f.req('', 'GET', token)).json()).solves, []);
});

test('failed publication acknowledgement leaves reads closed after the guard recovers', async () => {
  const f = fixture();
  const token = await enable(f);
  f.source = {};
  f.guard.refuseWhen(({ op }) => op === 'ok');
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 503);
  f.guard.refuseWhen(null);
  f.guard.restart();
  assert.equal((await f.req('', 'GET', token)).status, 404);
  assert.equal((await f.req('/refresh', 'POST', owner)).status, 200);
  assert.deepEqual((await (await f.req('', 'GET', token)).json()).solves, []);
});

test('the ingress limit stops requests before guard and Firebase work', async () => {
  const f = fixture();
  const token = await enable(f);
  const before = { guard: f.guard.requests, db: f.calls.length };
  f.env.STATS_INGRESS = { limit: async ({ key }) => {
    assert.equal(key, 'read:192.0.2.1');
    return { success: false };
  } };
  const r = await f.req('', 'GET', token, { 'cf-connecting-ip': '192.0.2.1' });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '60');
  assert.equal(f.guard.requests, before.guard);
  assert.equal(f.calls.length, before.db);
  delete f.env.STATS_INGRESS;
  assert.equal((await f.req('', 'GET', token)).status, 503);
});

test('a denied account operation does not use an owner quota', async () => {
  const f = fixture();
  assert.equal((await f.req('/refresh', 'POST', forged)).status, 401);
  assert.equal(f.guard.store('refresh:' + uid), undefined);
  assert.equal(f.calls.filter(r => r.path.endsWith('/solves')).length, 0);
});

test('renewal runs only after opt-in and stops on revocation', async () => {
  let listener, calls = 0;
  const sdk = { auth: { currentUser: user }, db: {}, ref: (_, p) => p, onValue: (p, fn) => { listener = fn; return () => {}; } };
  const w = watchStatsSharing(sdk, user, { delay: 1, heartbeat: 10, notify() {}, request: async () => { calls++; } });
  try {
    listener({ val: () => null });
    assert.equal(await until(() => calls > 0, 25), false);
    listener({ val: () => 'a'.repeat(64) });
    assert.equal(await until(() => calls >= 2), true);
    listener({ val: () => null });
    const before = calls;
    assert.equal(await until(() => calls > before, 25), false);
  } finally { w.stop(); }
});

test('the window is a minute wide and retry-after counts down to it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const g = guardRuntime();
  const call = body => g.namespace.get(g.namespace.idFromName('read:h'))
    .fetch('https://guard.invalid/', { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
  assert.equal((await call({ op: 'limit', limit: 1 })).allowed, true);
  assert.equal((await call({ op: 'limit', limit: 1 })).retryAfter, 60);
  t.mock.timers.tick(30_000);
  assert.equal((await call({ op: 'limit', limit: 1 })).retryAfter, 30);
  t.mock.timers.tick(30_000);
  assert.equal((await call({ op: 'limit', limit: 1 })).allowed, true, 'a new minute starts a new window');
});
