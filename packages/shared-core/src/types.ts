/**
 * Shared contracts for every platform. UI code and platform scaffolds type
 * against this file — change it deliberately and update CLAUDE.md.
 */

export const MIN_ALLOWED_MINUTES = 10;
export const REWARD_MINUTES_GRANT = 30;
export const DEFAULT_MAX_DAILY_REWARDS = 3;
export const DEFAULT_WARNING_SECONDS = 5 * 60;

export type AgeGroup = "kid" | "teen" | "adult";
export type Sex = "female" | "male" | "other" | "unspecified";
export type TimerStatus = "allowed" | "warning" | "locked";

/** The five recovery options offered at 00:00:00. */
export const RECOVERY_CHOICES = [
  "chore",
  "activity",
  "break",
  "media_message",
  "brain_game",
] as const;
export type RecoveryChoice = (typeof RECOVERY_CHOICES)[number];

/** Onboarding answers. */
export interface SleepAssessmentInput {
  /** "MM/YYYY" */
  birthDate: string;
  sex: Sex;
  /** Average nightly sleep, hours (0–24). */
  avgSleepHours: number;
  /** 0 (erratic) – 100 (very regular). */
  sleepConsistencyScore: number;
  /** 0 (alert all day) – 10 (exhausted). */
  daytimeFatigueLevel: number;
}

export interface RecommendationFactor {
  id: "age_baseline" | "sleep_duration" | "sleep_consistency" | "daytime_fatigue";
  label: string;
  /** Multiplier applied to the running total (baseline factor is 1). */
  multiplier: number;
  detail: string;
}

export interface ScreentimeRecommendation {
  ageYears: number;
  ageGroup: AgeGroup;
  baselineMinutes: number;
  recommendedMinutes: number;
  recommendedHours: number;
  minAllowedMinutes: number;
  /** Selectable daily limits in minutes, ascending, min..recommended inclusive. */
  presetsMinutes: number[];
  recommendedSleepHours: { min: number; max: number };
  sleepDeficitHours: number;
  factors: RecommendationFactor[];
  /** Paragraph for the analysis screen. */
  explanation: string;
  /** Short bullet lines for the analysis screen. */
  highlights: string[];
}

export interface TimerState {
  status: TimerStatus;
  remainingSeconds: number;
  dailyAllowanceSeconds: number;
  warningThresholdSeconds: number;
  rewardsClaimedToday: number;
  maxDailyRewards: number;
  rewardMinutesGrant: number;
  /** Local calendar day, "YYYY-MM-DD". */
  dayKey: string;
}

export type TimerEffect =
  | { type: "warning_entered" }
  | { type: "locked" }
  | { type: "unlocked" }
  | { type: "reward_granted"; minutes: number }
  | { type: "reward_rejected"; reason: "daily_cap_reached" }
  | { type: "day_reset" };

export type TimerEvent =
  | { type: "tick"; elapsedSeconds: number }
  | { type: "grant_reward" }
  | { type: "new_day"; dayKey: string }
  /** User picked a daily limit. Clamped to MIN_ALLOWED_MINUTES. `applyNow` resets remaining time (first setup only); otherwise remaining can only shrink. */
  | { type: "set_allowance"; seconds: number; applyNow: boolean }
  | {
      type: "configure";
      patch: Partial<
        Pick<
          TimerState,
          | "dailyAllowanceSeconds"
          | "warningThresholdSeconds"
          | "maxDailyRewards"
          | "rewardMinutesGrant"
        >
      >;
    };

/** A clock reading from a platform. `monotonicMs` must not follow the wall clock. */
export interface ClockSample {
  wallMs: number;
  monotonicMs: number;
  /** Changes when `monotonicMs` restarts (reboot, service-worker restart). */
  bootId?: string;
}

export interface ActivityRequirement {
  choice: RecoveryChoice;
  minDurationSeconds: number;
  /** Minimum user interactions (taps/answers); 0 if not applicable. */
  minInteractions?: number;
}
