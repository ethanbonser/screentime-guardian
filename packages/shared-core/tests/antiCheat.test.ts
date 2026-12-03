import { describe, expect, it } from "vitest";
import {
  ClockGuard,
  DEFAULT_ACTIVITY_REQUIREMENTS,
  MIN_ACTIVITY_SECONDS_FLOOR,
  RECOVERY_CHOICES,
  createTimerState,
  effectiveMinSeconds,
  validateActivityCompletion,
  validateRewardEligibility,
  type ActivityValidation,
  type ClockSample,
} from "../src";

const s = (wallMs: number, monotonicMs: number, bootId?: string): ClockSample => ({ wallMs, monotonicMs, bootId });
const T0 = Date.UTC(2026, 5, 15, 12, 0, 0);

describe("ClockGuard", () => {
  it("accepts the first sample and counts nothing", () => {
    const r = new ClockGuard().check(s(T0, 1000));
    expect(r).toMatchObject({ countedElapsedSeconds: 0, tampered: false, anomaly: null });
  });

  it("counts normal elapsed time", () => {
    const g = new ClockGuard();
    g.check(s(T0, 1000));
    const r = g.check(s(T0 + 1000, 2000));
    expect(r.countedElapsedSeconds).toBe(1);
    expect(r.tampered).toBe(false);
  });

  it("tolerates small drift", () => {
    const g = new ClockGuard();
    g.check(s(T0, 0));
    expect(g.check(s(T0 + 900, 1000)).tampered).toBe(false);
    expect(g.check(s(T0 + 2100, 2000)).tampered).toBe(false);
  });

  it("detects the wall clock moved backwards and still charges real time", () => {
    const g = new ClockGuard();
    g.check(s(T0, 0));
    const r = g.check(s(T0 - 3_600_000, 1000)); // user set the clock back 1h
    expect(r.anomaly).toBe("clock_backwards");
    expect(r.tampered).toBe(true);
    expect(r.countedElapsedSeconds).toBe(1);
    expect(r.driftMs).toBe(-3_601_000);
  });

  it("detects a forward clock jump", () => {
    const g = new ClockGuard();
    g.check(s(T0, 0));
    const r = g.check(s(T0 + 24 * 3_600_000, 1000));
    expect(r.anomaly).toBe("clock_jump_forward");
    expect(r.tampered).toBe(true);
    expect(r.countedElapsedSeconds).toBe(1);
  });

  it("caps charge for a long gap", () => {
    const g = new ClockGuard();
    g.check(s(T0, 0));
    const r = g.check(s(T0 + 30 * 60_000, 30 * 60_000));
    expect(r.countedElapsedSeconds).toBe(60);
    expect(r.tampered).toBe(false);
  });

  it("treats a monotonic regression with sane wall time as a reboot, not tamper", () => {
    const g = new ClockGuard();
    g.check(s(T0, 5_000_000));
    const r = g.check(s(T0 + 120_000, 1000));
    expect(r.anomaly).toBe("monotonic_reset");
    expect(r.tampered).toBe(false);
    expect(r.countedElapsedSeconds).toBe(0);
  });

  it("flags a reboot combined with a backwards wall clock", () => {
    const g = new ClockGuard();
    g.check(s(T0, 5_000_000));
    const r = g.check(s(T0 - 86_400_000, 1000));
    expect(r.anomaly).toBe("clock_backwards");
    expect(r.tampered).toBe(true);
  });

  it("handles bootId changes and wall mode", () => {
    const g = new ClockGuard({ bootChangeElapsed: "wall" });
    g.check(s(T0, 100, "a"));
    const r = g.check(s(T0 + 20_000, 5, "b"));
    expect(r.anomaly).toBe("monotonic_reset");
    expect(r.countedElapsedSeconds).toBe(20);
    const zero = new ClockGuard();
    zero.check(s(T0, 100, "a"));
    expect(zero.check(s(T0 + 20_000, 5, "b")).countedElapsedSeconds).toBe(0);
  });

  it("in wall mode, flags a large forward gap across a restart as a jump", () => {
    const g = new ClockGuard({ bootChangeElapsed: "wall", forwardToleranceMs: 180_000 });
    g.check(s(T0, 100, "a"));
    const r = g.check(s(T0 + 86_400_000, 5, "b"));
    expect(r).toMatchObject({ anomaly: "clock_jump_forward", tampered: true, countedElapsedSeconds: 0 });
    expect(r.driftMs).toBe(86_400_000);
  });

  it("can resume from a persisted sample", () => {
    const g = new ClockGuard({}, s(T0, 0));
    expect(g.check(s(T0 + 5000, 5000)).countedElapsedSeconds).toBe(5);
  });
});

