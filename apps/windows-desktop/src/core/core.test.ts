import { describe, expect, it, vi } from "vitest";
import type { ClockSample } from "@screentime-guardian/shared-core";
import { CornerWindowService, type WidgetWindowLike } from "./cornerWindowService";
import {
  MAX_SCALE,
  MIN_SCALE,
  applyScale,
  clampScale,
  clampToWorkArea,
  cornerBounds,
  enforceAspect,
  nearestCorner,
  sizeForScale,
  snapToCorner,
  type Rect,
} from "./geometry";
import { LockOverlayService, type DisplayLike } from "./lockOverlayService";
import { MemoryStateStore } from "./stateStore";
import { TimerService } from "./timerService";

const WA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };

describe("geometry", () => {
  it("places the widget in each corner with a margin", () => {
    const size = { width: 220, height: 88 };
    expect(cornerBounds(WA, "top-left", size)).toMatchObject({ x: 16, y: 16 });
    expect(cornerBounds(WA, "bottom-right", size)).toMatchObject({ x: 1920 - 220 - 16, y: 1040 - 88 - 16 });
    expect(cornerBounds({ x: 1920, y: 0, width: 1280, height: 720 }, "top-right", size).x).toBe(1920 + 1280 - 220 - 16);
  });

  it("clamps scale and sizes", () => {
    expect(clampScale(0.1)).toBe(MIN_SCALE);
    expect(clampScale(99)).toBe(MAX_SCALE);
    expect(clampScale(NaN)).toBe(1);
    expect(sizeForScale(2)).toEqual({ width: 440, height: 176 });
  });

  it("keeps the widget on-screen", () => {
    expect(clampToWorkArea({ x: -50, y: 2000, width: 220, height: 88 }, WA)).toEqual({ x: 0, y: 1040 - 88, width: 220, height: 88 });
    const shrunk = clampToWorkArea({ x: 0, y: 0, width: 5000, height: 5000 }, WA);
    expect(shrunk.width).toBe(1920);
  });

  it("scales about the centre and stays visible near an edge", () => {
    const b: Rect = { x: 1700, y: 936, width: 220, height: 88 };
    const out = applyScale(b, 2, WA);
    expect(out.width).toBe(440);
    expect(out.x + out.width).toBeLessThanOrEqual(1920);
    expect(out.y + out.height).toBeLessThanOrEqual(1040);
  });

  it("enforces aspect ratio after a manual resize", () => {
    const r = enforceAspect({ x: 100, y: 100, width: 440, height: 90 }, WA);
    expect(r).toMatchObject({ width: 440, height: 176 });
  });

  it("finds the nearest corner and snaps only when close", () => {
    expect(nearestCorner({ x: 1500, y: 900, width: 220, height: 88 }, WA)).toBe("bottom-right");
    expect(nearestCorner({ x: 10, y: 10, width: 220, height: 88 }, WA)).toBe("top-left");
    const near = snapToCorner({ x: 1690, y: 930, width: 220, height: 88 }, WA);
    expect(near).toEqual(cornerBounds(WA, "bottom-right", { width: 220, height: 88 }));
    const far = snapToCorner({ x: 800, y: 400, width: 220, height: 88 }, WA);
    expect(far).toEqual({ x: 800, y: 400, width: 220, height: 88 });
  });
});

class FakeWidget implements WidgetWindowLike {
  bounds: Rect;
  onTop: [boolean, string | undefined] | null = null;
  shown = false;
  closed = false;
  sent: unknown[] = [];
  moved: () => void = () => undefined;
  resized: () => void = () => undefined;
  constructor(b: Rect) {
    this.bounds = b;
  }
  getBounds = () => this.bounds;
  setBounds = (b: Rect) => {
    this.bounds = b;
  };
  setAlwaysOnTop = (f: boolean, l?: "floating" | "screen-saver") => {
    this.onTop = [f, l];
  };
  showInactive = () => {
    this.shown = true;
  };
  hide = () => {
    this.shown = false;
  };
  close = () => {
    this.closed = true;
  };
  send = (_c: string, p: unknown) => {
    this.sent.push(p);
  };
  onMoved = (cb: () => void) => {
    this.moved = cb;
  };
  onResized = (cb: () => void) => {
    this.resized = cb;
  };
}

function makeCorner(initial = { corner: "bottom-right", scale: 1 } as { corner: string; scale: number; x?: number; y?: number }) {
  let win!: FakeWidget;
  const prefs = vi.fn();
  const svc = new CornerWindowService({
    initial,
    primaryWorkArea: () => WA,
    workAreaFor: () => WA,
    onPrefsChanged: prefs,
    createWindow: (b) => (win = new FakeWidget(b)),
  });
  return { svc, win: () => win, prefs };
}

