/* ===========================================================
   Tagda Timer — the Worker

   Only these paths ever run this file (run_worker_first in
   wrangler.jsonc); everything else is a static asset, which is not metered.
   It also runs once a minute on its own (the cron in wrangler.jsonc), to
   apply the admin console's scheduled changes when they are due.

   /__/auth/*  Same-origin Firebase sign-in: proxied to the firebaseapp.com
               handler, which is what the rewrite in vercel.json does on
               Vercel. Why it has to be same-origin is explained above
               SAME_ORIGIN_AUTH_HOSTS in raceapp.js.

   /replay/*   Shared Scramble of the Day replays, kept in R2 for 7 days
               after their day (DAILY.md §8). /replay/usage is the admin
               console's look at today's share of the bucket (ADMIN.md §8).

   /turn       Short-lived TURN relay credentials for a 1v1's cam and mic
               (RACE.md §9), only to a player in that 1v1. Off until the
               TURN_KEY_ID and TURN_KEY_TOKEN secrets are set.

   /rate       A random 1v1's rating (RATING-PLAN.md): works out a finished
               round's Elo as the rater account and writes it, asked by
               either player. Off until FIREBASE_SERVICE_ACCOUNT is set.

   The money rule for /replay/. R2 bills past its free tier instead of
   failing, so this file is what keeps every meter under it:
   - Reads (Class B) only ever come through here, one R2 get per request at
     most, and Workers Free stops at 100k requests a day. The bucket has no
     public route of its own.
   - Writes (Class A) need a write-once claim in the Realtime Database first,
     one per Google account, event and day. After it: one list and one put.
   - Storage: CLIP_MAX a clip and DAY_BUDGET a day, all events together; the
     bucket's lifecycle rule deletes clips about 8 days after upload.
   Every cheap check runs first, then the database, and R2 is touched last.

   The admin console's settings (config/replays, ADMIN.md) can switch this
   off or tighten it, never loosen it: every limit is min(setting, the
   constant above), so a typo on the admin page cannot cost money.

   No crypto for people's tokens. The ID token goes to the database REST
   API as ?auth=, and a read the rules allow is the proof that it is genuine;
   only then is its payload decoded (unverified, it is the same string) for
   the uid and the sign-in provider. Never as an Authorization header: the
   REST API takes a Bearer header as an admin OAuth credential, which skips
   every rule. The one signature made here is the scheduler's own sign-in
   (customToken), for the scheduler and the 1v1 rater, and those accounts
   are held to the rules like anybody.
   =========================================================== */

import { sectionOf, spec, valid } from './js/config-table.js';
import { SCHEDULER_UID, RATER_UID } from './js/config-rules.js';
import { START, PAIR_CAP, judgeRound, roundUpdate, ratedView, pairKey, dayKey } from './js/elo.js';
import { statsShare } from './js/stats-share-worker.js';
// The statistics API's global state (rate-limit counters, out-of-date flags)
// lives in this Durable Object; wrangler.jsonc binds it as STATS_GUARD.
export { StatsGuard } from './js/stats-share-guard.js';

const DAY_MS = 86_400_000;
const IST_MS = 19_800_000;            // the day starts at 00:00 IST (js/dayid.js)
const MB = 1024 * 1024;
/* The ceilings. Settings only ever go below them. */
const KEEP_DAYS = 7;                  // after the day itself; the bucket deletes at 8 days
const PER_DAY = 1000;                 // one page of R2's list, all events together
const TYPES = ['video/webm', 'video/mp4'];
const META_KEYS = ['v', 'mime', 'insp', 'start', 'stop', 'timeMs', 'w', 'h', 'fps', 'lat', 'adj', 'sound', 'at'];
const PATH = /^\/replay\/(\d{13})\/([a-z0-9]{2,12})(?:\/([A-Za-z0-9]{1,128}))?$/;
const UID = /^[A-Za-z0-9]{1,128}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname, search } = url;
    if (pathname === '/api/v1/stats' || pathname.startsWith('/api/v1/stats/')) {
      return statsShare(request, env, { claims });
    }
    if (pathname.startsWith('/__/auth/')) {
      return fetch(new Request(`https://tagda-timer.firebaseapp.com${pathname}${search}`, request));
    }
    if (pathname === '/turn') {
      try { return await turn(request, env); }
      catch (err) {
        console.log(JSON.stringify({ turn: 'error', message: String(err?.message || err) }));
        return fail(502, 'upstream');
      }
    }
    if (pathname === '/rate') {
      try { return await rate(request, env); }
      catch (err) {
        console.log(JSON.stringify({ rate: 'error', message: String(err?.message || err) }));
        return fail(err instanceof Refused ? 503 : 502, err instanceof Refused ? 'rules' : 'upstream');
      }
    }
    if (pathname === '/replay' || pathname.startsWith('/replay/')) {
      try { return pathname === '/replay/usage' ? await usage(request, env) : await replay(request, env, pathname); }
      catch (err) {
        console.log(JSON.stringify({ replay: 'error', message: String(err?.message || err) }));
        return fail(502, 'upstream');
      }
    }
    return env.ASSETS.fetch(request);
  },

  /** Every minute (wrangler.jsonc "triggers"): apply the scheduled changes that are due. */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(applyScheduled(env).catch((err) => {
      console.log(JSON.stringify({ schedule: 'error', message: String(err?.message || err) }));
    }));
  },
};

