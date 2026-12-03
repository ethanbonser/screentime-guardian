import {
  ClockGuard,
  DEFAULT_ACTIVITY_REQUIREMENTS,
  sameEpoch,
  validateActivityCompletion,
  validateRewardEligibility,
  type ClockCheckResult,
  type ClockGuardOptions,
  type RewardRejection,
} from "./antiCheat";
import { createTimerState, reduceTimer, type CreateTimerOptions } from "./timerStateMachine";
import type {
  ClockSample,
  RecoveryChoice,
  TimerEffect,
  TimerState,
} from "./types";

export type EngineEffect = TimerEffect | { type: "tamper_detected"; anomaly: string };

interface ActiveActivity {
  choice: RecoveryChoice;
  startedMonotonicMs: number;
  bootId?: string;
}

/** JSON-serialisable; persist this between app launches. */
export interface EngineSnapshot {
  version: 1;
  timer: TimerState;
  lastSample: ClockSample | null;
  /** wall - trusted wall, ms. Non-zero only after clock tampering. */
  clockOffsetMs: number;
  claimedActivityIds: string[];
  activeActivities: Record<string, ActiveActivity>;
  lastRewardSample: ClockSample | null;
  lastTamperSample: ClockSample | null;
  tamperCount: number;
  /** False until the user's first allowance choice. Missing (old snapshots) = true. */
  allowanceConfigured?: boolean;
  /** A raised reward cap waiting for the next day. Missing = none. */
  pendingMaxDailyRewards?: number | null;
}

/** Highest daily reward cap a user can choose. */
export const MAX_REWARD_CAP_LIMIT = 10;

export interface EngineOptions {
  guard?: ClockGuardOptions;
  /** Minutes east of UTC for the given instant. Defaults to the host zone. */
  tzOffsetMinutes?: (wallMs: number) => number;
  cooldownSeconds?: number;
  tamperLockoutSeconds?: number;
}

export type StartActivityResult =
  | { ok: true; minDurationSeconds: number }
  | { ok: false; reason: "locked_not_required" | "unknown_activity" };

export type ClaimResult =
  | { granted: true; state: TimerState; effects: EngineEffect[] }
  | { granted: false; reason: RewardRejection | "unknown_activity" | "activity_session_lost"; state: TimerState; effects: EngineEffect[] };

