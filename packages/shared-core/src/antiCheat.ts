import type { ActivityRequirement, ClockSample, RecoveryChoice, TimerState } from "./types";
import { canClaimReward } from "./timerStateMachine";

/* ------------------------------------------------------------------ */
/* Clock tamper detection                                              */
/* ------------------------------------------------------------------ */

export type ClockAnomaly =
  /** Wall clock moved back relative to the monotonic clock. Tamper. */
  | "clock_backwards"
  /** Wall clock jumped ahead of the monotonic clock beyond tolerance. Tamper. */
  | "clock_jump_forward"
  /** Monotonic source restarted (reboot / worker restart). Informational. */
  | "monotonic_reset";

export interface ClockCheckResult {
  /** Seconds of genuine elapsed time to charge to the timer (capped). */
  countedElapsedSeconds: number;
  anomaly: ClockAnomaly | null;
  /** True for anomalies that indicate manipulation. */
  tampered: boolean;
  /** wall delta minus trusted delta, ms. Used to keep a trusted clock offset. */
  driftMs: number;
}

export interface ClockGuardOptions {
  /** Wall running behind monotonic by more than this = backwards tamper. */
  backwardsToleranceMs?: number;
  /** Wall running ahead of monotonic by more than this = forward tamper. */
  forwardToleranceMs?: number;
  /** Max seconds charged for one gap (suspend, app killed). */
  maxCountableGapSeconds?: number;
  /**
   * What to charge when the monotonic source restarted:
   * "zero" (default; machine was off) or "wall" (service workers that restart often).
   */
  bootChangeElapsed?: "zero" | "wall";
}

export class ClockGuard {
  private last: ClockSample | null;
  private readonly backTol: number;
  private readonly fwdTol: number;
  private readonly maxGap: number;
  private readonly bootMode: "zero" | "wall";

  constructor(opts: ClockGuardOptions = {}, last: ClockSample | null = null) {
    this.backTol = opts.backwardsToleranceMs ?? 2_000;
    this.fwdTol = opts.forwardToleranceMs ?? 5 * 60_000;
    this.maxGap = opts.maxCountableGapSeconds ?? 60;
    this.bootMode = opts.bootChangeElapsed ?? "zero";
    this.last = last;
  }

  get lastSample(): ClockSample | null {
    return this.last;
  }

  check(cur: ClockSample): ClockCheckResult {
    const prev = this.last;
    this.last = cur;
    if (!prev) return { countedElapsedSeconds: 0, anomaly: null, tampered: false, driftMs: 0 };

    const dWall = cur.wallMs - prev.wallMs;
    const dMono = cur.monotonicMs - prev.monotonicMs;
    const sameBoot = prev.bootId === cur.bootId && dMono >= 0;
    const cap = (ms: number) => Math.min(Math.max(ms, 0) / 1000, this.maxGap);

    if (sameBoot) {
      const drift = dWall - dMono;
      if (drift < -this.backTol) {
        return { countedElapsedSeconds: cap(dMono), anomaly: "clock_backwards", tampered: true, driftMs: drift };
      }
      if (drift > this.fwdTol) {
        return { countedElapsedSeconds: cap(dMono), anomaly: "clock_jump_forward", tampered: true, driftMs: drift };
      }
      return { countedElapsedSeconds: cap(dMono), anomaly: null, tampered: false, driftMs: 0 };
    }

    // Monotonic source restarted: it cannot be compared, only sanity-check wall.
    if (dWall < -this.backTol) {
      return { countedElapsedSeconds: 0, anomaly: "clock_backwards", tampered: true, driftMs: dWall };
    }
    // In "wall" mode the host is expected to tick often (e.g. a 30s alarm) and to
    // rebase after idle/sleep, so a big forward gap here is a clock jump.
    if (this.bootMode === "wall" && dWall > this.fwdTol) {
      return { countedElapsedSeconds: 0, anomaly: "clock_jump_forward", tampered: true, driftMs: dWall };
    }
    return {
      countedElapsedSeconds: this.bootMode === "wall" ? cap(dWall) : 0,
      anomaly: "monotonic_reset",
      tampered: false,
      driftMs: 0,
    };
  }
}

/* ------------------------------------------------------------------ */
/* Activity completion                                                 */
/* ------------------------------------------------------------------ */

/** Absolute floor: no recovery activity may complete faster than this. */
export const MIN_ACTIVITY_SECONDS_FLOOR = 30;