/* ---------------- helpers ---------------- */

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});
const fail = (status, error) => json(status, { error });
const log = (op, key, extra = {}) => console.log(JSON.stringify({ r2: op, key, ...extra }));
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

const todayKey = (now) => Math.floor((now + IST_MS) / DAY_MS) * DAY_MS - IST_MS;
const isDayKey = (k) => (k + IST_MS) % DAY_MS === 0;

function bearer(request) {
  const m = /^Bearer ([\w.-]{20,4096})$/.exec(request.headers.get('authorization') || '');
  return m ? m[1] : null;
}

/* The payload, unverified. Trusted only after the database has accepted the same token. */
function claims(token) {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch { return null; }
}

function rtdb(env, path, token, init = {}, extra = {}) {
  const q = new URLSearchParams({ auth: token, ...extra });
  if (env.RTDB_NS) q.set('ns', env.RTDB_NS);
  const base = String(env.RTDB_URL || '').replace(/\/+$/, '');
  return fetch(`${base}/${path}.json?${q}`, { ...init, headers: { 'content-type': 'application/json' } });
}

/* Whether the token is genuine at all: a read only its owner may make, of a
   child that does not exist. Asked only to tell a 401 from a 403. */
async function tokenOk(env, sub, token) {
  const r = await rtdb(env, `users/${sub}/replayProbe`, token);
  return r.ok;
}

/**
 * Whether this account is an admin: a Google sign-in whose admins/<uid> is
 * true (ADMIN.md). Each account may read its own entry, so the rules answer.
 * A refused read is the rules from before the admin console, where ADMIN_UIDS
 * is still the list; a bad token gets there too, which is why every caller
 * proves the token separately before acting.
 */
async function isAdmin(env, who, sub, token) {
  if (who?.firebase?.sign_in_provider !== 'google.com') return false;
  const r = await rtdb(env, `admins/${sub}`, token).catch(() => null);
  if (r?.ok) return (await r.json()) === true;
  return String(env.ADMIN_UIDS || '').split(',').map(s => s.trim()).includes(sub);
}

/**
 * Whether this account moderates `scope` (mods/<uid>/can, ADMIN.md §22): a
 * Google sign-in whose list has it. Readable by its owner; refused (rules
 * from before moderators) is no.
 */
async function isMod(env, who, sub, token, scope) {
  if (who?.firebase?.sign_in_provider !== 'google.com') return false;
  const r = await rtdb(env, `mods/${sub}/can`, token).catch(() => null);
  if (!r?.ok) return false;
  const can = await r.json();
  return typeof can === 'string' && can.split(',').includes(scope);
}

/* ---------------- settings (ADMIN.md) ---------------- */

const settings = new Map();           // section -> { at, data }

/**
 * A settings section (config/<section>), public to read, kept in this
 * isolate for a minute (CONFIG_TTL_MS) so a busy day costs a few database
 * reads rather than one a request. Refused (rules from before the console) is
 * the defaults, which are the constants; a failed fetch keeps the last copy
 * if there is one.
 */
async function sectionSettings(env, section, now = Date.now()) {
  const held = settings.get(section);
  if (held && now - held.at < num(env.CONFIG_TTL_MS, 60_000)) return held.data;
  let stored;
  try {
    const q = env.RTDB_NS ? `?ns=${encodeURIComponent(env.RTDB_NS)}` : '';
    const r = await fetch(`${String(env.RTDB_URL || '').replace(/\/+$/, '')}/config/${section}.json${q}`);
    stored = r.ok ? await r.json() : r.status === 401 ? null : undefined;
  } catch { stored = undefined; }
  const data = stored === undefined && held ? held.data : sectionOf(section, stored);
  settings.set(section, { at: now, data });
  return data;
}

const replaySettings = (env, now) => sectionSettings(env, 'replays', now);

/** Every limit at min(setting, ceiling). */
function limits(env, cfg) {
  return {
    clipMax: Math.min(num(env.CLIP_MAX, 10 * MB), cfg.maxClipBytes),
    budget: Math.min(num(env.DAY_BUDGET, 1024 * MB), cfg.dayBudgetBytes),
    perDay: Math.min(PER_DAY, cfg.maxPerDay),
    keepMs: (Math.min(KEEP_DAYS, cfg.keepDays) + 1) * DAY_MS,   // the day itself, then keepDays more
  };
}

const switchedOff = (cfg) => json(503, { error: 'off', message: cfg.message || '' });

/**
 * Whether this account has replays at all: the section's audience (ADMIN.md
 * §9) is everybody, or testers and it is one (testers/<uid>, readable by its
 * owner), or it is an admin. Asked after the token has been proven.
 */
async function inAudience(env, audience, who, sub, token, admin = null) {
  if (audience === 'everyone') return true;
  if (admin ?? await isAdmin(env, who, sub, token)) return true;
  if (audience !== 'testers') return false;
  const r = await rtdb(env, `testers/${sub}`, token).catch(() => null);
  return !!r?.ok && (await r.json()) != null;
}