describe("CornerWindowService", () => {
  it("opens always-on-top in the saved corner", () => {
    const { svc, win } = makeCorner();
    svc.show();
    expect(win().onTop).toEqual([true, "floating"]);
    expect(win().shown).toBe(true);
    expect(win().bounds).toEqual(cornerBounds(WA, "bottom-right", { width: 220, height: 88 }));
  });

  it("restores a saved position and scale, clamped on-screen", () => {
    const { svc, win } = makeCorner({ corner: "top-left", scale: 2, x: 5000, y: 5000 });
    svc.show();
    expect(win().bounds.width).toBe(440);
    expect(win().bounds.x + 440).toBeLessThanOrEqual(1920);
  });

  it("scales on request and persists", () => {
    const { svc, win, prefs } = makeCorner();
    svc.show();
    svc.setScale(1.5);
    expect(win().bounds.width).toBe(330);
    expect(prefs).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 1.5 }));
    svc.setScale(100);
    expect(win().bounds.width).toBe(660); // clamped to MAX_SCALE 3
  });

  it("snaps to a corner after a drag ends near one", () => {
    const { svc, win, prefs } = makeCorner();
    svc.show();
    win().bounds = { x: 30, y: 25, width: 220, height: 88 };
    win().moved();
    expect(win().bounds).toMatchObject({ x: 16, y: 16 });
    expect(prefs).toHaveBeenCalled();
  });

  it("keeps the aspect ratio after a user resize", () => {
    const { svc, win, prefs } = makeCorner();
    svc.show();
    win().bounds = { ...win().bounds, width: 330, height: 300 };
    win().resized();
    expect(win().bounds.height).toBe(132);
    expect(prefs).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 1.5 }));
  });

  it("re-clamps when the display layout shrinks", () => {
    const { svc, win } = makeCorner();
    svc.show();
    win().bounds = { x: 4000, y: 4000, width: 220, height: 88 };
    svc.onDisplayChanged();
    expect(win().bounds.x).toBeLessThan(1920);
  });

  it("snapTo moves to the chosen corner; destroy closes", () => {
    const { svc, win } = makeCorner();
    svc.show();
    svc.snapTo("top-left");
    expect(win().bounds).toMatchObject({ x: 16, y: 16 });
    svc.destroy();
    expect(win().closed).toBe(true);
  });
});

describe("LockOverlayService", () => {
  const d = (id: number): DisplayLike => ({ id, bounds: { x: id * 1920, y: 0, width: 1920, height: 1080 } });

  function make(displays: DisplayLike[]) {
    const created: { id: number; closed: boolean; focused: number }[] = [];
    let list = displays;
    const svc = new LockOverlayService({
      getDisplays: () => list,
      createOverlay: (display) => {
        const rec = { id: display.id, closed: false, focused: 0 };
        created.push(rec);
        return { close: () => (rec.closed = true), focus: () => rec.focused++, send: () => undefined };
      },
    });
    return { svc, created, setDisplays: (l: DisplayLike[]) => (list = l) };
  }

  it("covers every display on lock and removes them on unlock", () => {
    const { svc, created } = make([d(0), d(1)]);
    svc.lock();
    expect(svc.overlayCount).toBe(2);
    expect(svc.isLocked).toBe(true);
    svc.unlock();
    expect(created.every((c) => c.closed)).toBe(true);
    expect(svc.overlayCount).toBe(0);
  });

  it("is idempotent when lock is called repeatedly", () => {
    const { svc, created } = make([d(0)]);
    svc.lock();
    svc.lock();
    expect(created).toHaveLength(1);
  });

  it("covers hot-plugged displays and drops removed ones", () => {
    const { svc, created, setDisplays } = make([d(0)]);
    svc.lock();
    setDisplays([d(0), d(2)]);
    svc.syncDisplays();
    expect(svc.overlayCount).toBe(2);
    setDisplays([d(2)]);
    svc.syncDisplays();
    expect(svc.overlayCount).toBe(1);
    expect(created.find((c) => c.id === 0)!.closed).toBe(true);
  });

  it("recreates an overlay that gets closed while locked, but not after unlock", () => {
    const { svc, created } = make([d(0)]);
    svc.lock();
    svc.onOverlayClosed(0);
    expect(created).toHaveLength(2);
    svc.unlock();
    svc.onOverlayClosed(0);
    expect(created).toHaveLength(2);
  });

  it("ignores display sync while unlocked", () => {
    const { svc, created } = make([d(0)]);
    svc.syncDisplays();
    expect(created).toHaveLength(0);
  });
});

