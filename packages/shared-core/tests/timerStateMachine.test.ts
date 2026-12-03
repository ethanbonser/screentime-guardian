import { describe, expect, it } from "vitest";
import {
  canClaimReward,
  createTimerState,
  formatRemaining,
  reduceTimer,
  statusFor,
  type TimerEvent,
  type TimerState,
} from "../src";
import vectors from "./fixtures/timer-vectors.json";

const mk = (over: Partial<Parameters<typeof createTimerState>[0]> = {}) =>
  createTimerState({ dailyAllowanceSeconds: 3600, dayKey: "2026-06-15", ...over });

function run(state: TimerState, events: TimerEvent[]) {
  let s = state;
  const effects: string[] = [];
  for (const e of events) {
    const r = reduceTimer(s, e);
    s = r.state;
    effects.push(...r.effects.map((x) => x.type));
  }
  return { s, effects };
}

describe("statusFor", () => {
  it("maps remaining time to status", () => {
    expect(statusFor(3600, 300)).toBe("allowed");
    expect(statusFor(301, 300)).toBe("allowed");
    expect(statusFor(300, 300)).toBe("warning");
    expect(statusFor(1, 300)).toBe("warning");
    expect(statusFor(0, 300)).toBe("locked");
    expect(statusFor(-5, 300)).toBe("locked");
  });
});

describe("countdown", () => {
  it("starts allowed with the full allowance", () => {
    const s = mk();
    expect(s.status).toBe("allowed");
    expect(s.remainingSeconds).toBe(3600);
    expect(s.rewardsClaimedToday).toBe(0);
  });

  it("goes allowed -> warning -> locked with effects", () => {
    const { s, effects } = run(mk(), [
      { type: "tick", elapsedSeconds: 3300 },
      { type: "tick", elapsedSeconds: 299 },
      { type: "tick", elapsedSeconds: 1 },
    ]);
    expect(s.status).toBe("locked");
    expect(s.remainingSeconds).toBe(0);
    expect(effects).toEqual(["warning_entered", "locked"]);
  });

  it("locks exactly at 00:00:00, not before", () => {
    let s = mk({ dailyAllowanceSeconds: 600 });
    s = reduceTimer(s, { type: "tick", elapsedSeconds: 599.5 }).state;
    expect(s.status).toBe("warning");
    expect(formatRemaining(s.remainingSeconds)).toBe("00:00:01");
    s = reduceTimer(s, { type: "tick", elapsedSeconds: 0.5 }).state;
    expect(s.status).toBe("locked");
    expect(formatRemaining(s.remainingSeconds)).toBe("00:00:00");
  });

  it("clamps overshoot to zero and emits a single locked effect", () => {
    const r = reduceTimer(mk({ dailyAllowanceSeconds: 100 }), { type: "tick", elapsedSeconds: 10_000 });
    expect(r.state.remainingSeconds).toBe(0);
    expect(r.effects).toEqual([{ type: "locked" }]); // already in warning at creation
  });

  it("jumps straight from allowed to locked when elapsed spans warning", () => {
    const r = reduceTimer(mk(), { type: "tick", elapsedSeconds: 3600 });
    expect(r.effects.map((e) => e.type)).toEqual(["locked"]);
  });

  it("ignores ticks while locked and bad elapsed values", () => {
    const locked = reduceTimer(mk({ dailyAllowanceSeconds: 10 }), { type: "tick", elapsedSeconds: 10 }).state;
    expect(reduceTimer(locked, { type: "tick", elapsedSeconds: 50 }).state).toBe(locked);
    const s = mk();
    for (const bad of [-5, NaN, Infinity * 0, 0]) {
      expect(reduceTimer(s, { type: "tick", elapsedSeconds: bad }).state).toBe(s);
    }
  });

  it("is pure", () => {
    const s = mk();
    const copy = structuredClone(s);
    reduceTimer(s, { type: "tick", elapsedSeconds: 100 });
    reduceTimer(s, { type: "grant_reward" });
    expect(s).toEqual(copy);
  });
});