/**
 * Whether the account is banned (bans/<uid>, readable by its owner). Refused
 * is the rules from before bans, where nobody is; the claim's own rule
 * checks the ban again, so this is for the right refusal, not the only one.
 */
async function isBanned(env, sub, token, now) {
  const r = await rtdb(env, `bans/${sub}`, token).catch(() => null);
  if (!r?.ok) return false;
  const ban = await r.json();
  // A ban with a scope (ADMIN.md §5) stops sharing only when the scope says replays.
  const scoped = typeof ban?.scope === 'string' && ban.scope && !ban.scope.split(',').includes('replays');
  return !!ban && !(typeof ban.until === 'number' && ban.until <= now) && !scoped;
}

function magicOk(type, b) {
  if (type === 'video/webm') return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
  return b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;      // 'ftyp'
}

/* Only the clock fields the player needs, as short strings. No camera or mic name. */
function cleanMeta(m, type, now) {
  const n = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
    ? String(Math.round(v * 1000) / 1000) : '');
  return {
    v: '1', mime: type,
    insp: n(m.insp, -1e7, 1e7), start: n(m.start, -1e7, 1e7), stop: n(m.stop, -1e7, 1e7),
    timeMs: n(m.timeMs, 0, 36e6), w: n(m.w, 0, 8192), h: n(m.h, 0, 8192), fps: n(m.fps, 1, 240),
    lat: n(m.lat, -2000, 2000), adj: n(m.adj, -2000, 2000), sound: m.sound === true ? '1' : '0',
    at: n(m.at, 0, 1e14) || String(now),
  };
}

/* ---------------- /replay/<dayKey>/<event>[/<uid>] ---------------- */

async function replay(request, env, pathname) {
  const m = PATH.exec(pathname);
  if (!m) return fail(400, 'bad-path');
  const dayKey = Number(m[1]);
  if (!isDayKey(dayKey)) return fail(400, 'bad-day');
  const at = { dayKey, event: m[2], uid: m[3] || null };
  const method = request.method;
  if (method === 'PUT' && !at.uid) return put(request, env, at);
  if (method === 'GET' && at.uid) return get(request, env, at);
  if (method === 'DELETE' && at.uid) return del(request, env, at);
  return fail(405, 'method');
}

/** Share your own clip of the day's attempt. */
async function put(request, env, { dayKey, event }) {
  const now = Date.now();
  const today = todayKey(now);
  // 1. Today's or yesterday's, by this clock.
  if (dayKey !== today && dayKey !== today - DAY_MS) return fail(400, 'bad-day');
  // Switched on, before anything else costs anything.
  const cfg = await replaySettings(env, now);
  if (!cfg.enabled) return switchedOff(cfg);
  const lim = limits(env, cfg);

  // 2. Headers.
  const token = bearer(request);
  if (!token) return fail(401, 'no-token');
  let meta = null;
  try { meta = JSON.parse(request.headers.get('x-replay-meta') || ''); } catch { /* below */ }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return fail(400, 'bad-meta');
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES.includes(type)) return fail(415, 'bad-type');
  const max = lim.clipMax;
  const declared = request.headers.get('content-length');
  if (declared == null || !/^\d+$/.test(declared)) return fail(411, 'no-length');
  if (Number(declared) > max) return fail(413, 'too-big');

  // 3. The body, really that size, really a video.
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > max) return fail(413, 'too-big');
  if (body.byteLength < 64 || !magicOk(type, body)) return fail(415, 'not-video');

  // 4. A Google account, with a result on this board.
  const who = claims(token);
  const sub = typeof who?.sub === 'string' && UID.test(who.sub) ? who.sub : null;
  if (!sub) return fail(401, 'bad-token');
  if (who.firebase?.sign_in_provider !== 'google.com') return fail(403, 'not-google');
  const base = `daily/${dayKey}/${event}`;
  const row = await rtdb(env, `${base}/results/${sub}`, token);
  if (row.status === 401) return (await tokenOk(env, sub, token)) ? fail(403, 'not-submitted') : fail(401, 'bad-token');
  if (!row.ok) return fail(502, 'db');
  if ((await row.json()) == null) return fail(403, 'not-submitted');
  if (await isBanned(env, sub, token, now)) return fail(403, 'banned');
  if (!(await inAudience(env, cfg.audience, who, sub, token))) return fail(403, 'not-yet');

  // 5. The claim: write-once, so this is the one attempt today that reaches R2.
  const claim = await rtdb(env, `${base}/replayClaim/${sub}`, token, { method: 'PUT', body: '{".sv":"timestamp"}' });
  if (!claim.ok) {
    if (claim.status !== 401) return fail(502, 'db');
    // Refused: already claimed, or rules from before replays (no rule for the node, nothing readable).
    const had = await rtdb(env, `${base}/replayClaim/${sub}`, token);
    if (had.ok && (await had.json()) != null) return fail(409, 'already-shared');
    return fail(503, 'not-enabled');
  }
  /* The day's count, one entry per claim, which the app reads before it
     uploads anything (replayDay/, ADMIN.md). Not needed for the check below,
     which counts R2 itself; refused on rules from before it, and that is fine. */
  await rtdb(env, `replayDay/${dayKey}/${event}/${sub}`, token, { method: 'PUT', body: '{".sv":"timestamp"}' }).catch(() => null);

  // 6. Today's room, all events together: the first lim.perDay clips, inside
  // the day's budget. More than one page of clips counts as full.
  const listed = await env.REPLAYS.list({ prefix: `r/${dayKey}/`, limit: 1000 });
  log('list', `r/${dayKey}/`, { n: listed.objects.length });
  if (listed.truncated || listed.objects.length >= lim.perDay) return fail(429, 'slots-full');
  const used = listed.objects.reduce((n, o) => n + o.size, 0);
  if (used + body.byteLength > lim.budget) return fail(507, 'full');

  // 7. The clip, then the flag the board shows it by.
  const key = `r/${dayKey}/${event}/${sub}`;
  await env.REPLAYS.put(key, body, { httpMetadata: { contentType: type }, customMetadata: cleanMeta(meta, type, now) });
  log('put', key, { bytes: body.byteLength });
  const flag = await rtdb(env, `${base}/results/${sub}/replay`, token, { method: 'PUT', body: 'true' }).catch(() => null);
  return json(200, { ok: true, flagged: !!flag?.ok, bytes: body.byteLength });
}

