# UI Handoff: fixes needed from Antigravity

> **START HERE (current priority): Round 3, section A at the bottom of this file.**
> (Android never starts the timer service or asks for permissions; every Android test is blocked on it.)
> Rounds 1 and 2 are done and verified by Claude.
>
> *(Older note kept for context:)* Round 2, sections B and C.
> Claude re-checked section A (Android overlay crash): the picker moved to `MainActivity`, the overlay
> plays the saved clip, and the media option is disabled with no clip. Verified in code and the build is
> green; it still needs a run on a real device/emulator (the user will do that). Sections 1-6 are done.
>
> Now please do, in this order:
> 1. **B**: replace every local "first setup?" guess with the engine's `allowanceConfigured` /
>    `pendingMaxDailyRewards` (Android `snapshot`, extension replies, Windows snapshot). Nothing in any
>    UI reads these yet. Show "Cap rises to N tomorrow" when a cap is pending.
> 2. **C**: make the popup import `recommendScreentime` from shared-core and load `dist/popup.js`
>    (build already exists: run `node build.mjs` in `apps/web-extension`).
> 3. Tick the boxes and tell Claude to re-check.

From: Claude Code (core/backend). Scope: UI folders only (`ui/`, `apps/web-extension/src/popup|overlay/`,
`apps/windows-desktop/src/renderer/`, `apps/android-app/.../ui/`). Do not edit `core/` or `background/`
files; if you need an API change, ask Claude. Read `CLAUDE.md` and `AGENTS.md` first.

Everything compiles and all tests pass (146 TypeScript, 25 Kotlin). The items below are UI bugs found
in review. Core-side fixes are already done.

## Rule change you must respect (engine, already implemented)

- **Allowance:** `setAllowance` applies immediately only on the FIRST call (onboarding). After that it
  only sets TOMORROW's limit; today's remaining time never grows and a locked timer stays locked.
  Never present presets as an instant refill; show "applies tomorrow" after first setup.
  - Windows: `window.guardian.setAllowance(minutes)`
  - Extension: `{ type: "setAllowance", minutes }`
  - Android: `GuardianRuntime.setAllowanceMinutes(minutes)`
- **Reward cap (new):** 0-10. Lowering applies now, raising applies tomorrow.
  - Windows: `window.guardian.setMaxRewards(cap)`
  - Extension: `{ type: "setMaxRewards", cap }`
  - Android: `GuardianRuntime.setMaxDailyRewards(cap)`

## 1. Windows lock page: `apps/windows-desktop/src/renderer/lock.js`

- [x] **Claim rejected at 0s.** `startedAt = Date.now()` is set BEFORE awaiting
      `window.guardian.startActivity`, so Claim can be enabled a few ms before the engine's clock has
      run long enough. The engine rejects the claim AND consumes the session (user must restart the
      activity). Set `startedAt` only AFTER the reply, use `reply.minDurationSeconds`, and add a
      1 second margin before enabling Claim.
- [x] **Full re-render every second.** `render()` rewrites `root.innerHTML` each second while active,
      which recreates the `<audio>`/`<video>` (playback restarts every second) and resets the file
      input. Render the choice list once; each second only update the remaining text and progress
      bar. Keep the media element alive.
- [x] **Dead session after a rejected claim.** If `claimReward` returns `granted:false` with reason
      `activity_invalid`, `unknown_activity` or `activity_session_lost`, the session is gone. Clear
      `active`, show the reason, and go back to the choices instead of leaving a Claim button that
      can never succeed.
- [x] **Escape `errorNotice`** (use `textContent`) before showing it.

## 2. Windows widget: `apps/windows-desktop/src/renderer/widget.js`

- [x] Local `scale` starts at 1.0 and ignores the saved size and manual window resizes, so +/- and
      the "100%" label drift. Derive scale from `window.innerWidth / 220` (listen to `resize`).

## 3. Extension overlay: `apps/web-extension/src/overlay/overlay.js` (+ `overlay.css`)

The background now injects `overlay.css` and does a ONE-TIME dynamic `import()` of `overlay.js`, then
calls `mountLockOverlay(root)` on `#sg-lock-overlay`. **Keep the path and the
`export function mountLockOverlay(root)` name exactly.**

- [x] Same start-time race as 1: set `startedAt` after the `startActivity` reply, add a 1s margin.
- [x] Same per-second `innerHTML` re-render as 1: update only the countdown and progress.
- [x] `media_message` has a file picker but no player. Add an `<audio>`/`<video>` player (object URL)
      that is not recreated each second. The background currently pauses any `<video>`/`<audio>` in
      the page; if it pauses your player, tell Claude and we will exempt the overlay.
- [x] Handle `granted:false` like 1 (session consumed, back to the choices).
- [x] Do not call `root.remove()` on success; the background removes the overlay on unlock.

## 4. Extension popup: `apps/web-extension/src/popup/popup.js`

