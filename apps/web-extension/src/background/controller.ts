import {
  GuardianEngine,
  formatRemaining,
  type ClockSample,
  type EngineEffect,
  type EngineSnapshot,
  type TimerEffect,
} from "@screentime-guardian/shared-core";
import type { GuardianMessage, GuardianReply, StateReply } from "./messages";

export interface PersistedBackground {
  engine: EngineSnapshot;
  /** Set when the browser went idle/locked, so the next tick re-baselines the clock. */
  rebaseNext: boolean;
}

export interface BackgroundPlatform {
  load(): Promise<PersistedBackground | null>;
  save(p: PersistedBackground): Promise<void>;
  clock(): ClockSample;
  /** ids of tabs that can be scripted (http/https). */
  injectableTabIds(): Promise<number[]>;
  injectBlur(tabId: number): Promise<void>;
  removeBlur(tabId: number): Promise<void>;
  /** Toolbar badge text/colour. */
  setBadge(text: string, color: string): void;
  defaultAllowanceMinutes: number;
}

const COLORS = { allowed: "#2E7D32", warning: "#F9A825", locked: "#C62828" } as const;

/**
 * Service-worker logic, free of `chrome.*` so it can be unit-tested.
 * MV3 workers are killed at any time: state is persisted on every change and
 * all operations are serialised through one promise chain.
 */
export class BackgroundController {
  private engine: GuardianEngine | null = null;
  private rebaseNext = false;
  /** True once blur has been injected for the current lock episode. */
  private blurApplied = false;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly p: BackgroundPlatform) {}

  /** Run `fn` after all previously queued work. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async ensure(): Promise<GuardianEngine> {
    if (this.engine) return this.engine;
    const saved = await this.p.load();
    const sample = this.p.clock();
    if (saved) {
      this.engine = GuardianEngine.restore(saved.engine, ENGINE_OPTIONS);
      this.rebaseNext = saved.rebaseNext;
    } else {
      this.engine = GuardianEngine.fresh(
        { dailyAllowanceSeconds: this.p.defaultAllowanceMinutes * 60 },
        sample.wallMs,
        ENGINE_OPTIONS,
      );
    }
    return this.engine;
  }

  private async persist(): Promise<void> {
    if (!this.engine) return;
    await this.p.save({ engine: this.engine.snapshot(), rebaseNext: this.rebaseNext });
  }

  private reply(effects: EngineEffect[] = []): StateReply {
    const e = this.engine!;
    return {
      state: e.state,
      display: formatRemaining(e.state.remainingSeconds),
      effects: effects.filter(isTimerEffect),
      tamperEvents: e.tamperEvents,
      allowanceConfigured: e.isAllowanceConfigured,
      pendingMaxDailyRewards: e.pendingMaxDailyRewards,
    };
  }

  private async syncUi(effects: EngineEffect[], force = false): Promise<void> {
    const e = this.engine!;
    const status = e.state.status;
    const minutes = Math.ceil(e.state.remainingSeconds / 60);
    this.p.setBadge(status === "locked" ? "0" : String(minutes), COLORS[status]);
    const timer = effects.filter(isTimerEffect);
    if (timer.some((x) => x.type === "unlocked") || (status !== "locked" && this.blurApplied)) {
      this.blurApplied = false;
      await this.forEachTab((id) => this.p.removeBlur(id));
    } else if (status === "locked" && (!this.blurApplied || force)) {
      // Injection is idempotent in the page; `force` (alarm tick) is a safety net.
      this.blurApplied = true;
      await this.forEachTab((id) => this.p.injectBlur(id));
    }
  }

  private async forEachTab(fn: (id: number) => Promise<void>): Promise<void> {
    const ids = await this.p.injectableTabIds();
    await Promise.all(ids.map((id) => fn(id).catch(() => undefined)));
  }

  /** Tick the engine, first re-baselining the clock if the browser was idle. */
  private tickNow(e: GuardianEngine) {
    const sample = this.p.clock();
    if (this.rebaseNext) {
      e.rebaseClock(sample);
      this.rebaseNext = false;
    }
    return e.tick(sample);
  }

  /** Alarm tick (every ~30s while active). */
  tick(): Promise<StateReply> {
    return this.serial(async () => {
      const e = await this.ensure();
      const r = this.tickNow(e);
      await this.persist();
      await this.syncUi(r.effects, true);
      return this.reply(r.effects);
    });
  }

  /** chrome.idle reported a state change. Idle/locked time is never charged. */
  onIdleStateChanged(state: "active" | "idle" | "locked"): Promise<void> {
    return this.serial(async () => {
      await this.ensure();
      if (state !== "active") {
        this.rebaseNext = true;
        await this.persist();
      }
    });
  }

  /** A tab loaded or navigated: keep it blurred while locked. */
  onTabReady(tabId: number, url: string | undefined): Promise<void> {
    return this.serial(async () => {
      const e = await this.ensure();
      if (e.state.status === "locked" && isHttp(url)) await this.p.injectBlur(tabId).catch(() => undefined);
    });
  }

  handleMessage(msg: GuardianMessage): Promise<GuardianReply> {
    return this.serial(async (): Promise<GuardianReply> => {
      const e = await this.ensure();
      try {
        // Always tick first so replies reflect the current moment.
        const t = this.tickNow(e);
        let effects = t.effects;
        let out: GuardianReply;

        switch (msg.type) {
          case "getState":
            out = { ok: true, kind: "state", ...this.reply(effects) };
            break;
          case "setAllowance": {
            const r = e.setAllowanceMinutes(Number(msg.minutes));
            effects = [...effects, ...r.effects];
            out = { ok: true, kind: "state", ...this.reply(effects) };
            break;
          }
          case "setMaxRewards": {
            const r = e.setMaxDailyRewards(Number(msg.cap));
            effects = [...effects, ...r.effects];
            out = { ok: true, kind: "state", ...this.reply(effects) };
            break;
          }
          case "startActivity": {
            const r = e.startActivity(String(msg.activityId), msg.choice, this.p.clock());
            out = r.ok ? { ok: true, kind: "activityStarted", minDurationSeconds: r.minDurationSeconds } : { ok: false, error: r.reason };
            break;
          }
          case "claimReward": {
            const r = e.claimReward(String(msg.activityId), this.p.clock(), Number(msg.interactions ?? 0));
            effects = [...effects, ...r.effects];
            out = r.granted
              ? { ok: true, kind: "claim", granted: true, ...this.reply(effects) }
              : { ok: true, kind: "claim", granted: false, reason: r.reason, ...this.reply(effects) };
            break;
          }
          default:
            return { ok: false, error: "unknown_message" };
        }
        await this.persist();
        await this.syncUi(effects);
        return out;
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "internal_error" };
      }
    });
  }
}

/**
 * Service workers restart constantly (new bootId each time), so the monotonic
 * clock cannot be compared across restarts: charge wall-clock gaps (capped) and
 * flag any gap longer than 3 minutes while active as a clock jump.
 */
export const ENGINE_OPTIONS = {
  guard: { bootChangeElapsed: "wall" as const, forwardToleranceMs: 3 * 60_000, maxCountableGapSeconds: 60 },
};

function isHttp(url: string | undefined): boolean {
  return !!url && /^https?:\/\//i.test(url);
}

function isTimerEffect(e: EngineEffect): e is TimerEffect {
  return e.type !== "tamper_detected";
}