/** Watch somebody's clip: only once you have a result on the same board. */
async function get(request, env, { dayKey, event, uid }) {
  const now = Date.now();
  if (dayKey > todayKey(now)) return fail(400, 'bad-day');
  const cfg = await replaySettings(env, now);
  if (!cfg.enabled) return switchedOff(cfg);
  // Kept keepDays after the day ends, exactly, whatever the lifecycle rule has got round to.
  if (now > dayKey + limits(env, cfg).keepMs) return fail(410, 'expired');
  const token = bearer(request);
  if (!token) return fail(401, 'no-token');
  const who = claims(token);
  const sub = typeof who?.sub === 'string' && UID.test(who.sub) ? who.sub : null;
  if (!sub) return fail(401, 'bad-token');

  // Allowed only if the viewer has a row on this board; non-null only if the target does.
  // An admin, or a moderator of the board (they watch what is reported), without a row of their own.
  const [r, admin] = await Promise.all([
    rtdb(env, `daily/${dayKey}/${event}/results/${uid}`, token),
    isAdmin(env, who, sub, token).then(a => a || isMod(env, who, sub, token, 'sotd')),
  ]);
  if (r.status === 401) return (await tokenOk(env, sub, token)) ? fail(403, 'not-submitted') : fail(401, 'bad-token');
  if (!r.ok) return fail(502, 'db');
  if (!(await inAudience(env, cfg.audience, who, sub, token, admin))) return fail(403, 'not-yet');
  const row = await r.json();
  if (!row || row.replay !== true) return fail(404, 'removed');

  const key = `r/${dayKey}/${event}/${uid}`;
  const range = request.headers.get('range');
  let obj;
  try { obj = await env.REPLAYS.get(key, range ? { range: request.headers, onlyIf: request.headers } : undefined); }
  catch (err) {
    if (range && err.message?.endsWith('(10039)')) return fail(416, 'range');
    throw err;
  }
  log('get', key, { hit: !!obj });
  if (!obj) return fail(404, 'removed');
  if (!obj.body) return fail(412, 'replay-changed');
  const stored = obj.httpMetadata?.contentType;
  const meta = {};
  for (const k of META_KEYS) if (obj.customMetadata?.[k] != null) meta[k] = obj.customMetadata[k];
  // Clips are capped at 10 MB on upload. Give Workers a fixed-length body so a
  // successful response contains the complete object instead of an open R2 stream.
  const body = await obj.arrayBuffer();
  const partial = !!range && !!obj.range;
  const contentRange = partial ? `bytes ${obj.range.offset}-${obj.range.offset + body.byteLength - 1}/${obj.size}` : null;
  // Somebody else's upload, served from this origin: never as anything but a video.
  return new Response(body, {
    status: partial ? 206 : 200,
    headers: {
      'content-type': TYPES.includes(stored) ? stored : 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': 'private, max-age=86400, no-transform',
      'vary': 'Authorization',
      'etag': obj.httpEtag,
      'accept-ranges': 'bytes',
      'x-replay-size': String(obj.size),
      ...(contentRange ? { 'content-range': contentRange } : {}),
      'x-replay-meta': JSON.stringify(meta),
      ...(admin ? { 'x-replay-admin': '1' } : {}),
    },
  });
}