/** Default requirements; platforms may raise but never lower these. */
export const DEFAULT_ACTIVITY_REQUIREMENTS: Record<RecoveryChoice, ActivityRequirement> = {
  chore: { choice: "chore", minDurationSeconds: 5 * 60 },
  activity: { choice: "activity", minDurationSeconds: 5 * 60 },
  break: { choice: "break", minDurationSeconds: 3 * 60 },
  media_message: { choice: "media_message", minDurationSeconds: 60 },
  brain_game: { choice: "brain_game", minDurationSeconds: 90, minInteractions: 5 },
};

export type ActivityRejection =
  | "invalid_timestamps"
  | "too_fast"
  | "insufficient_interactions"
  | "activity_session_lost";

export interface ActivityValidation {
  valid: boolean;
  reason: ActivityRejection | null;
  elapsedSeconds: number;
  requiredSeconds: number;
}

export function effectiveMinSeconds(req: ActivityRequirement): number {
  return Math.max(req.minDurationSeconds, MIN_ACTIVITY_SECONDS_FLOOR);
}

/** Validate using monotonic readings from the same boot. */
export function validateActivityCompletion(args: {
  startedMonotonicMs: number;
  completedMonotonicMs: number;
  requirement: ActivityRequirement;
  interactions?: number;
}): ActivityValidation {
  const required = effectiveMinSeconds(args.requirement);
  const { startedMonotonicMs: s, completedMonotonicMs: c } = args;
  if (!Number.isFinite(s) || !Number.isFinite(c) || c < s) {
    return { valid: false, reason: "invalid_timestamps", elapsedSeconds: 0, requiredSeconds: required };
  }
  const elapsed = (c - s) / 1000;
  if (elapsed < required) {
    return { valid: false, reason: "too_fast", elapsedSeconds: elapsed, requiredSeconds: required };
  }
  const needed = args.requirement.minInteractions ?? 0;
  if ((args.interactions ?? 0) < needed) {
    return { valid: false, reason: "insufficient_interactions", elapsedSeconds: elapsed, requiredSeconds: required };
  }
  return { valid: true, reason: null, elapsedSeconds: elapsed, requiredSeconds: required };
}

/* ------------------------------------------------------------------ */
/* Reward eligibility                                                  */
/* ------------------------------------------------------------------ */

export type RewardRejection =
  | "daily_cap_reached"
  | "activity_invalid"
  | "tamper_lockout"
  | "cooldown_active"
  | "duplicate_claim";

export interface RewardEligibility {
  eligible: boolean;
  reason: RewardRejection | null;
}

export const DEFAULT_REWARD_COOLDOWN_SECONDS = 60;
export const DEFAULT_TAMPER_LOCKOUT_SECONDS = 10 * 60;

export function validateRewardEligibility(args: {
  timer: TimerState;
  activity: ActivityValidation;
  activityId: string;
  claimedActivityIds: readonly string[];
  /** Seconds since the previous reward, same boot; null if unknown. */
  secondsSinceLastReward: number | null;
  /** Seconds since the last tamper flag, same boot; null if none/unknown. */
  secondsSinceTamper: number | null;
  cooldownSeconds?: number;
  tamperLockoutSeconds?: number;
}): RewardEligibility {
  const no = (reason: RewardRejection): RewardEligibility => ({ eligible: false, reason });
  if (!canClaimReward(args.timer)) return no("daily_cap_reached");
  if (args.claimedActivityIds.includes(args.activityId)) return no("duplicate_claim");
  if (!args.activity.valid) return no("activity_invalid");
  const lockout = args.tamperLockoutSeconds ?? DEFAULT_TAMPER_LOCKOUT_SECONDS;
  if (args.secondsSinceTamper !== null && args.secondsSinceTamper < lockout) return no("tamper_lockout");
  const cooldown = args.cooldownSeconds ?? DEFAULT_REWARD_COOLDOWN_SECONDS;
  if (args.secondsSinceLastReward !== null && args.secondsSinceLastReward < cooldown) return no("cooldown_active");
  return { eligible: true, reason: null };
}

/** Helper for platforms: is this sample from the same monotonic epoch as `ref`? */
export function sameEpoch(ref: { bootId?: string; monotonicMs: number }, cur: ClockSample): boolean {
  return ref.bootId === cur.bootId && cur.monotonicMs >= ref.monotonicMs;
}
