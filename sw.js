/* ===========================================================
   Tagda Timer — offline service worker

   The timer itself needs no network once the page is up: solves and settings
   are IndexedDB, scrambles are generated locally from vendor/cubing. The only
   thing that used to fail offline was loading the page, so that is all this
   fixes. Race rooms, Scramble of the Day, sign-in and Spotify still need a
   connection and are deliberately never cached. Neither is the admin console
   (/admin): neither the page nor anything it loads is ever answered from
   the cache or stored in it (isAdminPage, fromAdmin).

   App files are served from the cache, and only the page itself goes to the
   network on each visit. Every file fetched from Vercel is a billed edge
   request, and revalidating ~80 modules per visit was burning through the
   Hobby quota. The cache is dropped wholesale (never file by file, so a visit
   never mixes two deploys) when the page's HTML changes or when it is older
   than MAX_AGE, which catches deploys that only touched JS. Bump ?v= in
   index.html on every deploy so users get it on their next visit instead.
   =========================================================== */

const CACHE = 'tagda-v21'; // Ship Wrapped and refresh the timer boot graph.

/* ponytail: time-based pickup of JS-only deploys; a build-step version file
   would make it instant if 3 days ever feels too slow. */
const MAX_AGE = 3 * 24 * 60 * 60 * 1000;
const STAMP = '/__sw-filled-at';

/* The document is all that has to be in place before the first offline load;
   everything else lands in the cache the first time the page actually fetches
   it (and the page reports what it loaded at boot — see 'cache' below), so
   there is no list of every module here to fall out of date. */
const PRECACHE = ['/', '/index.html',
  '/css/smart-cube.css?v=193', '/js/smart-cube.js', '/js/smart-cube-core.js', '/js/smart-cube-preview.js', '/js/smart-cube-scramble.js',
  '/js/smart-cube-analysis.js', '/js/smart-cube-algorithms.js', '/js/smart-cube-gyro.js', '/js/cube3.js',
  '/js/sync-auth.js', '/js/sync.js', '/js/sync-queue.js', '/js/inspection-setting.js',
  '/js/stats-share-client.js', '/js/stats-share-ui.js',
  '/js/algs.js', '/js/algsets.js', '/vendor/gan/gan-3.0.2.js',
  '/vendor/moyu/moyu.js'];

// Warm the recap only after this release's normal on-load cache report is
// processed. It stays out of install, HTML preload and the timer boot graph.
// These exact URLs cover the deferred modules and guest auth's local imports.
const WRAPPED_MIN_VERSION = 212;
const WRAPPED_MODULES = [
  '/js/wrapped.js', '/js/wrapped-views.js', '/js/wrapped-ui.js', '/js/wrapped-metrics.js', '/js/wrapped-share.js',
  '/js/wrapped-worker.js', '/js/wrapped-cube.js', '/js/wrapped-music.js', '/assets/logo-512.png', '/assets/logo-96.png',
  '/js/sync-auth.js', '/js/raceapp.js', '/js/dayid.js',
];

/** Content-hashed or never-edited-in-place: safe to serve from cache forever. */
function isImmutable(url) {
  return url.pathname.startsWith('/vendor/')
    || url.pathname.startsWith('/assets/fonts/')
    || url.href.startsWith('https://www.gstatic.com/firebasejs/');
}

/**
 * Traffic that must never be answered from a cache: the auth handler and its
 * relay iframe, shared SOTD replays (/replay/: somebody else's clip, behind a
 * sign-in check, and removable), Vercel's analytics beacons, and — by being
 * cross-origin and not the versioned Firebase SDK — the Realtime Database
 * sockets, the Spotify API and the Google Fonts API, which all fall through
 * the isCacheable() test below and are left to the network untouched.
 */
function isCacheable(url, request) {
  if (request.method !== 'GET') return false;
  if (url.pathname === '/api/v1/stats' || url.pathname.startsWith('/api/v1/stats/')) return false;
  if (isImmutable(url)) return true;
  if (url.origin !== self.location.origin) return false;
  return !url.pathname.startsWith('/__/auth/') && !url.pathname.startsWith('/replay/')
    && !url.pathname.startsWith('/_vercel/');
}