/** The owner, or an admin, takes a clip down. The claim stays: no second share that day. */
async function del(request, env, { dayKey, event, uid }) {
  if (dayKey > todayKey(Date.now())) return fail(400, 'bad-day');
  const token = bearer(request);
  if (!token) return fail(401, 'no-token');
  const who = claims(token);
  const sub = typeof who?.sub === 'string' && UID.test(who.sub) ? who.sub : null;
  if (!sub) return fail(401, 'bad-token');
  const owner = sub === uid;
  if (!owner && !(await isAdmin(env, who, sub, token)) && !(await isMod(env, who, sub, token, 'sotd'))) return fail(403, 'not-yours');
  // After the admin check too: a forged token falls back to ADMIN_UIDS above.
  if (!(await tokenOk(env, sub, token))) return fail(401, 'bad-token');
  if (owner) {
    // The flag first, so the board stops offering it before the clip goes.
    const r = await rtdb(env, `daily/${dayKey}/${event}/results/${uid}/replay`, token, { method: 'DELETE' });
    if (!r.ok && r.status !== 401) return fail(502, 'db');
  }
  const key = `r/${dayKey}/${event}/${uid}`;
  await env.REPLAYS.delete(key);
  log('delete', key);
  return json(200, { ok: true });
}

/* ---------------- /replay/usage: today's share of the bucket ---------------- */

/**
 * For the admin console's dashboard: today's clips and bytes against the
 * limits in force, from one R2 list (the same one a share makes). Admins
 * only, so it costs a list each time an admin opens the page, nothing else.
 */
async function usage(request, env) {
  if (request.method !== 'GET') return fail(405, 'method');
  const token = bearer(request);
  if (!token) return fail(401, 'no-token');
  const who = claims(token);
  const sub = typeof who?.sub === 'string' && UID.test(who.sub) ? who.sub : null;
  if (!sub) return fail(401, 'bad-token');
  if (!(await isAdmin(env, who, sub, token))) return fail(403, 'not-admin');
  if (!(await tokenOk(env, sub, token))) return fail(401, 'bad-token');
  const now = Date.now();
  const day = todayKey(now);
  const cfg = await replaySettings(env, now);
  const lim = limits(env, cfg);
  const listed = await env.REPLAYS.list({ prefix: `r/${day}/`, limit: 1000 });
  log('list', `r/${day}/`, { n: listed.objects.length, usage: true });
  const byEvent = {};
  let bytes = 0;
  for (const o of listed.objects) {
    const ev = o.key.split('/')[2];
    byEvent[ev] = byEvent[ev] || { clips: 0, bytes: 0 };
    byEvent[ev].clips++;
    byEvent[ev].bytes += o.size;
    bytes += o.size;
  }
  // ?all=1 (the console's Costs card, on asking): everything the bucket holds, by day. A list per
  // thousand clips, so only when asked, never on every look at Today.
  const stored = new URL(request.url).searchParams.get('all') === '1' ? await storedAll(env) : undefined;
  return json(200, {
    day, clips: listed.objects.length, more: listed.truncated, bytes, byEvent,
    perDay: lim.perDay, budget: lim.budget, clipMax: lim.clipMax, enabled: cfg.enabled, audience: cfg.audience,
    ...(stored ? { stored } : {}),
  });
}

/** Every clip in the bucket (r/<day>/<event>/<uid>), by day: { clips, bytes, more, days: { <day>: { clips, bytes } } }. */
async function storedAll(env, pages = 20) {
  const days = {};
  let clips = 0, bytes = 0, cursor, more = false;
  for (let i = 0; i < pages; i++) {
    const page = await env.REPLAYS.list({ prefix: 'r/', limit: 1000, ...(cursor ? { cursor } : {}) });
    log('list', 'r/', { n: page.objects.length, usage: 'all' });
    for (const o of page.objects) {
      const d = o.key.split('/')[1];
      days[d] = days[d] || { clips: 0, bytes: 0 };
      days[d].clips++;
      days[d].bytes += o.size;
      clips++;
      bytes += o.size;
    }
    if (!page.truncated) { more = false; break; }
    cursor = page.cursor;
    more = true;
  }
  return { clips, bytes, more, days };
}

/* ---------------- TURN for 1v1 cam and mic (RACE.md §9) ----------------

   Most pairs connect straight to each other with STUN alone. Two players
   both behind strict NATs (many Indian broadband and mobile networks) never
   do: their video has to go through a relay. Cloudflare's TURN service is
   that relay, free for the first 1,000 GB a month, then $0.05/GB.

   The TURN key's token stays here; the browser gets credentials that expire
   after TURN_TTL, and only when the database agrees that the caller is a
   player in that room and the room is a 1v1. Race accounts are anonymous,
   so that is the whole gate: anybody can start a 1v1 with themselves in two
   tabs, and get a few hours of relay. That is the same reach as using the
   1v1 itself, and the dashboard shows the month's gigabytes.

   The admin console can switch the relay off (config/duel turnEnabled, or
   camEnabled for the whole cam and mic), keep it to players linked to a
   Google account (camSignedIn), and shorten its logins (turnTtlMin),
   never lengthen them past TURN_TTL. Off is a 403, and race-cam.js then
   connects with STUN alone, as it does when this Worker has no key. */

const TURN_TTL = 4 * 3600;            // seconds; longer than any 1v1 lasts; the ceiling of duel.turnTtlMin
const ROOM = /^[A-Za-z0-9_-]{1,64}$/;

