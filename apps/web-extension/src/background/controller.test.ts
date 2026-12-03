import { describe, expect, it, vi } from "vitest";
import type { ClockSample } from "@screentime-guardian/shared-core";
import { BackgroundController, type BackgroundPlatform, type PersistedBackground } from "./controller";

function harness(allowanceMinutes = 10) {
  let wall = Date.UTC(2026, 5, 15, 12, 0, 0);
  let mono = 1000;
  let boot = "boot1";
  let saved: PersistedBackground | null = null;
  const blurred = new Set<number>();
  const tabs = [1, 2, 3];
  const badge: string[] = [];
  const platform: BackgroundPlatform = {
    defaultAllowanceMinutes: allowanceMinutes,
    clock: (): ClockSample => ({ wallMs: wall, monotonicMs: mono, bootId: boot }),
    load: async () => (saved ? structuredClone(saved) : null),
    save: async (p) => {
      saved = structuredClone(p);
    },
    injectableTabIds: async () => tabs,
    injectBlur: async (id) => void blurred.add(id),
    removeBlur: async (id) => void blurred.delete(id),
    setBadge: (t) => void badge.push(t),
  };
  return {
    platform,
    blurred,
    badge,
    advance(sec: number) {
      wall += sec * 1000;
      mono += sec * 1000;
    },
    /** Simulate the worker being killed and revived: new boot id, fresh controller. */
    restartWorker() {
      boot = `boot${Math.random()}`;
      mono = 5;
      return new BackgroundController(platform);
    },
    setWall(ms: number) {
      wall = ms;
    },
    get wall() {
      return wall;
    },
    get saved() {
      return saved;
    },
  };
}

async function lockIt(h: ReturnType<typeof harness>, c: BackgroundController) {
  await c.tick();
  for (let i = 0; i < 20; i++) {
    h.advance(30);
    await c.tick();
  }
}

