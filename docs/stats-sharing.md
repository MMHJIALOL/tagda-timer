# Share statistics API (v1)

Sharing is off by default. Sign in with Google, open **Settings > Data > Share statistics API > Manage sharing**, and choose **Enable or rotate token**. Confirm that the latest 2,000 synced solve results and dates may be shared. Copy the opaque token once and store it as a secret in your dashboard. It does not contain your Firebase account ID. Do not put it in a URL, a repository, a public website's source code, or screenshots. Rotate if lost; revoke to stop access. Signing out does not revoke an existing share.

```sh
curl --fail-with-body 'https://tagdatimer.me/api/v1/stats' \
  -H "Authorization: Bearer $TAGDA_STATS_TOKEN"
```

Use your dashboard's server-side secret store if the dashboard is public. Cross-origin GET is supported; do not embed a token in a publicly served frontend. A token authorizes anyone who possesses it to read this snapshot, not the owner's private Firebase data. Revocation cannot erase previously downloaded copies or cancel a read already authorized in flight.

Example response (illustrative):

```json
{
  "schemaVersion": 1,
  "updatedAt": 1760000000000,
  "truncated": false,
  "solves": [
    { "event": "333", "createdAt": 1759999990000, "unit": "ms", "value": 9000, "penalty": "+2", "result": 11000 },
    { "event": "333fm", "createdAt": 1759999991000, "unit": "moves", "value": 27, "penalty": "none", "result": 27 }
  ]
}
```

Timestamps are Unix milliseconds. Results are penalty-adjusted; a DNF has `result: null`. FMC uses moves, other supported events use milliseconds. Rows are ordered oldest to newest within the capped window. `truncated` indicates more than 2,000 source records were fetched. Invalid/unsupported rows may be omitted. The API intentionally excludes notes, scrambles, session identifiers and names, reconstructions, other nested metadata, settings, and user profile data. This is a bounded results feed, not a complete historical export or a precomputed averages API.

Snapshot creation uses only the signed-in owner's Firebase ID token to read their private solves. A supported, signed-in browser refreshes after acknowledged changes, on reconnect or focus, and every eight minutes while sharing is enabled. The browser coalesces updates. Unsynced local solves never enter the feed.

### Expiry and deletion

Snapshots expire on the server **15 minutes after the last publication began**. If Tagda is closed, offline, or syncing from an older client, the API stops serving the snapshot after that time even if no refresh reaches the server. While a supported signed-in Tagda tab is open, a successful refresh resumes the same key; there is no need to rotate it. The Settings panel shows when the share is unavailable. For a dashboard that requires uninterrupted access even when Tagda is closed, this v1 is not suitable.

Every refresh that reaches publication removes its prior private projection *before* it tries to produce a replacement. If writing the new projection or its marker fails, sharing remains paused. A successful publication requires the same revision in private Cloudflare storage and its Firebase marker. Rotation, revoking sharing, or deleting the synced account removes the old marker; if Firebase cannot be reached no read is served. The private projection is bounded to one current copy and cleaned up by its expiry alarm even when the user does not return. A solve deletion that does not reach the server (for example when offline) can remain in an old published copy until its lease expires. Copies already fetched by a dashboard cannot be erased by Tagda.

If a once-valid token returns `404`, make sure Tagda is signed in and can refresh; the token may also be revoked or rotated. On `401`, check the authorization header. On `429`, wait for the supplied `Retry-After`; on `503` or `502`, back off before retrying. We recommend polling at most once a minute.

## Maintainer setup

Deploy the updated Firebase Realtime Database rules and the Worker/client together. Use the existing project `RTDB_URL` (and optional `RTDB_NS`); do not configure a Firebase service account or refresh token for this API. Owner writes use their existing Firebase ID token. The public Worker checks only the exact digested key's marker without a credential. That marker contains **only** a revision number and timestamp, with no parent/list access and no readable private solves, snapshots, settings, or notes. A digest alone cannot fetch the Worker feed; the bearer key is still required. The key contains no account ID. Its private, expiring routing lookup is held in a Durable Object and is never exposed in the response.

Changing sharing uses the owner's normal Firebase credentials and conditional writes; revocation and account deletion remove the Firebase marker. Cloudflare stores the allowlisted projection per owner and checks the current route, lease, and Firebase gate on each read. The API does not mint a privileged token and does not use project-wide credentials. Avoid logging credentials or auth-bearing URLs.

The deployed Worker requires both the `STATS_GUARD` Durable Object binding (created by the `v1` SQLite migration) and the `STATS_INGRESS` Cloudflare rate-limit binding in `wrangler.jsonc`. Sharing requests fail closed when a required guard is unavailable. Deploy the rules before releasing the Worker; verify bindings and the rules together on a disposable, non-production environment first.

The API is available only on a Worker-backed deployment; a purely static server does not implement the routes. The service worker explicitly bypasses all stats API paths. Keep Worker and database quotas in mind: source reads are capped at 2,001 records and 8 MiB; stored snapshots at 1 MiB. The v1 implementation intentionally avoids new server dependencies and scheduled background jobs.

### Rate limits

Before doing token or database work, the Worker uses Cloudflare's native, approximate per-source and per-location limit (120 requests/minute per source, separately for reads and management). It is not advertised as an account-wide cap. Nonmatching or expired keys are rejected by the guard before Firebase authentication or a snapshot read. The existing Durable Object then enforces:

- 60 reads per minute for each currently published key, globally;
- 30 enable/rotate/refresh requests per minute per verified owner, globally. Only a small Firebase owner-only read occurs before this check; fetching the snapshot and copying solves happen afterward.

The counters persist across object eviction. Each admitted public read performs one small Firebase marker read and several internal Durable Object checks. None of those requests fetches private solves from Firebase. The early rate-limit binding reduces unauthenticated work but cannot guarantee that invalid traffic consumes no Worker quota. Do not put your share key in a public frontend.

## Tests

Run `npm run test:stats-share` (or `node --test js/stats-share.check.mjs`). The mock REST fixture checks application authorization and conditional writes, not the actual Firebase security-rules engine. The Node suite also exercises the actual Worker entrypoint, the service worker cache bypass, two owners with one token each, and a failed refresh after a delete.

The Node suite tests the actual Worker entry point, the ingress guard, revision ordering and bounded expiry, cache bypass, two separate owners, opt-in renewal, key rotation/revocation, and unsuccessful publication after deletion. The Durable Object test fixture simulates storage that outlives a runtime instance; it is not a Cloudflare deployment test.

Run `npm run test:stats-share-rules` with a disposable Firebase Realtime Database emulator listening at `http://127.0.0.1:9000` (or set `RTDB` to its loopback address). It checks real database rules, direct marker expiry, account isolation and conditional writes against a random namespace using only emulator JWTs. It does not exercise production Auth. The existing sync and smart cube rules suites should also pass. Never use real credentials or real user solves in these tests.