/**
 * The admin console and its manifest, by URL. A settings page answered from
 * an old cache would be showing and writing against a deploy that is gone,
 * so nothing it asks for is ever served from the cache (ADMIN.md).
 */
function isAdminPage(url) {
  return url.origin === self.location.origin
    && (url.pathname === '/admin' || url.pathname === '/admin.html' || url.pathname.startsWith('/admin/')
      || url.pathname === '/admin.webmanifest');
}

/**
 * Whether a request comes from an open admin page: its modules and styles too.
 *
 * Looked up among the open windows, never with clients.get(). Firefox's
 * clients.get() waits for the client to be running, and a worker's own script
 * request comes from the worker itself, which cannot run until that request
 * is answered: the two waited on each other forever. That is how the square-1
 * worker never started in Firefox, the scramble warm-up hung behind it, and
 * the 3x3 queue stopped refilling after a solve.
 */
async function fromAdmin(e) {
  if (!e.clientId) return false;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const client = windows.find(c => c.id === e.clientId);
  return !!client && isAdminPage(new URL(client.url));
}

/* A response that arrived via a redirect cannot be replayed for a navigation
   ("a redirected response was used for a request whose redirect mode is not
   follow"), and `cleanUrls` on Vercel redirects /index.html to /. Copying it
   drops the redirected flag. */
async function store(cache, request, response) {
  if (!response.ok) return;
  const body = response.clone();
  await cache.put(request, response.redirected
    ? new Response(await body.blob(), { status: body.status, headers: body.headers })
    : body);
}

async function cacheFirst(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  const cache = await caches.open(CACHE);
  await store(cache, request, res.clone());
  return res;
}

async function networkFirst(request) {
  try {
    const res = await fetch(request);
    const cache = await caches.open(CACHE);
    await store(cache, request, res.clone());
    return res;
  } catch (err) {
    /* ignoreSearch so js/main.js?v=56 is still answered by the copy cached as
       ?v=55 — a version bump must not be the thing that breaks offline. */
    const hit = await caches.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === 'navigate') {
      const doc = await caches.match('/') || await caches.match('/index.html');
      if (doc) return doc;
    }
    throw err;
  }
}

/** Serve the app from the cache; the network only for what it lacks. */
async function appFirst(request) {
  return (await caches.match(request)) || networkFirst(request);
}

/** Whether the cached app is from an older deploy than `res`, the page just fetched. */
async function isStale(cache, request, res) {
  const stamp = await cache.match(STAMP);
  if (!stamp || Date.now() - Number(await stamp.text()) > MAX_AGE) return true;
  const old = await cache.match(request, { ignoreSearch: true });
  return !!old && (await old.text()) !== (await res.text());
}

/** Forget every cached app file (vendor/ and fonts stay) and restart the clock. */
async function dropApp(cache) {
  for (const key of await cache.keys()) {
    if (!isImmutable(new URL(key.url))) await cache.delete(key);
  }
  await cache.put(STAMP, new Response(String(Date.now())));
}

/**
 * The page always comes from the network (one request), and decides whether
 * the cached modules still belong to it. Dropping them before responding means
 * every file this load asks for next is fetched fresh from the same deploy.
 */
async function navigate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const controller = cached ? new AbortController() : null;
  const deadline = controller && setTimeout(() => controller.abort(), 5000);
  let res;
  try {
    res = await fetch(request, { signal: controller?.signal });
    // A stalled HTML transfer must leave the cached page and its module graph intact.
    if (cached && res.ok) await res.clone().arrayBuffer();
  } catch {
    return cached || networkFirst(request);
  } finally {
    clearTimeout(deadline);
  }
  // A server error (a paused host, a bad deploy) must not replace the app for
  // someone who already has it: serve the cached page, and leave the cache alone.
  // A redirect (Cloudflare sends /algs.html to /algs) comes back to a navigation
  // as an opaqueredirect with ok false; hand it to the browser to follow. So does
  // a 404: an address with no page gets the site's 404 page, not the timer
  // pretending to live there, and nothing is stored.
  if (res.type === 'opaqueredirect' || res.status === 404) return res;
  if (!res.ok) return (await caches.match('/')) || (await caches.match('/index.html')) || res;
  if (await isStale(cache, request, res.clone())) await dropApp(cache);
  await store(cache, request, res.clone());
  return res;
}

