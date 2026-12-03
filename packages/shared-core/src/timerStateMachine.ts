import {
  DEFAULT_MAX_DAILY_REWARDS,
  DEFAULT_WARNING_SECONDS,
  MIN_ALLOWED_MINUTES,
  REWARD_MINUTES_GRANT,
  type TimerEffect,
  type TimerEvent,
  type TimerState,
  type TimerStatus,
} from "./types";

export interface CreateTimerOptions {
  dailyAllowanceSeconds: number;
  dayKey: string;
  warningThresholdSeconds?: number;
  maxDailyRewards?: number;
  rewardMinutesGrant?: number;
}

export function statusFor(remainingSeconds: number, warningThresholdSeconds: number): TimerStatus {
  if (remainingSeconds <= 0) return "locked";
  if (remainingSeconds <= warningThresholdSeconds) return "warning";
  return "allowed";
}

export function createTimerState(opts: CreateTimerOptions): TimerState {
  const warning = opts.warningThresholdSeconds ?? DEFAULT_WARNING_SECONDS;
  const allowance = Math.max(0, opts.dailyAllowanceSeconds);
  return {
    status: statusFor(allowance, warning),
    remainingSeconds: allowance,
    dailyAllowanceSeconds: allowance,
    warningThresholdSeconds: warning,
    rewardsClaimedToday: 0,
    maxDailyRewards: opts.maxDailyRewards ?? DEFAULT_MAX_DAILY_REWARDS,
    rewardMinutesGrant: opts.rewardMinutesGrant ?? REWARD_MINUTES_GRANT,
    dayKey: opts.dayKey,
  };
}

export function canClaimReward(state: TimerState): boolean {
  return state.rewardsClaimedToday < state.maxDailyRewards;
}

/** "HH:MM:SS". Seconds are rounded up so 00:00:00 appears only when locked. */
export function formatRemaining(remainingSeconds: number): string {
  const total = Math.max(0, Math.ceil(remainingSeconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(h)}:${p(m)}:${p(s)}`;
}

function transition(prev: TimerState, next: TimerState, effects: TimerEffect[]): void {
  if (prev.status === next.status) return;
  if (next.status === "locked") effects.push({ type: "locked" });
  else if (next.status === "warning") effects.push({ type: "warning_entered" });
  if (prev.status === "locked" && next.status !== "locked") effects.push({ type: "unlocked" });
}

/** Pure reducer. Never mutates `state`. */
export function reduceTimer(
  state: TimerState,
  event: TimerEvent,
): { state: TimerState; effects: TimerEffect[] } {
  const effects: TimerEffect[] = [];

  switch (event.type) {
    case "tick": {
      const elapsed = Number.isFinite(event.elapsedSeconds) ? Math.max(0, event.elapsedSeconds) : 0;
      if (state.status === "locked" || elapsed === 0) return { state, effects };
      const remaining = Math.max(0, state.remainingSeconds - elapsed);
      const next: TimerState = {
        ...state,
        remainingSeconds: remaining,
        status: statusFor(remaining, state.warningThresholdSeconds),
      };
      transition(state, next, effects);
      return { state: next, effects };
    }

    case "grant_reward": {
      if (!canClaimReward(state)) {
        effects.push({ type: "reward_rejected", reason: "daily_cap_reached" });
        return { state, effects };
      }
      const remaining = state.remainingSeconds + state.rewardMinutesGrant * 60;
      const next: TimerState = {
        ...state,
        remainingSeconds: remaining,
        rewardsClaimedToday: state.rewardsClaimedToday + 1,
        status: statusFor(remaining, state.warningThresholdSeconds),
      };
      effects.push({ type: "reward_granted", minutes: state.rewardMinutesGrant });
      transition(state, next, effects);
      return { state: next, effects };
    }

    case "new_day": {
      if (event.dayKey === state.dayKey) return { state, effects };
      const next: TimerState = {
        ...state,
        dayKey: event.dayKey,
        remainingSeconds: state.dailyAllowanceSeconds,
        rewardsClaimedToday: 0,
        status: statusFor(state.dailyAllowanceSeconds, state.warningThresholdSeconds),
      };
      effects.push({ type: "day_reset" });
      transition(state, next, effects);
      return { state: next, effects };
    }

    case "set_allowance": {
      const secs = Number.isFinite(event.seconds) ? event.seconds : state.dailyAllowanceSeconds;
      const allowance = Math.max(MIN_ALLOWED_MINUTES * 60, secs);
      // Not applying now: today's time may shrink to the new limit but never grows.
      const remaining = event.applyNow ? allowance : Math.min(state.remainingSeconds, allowance);
      const next: TimerState = {
        ...state,
        dailyAllowanceSeconds: allowance,
        remainingSeconds: remaining,
        status: statusFor(remaining, state.warningThresholdSeconds),
      };
      transition(state, next, effects);
      return { state: next, effects };
    }

    case "configure": {
      const merged = { ...state, ...event.patch };
      const next: TimerState = { ...merged, status: statusFor(merged.remainingSeconds, merged.warningThresholdSeconds) };
      transition(state, next, effects);
      return { state: next, effects };
    }
  }
}
