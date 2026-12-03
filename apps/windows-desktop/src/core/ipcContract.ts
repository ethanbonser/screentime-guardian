/**
 * IPC contract between the Electron main process (this agent) and the
 * renderer/UI (UI agent). The preload script exposes `window.guardian`.
 */
import type {
  RecoveryChoice,
  TimerEffect,
  TimerState,
} from "@screentime-guardian/shared-core";

export const IPC = {
  /** main -> renderer: TimerSnapshotMessage, ~1/s and on every effect */
  state: "guardian:state",
  /** renderer -> main (invoke): TimerSnapshotMessage */
  getState: "guardian:get-state",
  /** renderer -> main (invoke): minutes:number -> TimerSnapshotMessage. First call applies now; later calls only change tomorrow's limit. */
  setAllowance: "guardian:set-allowance",
  /** renderer -> main (invoke): cap:number (0-10) -> TimerSnapshotMessage. Lowering applies now; raising applies tomorrow. */
  setMaxRewards: "guardian:set-max-rewards",
  /** renderer -> main (invoke): { activityId, choice } -> StartActivityReply */
  startActivity: "guardian:start-activity",
  /** renderer -> main (invoke): { activityId, interactions? } -> ClaimReply */
  claimReward: "guardian:claim-reward",
  /** renderer -> main: scale:number (0.6-3) */
  setWidgetScale: "guardian:widget:set-scale",
  /** renderer -> main: Corner */
  snapWidgetToCorner: "guardian:widget:snap",
} as const;

export interface TimerSnapshotMessage {
  state: TimerState;
  /** Formatted "HH:MM:SS" for convenience. */
  display: string;
  effects: TimerEffect[];
  tamperEvents: number;
  /** false until the first allowance choice (applies now); true after (changes apply tomorrow). */
  allowanceConfigured: boolean;
  /** Raised reward cap that starts tomorrow, or null. */
  pendingMaxDailyRewards: number | null;
}

export interface StartActivityRequest {
  activityId: string;
  choice: RecoveryChoice;
}
export type StartActivityReply =
  | { ok: true; minDurationSeconds: number }
  | { ok: false; reason: string };

export interface ClaimRequest {
  activityId: string;
  interactions?: number;
}
export type ClaimReply =
  | { granted: true; snapshot: TimerSnapshotMessage }
  | { granted: false; reason: string; snapshot: TimerSnapshotMessage };

/** Renderer entry points, resolved relative to the app root. Owned by the UI agent. */
export const RENDERER_PAGES = {
  widget: "src/renderer/widget.html",
  lock: "src/renderer/lock.html",
} as const;
