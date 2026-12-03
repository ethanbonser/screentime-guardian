/// <reference types="chrome" />
import type { ClockSample } from "@screentime-guardian/shared-core";
import { applyLockBlurInPage, isInjectableUrl, removeLockBlurInPage } from "./blurInjection";
import { BackgroundController, type BackgroundPlatform, type PersistedBackground } from "./controller";
import type { GuardianMessage } from "./messages";

const ALARM = "guardian-tick";
const STORAGE_KEY = "guardianState";
const OVERLAY_CSS = "src/overlay/overlay.css";

/** performance.timeOrigin changes every time the worker restarts. */
const BOOT_ID = String(performance.timeOrigin);

const platform: BackgroundPlatform = {
  defaultAllowanceMinutes: 60,
  clock: (): ClockSample => ({ wallMs: Date.now(), monotonicMs: Math.round(performance.now()), bootId: BOOT_ID }),

  async load() {
    const got = await chrome.storage.local.get(STORAGE_KEY);
    return (got[STORAGE_KEY] as PersistedBackground | undefined) ?? null;
  },
  async save(p) {
    await chrome.storage.local.set({ [STORAGE_KEY]: p });
  },

  async injectableTabIds() {
    const tabs = await chrome.tabs.query({});
    return tabs.filter((t) => t.id !== undefined && isInjectableUrl(t.url)).map((t) => t.id!);
  },
  async injectBlur(tabId) {
    // insertCSS bypasses the page's CSP; the UI agent's overlay.css styles the recovery panel.
    await chrome.scripting.insertCSS({ target: { tabId }, files: [OVERLAY_CSS] }).catch(() => undefined);
    await chrome.scripting.executeScript({ target: { tabId }, func: applyLockBlurInPage, injectImmediately: true });
  },
  async removeBlur(tabId) {
    await chrome.scripting.executeScript({ target: { tabId }, func: removeLockBlurInPage });
    await chrome.scripting.removeCSS({ target: { tabId }, files: [OVERLAY_CSS] }).catch(() => undefined);
  },
  setBadge(text, color) {
    void chrome.action.setBadgeText({ text });
    void chrome.action.setBadgeBackgroundColor({ color });
  },
};

const controller = new BackgroundController(platform);

function ensureAlarm(): void {
  // 0.5 min is the minimum period in Chrome 120+.
  void chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
}

// Listeners must be registered synchronously at top level (MV3 requirement).
chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  void controller.tick();
});
chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  void controller.tick();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) void controller.tick();
});

chrome.idle.setDetectionInterval(60);
chrome.idle.onStateChanged.addListener((state) => void controller.onIdleStateChanged(state));

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === "loading" || info.status === "complete") void controller.onTabReady(tabId, tab.url);
});
chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id !== undefined) void controller.onTabReady(tab.id, tab.pendingUrl ?? tab.url);
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs.get(tabId).then((t) => controller.onTabReady(tabId, t.url));
});

chrome.runtime.onMessage.addListener((msg: GuardianMessage, _sender, sendResponse) => {
  void controller.handleMessage(msg).then(sendResponse);
  return true; // async response
});

// Worker may have been revived by an event: make sure the alarm exists.
ensureAlarm();