describe("rewards", () => {
  const lockedState = () => reduceTimer(mk({ dailyAllowanceSeconds: 60 }), { type: "tick", elapsedSeconds: 60 }).state;

  it("grants +30 minutes and unlocks", () => {
    const r = reduceTimer(lockedState(), { type: "grant_reward" });
    expect(r.state.remainingSeconds).toBe(1800);
    expect(r.state.status).toBe("allowed");
    expect(r.state.rewardsClaimedToday).toBe(1);
    expect(r.effects.map((e) => e.type)).toEqual(["reward_granted", "unlocked"]);
  });

  it("stacks onto remaining time when not locked", () => {
    const r = reduceTimer(mk({ dailyAllowanceSeconds: 120 }), { type: "grant_reward" });
    expect(r.state.remainingSeconds).toBe(120 + 1800);
  });

  it("clears the warning state when a reward pushes time past the threshold", () => {
    const warn = reduceTimer(mk({ dailyAllowanceSeconds: 200 }), { type: "tick", elapsedSeconds: 0 }).state;
    expect(warn.status).toBe("warning");
    expect(reduceTimer(warn, { type: "grant_reward" }).state.status).toBe("allowed");
  });

  it("enforces rewardsClaimedToday < maxDailyRewards", () => {
    let s = mk({ dailyAllowanceSeconds: 60, maxDailyRewards: 2 });
    const effects: string[] = [];
    for (let i = 0; i < 4; i++) {
      s = reduceTimer(s, { type: "tick", elapsedSeconds: 100_000 }).state;
      const r = reduceTimer(s, { type: "grant_reward" });
      s = r.state;
      effects.push(r.effects[0]!.type);
    }
    expect(effects).toEqual(["reward_granted", "reward_granted", "reward_rejected", "reward_rejected"]);
    expect(s.rewardsClaimedToday).toBe(2);
    expect(s.status).toBe("locked");
    expect(canClaimReward(s)).toBe(false);
  });

  it("a max of zero allows no rewards", () => {
    const r = reduceTimer(mk({ maxDailyRewards: 0 }), { type: "grant_reward" });
    expect(r.effects).toEqual([{ type: "reward_rejected", reason: "daily_cap_reached" }]);
  });
});

describe("new day", () => {
  it("resets allowance, rewards and unlocks", () => {
    let s = mk({ dailyAllowanceSeconds: 60 });
    s = reduceTimer(s, { type: "grant_reward" }).state;
    s = reduceTimer(s, { type: "tick", elapsedSeconds: 99_999 }).state;
    expect(s.status).toBe("locked");
    const r = reduceTimer(s, { type: "new_day", dayKey: "2026-06-16" });
    expect(r.state.remainingSeconds).toBe(60);
    expect(r.state.rewardsClaimedToday).toBe(0);
    expect(r.state.status).toBe("warning"); // 60s allowance is under the 300s threshold
    expect(r.effects.map((e) => e.type)).toEqual(["day_reset", "warning_entered", "unlocked"]);
  });

  it("is a no-op for the same day", () => {
    const s = mk();
    expect(reduceTimer(s, { type: "new_day", dayKey: s.dayKey }).state).toBe(s);
  });
});

describe("configure", () => {
  it("re-evaluates status when the warning threshold changes", () => {
    const s = mk({ dailyAllowanceSeconds: 1000 });
    expect(reduceTimer(s, { type: "configure", patch: { warningThresholdSeconds: 2000 } }).state.status).toBe("warning");
  });
});

describe("formatRemaining", () => {
  it("formats HH:MM:SS with ceil", () => {
    expect(formatRemaining(0)).toBe("00:00:00");
    expect(formatRemaining(0.2)).toBe("00:00:01");
    expect(formatRemaining(61)).toBe("00:01:01");
    expect(formatRemaining(3661)).toBe("01:01:01");
    expect(formatRemaining(36000)).toBe("10:00:00");
    expect(formatRemaining(-3)).toBe("00:00:00");
  });
});

describe("shared vectors (mirrored by the Kotlin tests)", () => {
  for (const v of vectors.cases) {
    it(v.name, () => {
      const { s, effects } = run(createTimerState(v.initial as Parameters<typeof createTimerState>[0]), v.events as TimerEvent[]);
      expect(s.status).toBe(v.expect.status);
      expect(s.remainingSeconds).toBe(v.expect.remainingSeconds);
      expect(s.rewardsClaimedToday).toBe(v.expect.rewardsClaimedToday);
      expect(effects).toEqual(v.expect.effects);
    });
  }
});

describe("set_allowance", () => {
  it("clamps to the 10 minute minimum", () => {
    const r = reduceTimer(mk(), { type: "set_allowance", seconds: 30, applyNow: true });
    expect(r.state.dailyAllowanceSeconds).toBe(600);
    expect(r.state.remainingSeconds).toBe(600);
  });
  it("applyNow=false keeps remaining time but changes the next-day allowance", () => {
    const r = reduceTimer(mk(), { type: "set_allowance", seconds: 7200, applyNow: false });
    expect(r.state.remainingSeconds).toBe(3600);
    expect(r.state.dailyAllowanceSeconds).toBe(7200);
  });
  it("unlocks when applied to a locked timer", () => {
    const locked = reduceTimer(mk({ dailyAllowanceSeconds: 60 }), { type: "tick", elapsedSeconds: 60 }).state;
    const r = reduceTimer(locked, { type: "set_allowance", seconds: 3600, applyNow: true });
    expect(r.state.status).toBe("allowed");
    expect(r.effects.map((e) => e.type)).toEqual(["unlocked"]);
  });
  it("applyNow=false never raises remaining time but does shrink it", () => {
    expect(reduceTimer(mk(), { type: "set_allowance", seconds: 36_000, applyNow: false }).state.remainingSeconds).toBe(3600);
    expect(reduceTimer(mk(), { type: "set_allowance", seconds: 1200, applyNow: false }).state.remainingSeconds).toBe(1200);
  });
  it("ignores non-finite values", () => {
    const r = reduceTimer(mk(), { type: "set_allowance", seconds: NaN, applyNow: true });
    expect(r.state.dailyAllowanceSeconds).toBe(3600);
  });
});