async function turn(request, env) {
  if (request.method !== 'POST') return fail(405, 'method');
  if (!env.TURN_KEY_ID || !env.TURN_KEY_TOKEN) return fail(503, 'off');
  // Switched off, before anything else costs anything.
  const cfg = await sectionSettings(env, 'duel');
  if (!cfg.camEnabled || !cfg.turnEnabled) return fail(403, 'off');
  const ttl = Math.min(TURN_TTL, cfg.turnTtlMin * 60);
  const token = bearer(request);
  if (!token) return fail(401, 'no-token');
  const sub = claims(token)?.sub;
  if (typeof sub !== 'string' || !UID.test(sub)) return fail(401, 'bad-token');
  const room = (await request.json().catch(() => null))?.room;
  if (typeof room !== 'string' || !ROOM.test(room)) return fail(400, 'bad-room');
  /* rtc/ is readable only by the room's players (firebase.rules.json), so a
     read that succeeds proves both the token and the seat. */
  const [seat, kind, linked] = await Promise.all([
    rtdb(env, `rooms/${room}/rtc`, token, {}, { shallow: 'true' }),
    rtdb(env, `rooms/${room}/meta/kind`, token),
    cfg.camSignedIn ? rtdb(env, `rooms/${room}/acct/${sub}/ok`, token) : null,
  ]);
  if (!seat.ok) return fail(seat.status === 401 ? 401 : 403, 'not-in-room');
  if (!kind.ok || (await kind.json()) !== 'duel') return fail(403, 'not-a-1v1');
  /* duel.camSignedIn: the seat must be linked to a Google account (acct/,
     readable by its owner). Refused outright means rules from before the
     link, which gate nothing, so neither does this. */
  if (linked?.ok && (await linked.json()) !== true) return fail(403, 'not-signed-in');
  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.TURN_KEY_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl }),
  });
  if (!r.ok) {
    console.log(JSON.stringify({ turn: 'cloudflare', status: r.status }));
    return fail(502, 'upstream');
  }
  const { iceServers } = await r.json();
  /* Port 53 is blocked by browsers, and a URL that can never answer only
     slows the gathering down (Cloudflare's own advice). */
  const list = (Array.isArray(iceServers) ? iceServers : [iceServers]).map((s) => {
    const urls = [].concat(s?.urls || []).filter(u => typeof u === 'string' && !/:53(\?|$)/.test(u));
    return { ...s, urls };
  }).filter(s => s.urls.length);
  console.log(JSON.stringify({ turn: 'issued', room, ttl }));
  return json(200, { iceServers: list, ttl });
}

/* ---------------- 1v1 ratings (RATING-PLAN.md) ----------------

   POST /rate { room, round }, with a 1v1 seat's ID token. Either player
   asks once a round has settled (and again after `wait` ms, if told to);
   whoever asks first does the work, and every later ask reads it back.
   The arithmetic and the decisions are js/elo.js; this is the database.

   - The caller must be a player in the room: rtc/ is readable only by the
     room's players, so a read of it that succeeds proves the token and the
     seat (as /turn does).
   - Everything after that is read and written as the rater (RATER_UID), the
     only account the rules let near ratings/. It reads the round's results,
     the room's account links and any moderator's strike, and writes the
     whole round in one root update: both ratings with their version bumped,
     the pair's count for the day, the room's rated/<round> and both seats'
     elo/. The rules take all of it or none, so a round is rated once, and two
     rounds of one account rated at the same moment cannot both land; the
     loser reads again and goes round once more.
   - Without `round`: write both seats' current ratings to elo/, for the card
     at the start of a 1v1.
   - GET /rate, no token: { on }, whether ratings work right now (the setting,
     the secret and the published rules), so the page shows them only then.

   Answers: 200 { round, at, seats: { <seat>: { r, d } } } or { round, at,
   skip }, 202 { wait } (a penalty can still change), 200 { elo } for no
   round; 403 off / not-in-room / not-a-1v1, 404 no-round, 409 not-finished
   or busy, 503 no-credential (no FIREBASE_SERVICE_ACCOUNT) or rules (the
   rater is refused: firebase.rules.json from before ratings). */

const ROUND = /^[1-9][0-9]{0,5}$/;
const RATE_TRIES = 3;

/** The rules refused the rater a read: the published rules are from before ratings. */
class Refused extends Error {}

