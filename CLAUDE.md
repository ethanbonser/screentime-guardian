# CLAUDE.md

## Project Structure
- `packages/shared-core/src/types.ts` — Shared types (`AgeGroup`, `TimerStatus`, `RecoveryChoice`, `SleepAssessmentInput`, `ScreentimeRecommendation`, `TimerState`).
- `packages/shared-core/src/recommendationEngine.ts` — `MM/YYYY` age parsing, sleep/sex adjustment rules, preset generation (10-minute minimum up to recommended hours), and analysis summary.
- `packages/shared-core/src/timerStateMachine.ts` — Countdown ticks, status transitions, `+30` minute reward grants, and daily reward cap enforcement.
- `packages/shared-core/src/antiCheat.ts` — Clock tampering checks, minimum activity duration locks, and reward validation.
- `packages/shared-core/src/guardianEngine.ts` — `GuardianEngine`: clock guard + timer reducer + activity/reward bookkeeping + JSON snapshot. Every platform drives this (TS platforms import it; Android has a Kotlin port).
- `packages/shared-core/tests/` — Unit and state-machine test suites.
- `apps/windows-desktop/src/core/` — Electron-free services (DI'd): `timerService`, `cornerWindowService` (+`geometry`), `lockOverlayService`, `stateStore`, `ipcContract`. `src/main/` is the thin Electron wiring (`main.ts`, `preload.ts`).
- `apps/android-app/app/src/main/java/com/screentimeguardian/app/core/` — Kotlin port of the engine, `RecommendationEngine`, `TimerForegroundService`, `LockOverlayController` (blur), `OverlayPermission`, `GuardianRuntime` (`StateFlow` bridge for Compose), `GuardianUiHooks` (UI injects overlay content).
- `apps/web-extension/src/background/` — `controller.ts` (chrome-free logic), `serviceWorker.ts` (chrome wiring), `blurInjection.ts`, `messages.ts`. `manifest.json` expects the UI agent's `src/popup/popup.html`.
- `ui/` — Shared UI components and screens.

## Key Invariants
- Minimum timer duration is always `10` minutes (`minAllowedMinutes: 10`).
- Reward grant per completed recovery activity is always `30` minutes (`rewardMinutesGrant: 30`), subject to `rewardsClaimedToday < maxDailyRewards`.
- When `remainingSeconds` reaches `0`, status transitions to `locked` and stays locked until a valid recovery activity completes or a new allowance/reward is granted.
- Never allow instant completion of chores, activities, breaks, media playback, or brain games.


## Architecture Decisions
1. **One engine, many hosts.** All timing/anti-cheat rules live in `GuardianEngine`; platforms only supply a `ClockSample` (`wallMs`, `monotonicMs`, optional `bootId`) and react to effects. Android's Kotlin files are a line-for-line port; parity is enforced by `packages/shared-core/tests/fixtures/timer-vectors.json`, read by both the Vitest and the JUnit tests. **Change the TS reducer => update the Kotlin port and the vectors.**
2. **Pure reducer.** `reduceTimer(state, event) -> { state, effects }` never mutates. Time is in `remainingSeconds`. Events: `tick`, `grant_reward`, `new_day`, `set_allowance` (10 min floor), `configure`.
3. **Trusted clock.** Elapsed time is charged from the monotonic delta (capped at 60s per gap), never from the wall clock. When the wall clock moves backwards/forwards against the monotonic clock, the engine records a tamper event, keeps a `clockOffsetMs`, and derives the day key from `wall - offset`, so setting the clock to "tomorrow" cannot reset the day or the reward cap. Rewards are refused for 10 min after a tamper event.
4. **Engine owns activity start times.** UIs call `startActivity(id, choice)` and later `claimReward(id)`; the engine measures the duration. Minimum durations: chore 5m, activity 5m, break 3m, media_message 1m, brain_game 90s + 5 interactions; global floor 30s. One claim per activity id, 60s cooldown, `rewardsClaimedToday < maxDailyRewards` (default 3).
4b. **No free refills.** `setAllowanceMinutes` applies immediately only for the FIRST choice (onboarding). Afterwards it sets tomorrow's limit; today's remaining time can shrink but never grows, and a locked timer stays locked. `setMaxDailyRewards(0..10)`: lowering applies now, raising applies at the next day rollover (`pendingMaxDailyRewards`). UIs must not promise an instant refill when the user picks a preset or raises the cap; use the `appliedNow` result / show "applies tomorrow".
5. **Sleep/idle is not screen time.** Hosts call `engine.rebaseClock(sample)` after OS resume / screen-on / browser idle so gaps are neither charged nor flagged. Known limit: a clock change made *during* sleep is not detected. Extension workers restart constantly, so they use `bootChangeElapsed: "wall"` and flag any >3 min active gap as a jump.
6. **Recommendation is transparent.** Baseline minutes by age (kid <=5: 60, 6-8: 90, 9-12: 120; teen 13-15: 150, 16-17: 180; adult: 240; under 2: 10) x sleep-duration x consistency x fatigue multipliers (clamped 0.45-1.05), rounded to 5 min, min 10. Sex only nudges the sleep *target* by +0.25h for females aged 13+. Guideline wording, not medical advice.
7. **Platform seams.** Windows: services take interfaces (`WidgetWindowLike`, `DisplayLike`, `StateStore`) so they are unit-tested without Electron; blur = Windows 11 acrylic `backgroundMaterial`. Android: `TYPE_APPLICATION_OVERLAY` + `FLAG_BLUR_BEHIND` (API 31+, scrim fallback), foreground service type `specialUse`. Extension: `chrome.alarms` (30s) + `chrome.idle`, state in `chrome.storage.local`, blur via `chrome.scripting.executeScript` of a `backdrop-filter` overlay.

## Kotlin / Jetpack Compose Conventions (Android)
- Package `com.screentimeguardian.app`; Kotlin 2.0, minSdk 26, compile/target SDK 35, JVM 17. `core/` = logic + services (this agent); `ui/` = Compose screens (Antigravity). **`core/` must never import from `ui/`**; the UI imports `core/` only through `GuardianRuntime`, the data classes, and `GuardianUiHooks`.
- State flows one way: service -> `GuardianRuntime.snapshot` (`StateFlow`) -> Compose via `collectAsState()`. Composables send intents back through `GuardianRuntime` commands; they never mutate timer state or measure activity durations themselves.
- Core data types are immutable `data class`es / `enum class`es with a `wire` string equal to the TypeScript value (`"locked"`, `"media_message"`, ...). Keep wire strings identical to `types.ts`.
- Time is `Double` seconds (`remainingSeconds`), clocks are `Long` ms. Use `SystemClock.elapsedRealtime()` for monotonic time, never `System.currentTimeMillis()`, when measuring durations.
- Commands are main-thread only. The service owns the engine; do not keep a second `GuardianEngine` in the UI.
- The lock overlay is a Compose view inside a `WindowManager` window, so `LockOverlayController` supplies the lifecycle/saved-state/ViewModelStore owners. `GuardianUiHooks.overlayContentFactory` is read every time the overlay shows and the overlay is rebuilt if the hook appears later. **The UI layer must install the hook from an `Application` subclass (not only `MainActivity.onCreate`)**, otherwise after a reboot the overlay falls back to plain text with an "Open app" button until the activity has run once. If you add one, register it as `android:name` in the manifest.
- Anything numeric in `RecommendationEngine`, `TimerStateMachine`, `ClockGuard`, `GuardianEngine` is a **port** of the TS file of the same name: change both, regenerate vectors (see Commands), and keep the JUnit parity tests green.
- Tests: JUnit4 in `app/src/test/` (pure JVM, no Robolectric). Fixtures are shared with TS via `sourceSets["test"].resources.srcDir("../../../packages/shared-core/tests/fixtures")`.

## Shared Contracts (change deliberately, tell the UI agent)
- `packages/shared-core/src/types.ts` — all shared types and constants.
- Windows IPC: `apps/windows-desktop/src/core/ipcContract.ts` (`IPC` channels, `window.guardian` API from `preload.ts`). Lock/widget pages: `src/renderer/lock.html`, `src/renderer/widget.html`.
- Extension messaging: `apps/web-extension/src/background/messages.ts` (`GuardianMessage` -> `GuardianReply`, now including `setMaxRewards`; overlay element id `sg-lock-overlay`). While locked, the background injects `src/overlay/overlay.css` (insertCSS) and loads `src/overlay/overlay.js` via a one-time dynamic `import()` into `#sg-lock-overlay`, calling its exported `mountLockOverlay(root)`; it is declared in `web_accessible_resources`. Keep that export name and file path.
- Windows IPC also has `setMaxRewards(cap)`; Android `GuardianRuntime.setMaxDailyRewards(cap)`.
- Android UI bridge (Compose): `GuardianRuntime.snapshot: StateFlow<TimerSnapshot?>` (`collectAsState()`), `GuardianRuntime.effects: SharedFlow<List<EffectType>>`, commands `setAllowanceMinutes` / `startActivity` / `claimReward`, plus `GuardianUiHooks.overlayContentFactory`; manifest expects `com.screentimeguardian.app.ui.MainActivity`. Onboarding calls `RecommendationEngine.recommend(...)`.
- Engine snapshot JSON (`EngineSnapshot` version 1) is shared by TS and Kotlin.

## Commands
- Install: `npm install` (set `ELECTRON_SKIP_BINARY_DOWNLOAD=1` if you only need types/tests)
- Tests (all TS): `npm test`  (`vitest run`; shared-core in `packages/shared-core/tests/`, plus `apps/**/src/**/*.test.ts`)
- Typecheck: `npm run typecheck`
- Build extension: `npm run build:extension` -> `apps/web-extension/dist/serviceWorker.js`
- Build desktop bundles: `npm run build:desktop` -> `apps/windows-desktop/dist/`
- Android unit tests (PowerShell, from `apps/android-app`): set `JAVA_HOME` to Android Studio's `jbr`, `ANDROID_HOME` to the SDK, then run a Gradle 8.9+ binary: `gradle :app:testDebugUnitTest --console=plain`. No Gradle wrapper is checked in yet. Reports: `app/build/reports/tests/testDebugUnitTest/index.html`.
- Regenerate TS<->Kotlin recommendation vectors (only when the engine changes on purpose): `UPDATE_VECTORS=1 node node_modules/vitest/vitest.mjs run recommendationVectors`, then update `RecommendationEngine.kt` and rerun both suites.
- **Windows path quirk:** this repo lives in a folder containing `&`, which breaks npm's `.cmd` shims (`npx`, `npm test` can fail). Run tools through node instead: `node node_modules/vitest/vitest.mjs run`, `node node_modules/typescript/bin/tsc -p <tsconfig>`, and run each app's `build.mjs` from inside that app's folder.
