import { describe, expect, it } from "vitest";
import { GuardianEngine, dayKeyFor, type ClockSample } from "../src";

const UTC = () => 0;
const T0 = Date.UTC(2026, 5, 15, 12, 0, 0);
const mk = (allowanceSeconds = 3600, extra = {}) =>
  GuardianEngine.fresh({ dailyAllowanceSeconds: allowanceSeconds, maxDailyRewards: 2 }, T0, { tzOffsetMinutes: UTC, ...extra });

/** Clock whose wall and monotonic time advance together unless told otherwise. */
function clock(boot = "b1") {
  let wall = T0;
  let mono = 10_000;
  return {
    sample: (): ClockSample => ({ wallMs: wall, monotonicMs: mono, bootId: boot }),
    advance(ms: number) {
      wall += ms;
      mono += ms;
    },
    setWall(ms: number) {
      wall = ms;
    },
  };
}

/** Advance in 1s ticks, as a real timer would. */
function runFor(e: GuardianEngine, c: ReturnType<typeof clock>, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    c.advance(1000);
    e.tick(c.sample());
  }
}

describe("tick", () => {
  it("counts down using trusted elapsed time", () => {
    const e = mk();
    const c = clock();
    e.tick(c.sample());
    runFor(e, c, 100);
    expect(e.state.remainingSeconds).toBe(3500);
  });

  it("locks at zero", () => {
    const e = mk(120);
    const c = clock();
    e.tick(c.sample());
    runFor(e, c, 120);
    expect(e.state.status).toBe("locked");
  });
});

describe("clock tampering", () => {
  it("setting the clock back does not grant time or break the countdown", () => {
    const e = mk(1000);
    const c = clock();
    e.tick(c.sample());
    runFor(e, c, 10);
    c.setWall(T0 - 3_600_000);
    const r = e.tick(c.sample());
    expect(r.effects.some((x) => x.type === "tamper_detected")).toBe(true);
    runFor(e, c, 10);
    expect(e.state.remainingSeconds).toBe(1000 - 10 - 10 - 0);
    expect(e.tamperEvents).toBe(1);
  });

  it("jumping the clock to tomorrow does NOT reset the day", () => {
    const e = mk(300);
    const c = clock();
    e.tick(c.sample());
    runFor(e, c, 300);
    expect(e.state.status).toBe("locked");
    c.setWall(T0 + 24 * 3_600_000); // forward one day
    c.advance(1000);
    const r = e.tick(c.sample());
    expect(r.effects.some((x) => x.type === "day_reset")).toBe(false);
    expect(e.state.status).toBe("locked");
    runFor(e, c, 60); // later ticks stay locked: offset is remembered
    expect(e.state.status).toBe("locked");
    expect(dayKeyFor(e.trustedWallMs(c.sample()), 0)).toBe("2026-06-15");
  });

  it("a genuine midnight rollover resets the day", () => {
    const e = mk(300);
    const c = clock();
    e.tick(c.sample());
    runFor(e, c, 300);
    // 5 min already elapsed, so midnight UTC is 1430 steps of 30s away; go 2 steps past it
    for (let i = 0; i < 1432; i++) {
      c.advance(30_000);
      e.tick(c.sample());
    }
    expect(e.state.dayKey).toBe("2026-06-16");
    expect(e.state.status).not.toBe("locked");
    expect(e.state.rewardsClaimedToday).toBe(0);
  });

  it("restoring the clock after a forward jump re-syncs trusted time", () => {
    const e = mk(10_000);
    const c = clock();
    e.tick(c.sample());
    c.setWall(T0 + 3_600_000);
    c.advance(1000);
    e.tick(c.sample());
    c.setWall(T0 + 2000); // back to (roughly) the real time
    c.advance(1000);
    e.tick(c.sample());
    expect(e.tamperEvents).toBe(2);
    expect(Math.abs(e.trustedWallMs(c.sample()) - (T0 + 2000))).toBeLessThan(5000);
  });
});

