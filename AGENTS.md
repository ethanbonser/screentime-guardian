# AGENTS.md

## Repository Overview
`screentime-guardian` is a cross-platform screentime timer and healthy-recovery system spanning Windows desktop, Android, and a web browser extension.

## Agent File Ownership
Do not edit files outside your assigned scope unless explicitly instructed:
- **Backend / Core / Logic Agent (Claude Code):**
  - `packages/shared-core/`
  - `apps/windows-desktop/src/core/`
  - `apps/android-app/app/src/main/java/**/core/`
  - `apps/web-extension/src/background/`
- **Frontend / UI / Verification Agent (Google Antigravity):** (Android UI is Jetpack Compose)
  - `ui/`
  - `apps/web-extension/src/popup/`
  - `apps/web-extension/src/overlay/`
  - `apps/windows-desktop/src/renderer/`
  - `apps/android-app/app/src/main/java/**/ui/`

## Shared Domain Rules
1. **Age & Sleep Recommendation:** Parse `MM/YYYY` birth dates, classify users into `kid`, `teen`, or `adult`, factor in sex and sleep questions (`avgSleepHours`, `sleepConsistencyScore`, `daytimeFatigueLevel`), enforce a `10` minute minimum, and expose recommended hour presets.
2. **Timer States:** Support `allowed`, `warning`, and `locked` at `00:00:00` via a movable, scalable corner widget.
3. **Recovery & Rewards:** At `00:00:00`, blur/freeze active usage and require one of five recovery choices (`chore`, `activity`, `break`, `media_message`, `brain_game`). Completing a valid activity grants `+30` minutes up to `maxDailyRewards`.
4. **Anti-Cheat:** Enforce minimum activity durations, monotonic clock checks, and reward cap validation.

## Android Boundary
- `core/` (Claude Code) exposes `GuardianRuntime.snapshot` (`StateFlow`), `GuardianRuntime.effects` (`SharedFlow`), recovery/allowance commands, `RecommendationEngine`, and `GuardianUiHooks`. `ui/` (Antigravity) consumes them and never reaches into the service or engine directly. `core/` never imports `ui/`.
- UI must call `GuardianRuntime.setMaxDailyRewards(cap)` for the reward-cap control (the engine ignores local UI state), and should install `GuardianUiHooks.overlayContentFactory` from an `Application` subclass.
- Setting a daily limit after first setup never refills today's time (it applies tomorrow); do not present presets as an instant refill.
- Open UI fixes from Claude Code's review are listed in `HANDOFF_UI.md` (tick items off there).
- Manual on-device test steps are in `TEST_CHECKLIST.md`.
- Full conventions, contracts and test commands are in `CLAUDE.md`.

## Communication & Coordination
- Keep changes modular and typed against `packages/shared-core/src/types.ts`.
- Update `CLAUDE.md` whenever build commands, architecture boundaries, or shared schemas change.