// Canvas camera math (task 59): pan + zoom of the world container inside a
// responsive Pixi host. Pure functions — the CanvasHost applies the resulting
// transform via `world.setTransform(x, y, scale, scale)`; hit testing and the
// store stay in world coordinates, the camera never leaks into them.

/** Zoom range: 0.5 (see the whole 1280×800 world twice over) … 2 (detail). */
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
  const scale = clampScale(view.scale * factor);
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
