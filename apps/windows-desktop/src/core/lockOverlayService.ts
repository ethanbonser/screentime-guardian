import type { Rect } from "./geometry";

export interface OverlayWindowLike {
  close(): void;
  focus(): void;
  send(channel: string, payload: unknown): void;
}

export interface DisplayLike {
  id: number;
  bounds: Rect;
}

export interface LockOverlayDeps {
  getDisplays(): DisplayLike[];
  /**
   * Create a frameless, always-on-top ('screen-saver' level), non-closable
   * window covering `display.bounds`, with an acrylic/blurred background where
   * the OS supports it. Content comes from RENDERER_PAGES.lock.
   */
  createOverlay(display: DisplayLike): OverlayWindowLike;
}

/** One blurred full-screen overlay per display while the timer is locked. */
export class LockOverlayService {
  private overlays = new Map<number, OverlayWindowLike>();
  private locked = false;

  constructor(private readonly deps: LockOverlayDeps) {}

  get isLocked(): boolean {
    return this.locked;
  }

  lock(): void {
    this.locked = true;
    this.syncDisplays();
  }

  unlock(): void {
    this.locked = false;
    for (const w of this.overlays.values()) w.close();
    this.overlays.clear();
  }

  /** Call on display-added/removed/metrics-changed so every screen stays covered. */
  syncDisplays(): void {
    if (!this.locked) return;
    const current = new Map(this.deps.getDisplays().map((d) => [d.id, d]));
    for (const [id, win] of this.overlays) {
      if (!current.has(id)) {
        win.close();
        this.overlays.delete(id);
      }
    }
    for (const [id, display] of current) {
      if (!this.overlays.has(id)) this.overlays.set(id, this.deps.createOverlay(display));
    }
    [...this.overlays.values()][0]?.focus();
  }

  /** Called if something closes an overlay while locked (e.g. Alt+F4): re-create it. */
  onOverlayClosed(displayId: number): void {
    this.overlays.delete(displayId);
    if (this.locked) this.syncDisplays();
  }

  broadcast(channel: string, payload: unknown): void {
    for (const w of this.overlays.values()) w.send(channel, payload);
  }

  get overlayCount(): number {
    return this.overlays.size;
  }
}