describe("BackgroundController", () => {
  it("counts down and blurs every injectable tab when time runs out", async () => {
    const h = harness(10);
    const c = new BackgroundController(h.platform);
    await lockIt(h, c);
    const r = await c.tick();
    expect(r.state.status).toBe("locked");
    expect(r.display).toBe("00:00:00");
    expect([...h.blurred].sort()).toEqual([1, 2, 3]);
    expect(h.badge.at(-1)).toBe("0");
  });

  it("blurs tabs that load while locked, and not while allowed", async () => {
    const h = harness(10);
    const c = new BackgroundController(h.platform);
    await c.tick();
    await c.onTabReady(9, "https://example.com");
    expect(h.blurred.has(9)).toBe(false);
    await lockIt(h, c);
    h.blurred.clear();
    await c.onTabReady(9, "https://example.com");
    await c.onTabReady(10, "chrome://settings");
    expect(h.blurred.has(9)).toBe(true);
    expect(h.blurred.has(10)).toBe(false);
  });

  it("survives worker restarts without losing or resetting time", async () => {
    const h = harness(10);
    let c = new BackgroundController(h.platform);
    await c.tick();
    for (let i = 0; i < 4; i++) {
      h.advance(30);
      await c.tick();
    }
    const before = (await c.tick()).state.remainingSeconds;
    expect(before).toBe(600 - 120);
    c = h.restartWorker();
    h.advance(30);
    const after = await c.tick();
    expect(after.state.remainingSeconds).toBe(before - 30);
    expect(after.tamperEvents).toBe(0);
  });

  it("detects a big clock jump across a worker restart and does not reset the day", async () => {
    const h = harness(10);
    let c = new BackgroundController(h.platform);
    await lockIt(h, c);
    expect((await c.tick()).state.status).toBe("locked");
    c = h.restartWorker();
    h.setWall(h.wall + 24 * 3600 * 1000);
    const r = await c.tick();
    expect(r.tamperEvents).toBe(1);
    expect(r.state.status).toBe("locked");
    expect(r.state.dayKey).toBe("2026-06-15");
  });

  it("does not charge or flag idle time (laptop closed for hours)", async () => {
    const h = harness(60);
    let c = new BackgroundController(h.platform);
    await c.tick();
    h.advance(30);
    await c.tick();
    const before = (await c.tick()).state.remainingSeconds;
    await c.onIdleStateChanged("locked");
    h.advance(8 * 3600);
    c = h.restartWorker();
    const r = await c.tick();
    expect(r.tamperEvents).toBe(0);
    expect(r.state.remainingSeconds).toBe(before);
  });

  it("rewards: rejects instant, grants after minimum, removes blur on unlock", async () => {
    const h = harness(10);
    const c = new BackgroundController(h.platform);
    await lockIt(h, c);
    await c.tick();
    expect([...h.blurred]).toHaveLength(3);

    const started = await c.handleMessage({ type: "startActivity", activityId: "a", choice: "media_message" });
    expect(started).toMatchObject({ ok: true, kind: "activityStarted", minDurationSeconds: 60 });
    const instant = await c.handleMessage({ type: "claimReward", activityId: "a" });
    expect(instant).toMatchObject({ ok: true, kind: "claim", granted: false });

    await c.handleMessage({ type: "startActivity", activityId: "b", choice: "media_message" });
    h.advance(30);
    await c.tick();
    h.advance(31);
    const done = await c.handleMessage({ type: "claimReward", activityId: "b" });
    expect(done).toMatchObject({ ok: true, kind: "claim", granted: true });
    if (done.ok && done.kind === "claim") {
      expect(done.state.status).toBe("allowed");
      expect(done.state.remainingSeconds).toBeGreaterThan(1700);
    }
    expect(h.blurred.size).toBe(0);
  });

  it("setAllowance enforces the floor and getState reports it", async () => {
    const h = harness(60);
    const c = new BackgroundController(h.platform);
    await c.handleMessage({ type: "setAllowance", minutes: 1 });
    const r = await c.handleMessage({ type: "getState" });
    expect(r).toMatchObject({ ok: true, kind: "state" });
    if (r.ok && r.kind === "state") expect(r.state.dailyAllowanceSeconds).toBe(600);
  });

  it("a second setAllowance cannot refill time or unlock", async () => {
    const h = harness(10);
    const c = new BackgroundController(h.platform);
    await c.handleMessage({ type: "setAllowance", minutes: 10 });
    await lockIt(h, c);
    expect((await c.tick()).state.status).toBe("locked");
    const r = await c.handleMessage({ type: "setAllowance", minutes: 360 });
    expect(r).toMatchObject({ ok: true, kind: "state" });
    if (r.ok && r.kind === "state") {
      expect(r.state.status).toBe("locked");
      expect(r.state.remainingSeconds).toBe(0);
      expect(r.state.dailyAllowanceSeconds).toBe(360 * 60);
    }
  });

  it("setMaxRewards: raising waits for tomorrow", async () => {
    const h = harness(10);
    const c = new BackgroundController(h.platform);
    const r = await c.handleMessage({ type: "setMaxRewards", cap: 9 });
    if (r.ok && r.kind === "state") expect(r.state.maxDailyRewards).toBe(3);
    expect(h.saved?.engine.pendingMaxDailyRewards).toBe(9);
  });

  it("replies carry allowanceConfigured so the popup need not guess", async () => {
    const h = harness(10);
    const c = new BackgroundController(h.platform);
    const first = await c.handleMessage({ type: "getState" });
    if (first.ok && first.kind === "state") expect(first.allowanceConfigured).toBe(false);
    await c.handleMessage({ type: "setAllowance", minutes: 30 });
    const after = await c.handleMessage({ type: "getState" });
    if (after.ok && after.kind === "state") expect(after.allowanceConfigured).toBe(true);
  });

  it("injects blur once per lock episode on message polling, not on every message", async () => {
    const h = harness(10);
    const inject = vi.spyOn(h.platform, "injectBlur");
    const c = new BackgroundController(h.platform);
    await lockIt(h, c);
    const afterLock = inject.mock.calls.length;
    for (let i = 0; i < 5; i++) await c.handleMessage({ type: "getState" });
    expect(inject.mock.calls.length).toBe(afterLock);
  });

  it("returns an error for unknown messages instead of throwing", async () => {
    const h = harness();
    const c = new BackgroundController(h.platform);
    const r = await c.handleMessage({ type: "nope" } as never);
    expect(r).toEqual({ ok: false, error: "unknown_message" });
  });

  it("serialises concurrent calls so state is never lost", async () => {
    const h = harness(10);
    const c = new BackgroundController(h.platform);
    await c.tick();
    h.advance(30);
    await Promise.all([c.tick(), c.handleMessage({ type: "getState" }), c.tick()]);
    expect(h.saved?.engine.timer.remainingSeconds).toBe(570);
  });
});
