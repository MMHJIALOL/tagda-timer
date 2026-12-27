// Run against a LOCAL Realtime Database emulator, never the live database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = new URL(process.env.RTDB || 'http://127.0.0.1:9000');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Local emulator required');
const ns = `wrapped-rules-${Date.now()}`;
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (uid, provider = 'google.com') => {
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, user_id: uid,
    aud: 'tagda-timer', iss: 'https://securetoken.google.com/tagda-timer', iat: now,
    exp: now + 3600, firebase: { sign_in_provider: provider, identities: {} } })}.`;
};
const call = (method, path, value, uid, provider) => fetch(
  `${base.origin}/${path}.json?ns=${ns}${uid && uid !== 'owner' ? `&auth=${token(uid, provider)}` : ''}`, {
    method, headers: uid === 'owner' ? { Authorization: 'Bearer owner' } : {},
    body: value === undefined ? undefined : JSON.stringify(value),
  });
const rules = await fetch(`${base.origin}/.settings/rules.json?ns=${ns}`, {
  method: 'PUT', headers: { Authorization: 'Bearer owner' },
  body: await readFile(new URL('../firebase.rules.json', import.meta.url), 'utf8'),
});
assert.equal(rules.ok, true, await rules.text());
assert.equal((await call('PUT', 'admins/boss', true, 'owner')).ok, true);
const path = 'wrappedViews/2026';
assert.equal((await call('PUT', `${path}/alice`, true, 'alice')).ok, true);
assert.equal((await call('PUT', `${path}/alice`, true, 'alice')).ok, true);
assert.equal((await call('PUT', `${path}/bob`, true, 'bob')).ok, true);
for (const [method, dest, value, uid, provider] of [
  ['PUT', `${path}/eve`, true, 'alice'],
  ['PUT', `${path}/alice`, false, 'alice'],
  ['PUT', `${path}/alice`, 100, 'alice'],
  ['PUT', `${path}/alice`, { count: 100 }, 'alice'],
  ['DELETE', `${path}/alice`, undefined, 'alice'],
  ['PUT', `${path}/anon`, true, 'anon', 'anonymous'],
  ['PUT', `${path}/guest`, true, undefined],
  ['PUT', 'wrappedViews/2027/alice', true, 'alice'],
  ['PUT', path, { alice: true, eve: true }, 'alice'],
  ['GET', path, undefined, 'alice'],
  ['GET', `${path}/alice`, undefined, 'alice'],
  ['GET', path, undefined, undefined],
]) assert.equal((await call(method, dest, value, uid, provider)).ok, false, `${method} ${dest} ${uid}`);
const result = await call('GET', path, undefined, 'boss');
assert.equal(result.ok, true);
assert.deepEqual(await result.json(), { alice: true, bob: true });
console.log('PASS: unique records, retry, owner isolation, admin-only reads, no deletion or count forgery');

