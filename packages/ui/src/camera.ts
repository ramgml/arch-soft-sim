// Canvas camera math (task 59): pan + zoom of the world container inside a
// responsive Pixi host. Pure functions — the CanvasHost applies the resulting
// transform via `world.setTransform(x, y, scale, scale)`; hit testing and the
// store stay in world coordinates, the camera never leaks into them.
// Task 76 adds the content fit used on level open / window resize: the whole
// scenario stays visible without manual zooming on any viewport, while the
// identity camera is kept whenever everything is already visible at 1:1 (the
// coordinate-click e2e contract — see playwright.config.ts).

/** Zoom range: 0.5 (see the whole 1280×800 world twice over) … 2 (detail).
 *  A content fit may sit below MIN_SCALE (very wide scenarios on narrow
 *  viewports); from there zooming has a soft floor at the current scale. */
export const MIN_SCALE = 0.5;
export const MAX_SCALE = 2;

export interface View {
  /** world-space translation applied before scale (CSS px) */
  x: number;
  y: number;
  scale: number;
}

export const IDENTITY: View = { x: 0, y: 0, scale: 1 };

export const clampScale = (scale: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** Zoom by `factor` keeping the world point under the canvas point
 *  `(cx, cy)` stationary on screen — standard zoom-to-cursor. */
export function zoomAt(view: View, cx: number, cy: number, factor: number): View {
  // soft floor: a deep content fit (below MIN_SCALE) may zoom in/out around
  // its own scale instead of snapping up to MIN_SCALE on the first wheel tick
  const floor = Math.min(MIN_SCALE, view.scale);
  const scale = Math.min(MAX_SCALE, Math.max(floor, view.scale * factor));
  const k = scale / view.scale;
  return { scale, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k };
}

/** Zoom by `factor` around the center of a `width × height` canvas. */
export function zoomCenter(view: View, width: number, height: number, factor: number): View {
  return zoomAt(view, width / 2, height / 2, factor);
}

/** Fit the whole `worldW × worldH` world into a `width × height` canvas with
 *  `pad` px of breathing room, centered. Never zooms in past 1: fit reveals,
 *  it does not magnify. */
export function fitView(width: number, height: number, worldW: number, worldH: number, pad = 24): View {
  const scale = Math.min(1, clampScale(Math.min((width - pad * 2) / worldW, (height - pad * 2) / worldH)));
  return { scale, x: (width - worldW * scale) / 2, y: (height - worldH * scale) / 2 };
}

/** Axis-aligned rect in world px (a scenario block is 120×48). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Content fit (task 76): the bounding box of `rects` fitted into the
 *  `width × height` canvas with `pad` px of breathing room, centered. Fit
 *  reveals, it does not magnify (capped at 1:1) and it never hides content:
 *  on very wide scenarios the scale may fall below MIN_SCALE so every rect
 *  still lands inside the canvas. When everything is already inside the
 *  canvas at 1:1 the identity camera is kept — screen px == world px, the
 *  contract coordinate-based e2e clicks (and the playwright.config.ts layout
 *  comment) rely on. */
export function fitContent(width: number, height: number, rects: readonly Rect[], pad = 24): View {
  if (rects.length === 0) return IDENTITY;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  if (x0 >= 0 && y0 >= 0 && x1 <= width && y1 <= height) return IDENTITY;
  const scale = Math.min(1, (width - pad * 2) / (x1 - x0), (height - pad * 2) / (y1 - y0));
  return {
    scale,
    x: width / 2 - ((x0 + x1) / 2) * scale,
    y: height / 2 - ((y0 + y1) / 2) * scale,
  };
}
