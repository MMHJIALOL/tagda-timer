# Background appearance: December 25–26, 2026

## Reports

An Android user reported the animated background becoming gray after changing
colors (including red and cyan), and appearing blurred at Blur=0px. A fresh
browser initially responded to the blur control but became gray after changing
colors; reinstalling/signing in again did not remedy their appearance.
Separately, the site owner reported intermittent vertical lines across the
new animated backgrounds added in PR #259. They reproduced colors successfully
in Zen and on their own phone.

## Confirmed settings issues

- Saturation zero makes every shader grayscale by design, independent of accent
  colors; the surrounding UI remains colored. It is a stored account preference.
  There is no evidence that this user's saturation was zero; the reported zero
  concerned **Blur**, a separate setting. Do not reset custom settings or solves.
- Cells and several soft effects render at half CSS resolution with soft shading
  even at Blur=0, where no CSS blur filter is applied. Half-resolution sampling
  can be noticeable on high-DPI phones.
- The latest background catalog/picker commit (1593c23 / #259) does not change
  existing shader color logic. Pattern selection changes only bgShader; color
  selection changes the accent and clears the album preset flag.
- The settings save waits 220ms before taking a snapshot. An incoming old
  account-settings snapshot could overwrite an unsaved local background edit
  during that window; the eventual save would persist the old value. This race
  was reproduced with synthetic incoming settings only.
- Cloud settings application updated the rendered background but not controls
  already mounted in Appearance. Thus a zero blur label and live nonzero blur
  could coexist after an incoming update.

## Implementation

Protect individual, explicit pending background edits until their local write
commits, including newer edits arriving while an older write is in progress.
Unrelated settings continue through normal merge behavior. Later remote edits
remain valid. Incoming changes that actually affect background settings refresh
the open Appearance controls, preserving search and scroll and disposing any old
pattern picker.

No database schema, solve history, account data, synchronization transport,
authentication, or stored-settings migration is changed. Existing intentional
monochrome and blur settings are preserved.

## Reproduction and verification

On an isolated localhost page with a fresh browser context, open Appearance.
Set a gray background / nonzero blur as a synthetic incoming settings change.
Move the real Saturation slider to 1.00 and Blur slider to 0, then inject an
old settings snapshot before the 220ms write. Verify the new choices remain
in the visible controls, CSS, and IndexedDB. Confirm subsequent remote updates
still apply and search remains intact. External requests are blocked; no actual
account is involved. Run:

- npm ci --ignore-scripts
- npm run test:appearance-sync
- npm run test:background-ui (installed Google Chrome and Microsoft Edge by default)
- Set TAGDA_BROWSER_CHANNELS=chromium,firefox,webkit when those Playwright browsers are installed.

Tested fresh mobile-sized 390×844 contexts at DPR 3 in Google Chrome and
Microsoft Edge; both passed. 34 unit tests covering appearance, background
picker, settings presets/search, sync queue and timer passed. The full unit suite also passed 176/176.

## Remaining limits

A physical Android GPU/browser, that user's actual settings snapshot, and a
real signed-in account were not available for this reproduction. The confirmed
race and stale-controls fixes should not be represented as proof of that user's
precise root cause. A separate browser test sampled newly added effects for
full-height seams. The initial Chromium/WebKit sample (seven shaders, eight timestamps per engine) reproduced none. A later Windows matrix took 84 raw frames: all seven new shaders, four mobile states (including rapid rotation/resize and blur), across Chrome 159, Firefox 153 and WebKit 26.5. No suspect narrow full-height column was measured and every canvas viewport matched its framebuffer. Chrome used an actual hardware-accelerated RTX 3050 (D3D11). An additional 28 GPU Chrome compositor screenshots (all seven shaders across four viewport sizes) showed no abnormal 1-, 3-, or 6-pixel-wide column spanning more than 70% of the screen height. Two WebKit ResizeObserver loop warnings occurred under intentionally extreme rapid resizing, without a measured defect.
Do not change shader visuals speculatively or claim a vertical-line fix on
that basis. If intermittent lines persist, gather the exact selected pattern,
phone/browser/OS and a screenshot or short screen recording with background
motion visible. A comparison at zero blur, normal saturation and reduce-effects
toggle can distinguish a sampling/compositing artifact from correct geometry.

A distinct, broader cross-device hazard was separately reproduced: reconnecting with a stale queued whole-settings snapshot can roll back a desktop preference before the phone downloads the latest state. That requires its own sync design and is outside this patch; this change protects local background edits before their debounced write commits.
