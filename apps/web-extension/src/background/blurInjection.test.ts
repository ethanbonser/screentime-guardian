// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLockBlurInPage, isInjectableUrl, removeLockBlurInPage } from "./blurInjection";
import { LOCK_OVERLAY_ID, LOCK_STYLE_ID } from "./messages";

beforeEach(() => {
  removeLockBlurInPage();
  document.body.innerHTML = "<p>page</p>";
});

afterEach(() => {
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
});

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("lock blur injection", () => {
  it("injects the overlay with a backdrop blur and a style tag", () => {
    applyLockBlurInPage();
    const overlay = document.getElementById(LOCK_OVERLAY_ID);
    expect(overlay).toBeTruthy();
    expect(document.getElementById(LOCK_STYLE_ID)?.textContent).toContain("backdrop-filter:blur(");
    expect(document.documentElement.contains(overlay)).toBe(true);
  });

  it("is idempotent", () => {
    applyLockBlurInPage();
    applyLockBlurInPage();
    expect(document.querySelectorAll(`#${LOCK_OVERLAY_ID}`)).toHaveLength(1);
    expect(document.querySelectorAll(`#${LOCK_STYLE_ID}`)).toHaveLength(1);
  });

  it("re-adds the overlay if the page removes it", async () => {
    applyLockBlurInPage();
    document.getElementById(LOCK_OVERLAY_ID)!.remove();
    await tick();
    expect(document.getElementById(LOCK_OVERLAY_ID)).toBeTruthy();
  });

  it("pauses media, including media added later", async () => {
    document.body.innerHTML = "<video id=v></video>";
    let paused = 0;
    const patch = (el: HTMLMediaElement) => (el.pause = () => void paused++);
    patch(document.getElementById("v") as HTMLMediaElement);
    applyLockBlurInPage();
    expect(paused).toBe(1);
    const late = document.createElement("audio");
    patch(late);
    document.body.appendChild(late);
    await tick();
    expect(paused).toBeGreaterThanOrEqual(2);
  });

  it("does not pause the recovery UI's own media inside the overlay", async () => {
    applyLockBlurInPage();
    const overlay = document.getElementById(LOCK_OVERLAY_ID)!;
    const inside = document.createElement("audio");
    let insidePaused = 0;
    inside.pause = () => void insidePaused++;
    overlay.appendChild(inside);
    const outside = document.createElement("video");
    let outsidePaused = 0;
    outside.pause = () => void outsidePaused++;
    document.body.appendChild(outside);
    await tick();
    expect(outsidePaused).toBeGreaterThan(0);
    expect(insidePaused).toBe(0);
  });

  it("removes everything on unlock and stops observing", async () => {
    applyLockBlurInPage();
    removeLockBlurInPage();
    expect(document.getElementById(LOCK_OVERLAY_ID)).toBeNull();
    expect(document.getElementById(LOCK_STYLE_ID)).toBeNull();
    document.body.appendChild(document.createElement("div"));
    await tick();
    expect(document.getElementById(LOCK_OVERLAY_ID)).toBeNull();
  });

  it("loads the recovery UI module exactly once per page, and again after unlock", () => {
    const getURL = vi.fn((p: string) => `chrome-extension://abc/${p}`);
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { getURL } };
    applyLockBlurInPage();
    applyLockBlurInPage();
    applyLockBlurInPage();
    expect(getURL).toHaveBeenCalledTimes(1);
    expect(getURL).toHaveBeenCalledWith("src/overlay/overlay.js");
    removeLockBlurInPage();
    applyLockBlurInPage();
    expect(getURL).toHaveBeenCalledTimes(2);
  });

  it("only treats http(s) pages as injectable", () => {
    expect(isInjectableUrl("https://example.com/x")).toBe(true);
    expect(isInjectableUrl("http://example.com")).toBe(true);
    expect(isInjectableUrl("chrome://settings")).toBe(false);
    expect(isInjectableUrl("chrome-extension://abc/popup.html")).toBe(false);
    expect(isInjectableUrl("about:blank")).toBe(false);
    expect(isInjectableUrl("https://chromewebstore.google.com/detail/x")).toBe(false);
    expect(isInjectableUrl(undefined)).toBe(false);
  });
});