self.addEventListener('install', (e) => {
  // An update can activate immediately. The next complete page refreshes app files.
  if (self.registration.active) { e.waitUntil(self.skipWaiting()); return; }
  e.waitUntil(caches.open(CACHE)
    .then(async (cache) => {
      // A new worker means a new deploy: start its app cache empty, stamped now,
      // so the page's 'cache' report below fills it and the next visit keeps it.
      await dropApp(cache);
      for (const url of PRECACHE) {
        // One at a time and forgiving: addAll() fails the whole install if any
        // single URL 404s, which would leave the site with no worker at all.
        try { await store(cache, url, await fetch(url, { cache: 'reload' })); }
        catch (err) { console.warn('[sw] could not precache', url, err); }
      }
    })
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Only an active playback in the requesting window can authorize a media request.
async function replayMedia(event, url, key) {
  const clients = await self.clients.matchAll({ type: 'window' });
  const client = clients.find(window => window.id === event.clientId);
  if (!client) return new Response(null, { status: 401 });
  const channel = new MessageChannel();
  const token = await new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 1500);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      resolve(data);
    };
    client.postMessage({ type: 'replay-media-token', key, path: url.pathname }, [channel.port2]);
  });
  channel.port1.close();
  if (typeof token !== 'string' || !/^[\w.-]{20,4096}$/.test(token)) {
    return new Response(null, { status: 401 });
  }
  return resumableReplay(url.pathname, token, event.request.headers.get('Range'), event.request.signal);
}

/* A <video> waits on a stalled request forever: no 'error', so the page never
   reaches its full-download fallback, and the player sits on "—". Same rules
   as js/replay-download.js: no byte for REPLAY_IDLE ms is a stall, a stall is
   resumed from the last byte with If-Match, and REPLAY_TRIES failures in a row
   end it with a network error the page can act on. */
const REPLAY_IDLE = 12_000;
const REPLAY_TRIES = 3;

