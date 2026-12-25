# Account settings across devices

This change starts at ab36b95 (#260, v208). It retains the background edit
guard, shader refresh and open Appearance control refresh from #260 and the
desktop layout behavior from #250. It changes neither shader rendering nor
the solve, session, sharing, authentication or smart cube formats.

## What was happening

The old KV hook queued `users/<uid>/settings` as a complete value even for a
local Reduce Effects change. The local-only list filtered *incoming* values.
On relaunch the queue drained before the account read. A stale settings set
could undo newer desktop edits while leaving the desktop's Reduce Effects
unchanged. A multi-path sign-in upload could contain the same snapshot.
The editor also persisted generated boxes when it measured missing bases
or the set of visible widgets changed. That remains a guest cache only.

In the real app on localhost, using synthetic accounts and independent
IndexedDB contexts, Chromium, Firefox and WebKit each moved the timer from
row 40 (396 CSS px) to row 20 (236 CSS px) when a phone reopened. No phone
layout edit was needed. This demonstrates a failure mode, with no inference
about any particular person's queue or settings. The handoff's 165% and
185% sizes are accepted persisted values. The current Size slider ends at
160%, so the reproduction uses the app's setting setter for those values.

## Which device owns the layout

A mobile UA, Android or iOS, touch-capable Mac platform (iPad desktop mode),
or a touch/coarse-pointer screen whose shorter side is at most 820 CSS pixels
selects mobile. Other devices use desktop. The first classification is saved
as `tagda:settingsProfile` in browser-local storage and remains fixed for the
page even if storage is unavailable. This is a heuristic. A large tablet in
desktop mode with no mobile signals may use desktop. Small touch laptops
may use mobile. Foldables keep the original choice across postures.

The render breakpoints are unchanged. The phone stylesheet applies through
640px. Compact tiles apply at width ≤860px or height ≤560px. Above both,
the editor calls its narrower grid `tablet` through 1100px and its wider one
`desktop`. These names describe two layouts **inside** one active profile.
A narrow desktop never signs into a phone profile. A landscape phone never
adopts the account's desktop boxes. There is no standalone phone grid
editor at 390px. Mobile customizations use existing sizing, visibility and
control preferences. A sufficiently large tablet can edit its own grids.

## Field inventory

`js/settings-schema.js` is the allowlist. Tests check all 141 shipped
defaults, including the virtual cube defaults, against exactly one scope.
Dynamic fields without defaults are also listed. New, unclassified keys
remain local. All shared and profile fields use their existing JS types.

| Scope | Keys |
| --- | --- |
| Shared appearance | `theme`, `accent`, `accent2`, `bg2`, `textColor`, `timerColor`, `scrambleColor`, `timesColor`, `statsColor`, `textShadow`, `textShadowBlur`, `textShadowY`, `textShadowColor`, `timesFont`, `statsFont`, `timerFont`, `scrambleFont`, `uiFont`, `timerWeight`, `timerGlow`, `albumThemes`, `albumTheme`, `autoContrast` |
| Shared background | `bgMode`, `bgShader`, `bgSpeed`, `bgAmount`, `bgBlur`, `bgDim`, `bgSat`, `bgGradient`, `bgSolid`, `spotifyTint`, `spotifyGradient`. Local image/video blobs stay in Assets. A device without the media uses the existing gradient fallback. |
| Shared timing and training | `inspection`, `holdTime`, `callouts`, `precision`, `runningDigits`, `paceGhost`, `paceRef`, `confirmShortSolves`, `misfireMs`, `soundOnPB`, `metronome`, `metronomeBpm`, `relaySplitEach`, `multiphase`, `fmcMinutes`, `multiCount`, `allowedCases`, `bld`, `learn`, `learnNewPerSession`, `learnSlowFactor`, `pinnedSessions`, `puzzleColors`, `cubeColors`, `yellowTop` |
| Shared identity and content | `featuredReel`, `raceName`, `raceOwnSession`, `avatar` |
| Desktop and mobile independently | `showHint`, `scramblesOnly`, `swipeEdit`, `showBpa`, `focusMode`, `phasesCollapsed`, `metroOpen`, `metroPos`, `mouseTimer`, `density`, `timerSize`, `panelStyle`, `scrambleSize`, `cubeSize`, `smartCubeSize`, `smartCubeHints`, `smartCubeNet`, `sidebarWidth`, `sidebarText`, `timesSize`, `histAvgCols`, `statsAvgCols`, `tiles`, `widgetLayouts`, `cubePos`, `cubeOrbit`, `mascotOpen`, `mascotPos`, `mascotSize`, `showStats`, `statsCollapsed`, `showCube`, `showHistory`, `cubeView`, `hintFacelets`, `spotifyNowPlaying`, `showSpotifyPanel`, `virtualCamera`, `virtualSize`, `virtualTilt`, `virtualOrientation`, `settingsPresets` |
| Device, navigation and metadata | `settingsVersion`, `inspectionUpdatedAt`, `sessionId`, `event`, `mode`, `raceReturnSession`, `raceLastRoom`, `returnSessionId`, `virtualReturnSession`, `recentSessionIds`, `interactiveResizing` (editor open), `racePrefer` |
| Device, hardware and accessibility | `reduceEffects`, `motion`, `glass`, `solveAnimations`, `solveAnimationSpeed`, `smartCubeGyro`, `inputMode`, `sotdInput`, `raceInput`, `stackmatMic`, `stackmatMicLabel`, `keybinds`, `virtualLayout`, `virtualBindings`, `spotifyClientId`, `spotifyShareCard` |
| Device, camera and upload consent | `webcamReplay`, `webcamDevice`, `webcamLabel`, `webcamQuality`, `webcamSync`, `webcamCrop`, `webcamKeepOn`, `webcamKeep`, `webcamSound`, `webcamMic`, `webcamMicLabel`, `webcamUnmute`, `sotdShareAuto`, `sotdShareSound` |

Named presets can include layout. They follow the active profile, with
nested hardware preferences retained locally. Applying a preset is an
explicit edit. The separate Learn schedule, algorithm library, XP1,
Spotify tokens, browser-local preferences and backup formats keep their
existing storage. Historical username/displayName aliases used only as
read fallbacks remain local.

## Storage and conflict handling

1. The existing `settings` KV entry remains the effective view used by the
   timer and backups. Signed-in edits name their fields at the setter or
   direct mutation site. An IndexedDB read/write transaction stores the
   effective preferences and `_settingsV2:<uid>:<profile>` together. This
   separates the new outbox from old clients' FIFO operations. Guest saves
   keep their existing 220ms debounce. For accounts the debounce applies to
   transport. A device-only edit never schedules an upload.
2. On sign-in read the legacy settings and `users/<uid>/settingsV2` before
   any queue drain. Choose valid legacy preferences for missing scopes,
   filling holes with compatible saved local values or defaults. Ignore
   legacy grids, docks and absolute positions on mobile. No legacy record
   contains reliable device provenance. No startup migration write occurs.
3. On the first explicit edit of a scope, a Realtime Database transaction
   initializes only that scope with validated baseline fields at revision
   zero and applies the edit. The `initialized` marker freezes that baseline.
   Unmarked partial documents still fill missing fields from validated
   legacy and local values until the first edit in that scope.
   The three sibling nodes are `shared`, `desktop` and `mobile`. A phone
   only submits transactions to shared or mobile. Clients can legitimately
   own both device types, so the rules enforce account ownership and the
   app enforces form factor.
4. The transaction compares only edited fields and preserves all others
   from the current server document. A scope has version 2, a monotonic
   revision and `fields/<key>/{rev,op,json}`. JSON preserves null resets,
   empty arrays, empty objects and arbitrary nested map keys. Each field
   has a base revision and unique operation ID. Revisions come from the
   transaction, never a client clock. The first committed edit to a field
   wins a collision. A later local edit can follow its unacknowledged
   predecessor. Unrelated edits survive. A layout is one field because
   grid steps, bases, manual flags and collision-dependent boxes must
   agree. Two simultaneous changes within that field can conflict. The
   same rule applies to other object-valued settings.
5. The local overlay keeps unacknowledged edits visible. Delayed or
   duplicate documents cannot lower revisions. Only the matching operation
   ID is retired after a server result. Conflicts are retained in the
   account's local `conflicts` map and reported in the UI. There is no
   automatic replay of a losing edit. An explicit new choice after
   hydration can replace the winning field. Remote settings do not enter
   the generic KV uploader. Inspection timestamps remain for local/legacy
   compatibility, while account inspection changes use field revisions.
6. On reconnect, fetch the scoped server value before a transaction.
   Permission failures retain the outbox for authentication recovery or
   Sync Now. Sign-out stops uploads and callbacks are bound to the account.
   The persisted Firebase identity is a local journaling hint for offline
   launches only. It cannot authorize a network write. Existing solve and
   session merge behavior is unchanged, including the app's shared local
   history on a browser used with multiple accounts.

## Compatibility, rollout and recovery

- Deploy the reviewed database rules **first**, then the v209 app, after
  confirming the private paths and the existing signed-in avatar exception
  in a disposable emulator. Existing rules reject sibling nodes. Never
  replace live rules without comparing the current deployed rules. Nothing
  in this PR changes a live database or minimum app version.
- V208 and older tabs still read and write the legacy node. They cannot
  overwrite an initialized V2 scope. They can affect a scope that has
  never been initialized and do not see V2 edits. A preexisting bad
  legacy snapshot cannot reconstruct the user's historical intent.
  Recommend the existing idle-update `app.minVersion` gate only after the
  release is verified. Older tabs may have to refresh for new settings.
- The new client archives ambiguous legacy full sets and inspection
  subpath writes under `_legacySettings:<uid>:<operation>` and sends only
  unrelated paths from mixed entries. The local account record retains
  its original snapshot. These are private recovery records, outside the
  export and support payloads. Never post their contents in an issue.
- Roll back app assets and any raised version gate together. Leave the
  additive rules and private V2 data in place so a fixed client can
  resume. V208 will display its legacy view and will not receive newer
  edits. Do not copy a stale whole snapshot back or delete the queue,
  local database, V2 nodes or authentication state. If recovery is
  necessary, review the desired fields with the account owner locally
  before reapplying individual choices through the updated UI.

## Verification on Windows

The device test serves the actual app at `/` on loopback. It replaces the
Firebase transport with a shared in-memory test double, uses different
Playwright contexts for devices and runs the app's real IndexedDB code.
The rules suites use a separate local Realtime Database emulator. All
account, solve and session data in these checks is synthetic.

| Phone reopened after an offline Reduce Effects edit | Desktop timer before reopening | Desktop timer after reopening |
| --- | --- | --- |
| [v208 screenshot](device-settings-before.png) in Chromium. Also reproduced in Firefox and WebKit. | Row 40, top 396px | Row 20, top 236px. Theme, size and stats also reverted. |
| [v209 screenshot](device-settings-after.png) in Chromium. Also passed in Firefox, WebKit, installed Chrome and Edge. | Row 40, top 396px | Row 40, top 396px. Ice, 185% and visible stats remained. Zero pending edits and zero phone settings writes. |

The five browser runs also covered phone-first and desktop-first accounts,
second devices, tabs, rotation and resizing, both reconnect orders, shared
Appearance controls in both directions, legacy queue recovery and account
switching. They checked timer start/stop, +2, DNF, session changes, backup
and equality of the serialized solve and session records across settings
changes. The test uses 1440×900 and 1920×1080 desktops, 390×844 and 360×800
touch viewports, a tablet and widths around compact breakpoints.

Chromium also launched offline through the real service worker with guest
settings and a persisted test identity. A separate local upgrade check
served v208 and then v209 at the same origin, reloaded offline and retained
the test theme, timer size and solve. Physical phones, installed standalone
PWAs, production authentication and live database traffic were not tested.
WebKit here is Playwright WebKit. No production data was needed.

### Running the checks

Install dependencies with `npm ci --ignore-scripts --no-audit --no-fund`
and install the matching Playwright engines. The default device test runs
Chromium, Firefox and WebKit. Add installed channels as shown in PowerShell.

```powershell
node --test --test-concurrency=3 "js/*.check.mjs"
npm run test:settings-sync
$env:TAGDA_BROWSER_CHANNELS = 'chromium,firefox,webkit,chrome,msedge'
npm run test:device-settings
npm run test:device-settings -- --repro-only
node --check js/main.js
node --check js/sync.js
node --check sw.js
git diff --check
```

To compare with v208, run the new script by absolute path from a clean
checkout of ab36b95, with `--baseline` and the three default engines.
Screenshots are written to `audit-qa/` in the working directory.
For other browser scripts point `TAGDA_TEST_URL` to a local static server
at the project root. Use only a disposable emulator for rules checks.

```powershell
$env:RTDB = 'http://127.0.0.1:9418'
npm run test:sync-rules
npm run test:smart-cube-rules
npm run test:stats-share-rules
node tools/verify-inspection-sync.mjs
npm run test:background-ui
npm run build:smart-cube
npm run build:moyu -- audit-qa/moyu-upstream
```

The MoYu build used a local checkout of poliva/smartcube-web-bluetooth
at 2077416d6c828ec926dee424cf1bbfe4c0f25a47 with dependencies installed.
Both builds reproduced the tracked vendor files. Syntax and whitespace
checks passed.

All 189 Node tests passed (176 original and 13 new). The emulator passed
125 assertions (33 sync, 12 smart cube and 80 stats sharing), including
owner access, denial for other users and the bounded avatar read exception.
The separate inspection probe and #260 background UI checks passed.
Across the 28 package test scripts outside the Node unit groups, 24 passed
and four failed. Each failure was reproduced on a clean v208 tree.

| Script | Result on both revisions |
| --- | --- |
| `npm run test:site` | 36/43. Short-height preview settling, landscape stats peek, touch coffee prompt, SOTD board bounds and custom scramble reload with follow-on relay and page-error failures. Tools including reconstruction passed 7/7, network 10/10 and settings 4/4. |
| `npm run test:replay-seeking` | The rotation sample missed active playback. Stopped state and final position passed. |
| `npm run test:smart-cube-demo` | At 360×617 the stats rail had zero height. |
| `npm run test:gan-carry4-upgrade` | Timed out waiting for the updated worker to claim the page. The fixture expects a historical cache version. The independent v208 to v209 launch check above passed. |