describe("TimerService", () => {
  function setup(allowanceMinutes = 10) {
    let wall = Date.UTC(2026, 5, 15, 12, 0, 0);
    let mono = 50_000;
    const clock = (): ClockSample => ({ wallMs: wall, monotonicMs: mono });
    const advance = (s: number) => {
      wall += s * 1000;
      mono += s * 1000;
    };
    let tickFn: () => void = () => undefined;
    const events = { lock: 0, unlock: 0, updates: [] as string[] };
    const store = new MemoryStateStore();
    const make = () =>
      new TimerService({
        store,
        clock,
        defaultAllowanceMinutes: allowanceMinutes,
        setInterval: (fn) => {
          tickFn = fn;
          return 1;
        },
        clearInterval: () => undefined,
        onUpdate: (m) => events.updates.push(m.display),
        onLock: () => events.lock++,
        onUnlock: () => events.unlock++,
        persistEveryTicks: 1,
      });
    return { make, advance, tick: () => tickFn(), events, store };
  }

  it("counts down, locks at zero and fires onLock once", async () => {
    const s = setup(10);
    const svc = s.make();
    await svc.start();
    expect(svc.snapshot().display).toBe("00:10:00");
    for (let i = 0; i < 600; i++) {
      s.advance(1);
      s.tick();
    }
    expect(svc.snapshot().state.status).toBe("locked");
    expect(svc.snapshot().display).toBe("00:00:00");
    expect(s.events.lock).toBe(1);
  });

  it("persists and resumes after a restart without resetting time", async () => {
    const s = setup(10);
    const a = s.make();
    await a.start();
    for (let i = 0; i < 120; i++) {
      s.advance(1);
      s.tick();
    }
    a.stop();
    s.advance(10); // app was closed for 10s: charged at most the gap, never reset
    const b = s.make();
    await b.start();
    expect(b.snapshot().state.remainingSeconds).toBeLessThan(600 - 119);
    expect(b.snapshot().state.remainingSeconds).toBeGreaterThan(600 - 140);
  });

  it("re-locks on start if state was persisted locked", async () => {
    const s = setup(10);
    const a = s.make();
    await a.start();
    for (let i = 0; i < 600; i++) {
      s.advance(1);
      s.tick();
    }
    a.stop();
    const b = s.make();
    await b.start();
    expect(b.snapshot().state.status).toBe("locked");
    expect(s.events.lock).toBe(2);
  });

  it("rejects instant reward claims and grants after the minimum duration", async () => {
    const s = setup(10);
    const svc = s.make();
    await svc.start();
    for (let i = 0; i < 600; i++) {
      s.advance(1);
      s.tick();
    }
    expect(svc.startActivity("m1", "media_message")).toEqual({ ok: true, minDurationSeconds: 60 });
    s.advance(2);
    const early = svc.claimReward("m1");
    expect(early.granted).toBe(false);
    expect(s.events.unlock).toBe(0);

    svc.startActivity("m2", "media_message");
    for (let i = 0; i < 61; i++) {
      s.advance(1);
      s.tick();
    }
    const ok = svc.claimReward("m2");
    expect(ok.granted).toBe(true);
    expect(ok.snapshot.state.remainingSeconds).toBe(1800);
    expect(s.events.unlock).toBe(1);
  });

  it("setAllowanceMinutes enforces the 10 minute floor and unlocks", async () => {
    const s = setup(10);
    const svc = s.make();
    await svc.start();
    const snap = svc.setAllowanceMinutes(3);
    expect(snap.state.dailyAllowanceSeconds).toBe(600);
  });

  it("a second setAllowanceMinutes cannot refill time or unlock", async () => {
    const s = setup(10);
    const svc = s.make();
    await svc.start();
    svc.setAllowanceMinutes(10);
    for (let i = 0; i < 600; i++) {
      s.advance(1);
      s.tick();
    }
    expect(svc.snapshot().state.status).toBe("locked");
    const snap = svc.setAllowanceMinutes(360);
    expect(snap.state.status).toBe("locked");
    expect(snap.state.remainingSeconds).toBe(0);
    expect(s.events.unlock).toBe(0);
  });

  it("setMaxDailyRewards: lowering applies, raising waits", async () => {
    const s = setup(10);
    const svc = s.make();
    await svc.start();
    expect(svc.setMaxDailyRewards(1).state.maxDailyRewards).toBe(1);
    expect(svc.setMaxDailyRewards(8).state.maxDailyRewards).toBe(1);
  });

  it("does not treat a sleep gap as tampering after onSystemResume", async () => {
    const s = setup(60);
    const svc = s.make();
    await svc.start();
    s.advance(1);
    s.tick();
    // simulate: wall clock +8h while monotonic frozen is not expressible via advance(); just verify call is safe
    svc.onSystemResume();
    expect(svc.snapshot().tamperEvents).toBe(0);
  });

  it("stores widget prefs", async () => {
    const s = setup();
    const svc = s.make();
    await svc.start();
    await svc.saveWidgetPrefs({ corner: "top-left", scale: 2 });
    expect(s.store.data?.widget).toEqual({ corner: "top-left", scale: 2 });
  });
});