describe("validateActivityCompletion", () => {
  const req = DEFAULT_ACTIVITY_REQUIREMENTS.chore; // 300s
  it("rejects instant completion", () => {
    const v = validateActivityCompletion({ startedMonotonicMs: 1000, completedMonotonicMs: 1000, requirement: req });
    expect(v).toMatchObject({ valid: false, reason: "too_fast" });
  });
  it("rejects just under the minimum and accepts exactly the minimum", () => {
    expect(validateActivityCompletion({ startedMonotonicMs: 0, completedMonotonicMs: 299_999, requirement: req }).valid).toBe(false);
    expect(validateActivityCompletion({ startedMonotonicMs: 0, completedMonotonicMs: 300_000, requirement: req }).valid).toBe(true);
  });
  it("rejects backwards or non-finite timestamps", () => {
    for (const [a, b] of [[10, 5], [NaN, 5], [0, Infinity]] as const) {
      expect(validateActivityCompletion({ startedMonotonicMs: a, completedMonotonicMs: b, requirement: req }).reason).toBe(
        "invalid_timestamps",
      );
    }
  });
  it("enforces a global floor even if a requirement is configured lower", () => {
    const weak = { choice: "break" as const, minDurationSeconds: 1 };
    expect(effectiveMinSeconds(weak)).toBe(MIN_ACTIVITY_SECONDS_FLOOR);
    expect(validateActivityCompletion({ startedMonotonicMs: 0, completedMonotonicMs: 5000, requirement: weak }).valid).toBe(false);
  });
  it("requires interactions for brain games", () => {
    const g = DEFAULT_ACTIVITY_REQUIREMENTS.brain_game;
    const base = { startedMonotonicMs: 0, completedMonotonicMs: 120_000, requirement: g };
    expect(validateActivityCompletion({ ...base, interactions: 0 }).reason).toBe("insufficient_interactions");
    expect(validateActivityCompletion({ ...base, interactions: 5 }).valid).toBe(true);
  });
  it("defines a requirement for all five recovery choices", () => {
    for (const c of RECOVERY_CHOICES) {
      expect(DEFAULT_ACTIVITY_REQUIREMENTS[c].choice).toBe(c);
      expect(effectiveMinSeconds(DEFAULT_ACTIVITY_REQUIREMENTS[c])).toBeGreaterThanOrEqual(MIN_ACTIVITY_SECONDS_FLOOR);
    }
  });
});

describe("validateRewardEligibility", () => {
  const good: ActivityValidation = { valid: true, reason: null, elapsedSeconds: 400, requiredSeconds: 300 };
  const timer = (claimed = 0) => ({ ...createTimerState({ dailyAllowanceSeconds: 600, dayKey: "d" }), rewardsClaimedToday: claimed });
  const args = (over: Partial<Parameters<typeof validateRewardEligibility>[0]> = {}) => ({
    timer: timer(),
    activity: good,
    activityId: "a1",
    claimedActivityIds: [] as string[],
    secondsSinceLastReward: null,
    secondsSinceTamper: null,
    ...over,
  });

  it("allows a valid claim", () => {
    expect(validateRewardEligibility(args())).toEqual({ eligible: true, reason: null });
  });
  it("blocks at the daily cap", () => {
    expect(validateRewardEligibility(args({ timer: timer(3) })).reason).toBe("daily_cap_reached");
    expect(validateRewardEligibility(args({ timer: timer(2) })).eligible).toBe(true);
  });
  it("blocks invalid activities and duplicates", () => {
    const bad: ActivityValidation = { ...good, valid: false, reason: "too_fast" };
    expect(validateRewardEligibility(args({ activity: bad })).reason).toBe("activity_invalid");
    expect(validateRewardEligibility(args({ claimedActivityIds: ["a1"] })).reason).toBe("duplicate_claim");
  });
  it("blocks during tamper lockout and cooldown", () => {
    expect(validateRewardEligibility(args({ secondsSinceTamper: 30 })).reason).toBe("tamper_lockout");
    expect(validateRewardEligibility(args({ secondsSinceTamper: 601 })).eligible).toBe(true);
    expect(validateRewardEligibility(args({ secondsSinceLastReward: 10 })).reason).toBe("cooldown_active");
    expect(validateRewardEligibility(args({ secondsSinceLastReward: 60 })).eligible).toBe(true);
  });
});