async function replayFetch(path, token, range, etag, outer) {
  const ac = new AbortController();
  const abort = () => ac.abort();
  outer.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, REPLAY_IDLE);
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (range) headers.set('Range', range);
  if (etag) headers.set('If-Match', etag);
  try {
    // Keep browser/CacheStorage entries free of clips addressed by the temporary player URL.
    const res = await fetch(path, { headers, cache: 'no-store', redirect: 'error', signal: ac.signal });
    return { res, ac };
  } catch (err) {
    outer.removeEventListener('abort', abort);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readOrStall(reader, ac) {
  const timer = setTimeout(() => ac.abort(), REPLAY_IDLE);
  try { return await reader.read(); } finally { clearTimeout(timer); }
}

async function resumableReplay(path, token, range, outer) {
  let first;
  for (let fails = 0; !first; ) {
    try { first = await replayFetch(path, token, range, null, outer); }
    catch (err) { if (outer.aborted || ++fails >= REPLAY_TRIES) return Response.error(); }
  }
  const { res } = first;
  const cr = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') || '');
  const size = cr ? Number(cr[3]) : Number(res.headers.get('x-replay-size')) || 0;
  const end = cr ? Number(cr[2]) : size - 1;
  let pos = cr ? Number(cr[1]) : 0;
  const etag = res.headers.get('etag');
  if (!res.ok || !res.body || !size || !etag || end < pos) return res;

  let { ac } = first, reader = res.body.getReader(), fails = 0;
  const body = new ReadableStream({
    async pull(controller) {
      for (;;) {
        try {
          const { done, value } = await readOrStall(reader, ac);
          if (done) {
            if (pos > end) { controller.close(); return; }
            throw new Error('short');
          }
          fails = 0;
          pos += value.byteLength;
          controller.enqueue(value);
          return;
        } catch (err) {
          ac.abort();
          if (outer.aborted || ++fails >= REPLAY_TRIES) { controller.error(err); return; }
          try {
            const next = await replayFetch(path, token, `bytes=${pos}-${end}`, etag, outer);
            if (next.res.status !== 206 || next.res.headers.get('content-range') !== `bytes ${pos}-${end}/${size}`) {
              next.ac.abort();
              controller.error(new Error('replay changed'));
              return;
            }
            ({ ac } = next);
            reader = next.res.body.getReader();
          } catch { /* counted on the next turn round */ }
        }
      }
    },
    cancel() { ac.abort(); },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const replayKey = url.searchParams.get('player');
  if (e.request.destination === 'video' && e.request.method === 'GET' && url.origin === self.location.origin &&
      /^\/replay\/\d{13}\/[a-z0-9]{2,12}\/[A-Za-z0-9]{1,128}$/.test(url.pathname) &&
      /^[a-f0-9-]{36}$/.test(replayKey || '')) {
    e.respondWith(replayMedia(e, url, replayKey));
    return;
  }
  if (!isCacheable(url, e.request)) return;   // straight to the network, unseen
  if (isAdminPage(url)) return;                // the admin page itself, likewise
  // Before the admin check: Chrome gives a link followed out of the admin page
  // that page's clientId, and the timer it opens must still work offline.
  if (e.request.mode === 'navigate') { e.respondWith(navigate(e.request)); return; }
  if (isImmutable(url)) { e.respondWith(cacheFirst(e.request)); return; }
  e.respondWith((async () => {
    if (await fromAdmin(e)) return fetch(e.request);   // never cached, never from the cache
    return appFirst(e.request);
  })());
});

/**
 * The page posts what it actually loaded at boot, once it is idle. The first
 * visit is the one that installs this worker, so those files were fetched
 * before it could see them — without this they would only reach the cache on
 * the second load, and a visitor who went offline in between would get
 * nothing. Reported rather than listed here so it stays right as modules are
 * added, split or renamed.
 */
self.addEventListener('message', (e) => {
  if (e.data?.type === 'replay-media-support') { e.ports[0]?.postMessage(true); return; }
  if (e.data?.type !== 'cache' || !Array.isArray(e.data.urls)) return;
  e.waitUntil(caches.open(CACHE).then(async (cache) => {
    let wrappedVersion = '';
    for (const href of e.data.urls) {
      let url;
      try { url = new URL(href, self.location.origin); } catch { continue; }
      if (!isCacheable(url, { method: 'GET' })) continue;
      if (url.origin === self.location.origin && url.pathname === '/js/main.js' && !url.hash) {
        // widget-style.js uses the same release number as main's HTML URL.
        // Only carry a bounded integer over to the one fixed CSS path.
        const version = /^\?v=([1-9]\d{0,5})$/.exec(url.search)?.[1];
        if (version && Number(version) >= WRAPPED_MIN_VERSION) wrappedVersion = version;
      }
      if (await cache.match(url.href)) continue;
      try { await store(cache, url.href, await fetch(url.href)); }
      catch { /* it was loadable a moment ago; the next load can try again */ }
    }
    if (wrappedVersion) {
      for (const path of [...WRAPPED_MODULES, '/css/wrapped.css?v=' + wrappedVersion]) {
        if (await cache.match(path)) continue;
        try { await store(cache, path, await fetch(path, { priority: 'low' })); }
        catch { /* no dependency on this warm pass; retry on the next boot */ }
      }
    }
  }));
});

/**
 * The page asks for this when a lazy module fails to link against the cached
 * ones: two deploys are mixed in the cache, and only an empty one fixes it.
 * The reply tells the page it is safe to reload.
 */
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'drop') return;
  e.waitUntil(caches.open(CACHE).then(dropApp)
    .then(() => e.source?.postMessage({ type: 'dropped' })));
});