async function rate(request, env) {
  if (request.method !== 'POST' && request.method !== 'GET') return fail(405, 'method');
  const cfg = await sectionSettings(env, 'duel');
  if (request.method === 'GET') return json(200, { on: await ratingOn(env, cfg) });
  if (!cfg.rated) return fail(403, 'off');
  const token = bearer(request);
  if (!token) return fail(401, 'no-token');
  const sub = claims(token)?.sub;
  if (typeof sub !== 'string' || !UID.test(sub)) return fail(401, 'bad-token');
  const body = await request.json().catch(() => null);
  const room = body?.room, round = body?.round;
  if (typeof room !== 'string' || !ROOM.test(room)) return fail(400, 'bad-room');
  if (round !== undefined && !(Number.isInteger(round) && ROUND.test(String(round)))) return fail(400, 'bad-round');
  const seat = await rtdb(env, `rooms/${room}/rtc`, token, {}, { shallow: 'true' });
  if (!seat.ok) return fail(seat.status === 401 ? 401 : 403, 'not-in-room');

  const rater = await customToken(env, RATER_UID);
  if (!rater) return fail(503, 'no-credential');
  const get = async (path) => {
    const r = await rtdb(env, path, rater);
    if (r.status === 401 || r.status === 403) throw new Refused(path);
    if (!r.ok) throw new Error(`read ${path}: ${r.status}`);
    return r.json();
  };
  const base = `rooms/${room}`;
  const [meta, acct] = await Promise.all([get(`${base}/meta`), get(`${base}/acct`)]);
  if (meta?.kind !== 'duel') return fail(403, 'not-a-1v1');
  if (round === undefined) return seedElo(env, rater, get, base, acct);

  const [info, results, struck, done] = await Promise.all([
    get(`${base}/rounds/${round}/info`), get(`${base}/rounds/${round}/results`),
    get(`${base}/mod/struck/${round}`), get(`${base}/rated/${round}`),
  ]);
  if (done) return json(200, { round, ...ratedView(done) });
  if (!info) return fail(404, 'no-round');
  const verdict = judgeRound({ event: info.event || meta.event, results, acct, struck, now: Date.now() });
  if (verdict.none) return fail(409, verdict.none);
  if (verdict.wait) return json(202, { round, wait: verdict.wait });
  if (verdict.skip) return markSkip(env, rater, get, base, round, verdict.skip);

  const { seats, accounts, s } = verdict.rate;
  const cap = Math.min(PAIR_CAP, cfg.ratedPairCap);
  for (let i = 0; i < RATE_TRIES; i++) {
    const day = dayKey(Date.now());
    const [ra, rb, count] = await Promise.all([
      get(`ratings/${accounts[0]}`), get(`ratings/${accounts[1]}`), get(`ratingPair/${day}/${pairKey(...accounts)}`),
    ]);
    if ((Number(count) || 0) >= cap) return markSkip(env, rater, get, base, round, 'cap');
    const { patch, seats: out } = roundUpdate({ room, round, seats, accounts, s, ratings: [ra, rb], pairCount: Number(count) || 0, day, ts: TS });
    const w = await rtdb(env, '', rater, { method: 'PATCH', body: JSON.stringify(patch) });
    if (w.ok) {
      console.log(JSON.stringify({ rate: 'rated', room, round, s, tries: i + 1 }));
      return json(200, { round, at: Date.now(), seats: out });
    }
    // Refused: somebody else rated it first, or a rating's version moved under us.
    const again = await get(`${base}/rated/${round}`);
    if (again) return json(200, { round, ...ratedView(again) });
  }
  console.log(JSON.stringify({ rate: 'busy', room, round }));
  return fail(409, 'busy');
}

let ratingProbe = { at: 0, on: false };

/**
 * GET /rate: whether 1v1s are rated right now, so the page shows ratings
 * only when they are real. duel.rated on, the rater can sign in (the
 * secret is set), and the rules let it read (they are published). Kept in
 * this isolate as long as the settings are; one or two subrequests a miss.
 */
async function ratingOn(env, cfg, now = Date.now()) {
  if (!cfg.rated) return false;
  if (now - ratingProbe.at < num(env.CONFIG_TTL_MS, 60_000)) return ratingProbe.on;
  const rater = await customToken(env, RATER_UID, now);
  const r = rater ? await rtdb(env, `ratingPair/${dayKey(now)}`, rater, {}, { shallow: 'true' }).catch(() => null) : null;
  ratingProbe = { at: now, on: !!r?.ok };
  return ratingProbe.on;
}

/** Mark a round unrated, once, with why. Somebody else's mark first is just as good. */
async function markSkip(env, rater, get, base, round, skip) {
  const w = await rtdb(env, `${base}/rated/${round}`, rater, { method: 'PUT', body: JSON.stringify({ at: TS, skip }) });
  const node = w.ok ? null : await get(`${base}/rated/${round}`);
  if (!w.ok && !node) return fail(409, 'busy');
  console.log(JSON.stringify({ rate: 'skipped', base, round, skip: node?.skip || skip }));
  return json(200, { round, ...(node ? ratedView(node) : { at: Date.now(), skip }) });
}

/** Both linked seats' current ratings into the room's elo/, for the card before the first round. */
async function seedElo(env, rater, get, base, acct) {
  const linked = Object.entries(acct || {}).filter(([s, a]) => UID.test(s) && a?.ok === true && typeof a.claim === 'string' && UID.test(a.claim));
  if (!linked.length) return json(200, { elo: {} });
  const stored = await Promise.all(linked.map(([, a]) => get(`ratings/${a.claim}`)));
  const elo = {};
  linked.forEach(([s], i) => {
    const x = stored[i];
    elo[s] = { r: Number.isInteger(x?.r) ? x.r : START, n: Number.isInteger(x?.n) ? x.n : 0 };
  });
  const w = await rtdb(env, `${base}/elo`, rater, { method: 'PATCH', body: JSON.stringify(elo) });
  if (!w.ok) throw new Refused(`${base}/elo`);
  return json(200, { elo });
}

/* ---------------- scheduled changes (ADMIN.md §10) ---------------- */

