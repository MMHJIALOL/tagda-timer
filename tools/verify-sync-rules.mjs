/* Run with a local Firebase Realtime Database emulator on port 9000, or set RTDB. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = new URL(process.env.RTDB || 'http://127.0.0.1:9000');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Emulator only');
const namespace = `sync-payloads-${Date.now()}`;
const url = path => new URL(`/${path}.json?ns=${namespace}`, base);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = uid => `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
  sub: uid, user_id: uid, aud: 'tagda-timer', iss: 'https://securetoken.google.com/tagda-timer',
  iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  firebase: { sign_in_provider: 'google.com', identities: {} },
})}.`;

const rules = await readFile(new URL('../firebase.rules.json', import.meta.url), 'utf8');
const loaded = await fetch(url('.settings/rules'), {
  method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: rules,
});
assert.ok(loaded.ok, await loaded.text());

async function write(path, value, { uid = 'alice', method = 'PUT', allowed = true } = {}) {
  const target = url(path);
  target.searchParams.set('auth', token(uid));
  const response = await fetch(target, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  assert.equal(response.ok, allowed, `${method} /${path}: ${response.status} ${await response.text()}`);
}

const session = { id: 's1', name: 'Session 1', event: '333', createdAt: 1 };
const goal = { value: 15000, stat: 'ao5' };
const solve = { id: 't1', createdAt: 1, timeMs: 12340 };
const leg = { event: '333', scramble: 'R U' };

await write('users/alice/sessions/s1', { ...session, goal });
await write('users/alice/sessions/s1', { ...session, goal: { ...goal, moves: false } });
await write('users/alice/sessions/s1', { ...session, goal: { ...goal, moves: true } });
await write('users/alice/sessions/s1', { ...session, goal: { ...goal, moves: 'false' } }, { allowed: false });
await write('users/alice/sessions/s1', { ...session, goal: { ...goal, extra: true } }, { allowed: false });
await write('users/alice/sessions/s1', { ...session, event: 'relay', relay: ['333', '222'] });
await write('users/alice/solves/t1', { ...solve, event: 'relay', relay: [leg] });
await write('users/alice/solves/t1', { ...solve, event: 'relay', relay: [{ ...leg, splitMs: 0 }] });
await write('users/alice/solves/t1', { ...solve, event: 'relay', relay: [{ ...leg, splitMs: -1 }] }, { allowed: false });
await write('users/alice/solves/t1', { ...solve, event: '333fm', penalty: 'DNF', fmcSolution: 'R U', fmcNotes: 'draft' });
await write('users/alice/solves/t1', { ...solve, event: '333fm', fmcMoves: -1 }, { allowed: false });
await write('users/alice/solves/t1', { ...solve, event: '333fm', fmcNotes: 1 }, { allowed: false });
await write('users/alice/solves/t1', solve, { uid: 'other', allowed: false });
await write('users/alice', {
  'sessions/s1': { ...session, goal: { ...goal, moves: false } },
  'solves/t1': { ...solve, event: '333fm', fmcMoves: 23, fmcSolution: "U' R'", fmcNotes: 'scratch'.repeat(4000) },
  'solves/t2': { ...solve, id: 't2', event: 'relay', relay: [leg] },
}, { method: 'PATCH' });

console.log('PASS: 14 sync rules checks for session goals, Fewest Moves, relay, and mixed uploads');

const shared = 'users/alice/settingsV2/shared';
const profile = { version: 2, initialized: true, revision: 1, fields: {
  avatar: { rev: 0, op: 'legacy', json: '""' },
  bgSat: { rev: 1, op: 'a', json: '0' },
} };
await write(shared, profile);
await write(shared, profile, { allowed: false });
await write(shared, { ...profile, revision: 2 }, { uid: 'other', allowed: false });
await write(shared, { ...profile, revision: 2, fields: { ...profile.fields,
  bgSat: { rev: 2, op: 'b', json: '1' } } });
await write('users/alice/settingsV2/desktop', profile);
await write('users/alice/settingsV2/mobile', profile);
await write('users/alice/settingsV2/unexpected', profile, { allowed: false });
await write('users/alice/settings', { theme: 'ice' }); // old client still works independently
async function read(path, uid, allowed) {
  const target = url(path);
  if (uid) target.searchParams.set('auth', token(uid));
  const response = await fetch(target);
  assert.equal(response.ok, allowed, 'GET ' + path);
  return response.json();
}
assert.equal((await read(shared, 'alice', true)).revision, 2);
for (const uid of [null, 'other']) {
  for (const path of [shared, shared + '/fields/bgSat/json', 'users/alice/settingsV2/desktop', 'users/alice/settingsV2/mobile'])
    await read(path, uid, false);
}
await read(shared + '/fields/avatar/json', 'other', true);
await read(shared + '/fields/avatar/json', null, false);
console.log('PASS: 19 settings checks for revisions, mixed clients, profile isolation and avatar access');