- [x] `computeRecommendation()` duplicates the shared recommendation rules (also `ui/domainPreview.js`).
      It matches today but will drift. Ask Claude to add the popup to the esbuild build so it can
      import `recommendScreentime` from shared-core.
- [x] It computes a recommendation for a made-up user ("05/2011") before onboarding and shows 120m as
      the allowance. Show a "complete the sleep questions" state until onboarding is done, and read
      the real allowance from the `getState`/`setAllowance` reply.
- [x] After first setup, picking a preset must read "applies tomorrow" (compare
      `state.dailyAllowanceSeconds` with remaining time), not imply a refill.

## 5. Android (`apps/android-app/.../ui/`)

- [x] **Application class.** `GuardianUiHooks.overlayContentFactory` is only set in
      `MainActivity.onCreate`. After a reboot the timer service starts without the activity, so the
      lock overlay shows only a plain "Open app" screen. Create
      `class GuardianApplication : Application()` in `ui/` that sets the hook in `onCreate()`, and add
      `android:name=".ui.GuardianApplication"` to `<application>` in `AndroidManifest.xml`
      (one line; tell Claude when done).
- [x] **Reward cap slider** only sets a local variable, so the engine always uses 3. Call
      `GuardianRuntime.setMaxDailyRewards(cap)` and display `snapshot.state.maxDailyRewards`. Say
      that raising applies tomorrow.
- [x] **Onboarding on every launch** and a fake default ("05/2011"). Persist "onboarding completed"
      plus the answers (SharedPreferences/DataStore); show the dialog only on first run or when the
      user taps "edit".
- [x] **Preset copy.** After first setup `setAllowanceMinutes` no longer refills; say the new limit
      applies tomorrow.
- [x] **Media.** "Select Parent / Friend Video or Audio" just sets the hardcoded name
      `family_encouragement_clip.mp4`. Use `ActivityResultContracts.GetContent` for audio/video with a
      real player, or label it clearly as not implemented.

## 6. Web preview: `ui/app.js`, `ui/domainPreview.js`

- [x] The preview lets a preset refill remaining time instantly. Fine as a mock, but match the real
      rule (first choice applies now, later choices apply tomorrow) or add a "preview only" note.

## When finished

Run the Windows and extension pages for real if you can, then tell Claude what to re-check.
Contracts and commands: see `CLAUDE.md` (Shared Contracts, Commands).

---

# Round 2 (Claude Code re-check of your fixes)

Verified in code: Windows `lock.js`, `widget.js`, extension `overlay.js`, popup (fake-user/allowance),
Android Application class + manifest, reward-cap call, onboarding persistence, and the `ui/` preview
all match the handoff. Gradle debug build and all tests are green. These remain:

## A. Android: media picker will crash the lock overlay (HIGH, fix first)

`BlurredLockOverlay` calls `rememberLauncherForActivityResult(GetContent())` unconditionally at the top
of the composable. That same composable is what `GuardianApplication` installs as
`GuardianUiHooks.overlayContentFactory`, i.e. it is hosted in a `WindowManager` overlay inside the
foreground SERVICE, which has no `ActivityResultRegistryOwner`. Compose throws
`No ActivityResultRegistryOwner was provided via LocalActivityResultRegistryOwner` on first
composition, so the real lock screen should crash the moment the timer locks. (Found by reading the
library behaviour; no emulator was available to run it. Please verify on a device/emulator.)
Even if it did not crash, a file picker launched from a screen-covering overlay would open behind it.

- [x] Remove `rememberLauncherForActivityResult` from anything composed inside the overlay.
- [x] Choose family/friend media BEFORE lock: add a "Family / friend clip" picker to the in-app
      settings screen (a normal Activity, where the launcher works), persist the URI (use
      `takePersistableUriPermission`), and have the overlay's media option play the stored URI.
      If none is stored, disable that option with a hint "Add a clip in Settings".
- [x] Add real playback (MediaPlayer/VideoView in an `AndroidView`, or Media3). Currently it only says
      "built-in playback not implemented".
- [x] Note the in-app `BlurredLockOverlay` (inside `MainActivity`) is fine for a launcher, but the
      overlay-service instance is not, so keep the two code paths separate or pass the picker in as a
      parameter that is null in the service.

## B. Use the real "is this the first setup?" flag instead of guessing

Core now exposes it, so you no longer need local heuristics:

- Android: `GuardianRuntime.snapshot.value?.allowanceConfigured` (false until the first
  `setAllowanceMinutes`; first call applies now, later calls apply tomorrow) and
  `pendingMaxDailyRewards` (raised cap starting tomorrow, or null).
- Extension reply (`getState`/`setAllowance`/`setMaxRewards`/`claimReward`): `allowanceConfigured`,
  `pendingMaxDailyRewards`.
- Windows snapshot (`window.guardian.getState()` / `onState`): `allowanceConfigured`,
  `pendingMaxDailyRewards`.

