# Manual Test Checklist

Everything below is automated-test-green (155 TypeScript, 25 Kotlin) but has **never been run for real**:
the Android lock overlay, the Windows app in Electron, and the extension in Chrome. Run these, tick the
boxes, and send Claude any failure with the "send me" note.

Shortcuts used throughout: the minimum limit is **10 minutes**; recovery minimums are chore/activity
5 min, break 3 min, media 1 min, brain game 90 s + 5 taps.

---

## Results of the Android run (Claude, Android 14 emulator, 2026-12-02)

Passed on the emulator: install/launch (no crash); foreground service running; service survives repeat
starts; notification permission; overlay-permission card, settings flow and card disappearing on return;
check-in and analysis numbers; first choice applied now; timer ticking; **lock screen drawn by the
service over the launcher with blur and no crash (the main risk)**; five options; Break flow (Claim
disabled until the 180 s countdown ended, then unlocked with +30 min and reward 1/3); cap used up ->
all options disabled; screen off 70 s not charged; reboot -> service restarted by itself and state
persisted; **clock jumped +12 h across midnight -> day NOT reset, reward count kept, tamper detected;
clock set back -> tamper detected and re-synced**; family clip picked via the system picker, saved with
persistent permission, **played from the lock overlay (MediaPlayer started)**.

Not tested: video clip (VideoView + MediaController inside the overlay), the Brain Game / Chore /
Activity flows (same code path as Break), API 26-30 fallback, a real phone, battery-optimisation kills.

## 0. (Fixed) blocker found before the Android run

On Android, **nothing in the app starts the timer service or asks for permissions.**
`TimerForegroundService.start(...)` is only called from the reboot receiver, and no UI code requests
"Display over other apps" or notification permission. A fresh install will therefore show a timer that
never ticks, and `GuardianRuntime` commands do nothing (they return null with no service). This is logged
in `HANDOFF_UI.md` (Round 3) for Antigravity. **Until it is fixed, Android section A step 2 will fail;
that is expected.** Windows and the extension do not have this problem.

---

## A. Android (needs the Round 3 fix first)

Setup
- [ ] Android Studio: open `apps/android-app`, let Gradle sync, run on a device or emulator.
- [ ] Use **Android 12+ (API 31+)** to see the real background blur. Repeat once on API 26-30 to see the
      opaque-scrim fallback.

Steps
1. [ ] Open the app. Complete the sleep questions. Pick the **10m** preset (first choice applies now).
2. [ ] The corner timer counts down. **If it stays frozen, the service isn't running (blocker above).**
3. [ ] The app asked for "Display over other apps" and (Android 13+) notification permission. Grant both.
4. [ ] A persistent "Screentime Guardian" notification shows the time left.
5. [ ] At 5:00 left the badge turns to the warning colour.
6. [ ] At 00:00 the lock screen appears **over other apps** (go to the home screen: it still covers it),
       blurred on API 31+. **The app must not crash here: this is the riskiest check.**
7. [ ] The five options show; "Family / Friend Media" is disabled until you add a clip in Settings.
8. [ ] Start "Recommended Break": Claim stays disabled until the countdown finishes, then enables.
9. [ ] Claim: the lock disappears and the timer shows about 30:00 (+30m). Rewards read 1/3.
10. [ ] Settings: add a family clip (picker works), then lock again and play it from the lock screen.
11. [ ] Claim 3 rewards in a row: the 4th is refused with a cap message.
12. [ ] Pick a higher preset after setup: today's time does **not** change; copy says "applies tomorrow".
13. [ ] Raise the reward cap: it says "Cap rises to N tomorrow" and today's cap is unchanged.
14. [ ] Reboot the phone while locked: the service restarts and the lock screen is the real recovery UI
       (not plain text) even though you did not open the app.
15. [ ] Turn the screen off for a minute and on again: time did not drain while the screen was off.

Send me if it fails: `adb logcat -d | findstr /i "screentimeguardian AndroidRuntime"` (the crash trace).

---

## B. Windows desktop (Electron)