const TS = { '.sv': 'timestamp' };
const AT_ONCE = 20;                  // changes applied in one run; the rest wait a minute
const CUSTOM_AUD = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const PUSH_CHARS = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';

/** A key that sorts by time, the way the SDK's push() makes them: the change log is read in key order. */
function pushId(now) {
  let id = '';
  for (let i = 0, t = now; i < 8; i++, t = Math.floor(t / 64)) id = PUSH_CHARS[t % 64] + id;
  for (let i = 0; i < 12; i++) id += PUSH_CHARS[Math.floor(Math.random() * 64)];
  return id;
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));

const signedIn = new Map();           // uid -> { token, until }

/**
 * An ID token for one of the Worker's own accounts: the scheduler
 * (SCHEDULER_UID) or the 1v1 rater (RATER_UID). A custom token signed with
 * the service account's key (the FIREBASE_SERVICE_ACCOUNT secret),
 * exchanged at Firebase Auth like any sign-in, and kept until five minutes
 * before it expires. No secret, no token: scheduled changes wait (the admin
 * page says they are overdue) and /rate answers 503.
 */
async function customToken(env, uid, now = Date.now()) {
  const held = signedIn.get(uid);
  if (held && now < held.until) return held.token;
  let sa = null;
  try { sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || ''); } catch { /* below */ }
  if (!sa?.client_email || !sa?.private_key || !env.FIREBASE_API_KEY) return null;
  const s = Math.floor(now / 1000);
  const head = enc({ alg: 'RS256', typ: 'JWT' });
  const body = enc({ iss: sa.client_email, sub: sa.client_email, aud: CUSTOM_AUD, iat: s, exp: s + 3600, uid });
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  const auth = String(env.AUTH_URL || 'https://identitytoolkit.googleapis.com').replace(/\/+$/, '');
  const r = await fetch(`${auth}/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: `${head}.${body}.${b64url(sig)}`, returnSecureToken: true }),
  });
  if (!r.ok) {
    console.log(JSON.stringify({ signIn: 'refused', uid, status: r.status }));
    return null;
  }
  const j = await r.json();
  signedIn.set(uid, { token: j.idToken, until: now + (Number(j.expiresIn) || 3600) * 1000 - 300_000 });
  return j.idToken;
}

/**
 * Apply every scheduled change whose time has come, oldest first: per
 * change, one update with the value, its configMeta pointer, a configLog
 * entry naming the schedule and who made it, and the schedule deleted. The
 * rules check each of those against the schedule itself, so this account
 * can apply what an admin scheduled and nothing else. A refusal (the setting
 * changed under it a moment ago, say) is tried again next minute.
 */
async function applyScheduled(env, now = Date.now()) {
  const base = String(env.RTDB_URL || '').replace(/\/+$/, '');
  const q = env.RTDB_NS ? `?ns=${encodeURIComponent(env.RTDB_NS)}` : '';
  const r = await fetch(`${base}/configScheduled.json${q}`);
  if (!r.ok) return;                       // 401: rules from before schedules; nothing can be scheduled
  const due = [];
  for (const [s, keys] of Object.entries((await r.json()) || {})) {
    for (const [k, ids] of Object.entries(keys || {})) {
      for (const [id, e] of Object.entries(ids || {})) {
        if (typeof e?.at === 'number' && e.at <= now) due.push({ s, k, id, ...e });
      }
    }
  }
  if (!due.length) return;
  due.sort((a, b) => a.at - b.at);
  const token = await customToken(env, SCHEDULER_UID, now);
  if (!token) { console.log(JSON.stringify({ schedule: 'no-credential', due: due.length })); return; }
  const c = await fetch(`${base}/config.json${q}`);
  if (!c.ok) return;
  const current = (await c.json()) || {};
  for (const e of due.slice(0, AT_ONCE)) {
    const path = `${e.s}/${e.k}`;
    const sp = spec(e.s, e.k);
    const to = e.def === true ? undefined : e.to;
    if (!sp || (to !== undefined && !valid(sp, to))) {
      console.log(JSON.stringify({ schedule: 'not-a-setting', path, id: e.id }));
      continue;
    }
    const from = current[e.s]?.[e.k];
    const lid = pushId(Date.now());
    const entry = { uid: SCHEDULER_UID, at: TS, path, sched: e.id, by: e.by };
    if (from !== undefined && from !== null) entry.from = from;
    if (to !== undefined) entry.to = to;
    const w = await rtdb(env, '', token, {
      method: 'PATCH',
      body: JSON.stringify({
        [`config/${path}`]: to === undefined ? null : to,
        [`configMeta/${path}`]: { at: TS, by: SCHEDULER_UID, log: lid },
        [`configLog/${lid}`]: entry,
        [`configScheduled/${path}/${e.id}`]: null,
      }),
    });
    console.log(JSON.stringify({ schedule: w.ok ? 'applied' : 'refused', path, id: e.id, status: w.status }));
    if (w.ok) {
      current[e.s] = { ...(current[e.s] || {}) };
      if (to === undefined) delete current[e.s][e.k]; else current[e.s][e.k] = to;
    }
  }
  settings.clear();                        // this isolate's copies of the settings are read again
}