describe("recovery activities and rewards", () => {
  function lockedEngine() {
    const e = mk(60);
    const c = clock();
    e.tick(c.sample());
    runFor(e, c, 60);
    expect(e.state.status).toBe("locked");
    return { e, c };
  }

  it("rejects instant completion", () => {
    const { e, c } = lockedEngine();
    e.startActivity("x1", "chore", c.sample());
    c.advance(500);
    const r = e.claimReward("x1", c.sample());
    expect(r).toMatchObject({ granted: false, reason: "activity_invalid" });
    expect(e.state.status).toBe("locked");
    // session consumed: a second instant try cannot succeed either
    expect(e.claimReward("x1", c.sample())).toMatchObject({ granted: false, reason: "unknown_activity" });
  });

  it("grants +30 minutes after the minimum duration and unlocks", () => {
    const { e, c } = lockedEngine();
    e.startActivity("x1", "media_message", c.sample()); // 60s
    runFor(e, c, 60);
    const r = e.claimReward("x1", c.sample());
    expect(r.granted).toBe(true);
    expect(e.state.remainingSeconds).toBe(1800);
    expect(e.state.status).toBe("allowed");
    expect(e.state.rewardsClaimedToday).toBe(1);
  });

  it("cannot claim the same activity twice", () => {
    const { e, c } = lockedEngine();
    e.startActivity("x1", "media_message", c.sample());
    runFor(e, c, 60);
    expect(e.claimReward("x1", c.sample()).granted).toBe(true);
    expect(e.claimReward("x1", c.sample())).toMatchObject({ granted: false });
  });

  it("enforces the cooldown and the daily cap", () => {
    const { e, c } = lockedEngine();
    const claim = (id: string) => {
      e.startActivity(id, "media_message", c.sample());
      runFor(e, c, 60);
      return e.claimReward(id, c.sample());
    };
    expect(claim("a").granted).toBe(true);
    expect(claim("b").granted).toBe(true); // 60s later >= 60s cooldown
    const third = claim("c");
    expect(third).toMatchObject({ granted: false, reason: "daily_cap_reached" });
    expect(e.state.rewardsClaimedToday).toBe(2);
  });

  it("blocks rewards shortly after clock tampering", () => {
    const { e, c } = lockedEngine();
    e.startActivity("a", "media_message", c.sample());
    runFor(e, c, 60);
    c.setWall(T0 - 1_000_000);
    c.advance(1000);
    const r = e.claimReward("a", c.sample());
    expect(r).toMatchObject({ granted: false, reason: "tamper_lockout" });
  });

  it("requires brain-game interactions", () => {
    const { e, c } = lockedEngine();
    e.startActivity("g", "brain_game", c.sample());
    runFor(e, c, 120);
    expect(e.claimReward("g", c.sample(), 1)).toMatchObject({ granted: false, reason: "activity_invalid" });
    e.startActivity("g2", "brain_game", c.sample());
    runFor(e, c, 120);
    expect(e.claimReward("g2", c.sample(), 6).granted).toBe(true);
  });

  it("invalidates an activity started before a reboot", () => {
    const { e, c } = lockedEngine();
    e.startActivity("x", "chore", c.sample());
    const after = clock("b2");
    after.advance(400_000);
    expect(e.claimReward("x", after.sample())).toMatchObject({ granted: false, reason: "activity_session_lost" });
  });

  it("rejects unknown activities", () => {
    const { e, c } = lockedEngine();
    expect(e.claimReward("nope", c.sample())).toMatchObject({ granted: false, reason: "unknown_activity" });
  });
});

describe("persistence", () => {
  it("round-trips through JSON without losing guard, offset or claims", () => {
    const e = mk(10_000);
    const c = clock();
    e.tick(c.sample());
    c.setWall(T0 + 5_000_000); // tamper to create a non-zero offset
    c.advance(1000);
    e.tick(c.sample());
    runFor(e, c, 30);
    const snap = JSON.parse(JSON.stringify(e.snapshot()));
    const restored = GuardianEngine.restore(snap, { tzOffsetMinutes: UTC });
    expect(restored.state).toEqual(e.state);
    expect(restored.snapshot()).toEqual(e.snapshot());
    for (let i = 0; i < 5; i++) {
      c.advance(1000);
      restored.tick(c.sample());
      e.tick(c.sample());
    }
    expect(restored.state.remainingSeconds).toBe(e.state.remainingSeconds);
  });
});

describe("dayKeyFor", () => {
  it("applies the timezone offset", () => {
    const t = Date.UTC(2026, 5, 15, 23, 30);
    expect(dayKeyFor(t, 0)).toBe("2026-06-15");
    expect(dayKeyFor(t, 60)).toBe("2026-06-16");
    expect(dayKeyFor(t, -300)).toBe("2026-06-15");
  });
});

describe("allowance and rebase", () => {
  it("setAllowanceMinutes enforces the minimum", () => {
    const e = mk();
    e.setAllowanceMinutes(2);
    expect(e.state.remainingSeconds).toBe(600);
  });
  it("rebaseClock absorbs a legitimate sleep gap without tamper", () => {
    const e = mk(10_000);
    const c = clock();
    e.tick(c.sample());
    // wall advanced 8h while the monotonic clock stood still (sleep)
    const after: ClockSample = { wallMs: T0 + 8 * 3_600_000, monotonicMs: 10_000, bootId: "b1" };
    e.rebaseClock(after);
    const r = e.tick({ ...after, wallMs: after.wallMs + 1000, monotonicMs: 11_000 });
    expect(r.clock.tampered).toBe(false);
    expect(e.tamperEvents).toBe(0);
    expect(e.state.remainingSeconds).toBe(9999);
  });
});

