# Changelog

All notable changes to **Screentime Guardian** are documented in this file.

## (v0.1.0) — Initial Cross-Platform Release

### Core & Architecture
- Implemented `packages/shared-core` (`recommendationEngine`, `timerStateMachine`, `antiCheat`, `guardianEngine`) with `149` passing Vitest tests and shared JSON parity vectors.
- Ported the core engine, clock guard, and recommendation engine to Kotlin (`apps/android-app/.../core/`) with JUnit parity tests, `TimerForegroundService`, `LockOverlayController`, and `GuardianRuntime` (`StateFlow` / `SharedFlow`).
- Implemented Electron-free Windows services (`timerService`, `cornerWindowService`, `lockOverlayService`, `stateStore`) and Chrome MV3 background service worker + page blur injection.
- Added engine-enforced `allowanceConfigured` (first setup applies now; later changes apply tomorrow) and `pendingMaxDailyRewards` (`0–10` cap; lowering applies now, raising applies tomorrow).

### Frontend UI
- **Shared Web UI (`ui/`):** Built Sleep & Age onboarding modal, Analysis screen with `10m`–recommended presets, draggable/scalable corner timer widget, and blurred 5-choice Recovery Hub with local preview server.
- **Web Extension (`apps/web-extension/src/`):** Built MV3 popup (bundled via esbuild with `@screentime-guardian/shared-core`) and `#sg-lock-overlay` recovery hub with persistent audio/video playback and anti-cheat countdowns.
- **Windows Desktop (`apps/windows-desktop/src/renderer/`):** Built `widget.html` (window-size-derived scaling + corner snap) and `lock.html` (1s margin + persistent media player + dead-session handling).
- **Android Jetpack Compose (`apps/android-app/.../ui/`):** Built Material 3 theme, `GuardianApplication` overlay hook registration, `MainActivity` service startup + `POST_NOTIFICATIONS` + `OverlayPermission` flow, `SharedPreferences` onboarding & family media clip picker (`OpenDocument` + `takePersistableUriPermission`), draggable `CornerTimerWidget`, and `BlurredLockOverlay` with `VideoView`/`MediaPlayer` playback.

### Credits
- **Ethan Bonser** — **ChillVibez Studios**
