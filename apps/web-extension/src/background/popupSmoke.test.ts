// @vitest-environment jsdom
/**
 * End-to-end smoke test of the UI agent's popup: the real popup.html, a freshly
 * bundled popup.js (as a classic script, exactly how the extension loads it),
 * talking to the real BackgroundController through a fake chrome.runtime.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClockSample } from "@screentime-guardian/shared-core";
import { BackgroundController, type BackgroundPlatform, type PersistedBackground } from "./controller";

// Vitest runs from the repo root (see vitest.config.ts); import.meta.url is not a file URL under jsdom.
const EXT_DIR = path.resolve(process.cwd(), "apps/web-extension");
const POPUP_DIR = path.join(EXT_DIR, "src/popup") + path.sep;
let bundle = "";
let html = "";

beforeAll(() => {
  // Build in a separate Node process: esbuild cannot run inside the jsdom realm.
  execFileSync(process.execPath, ["build.mjs"], { cwd: EXT_DIR, stdio: "pipe" });
  bundle = readFileSync(path.join(EXT_DIR, "dist/popup.js"), "utf8");
  html = readFileSync(`${POPUP_DIR}popup.html`, "utf8");
}, 60_000);

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const $ = (id: string) => document.getElementById(id) as HTMLElement & { value: string };

function mountPopup() {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/gi, "");
  document.body.innerHTML = body;

  let wall = Date.UTC(2026, 5, 15, 12, 0, 0);
  let mono = 1000;
  let saved: PersistedBackground | null = null;
  const platform: BackgroundPlatform = {
    defaultAllowanceMinutes: 60,
    clock: (): ClockSample => ({ wallMs: wall, monotonicMs: mono, bootId: "b" }),
    load: async () => (saved ? structuredClone(saved) : null),
    save: async (p) => {
      saved = structuredClone(p);
    },
    injectableTabIds: async () => [],
    injectBlur: async () => undefined,
    removeBlur: async () => undefined,
    setBadge: () => undefined,
  };
  const controller = new BackgroundController(platform);
  const store: Record<string, unknown> = {};
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      sendMessage: (msg: never, cb: (r: unknown) => void) => void controller.handleMessage(msg).then(cb),
    },
    storage: {
      local: {
        get: (key: string, cb: (r: unknown) => void) => cb({ [key]: store[key] }),
        set: (obj: Record<string, unknown>) => void Object.assign(store, obj),
      },
    },
  };
  (0, eval)(bundle); // classic-script semantics: runs against the global document
  return { advance: (s: number) => ((wall += s * 1000), (mono += s * 1000)), store };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
});

describe("popup smoke (real popup.html + bundle + background)", () => {
  it("bundle is a classic script with no module syntax", () => {
    expect(bundle).not.toMatch(/^\s*import\s/m);
    expect(bundle).not.toMatch(/^\s*export\s/m);
    expect(html).toMatch(/<script src="\.\.\/\.\.\/dist\/popup\.js"><\/script>/);
    expect(html).not.toMatch(/type="module"/);
  });

  it("shows the live timer and asks for onboarding before any presets", async () => {
    mountPopup();
    await flush();
    expect($("sg-timer-display").textContent).toBe("01:00:00");
    expect($("sg-presets").children.length).toBe(0);
    expect($("sg-analysis-summary").textContent).toMatch(/Complete the sleep/);
    expect(($("sg-onboard-form") as HTMLElement).hidden).toBe(false);
  });

  it("onboarding uses the shared engine; first preset applies now, later presets only tomorrow", async () => {
    mountPopup();
    await flush();
    $("sg-birth-date").value = "05/2011";
    ($("sg-onboard-form") as unknown as HTMLFormElement).dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();

    const presets = Array.from($("sg-presets").querySelectorAll<HTMLElement>("[data-mins]")).map((b) => Number(b.dataset.mins));
    expect(presets[0]).toBe(10);
    expect(presets).toContain(30);
    expect(presets).toContain(20);
    expect($("sg-analysis-summary").textContent).toMatch(/First setup applies immediately/);

    $("sg-presets").querySelector<HTMLElement>('[data-mins="30"]')!.click();
    await flush();
    expect($("sg-timer-display").textContent).toBe("00:30:00"); // first choice applied now
    expect($("sg-analysis-summary").textContent).toMatch(/tomorrow's limit/);

    $("sg-presets").querySelector<HTMLElement>('[data-mins="45"]')!.click();
    await flush();
    expect($("sg-timer-display").textContent).toBe("00:30:00"); // higher limit: NOT refilled today
    expect($("sg-timer-meta").textContent).toMatch(/Limit: 45m/);

    $("sg-presets").querySelector<HTMLElement>('[data-mins="20"]')!.click();
    await flush();
    expect($("sg-timer-display").textContent).toBe("00:20:00"); // lower limit: today's time shrinks
    expect($("sg-timer-meta").textContent).toMatch(/Limit: 20m/);
  });

  it("a larger preset after setup cannot refill time", async () => {
    mountPopup();
    await flush();
    $("sg-birth-date").value = "05/2011";
    ($("sg-onboard-form") as unknown as HTMLFormElement).dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    $("sg-presets").querySelector<HTMLElement>('[data-mins="10"]')!.click();
    await flush();
    expect($("sg-timer-display").textContent).toBe("00:10:00");
    $("sg-presets").querySelector<HTMLElement>('[data-mins="120"]')!.click();
    await flush();
    expect($("sg-timer-display").textContent).toBe("00:10:00");
  });

  it("raising the reward cap shows that it applies tomorrow", async () => {
    mountPopup();
    await flush();
    const sel = $("sg-reward-cap") as unknown as HTMLSelectElement;
    sel.value = "8";
    sel.dispatchEvent(new Event("change"));
    await flush();
    expect($("sg-cap-note").textContent).toBe("Cap rises to 8 tomorrow");
    expect(sel.value).toBe("3"); // active cap is unchanged until tomorrow
    sel.value = "1";
    sel.dispatchEvent(new Event("change"));
    await flush();
    expect($("sg-cap-note").textContent).toMatch(/Lowering applies now/);
    expect(sel.value).toBe("1");
  });

  it("rejects an invalid birth date with a readable error", async () => {
    mountPopup();
    await flush();
    $("sg-birth-date").value = "13/2011";
    ($("sg-onboard-form") as unknown as HTMLFormElement).dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(($("sg-onboard-err") as HTMLElement).hidden).toBe(false);
    expect($("sg-onboard-err").textContent).toMatch(/MM\/YYYY|01-12|Month/);
  });
});