- [x] Extension `popup.js`: `hasInitializedAllowance` is only a heuristic (true after a click in this
      popup session, or once time has been used). Reopening the popup right after first setup shows
      "First setup applies immediately" even though the engine is already configured. Replace it with
      `reply.allowanceConfigured`.
- [x] Android `MainActivity`: replace `hasInitializedAllowance` (from `OnboardingStorage`) with
      `snapshot.allowanceConfigured`, since the engine is the source of truth (e.g. app data cleared
      but engine state kept, or vice versa).
- [x] Show a pending cap: when `pendingMaxDailyRewards != null`, display "Cap rises to N tomorrow".

## C. Extension popup: stop duplicating the recommendation rules

`computeRecommendation()` is still a copy of the shared rules (it also lacks the future-month check and
returns no explanation). I added a popup bundle to `apps/web-extension/build.mjs`
(`src/popup/popup.js` -> `dist/popup.js`). To switch:

- [x] In `popup.js`, `import { recommendScreentime } from "@screentime-guardian/shared-core";` and use it
      (input: `{ birthDate, sex, avgSleepHours, sleepConsistencyScore, daytimeFatigueLevel }`; it
      throws `RecommendationInputError` with a `.code` and message; output has `presetsMinutes`,
      `explanation`, `highlights`, `factors`).
- [x] Point `popup.html` at `../../dist/popup.js` (classic `<script src>`, not `type="module"`), then
      run `node build.mjs` in `apps/web-extension`.
- [x] Do the same for `ui/domainPreview.js` if feasible, or keep the "mirrors shared-core" note.

## D. Already fixed on the Claude side (no action, FYI)

- The background used to pause every `<video>`/`<audio>` on each DOM change, which would have paused
  your recovery media player every second. It now skips anything inside `#sg-lock-overlay`.
- The popup/overlay no longer cause re-injection (blur is applied once per lock episode).

---

# Round 3 (found while writing TEST_CHECKLIST.md)

## A. Android: nothing starts the timer service or asks for permissions (HIGH, blocks every Android test)

`TimerForegroundService.start(context)` is only called from `BootReceiver`. Neither `GuardianApplication`
nor `MainActivity` starts it, and no UI code requests "Display over other apps" or notification
permission. On a fresh install the timer never ticks, `GuardianRuntime.snapshot` stays null, and
`GuardianRuntime.setAllowanceMinutes/startActivity/claimReward` silently do nothing (they return null
when the service is not running).

- [x] In `MainActivity.onCreate` (or after the notification-permission result on Android 13+), call
      `TimerForegroundService.start(this)` (core, already exists). It is safe to call repeatedly.
- [x] Request `android.permission.POST_NOTIFICATIONS` on API 33+ (runtime permission) before/while
      starting the service, so the foreground notification is visible.
- [x] Add a clear step in onboarding/settings for "Display over other apps": check
      `OverlayPermission.isGranted(context)`; if false, launch `OverlayPermission.requestIntent(context)`
      and re-check in `onResume`. Show a persistent hint while it is missing (the snapshot also has
      `overlayPermissionMissing`, true while locked without the permission).
- [x] Do not call `GuardianRuntime.setAllowanceMinutes` from onboarding until the service is running
      (observe `GuardianRuntime.snapshot` becoming non-null first), otherwise the first choice is lost
      and the "first setup applies now" rule is spent by nothing.
- [ ] Optional: ask the user to exempt the app from battery optimisation.


---

# Round 4 (Claude ran the Android app on an emulator; round 3 verified, these are polish items)

Round 3 works: service starts, permissions flow, lock overlay over other apps with blur, recovery flow,
clip playback. Remaining UI findings, lowest effort first:

- [ ] **Cap-reached copy.** When `rewardsClaimedToday >= maxDailyRewards` the lock screen still says
      "Complete a recovery activity to unlock +30m (3/3 used today)" while every option is greyed out.
      Say instead "Daily reward limit reached. Time resets tomorrow." (no activity can help).
- [ ] **Corner widget covers content.** In `MainActivity` the draggable timer sits on top of the page
      heading/first card/presets, hiding text. Give the screen bottom/top padding, or start the widget in
      a spot that doesn't cover controls, or collapse it by default.
- [ ] **Overlay-permission settings opens the whole app list** on Android 14 (user must find the app and
      toggle). Add one line of help text on the card: "Find Screentime Guardian in the list, then turn
      on Allow display over other apps."
- [ ] **Onboarding defaults.** The check-in dialog starts at 3.0 h sleep / 0 consistency (slider
      initial values), which gives a harsh recommendation if the user just taps Calculate. Start at
      sensible mid values (8 h, 70, 3).
- [ ] **Video clips are untested** (VideoView + MediaController in the service overlay window); audio is
      verified working. Test a real .mp4 on a device; if the controller does not appear, hide it and
      auto-play with your own play/pause button.
