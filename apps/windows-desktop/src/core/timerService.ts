import os from "node:os";
import {
  GuardianEngine,
  formatRemaining,
  type ClockSample,
  type EngineEffect,
  type RecoveryChoice,
  type TimerEffect,
} from "@screentime-guardian/shared-core";
import type { ClaimReply, StartActivityReply, TimerSnapshotMessage } from "./ipcContract";
import type { PersistedState, StateStore } from "./stateStore";

/** os.uptime() keeps counting across app restarts and resets on reboot. */
export function systemClock(): ClockSample {
  return { wallMs: Date.now(), monotonicMs: Math.round(os.uptime() * 1000) };
}

export interface TimerServiceDeps {
  store: StateStore;
  clock?: () => ClockSample;
  /** Injected for tests. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  defaultAllowanceMinutes?: number;
  onUpdate: (msg: TimerSnapshotMessage) => void;
  onLock: () => void;
  onUnlock: () => void;
  /** Persist at most every N ticks (plus on every effect). */
  persistEveryTicks?: number;
}

/** Main-process timer: 1 Hz tick, persistence, and lock/unlock side effects. */
export class TimerService {
  private engine!: GuardianEngine;
  private persisted: PersistedState = { engine: null, widget: { corner: "bottom-right", scale: 1 } };
  private handle: unknown = null;
  private ticks = 0;
  private readonly clock: () => ClockSample;

  constructor(private readonly deps: TimerServiceDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  async start(): Promise<void> {
    const loaded = await this.deps.store.load();
    if (loaded) this.persisted = loaded;
    const sample = this.clock();
    this.engine = loaded?.engine
      ? GuardianEngine.restore(loaded.engine)
      : GuardianEngine.fresh(
          { dailyAllowanceSeconds: (this.deps.defaultAllowanceMinutes ?? 60) * 60 },
          sample.wallMs,
        );
    // Restored after an app restart: first tick compares against the stored sample.
    const result = this.engine.tick(sample);
    this.afterChange(result.effects, true);

    const si = this.deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.handle = si(() => this.tick(), 1000);
    if (this.engine.state.status === "locked") this.deps.onLock();
  }

  stop(): void {
    if (this.handle !== null) (this.deps.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout)))(this.handle);
    this.handle = null;
    void this.persist();
  }

  get widgetPrefs(): PersistedState["widget"] {
    return this.persisted.widget;
  }

  async saveWidgetPrefs(prefs: PersistedState["widget"]): Promise<void> {
    this.persisted.widget = prefs;
    await this.persist();
  }

  snapshot(effects: TimerEffect[] = []): TimerSnapshotMessage {
    const s = this.engine.state;
    return {
      state: s,
      display: formatRemaining(s.remainingSeconds),
      effects,
      tamperEvents: this.engine.tamperEvents,
      allowanceConfigured: this.engine.isAllowanceConfigured,
      pendingMaxDailyRewards: this.engine.pendingMaxDailyRewards,
    };
  }

  tick(): void {
    const r = this.engine.tick(this.clock());
    this.afterChange(r.effects, false);
  }

  /** Call from powerMonitor 'resume' so sleep is not mistaken for clock tampering. */
  onSystemResume(): void {
    this.engine.rebaseClock(this.clock());
    this.tick();
  }

  /** First call applies now; later calls only change tomorrow's limit (see GuardianEngine). */
  setAllowanceMinutes(minutes: number): TimerSnapshotMessage {
    const r = this.engine.setAllowanceMinutes(minutes);
    this.afterChange(r.effects, true);
    return this.snapshot(r.effects.filter(isTimerEffect));
  }

  setMaxDailyRewards(cap: number): TimerSnapshotMessage {
    const r = this.engine.setMaxDailyRewards(cap);
    this.afterChange(r.effects, true);
    return this.snapshot(r.effects.filter(isTimerEffect));
  }

  startActivity(activityId: string, choice: RecoveryChoice): StartActivityReply {
    const r = this.engine.startActivity(activityId, choice, this.clock());
    return r.ok ? { ok: true, minDurationSeconds: r.minDurationSeconds } : { ok: false, reason: r.reason };
  }

  claimReward(activityId: string, interactions = 0): ClaimReply {
    const r = this.engine.claimReward(activityId, this.clock(), interactions);
    this.afterChange(r.effects, true);
    const snapshot = this.snapshot(r.effects.filter(isTimerEffect));
    return r.granted ? { granted: true, snapshot } : { granted: false, reason: r.reason, snapshot };
  }

  private afterChange(effects: EngineEffect[], forcePersist: boolean): void {
    const timerEffects = effects.filter(isTimerEffect);
    if (timerEffects.some((e) => e.type === "locked")) this.deps.onLock();
    if (timerEffects.some((e) => e.type === "unlocked")) this.deps.onUnlock();
    this.deps.onUpdate(this.snapshot(timerEffects));
    this.ticks += 1;
    if (forcePersist || effects.length > 0 || this.ticks % (this.deps.persistEveryTicks ?? 5) === 0) {
      void this.persist();
    }
  }

  private async persist(): Promise<void> {
    this.persisted.engine = this.engine.snapshot();
    await this.deps.store.save(this.persisted);
  }
}

function isTimerEffect(e: EngineEffect): e is TimerEffect {
  return e.type !== "tamper_detected";
}
