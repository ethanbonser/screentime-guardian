/** Pure geometry for the movable, scalable always-on-top corner widget. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export const DEFAULT_WIDGET_SIZE = { width: 220, height: 88 } as const;
export const MIN_SCALE = 0.6;
export const MAX_SCALE = 3;
export const DEFAULT_MARGIN = 16;
export const SNAP_THRESHOLD = 48;

const ASPECT = DEFAULT_WIDGET_SIZE.width / DEFAULT_WIDGET_SIZE.height;

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export function sizeForScale(scale: number): { width: number; height: number } {
  const s = clampScale(scale);
  return {
    width: Math.round(DEFAULT_WIDGET_SIZE.width * s),
    height: Math.round(DEFAULT_WIDGET_SIZE.height * s),
  };
}

/** Scale implied by a (possibly user-resized) width, keeping the aspect ratio. */
export function scaleForWidth(width: number): number {
  return clampScale(width / DEFAULT_WIDGET_SIZE.width);
}

export function cornerBounds(
  workArea: Rect,
  corner: Corner,
  size: { width: number; height: number },
  margin = DEFAULT_MARGIN,
): Rect {
  const left = workArea.x + margin;
  const right = workArea.x + workArea.width - size.width - margin;
  const top = workArea.y + margin;
  const bottom = workArea.y + workArea.height - size.height - margin;
  const x = corner.endsWith("left") ? left : right;
  const y = corner.startsWith("top") ? top : bottom;
  return { x, y, width: size.width, height: size.height };
}

/** Keep the whole widget visible inside the work area (shrinks if it cannot fit). */
export function clampToWorkArea(bounds: Rect, workArea: Rect): Rect {
  const width = Math.min(bounds.width, workArea.width);
  const height = Math.min(bounds.height, workArea.height);
  const x = Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - width);
  const y = Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - height);
  return { x, y, width, height };
}

/** Resize to `scale` about the widget's centre, then keep it on-screen. */
export function applyScale(bounds: Rect, scale: number, workArea: Rect): Rect {
  const size = sizeForScale(scale);
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return clampToWorkArea(
    { x: Math.round(cx - size.width / 2), y: Math.round(cy - size.height / 2), ...size },
    workArea,
  );
}

/** Force the aspect ratio after a manual resize, keyed on width. */
export function enforceAspect(bounds: Rect, workArea: Rect): Rect {
  const scale = scaleForWidth(bounds.width);
  const size = sizeForScale(scale);
  return clampToWorkArea({ x: bounds.x, y: bounds.y, ...size }, workArea);
}

export function nearestCorner(bounds: Rect, workArea: Rect): Corner {
  const cx = bounds.x + bounds.width / 2 - workArea.x;
  const cy = bounds.y + bounds.height / 2 - workArea.y;
  const vertical = cy < workArea.height / 2 ? "top" : "bottom";
  const horizontal = cx < workArea.width / 2 ? "left" : "right";
  return `${vertical}-${horizontal}` as Corner;
}

/** Snap to the nearest corner when within `threshold` px of both edges; otherwise just clamp. */
export function snapToCorner(
  bounds: Rect,
  workArea: Rect,
  threshold = SNAP_THRESHOLD,
  margin = DEFAULT_MARGIN,
): Rect {
  const clamped = clampToWorkArea(bounds, workArea);
  const target = cornerBounds(workArea, nearestCorner(clamped, workArea), clamped, margin);
  const close = Math.abs(clamped.x - target.x) <= threshold && Math.abs(clamped.y - target.y) <= threshold;
  return close ? target : clamped;
}

export const WIDGET_ASPECT = ASPECT;