export function dayKeyFor(wallMs: number, tzOffsetMinutes: number): string {
  return new Date(wallMs + tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

const hostTz = (ms: number) => -new Date(ms).getTimezoneOffset();

/**
 * Glue used by every TypeScript platform: clock guard + timer reducer +
 * activity/reward bookkeeping. The Kotlin port must match its behaviour.
 */
export class GuardianEngine {
  private timer: TimerState;
  private guard: ClockGuard;
  private clockOffsetMs: number;
  private claimed: string[];
  private active: Record<string, ActiveActivity>;
  private lastReward: ClockSample | null;
  private lastTamper: ClockSample | null;
  private tamperCount: number;
  private allowanceConfigured: boolean;
  private pendingMaxRewards: number | null;
  private readonly tz: (ms: number) => number;

  private constructor(
    snap: EngineSnapshot,
    private readonly opts: EngineOptions,
  ) {
    this.timer = snap.timer;
    this.guard = new ClockGuard(opts.guard, snap.lastSample);
    this.clockOffsetMs = snap.clockOffsetMs;
    this.claimed = [...snap.claimedActivityIds];
    this.active = { ...snap.activeActivities };
    this.lastReward = snap.lastRewardSample;
    this.lastTamper = snap.lastTamperSample;
    this.tamperCount = snap.tamperCount;
    this.allowanceConfigured = snap.allowanceConfigured ?? true;
    this.pendingMaxRewards = snap.pendingMaxDailyRewards ?? null;
    this.tz = opts.tzOffsetMinutes ?? hostTz;
  }

  static fresh(
    timer: Omit<CreateTimerOptions, "dayKey">,
    wallMs: number,
    opts: EngineOptions = {},
  ): GuardianEngine {
    const tz = opts.tzOffsetMinutes ?? hostTz;
    return new GuardianEngine(
      {
        version: 1,
        timer: createTimerState({ ...timer, dayKey: dayKeyFor(wallMs, tz(wallMs)) }),
        lastSample: null,
        clockOffsetMs: 0,
        claimedActivityIds: [],
        activeActivities: {},
        lastRewardSample: null,
        lastTamperSample: null,
        tamperCount: 0,
        allowanceConfigured: false,
        pendingMaxDailyRewards: null,
      },
      opts,
    );
  }

  static restore(snapshot: EngineSnapshot, opts: EngineOptions = {}): GuardianEngine {
    return new GuardianEngine(snapshot, opts);
  }

  get state(): TimerState {
    return this.timer;
  }

  get tamperEvents(): number {
    return this.tamperCount;
  }

  /** False until the first allowance choice; the first choice applies immediately, later ones apply tomorrow. */
  get isAllowanceConfigured(): boolean {
    return this.allowanceConfigured;
  }

  /** A raised reward cap waiting for the next day, or null. */
  get pendingMaxDailyRewards(): number | null {
    return this.pendingMaxRewards;
  }

  snapshot(): EngineSnapshot {
    return {
      version: 1,
      timer: this.timer,
      lastSample: this.guard.lastSample,
      clockOffsetMs: this.clockOffsetMs,
      claimedActivityIds: [...this.claimed],
      activeActivities: { ...this.active },
      lastRewardSample: this.lastReward,
      lastTamperSample: this.lastTamper,
      tamperCount: this.tamperCount,
      allowanceConfigured: this.allowanceConfigured,
      pendingMaxDailyRewards: this.pendingMaxRewards,
    };
  }

  /**
   * Set the daily limit (min 10 minutes).
   *
   * Anti-refill rule: the FIRST choice (onboarding) applies immediately. After
   * that a change only sets the allowance used from the next day; today's
   * remaining time can shrink to the new limit but never grows, and a locked
   * timer stays locked. Otherwise tapping a preset would hand out a fresh day.
   */
  setAllowanceMinutes(minutes: number): { state: TimerState; effects: EngineEffect[]; appliedNow: boolean } {
    const effects: EngineEffect[] = [];
    const first = !this.allowanceConfigured;
    this.apply({ type: "set_allowance", seconds: minutes * 60, applyNow: first }, effects);
    if (Number.isFinite(minutes)) this.allowanceConfigured = true;
    return { state: this.timer, effects, appliedNow: first };
  }

  /**
   * Set the daily reward cap (0..MAX_REWARD_CAP_LIMIT). Lowering applies now;
   * raising applies from the next day so it can't be used to farm extra rewards.
   */
  setMaxDailyRewards(cap: number): { state: TimerState; effects: EngineEffect[]; appliedNow: boolean } {
    const effects: EngineEffect[] = [];
    if (!Number.isFinite(cap)) return { state: this.timer, effects, appliedNow: false };
    const next = Math.min(MAX_REWARD_CAP_LIMIT, Math.max(0, Math.floor(cap)));
    if (next <= this.timer.maxDailyRewards) {
      this.pendingMaxRewards = null;
      this.apply({ type: "configure", patch: { maxDailyRewards: next } }, effects);
      return { state: this.timer, effects, appliedNow: true };
    }
    this.pendingMaxRewards = next;
    return { state: this.timer, effects, appliedNow: false };
  }

  /**
   * Re-baseline the clock guard without flagging tamper. Call after the OS
   * resumes from sleep, where monotonic clocks may legitimately stop while the
   * wall clock keeps running. Known limit: a clock change made *during* sleep
   * is not detected.
   */
  rebaseClock(sample: ClockSample): void {
    this.guard = new ClockGuard(this.opts.guard, sample);
  }

  /** Wall time corrected for any clock changes the user made. */
  trustedWallMs(sample: ClockSample): number {
    return sample.wallMs - this.clockOffsetMs;
  }

  tick(sample: ClockSample): { state: TimerState; effects: EngineEffect[]; clock: ClockCheckResult } {
    const effects: EngineEffect[] = [];
    const clock = this.guard.check(sample);

    if (clock.tampered) {
      this.clockOffsetMs += clock.driftMs;
      this.tamperCount += 1;
      this.lastTamper = sample;
      effects.push({ type: "tamper_detected", anomaly: clock.anomaly ?? "unknown" });
    }

    const trusted = this.trustedWallMs(sample);
    const dayKey = dayKeyFor(trusted, this.tz(trusted));
    this.apply({ type: "new_day", dayKey }, effects);
    if (effects.some((e) => e.type === "day_reset")) {
      this.claimed = [];
      if (this.pendingMaxRewards !== null) {
        this.apply({ type: "configure", patch: { maxDailyRewards: this.pendingMaxRewards } }, effects);
        this.pendingMaxRewards = null;
      }
    }
    this.apply({ type: "tick", elapsedSeconds: clock.countedElapsedSeconds }, effects);
    return { state: this.timer, effects, clock };
  }

  /** Begin a recovery activity; the engine, not the UI, owns the start time. */
  startActivity(
    activityId: string,
    choice: RecoveryChoice,
    sample: ClockSample,
  ): StartActivityResult {
    const req = DEFAULT_ACTIVITY_REQUIREMENTS[choice];
    if (!req) return { ok: false, reason: "unknown_activity" };
    this.active[activityId] = { choice, startedMonotonicMs: sample.monotonicMs, bootId: sample.bootId };
    return { ok: true, minDurationSeconds: Math.max(req.minDurationSeconds, 30) };
  }

  /** Complete an activity and, if valid and eligible, grant the reward. */
  claimReward(activityId: string, sample: ClockSample, interactions = 0): ClaimResult {
    const effects: EngineEffect[] = [];
    const act = this.active[activityId];
    if (!act) return { granted: false, reason: "unknown_activity", state: this.timer, effects };

    // Keep the clock guard current so tamper flags are fresh.
    const t = this.tick(sample);
    effects.push(...t.effects);

    if (!sameEpoch({ bootId: act.bootId, monotonicMs: act.startedMonotonicMs }, sample)) {
      delete this.active[activityId];
      return { granted: false, reason: "activity_session_lost", state: this.timer, effects };
    }

    const requirement = DEFAULT_ACTIVITY_REQUIREMENTS[act.choice];
    const validation = validateActivityCompletion({
      startedMonotonicMs: act.startedMonotonicMs,
      completedMonotonicMs: sample.monotonicMs,
      requirement,
      interactions,
    });

    const since = (ref: ClockSample | null) =>
      ref && sameEpoch(ref, sample) ? (sample.monotonicMs - ref.monotonicMs) / 1000 : null;

    const eligibility = validateRewardEligibility({
      timer: this.timer,
      activity: validation,
      activityId,
      claimedActivityIds: this.claimed,
      secondsSinceLastReward: since(this.lastReward),
      secondsSinceTamper: since(this.lastTamper),
      cooldownSeconds: this.opts.cooldownSeconds,
      tamperLockoutSeconds: this.opts.tamperLockoutSeconds,
    });

    if (!eligibility.eligible) {
      // An invalid attempt consumes the session so it can't be retried instantly.
      if (eligibility.reason === "activity_invalid") delete this.active[activityId];
      return { granted: false, reason: eligibility.reason!, state: this.timer, effects };
    }

    delete this.active[activityId];
    this.claimed.push(activityId);
    this.lastReward = sample;
    this.apply({ type: "grant_reward" }, effects);
    return { granted: true, state: this.timer, effects };
  }

  private apply(event: Parameters<typeof reduceTimer>[1], into: EngineEffect[]): void {
    const r = reduceTimer(this.timer, event);
    this.timer = r.state;
    into.push(...r.effects);
  }
}
