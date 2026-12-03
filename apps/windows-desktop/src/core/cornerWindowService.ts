import {
  DEFAULT_WIDGET_SIZE,
  applyScale,
  clampScale,
  cornerBounds,
  enforceAspect,
  scaleForWidth,
  sizeForScale,
  snapToCorner,
  type Corner,
  type Rect,
} from "./geometry";

/** The slice of Electron's BrowserWindow this service needs (adapted in main.ts). */
export interface WidgetWindowLike {
  getBounds(): Rect;
  setBounds(bounds: Rect): void;
  setAlwaysOnTop(flag: boolean, level?: "floating" | "screen-saver"): void;
  showInactive(): void;
  hide(): void;
  close(): void;
  send(channel: string, payload: unknown): void;
  onMoved(cb: () => void): void;
  onResized(cb: () => void): void;
}

export interface CornerWindowDeps {
  createWindow(bounds: Rect): WidgetWindowLike;
  /** Work area of the display containing (most of) `bounds`. */
  workAreaFor(bounds: Rect): Rect;
  primaryWorkArea(): Rect;
  initial: { corner: string; scale: number; x?: number; y?: number };
  onPrefsChanged(prefs: { corner: string; scale: number; x?: number; y?: number }): void;
}

const CORNERS: Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
const asCorner = (c: string): Corner => (CORNERS.includes(c as Corner) ? (c as Corner) : "bottom-right");

/** Always-on-top, draggable, scalable corner timer. */
export class CornerWindowService {
  private win: WidgetWindowLike | null = null;
  private corner: Corner;
  private scale: number;
  private adjusting = false;

  constructor(private readonly deps: CornerWindowDeps) {
    this.corner = asCorner(deps.initial.corner);
    this.scale = clampScale(deps.initial.scale);
  }

  show(): void {
    if (this.win) return;
    const primary = this.deps.primaryWorkArea();
    const size = sizeForScale(this.scale);
    const { x, y } = this.deps.initial;
    const start: Rect =
      typeof x === "number" && typeof y === "number"
        ? { x, y, ...size }
        : cornerBounds(primary, this.corner, size);
    const area = this.deps.workAreaFor(start);
    const bounds = applyScale(start, this.scale, area);

    const win = this.deps.createWindow(bounds);
    // 'floating' stays above normal windows; the lock overlay uses 'screen-saver' above it.
    win.setAlwaysOnTop(true, "floating");
    win.onMoved(() => this.handleMoved());
    win.onResized(() => this.handleResized());
    win.showInactive();
    this.win = win;
  }

  hide(): void {
    this.win?.hide();
  }

  destroy(): void {
    this.win?.close();
    this.win = null;
  }

  setScale(scale: number): void {
    if (!this.win) return;
    this.scale = clampScale(scale);
    const b = this.win.getBounds();
    this.adjust(applyScale(b, this.scale, this.deps.workAreaFor(b)));
    this.emitPrefs();
  }

  snapTo(corner: Corner): void {
    if (!this.win) return;
    this.corner = corner;
    const b = this.win.getBounds();
    const size = sizeForScale(this.scale);
    this.adjust(cornerBounds(this.deps.workAreaFor(b), corner, size));
    this.emitPrefs();
  }

  /** Re-clamp after a display is removed or resolution changes. */
  onDisplayChanged(): void {
    if (!this.win) return;
    const b = this.win.getBounds();
    this.adjust(applyScale(b, this.scale, this.deps.workAreaFor(b)));
  }

  broadcast(channel: string, payload: unknown): void {
    this.win?.send(channel, payload);
  }

  private handleMoved(): void {
    if (!this.win || this.adjusting) return;
    const b = this.win.getBounds();
    const snapped = snapToCorner(b, this.deps.workAreaFor(b));
    if (snapped.x !== b.x || snapped.y !== b.y) this.adjust(snapped);
    this.emitPrefs();
  }

  private handleResized(): void {
    if (!this.win || this.adjusting) return;
    const b = this.win.getBounds();
    const fixed = enforceAspect(b, this.deps.workAreaFor(b));
    this.scale = scaleForWidth(fixed.width);
    if (fixed.width !== b.width || fixed.height !== b.height || fixed.x !== b.x || fixed.y !== b.y) this.adjust(fixed);
    this.emitPrefs();
  }

  private adjust(bounds: Rect): void {
    if (!this.win) return;
    this.adjusting = true;
    try {
      this.win.setBounds(bounds);
    } finally {
      this.adjusting = false;
    }
  }

  private emitPrefs(): void {
    if (!this.win) return;
    const b = this.win.getBounds();
    this.corner = asCorner(this.corner);
    this.deps.onPrefsChanged({ corner: this.corner, scale: this.scale, x: b.x, y: b.y });
  }
}

export { DEFAULT_WIDGET_SIZE };
