# Screentime Guardian (v0.1.0)

A cross-platform screentime timer and healthy-recovery system spanning **Windows Desktop** (Electron), **Android** (Jetpack Compose / Material 3), and a **Web Browser Extension** (Chrome MV3), backed by a shared TypeScript/Kotlin core engine.

---

## Features

- **Sleep & Age Recommendation Engine:** Parses `MM/YYYY` birth dates, classifies users (`kid`, `teen`, `adult`), factors in optional sex and sleep metrics (`avgSleepHours`, `sleepConsistencyScore`, `daytimeFatigueLevel`), enforces a 10-minute floor, and generates daily limit presets.
- **Movable, Scalable Corner Timer Widget:** Compact `HH:MM:SS` countdown badge that snaps across screen corners, scales in size, and displays distinct `allowed`, `warning`, and `locked` (`00:00:00`) states.
- **Blurred Lock Screen & Recovery Hub:** Full-screen blurred lockout overlay at `00:00:00` offering five healthy recovery options:
  1. Common Chore (`5m` minimum)
  2. Common Activity (`5m` minimum)
  3. Recommended Break (`3m` minimum)
  4. Family / Friend Media Message (`1m` minimum, audio/video playback)
  5. Working Memory Game (`90s` minimum + `5` interactions)
- **Anti-Cheat Enforcement:** Monotonic clock tamper detection, minimum activity duration lockouts, daily `+30m` reward caps (`0–10`), and "applies tomorrow" allowance rules after initial setup.

---

## Repository Structure

- `packages/shared-core/` — Pure TypeScript recommendation engine, timer state machine, anti-cheat clock guard, `GuardianEngine`, and shared TS/Kotlin test vectors.
- `ui/` — Shared web UI components and local preview server (`ui/preview-server.mjs`).
- `apps/windows-desktop/` — Electron main/preload/core services and corner widget + lock renderer pages.
- `apps/web-extension/` — Chrome MV3 service worker, tab blur injection, popup, and `#sg-lock-overlay` recovery hub.
- `apps/android-app/` — Kotlin port of the core engine, `TimerForegroundService`, `LockOverlayController`, and Jetpack Compose + Material 3 UI.

---

## Development & Verification

```bash
# Install dependencies
npm install

# Run all TypeScript unit & parity tests (Vitest)
node node_modules/vitest/vitest.mjs run

# Build web extension (dist/serviceWorker.js & dist/popup.js)
node apps/web-extension/build.mjs

# Run Android debug build & JUnit unit tests (from apps/android-app)
gradle :app:assembleDebug :app:testDebugUnitTest --console=plain

# Launch local web UI preview server
node ui/preview-server.mjs
```

---

## Credits

- **Creator & Lead Developer:** Ethan Bonser
- **Studio:** ChillVibez Studios