Setup (Electron's binary was skipped at install; download it once)
```powershell
cd "C:\Users\ethan\Desktop\My Apps & Sites\Programs"
Remove-Item Env:ELECTRON_SKIP_BINARY_DOWNLOAD -ErrorAction SilentlyContinue
node node_modules\electron\install.js
cd apps\windows-desktop
node build.mjs
node ..\..\node_modules\electron\cli.js .
```
(Plain `npm start` can fail because the folder name contains `&`.)

Steps
1. [ ] A small timer widget appears in the bottom-right corner.
2. [ ] It stays on top of other windows. Drag it; near a corner it snaps to that corner.
3. [ ] The +/- buttons resize it and the percent label stays correct; drag-resizing keeps the shape.
4. [ ] The TL/TR/BL/BR buttons move it to that corner.
5. [ ] Restart the app: it comes back in the same corner and size, with the time continuing (not reset).
6. [ ] Make the timer lock quickly (see "Fast lock" below). At 00:00 a blurred overlay covers the
       **whole screen on every monitor**.
7. [ ] Try Alt+F4 on the overlay: it comes straight back.
8. [ ] Plug/unplug a second monitor while locked: it gets (or loses) an overlay.
9. [ ] Start "Family / Friend Media", pick an audio or video file: it **keeps playing** (does not restart
       every second). Claim enables only after about 61 seconds.
10. [ ] Claim: the overlay closes, timer is about 30:00, rewards 1/3.
11. [ ] Sleep and wake the PC: no false "tamper" (rewards still claimable).
12. [ ] Change the Windows clock forward a day while the app runs: today's time does **not** reset, and
        a reward claim is refused for about 10 minutes.

Fast lock (instead of waiting 10 minutes): close the app, find `guardian-state.json`:
```powershell
Get-ChildItem $env:APPDATA -Recurse -Filter guardian-state.json -ErrorAction SilentlyContinue | Select FullName
```
Open it, set `"remainingSeconds": 15` and `"status": "warning"` inside `engine.timer`, save, start the app.

Send me if it fails: the terminal output where you launched it, plus a screenshot.

---

## C. Chrome extension

Setup
```powershell
cd "C:\Users\ethan\Desktop\My Apps & Sites\Programs\apps\web-extension"
node build.mjs
```
Chrome: `chrome://extensions` > turn on **Developer mode** > **Load unpacked** > choose the
`apps\web-extension` folder (the one containing `manifest.json`). Pin the extension.

Steps
1. [ ] The toolbar badge shows minutes left. The popup shows the timer, **no made-up user**, and asks for
       the sleep questions.
2. [ ] Fill the questions: presets appear (10m up to the recommendation) with a plain-language
       explanation. Pick **10m** (first choice applies now; the timer shows 00:10:00).
3. [ ] Pick a higher preset: the timer does **not** change; copy says it applies tomorrow.
4. [ ] Open a few normal websites (http/https). Leave them open.
5. [ ] Make it lock (see "Fast lock" below). Within about a minute every open page is **blurred** and
       shows the recovery panel (five options). New tabs and reloads stay blurred too.
6. [ ] Pages like `chrome://settings` are not blurred (Chrome blocks that); expected.
7. [ ] Start "Family / Friend Media", choose a file: the player works and **keeps playing**. Claim
       enables after about 61 seconds.
8. [ ] Claim: the blur disappears on all tabs, popup shows about 30:00 and rewards 1/3.
9. [ ] Pick a higher reward cap in the popup: it says "Cap rises to N tomorrow".
10. [ ] Close Chrome for a few minutes and reopen: time continued (capped), no reset.
11. [ ] Let the PC sleep and wake: time did not drain during sleep.
12. [ ] Reload the extension while locked: pages stay blurred on the next tick.

Fast lock (service-worker storage edit; keep the popup closed):
1. `chrome://extensions` > Screentime Guardian > **service worker** (opens DevTools) > Console:
```js
const { guardianState: g } = await chrome.storage.local.get("guardianState");
g.engine.timer.remainingSeconds = 20; g.engine.timer.status = "warning";
await chrome.storage.local.set({ guardianState: g });
```
2. Immediately click **Reload** on the extension card. It locks on the next 30-second tick.

Send me if it fails: the service-worker console errors (`chrome://extensions` > Errors) and whether the
page shows the plain "Open Screentime Guardian" text (overlay UI did not load) or the full recovery panel.

---

## D. Rules to confirm on every platform

- [ ] **No free refills:** after the first choice, picking any preset or raising the cap never adds time
      today and never unlocks a locked timer.
- [ ] **Cap:** the 4th reward in a day is refused (default cap 3).
- [ ] **Minimum 10 minutes:** you cannot set a limit below 10m.
- [ ] **No instant completion:** Claim stays disabled until each activity's minimum time passes; a
      brain game also needs 5 taps.
- [ ] **Clock tampering:** moving the system clock forward or back does not reset the day or grant time.

When you are done, send Claude the ticked file plus any failure notes.