describe("anti-refill allowance rule", () => {
  it("the first choice applies now, later choices do not refill", () => {
    const e = mk(3600);
    const c = clock();
    e.tick(c.sample());
    expect(e.setAllowanceMinutes(30).appliedNow).toBe(true);
    expect(e.state.remainingSeconds).toBe(1800);
    runFor(e, c, 600);
    expect(e.state.remainingSeconds).toBe(1200);
    const again = e.setAllowanceMinutes(240);
    expect(again.appliedNow).toBe(false);
    expect(e.state.remainingSeconds).toBe(1200); // not refilled
    expect(e.state.dailyAllowanceSeconds).toBe(240 * 60); // applies tomorrow
  });

  it("cannot unlock by picking a preset while locked", () => {
    const e = mk(60);
    const c = clock();
    e.tick(c.sample());
    e.setAllowanceMinutes(10); // first choice
    runFor(e, c, 600);
    expect(e.state.status).toBe("locked");
    const r = e.setAllowanceMinutes(360);
    expect(r.effects.some((x) => x.type === "unlocked")).toBe(false);
    expect(e.state.status).toBe("locked");
    expect(e.state.remainingSeconds).toBe(0);
  });

  it("lowering the limit shrinks today's remaining time", () => {
    const e = mk(7200);
    e.setAllowanceMinutes(120);
    e.setAllowanceMinutes(30);
    expect(e.state.remainingSeconds).toBe(1800);
  });

  it("uses the new allowance after the day rolls over", () => {
    const e = mk(3600);
    const c = clock();
    e.tick(c.sample());
    e.setAllowanceMinutes(60);
    e.setAllowanceMinutes(120);
    for (let i = 0; i < 1440 + 4; i++) {
      c.advance(30_000);
      e.tick(c.sample());
    }
    expect(e.state.dayKey).toBe("2026-06-16");
    expect(e.state.remainingSeconds).toBeGreaterThan(7000);
  });

  it("restored old snapshots (no flag) count as already configured", () => {
    const e = mk();
    const snap = JSON.parse(JSON.stringify(e.snapshot()));
    delete snap.allowanceConfigured;
    const restored = GuardianEngine.restore(snap, { tzOffsetMinutes: UTC });
    expect(restored.setAllowanceMinutes(120).appliedNow).toBe(false);
  });

  it("persists the configured flag", () => {
    const e = mk();
    e.setAllowanceMinutes(30);
    const restored = GuardianEngine.restore(JSON.parse(JSON.stringify(e.snapshot())), { tzOffsetMinutes: UTC });
    expect(restored.setAllowanceMinutes(90).appliedNow).toBe(false);
  });
});

describe("state getters for UIs", () => {
  it("exposes allowanceConfigured and pendingMaxDailyRewards", () => {
    const e = mk();
    expect(e.isAllowanceConfigured).toBe(false);
    e.setAllowanceMinutes(30);
    expect(e.isAllowanceConfigured).toBe(true);
    expect(e.pendingMaxDailyRewards).toBeNull();
    e.setMaxDailyRewards(7);
    expect(e.pendingMaxDailyRewards).toBe(7);
  });
});

describe("max daily rewards", () => {
  it("lowering applies now, raising waits for tomorrow", () => {
    const e = mk(); // cap 2
    expect(e.setMaxDailyRewards(1)).toMatchObject({ appliedNow: true });
    expect(e.state.maxDailyRewards).toBe(1);
    expect(e.setMaxDailyRewards(5)).toMatchObject({ appliedNow: false });
    expect(e.state.maxDailyRewards).toBe(1);
    const snap = e.snapshot();
    expect(snap.pendingMaxDailyRewards).toBe(5);
  });

  it("applies the raised cap after the day rolls over", () => {
    const e = mk(3600);
    const c = clock();
    e.tick(c.sample());
    e.setMaxDailyRewards(8);
    expect(e.state.maxDailyRewards).toBe(2);
    for (let i = 0; i < 1440 + 4; i++) {
      c.advance(30_000);
      e.tick(c.sample());
    }
    expect(e.state.maxDailyRewards).toBe(8);
    expect(e.snapshot().pendingMaxDailyRewards).toBeNull();
  });

  it("clamps to 0..10, ignores NaN, and lowering cancels a pending raise", () => {
    const e = mk();
    e.setMaxDailyRewards(99);
    expect(e.snapshot().pendingMaxDailyRewards).toBe(10);
    e.setMaxDailyRewards(NaN);
    expect(e.snapshot().pendingMaxDailyRewards).toBe(10);
    e.setMaxDailyRewards(-4);
    expect(e.state.maxDailyRewards).toBe(0);
    expect(e.snapshot().pendingMaxDailyRewards).toBeNull();
  });
});
