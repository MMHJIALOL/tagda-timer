# Wrapped 2026 release checklist

This directory is a local progress room. Its generated records are fictitious. It imports only the recap renderer, calculations, and share helpers. It must not import the timer, sync, preferences, or account modules. The preview and QA browser harness are excluded from both hosting systems using the root asset ignore files.

## Before asking for approval

- Open this preview in a fresh browser and complete the sample story at desktop and mobile widths. Verify Next, Back, Escape, keyboard navigation, focus restoration, swipe, high contrast, and no overflow at 320 CSS pixels. Try the share/download controls, and verify that opens and dismisses make no other data changes.
- Test the actual timer entry separately, with disposable profiles and isolated sync. Make sure a guest empty state stays empty and a populated guest recap uses only that browser's records. For signed-in profiles, verify that the signed-in cache scope is used, sign-out drops the account recap, and partial/offline data is labeled. Do not use the owner's live profile to seed, merge, delete, or reset any solves.
- Run metrics, browser integration, and baseline timer/layout checks. Include mixed events, penalties, DST and year rollover, no-credit for an unplayed series, no previously unsynced solves written or synced, and stale recap handles closed on auth changes.
- Ensure the downloaded PNG contains only recap values intended for sharing. It may carry the display name shown on the cover. Never include account email, photo, IDs, solve timestamps, or hidden metadata unless explicitly approved. Canceling native share must not trigger a second share or unwanted download.
- On a clean load of the normal timer, check that no Wrapped-only import, stylesheet, image, or deferred recap calculation is pulled in before the visitor opens it. Compare scramble ready / first usable paint against the base build. Do not add network back to the timer hot path.
- Change the production HTML's app entry version with any entry-point change so the existing service worker notices the new deploy. Be explicit about offline behavior: lazy-loaded recap assets are cached after the first online open; a first-ever recap open while offline needs unambiguous failure handling unless those assets are intentionally precached. Do not clear browser data to refresh code.
- Validate packaging separately: deployed-host routes for this synthetic preview and tools/verify-wrapped.cjs must return 404 in the preview deployment, while real Wrapped modules and styles return 200. Check both cold and warmed service worker against the deployed branch preview. Verify the worktree contains no private records or personal profile paths.
- Open a pull request for review; no direct push to the main branch, deployment or merge without the agreed approval. Roll back code via the PR/deploy, never by clearing a visitor's IndexedDB.

Local commands:
`node --test js/wrapped-metrics.check.mjs` and `node tools/verify-wrapped.cjs` (QA harness, with local server on port 8765).
