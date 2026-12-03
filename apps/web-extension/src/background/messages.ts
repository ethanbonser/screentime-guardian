import type {
  RecoveryChoice,
  TimerEffect,
  TimerState,
} from "@screentime-guardian/shared-core";

/** Messages the popup / overlay send via chrome.runtime.sendMessage. */
export type GuardianMessage =
  | { type: "getState" }
  /** First call applies now; later calls change tomorrow's limit only. */
  | { type: "setAllowance"; minutes: number }
  /** Lowering applies now; raising applies from tomorrow. 0-10. */
  | { type: "setMaxRewards"; cap: number }
  | { type: "startActivity"; activityId: string; choice: RecoveryChoice }
  | { type: "claimReward"; activityId: string; interactions?: number };

export interface StateReply {
  state: TimerState;
  /** "HH:MM:SS" */
  display: string;
  effects: TimerEffect[];
  tamperEvents: number;
  /** false until the first allowance choice (which applies now); true after (changes apply tomorrow). */
  allowanceConfigured: boolean;
  /** Raised reward cap that starts tomorrow, or null. */
  pendingMaxDailyRewards: number | null;
}

export type GuardianReply =
  | ({ ok: true; kind: "state" } & StateReply)
  | { ok: true; kind: "activityStarted"; minDurationSeconds: number }
  | ({ ok: true; kind: "claim"; granted: boolean; reason?: string } & StateReply)
  | { ok: false; error: string };

/** Marker element injected by the lock blur. The UI overlay may reuse this id. */
export const LOCK_OVERLAY_ID = "sg-lock-overlay";
export const LOCK_STYLE_ID = "sg-lock-style";
