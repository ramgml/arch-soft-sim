// task 59 — camera math invariants: zoom-to-cursor keeps the world point
// under the cursor stationary, scale clamps, fit reveals without magnifying.
import { describe, expect, it } from 'vitest';
import { IDENTITY, MAX_SCALE, MIN_SCALE, clampScale, fitContent, fitView, zoomAt, zoomCenter } from '../src/camera';

/** world → canvas coords under a view */
const toCanvas = (v: { x: number; y: number; scale: number }, wx: number, wy: number) => ({
  x: wx * v.scale + v.x,
  y: wy * v.scale + v.y,
});

describe('camera', () => {
  it('clamps scale into [0.5, 2]', () => {
    expect(clampScale(0.1)).toBe(MIN_SCALE);
    expect(clampScale(1)).toBe(1);
    expect(clampScale(99)).toBe(MAX_SCALE);
  });

  it('zoom to cursor keeps the world point under the cursor stationary', () => {
    // cursor at canvas (300, 200) over world (300, 200) at identity
    const before = toCanvas(IDENTITY, 300, 200);
    const next = zoomAt(IDENTITY, before.x, before.y, 1.6);
    // the same world point maps to the same canvas point after zoom
    expect(toCanvas(next, 300, 200)).toEqual(before);
  });

  it('zoom respects the clamp at both ends', () => {
    expect(zoomAt(IDENTITY, 100, 100, 100).scale).toBe(MAX_SCALE);
    expect(zoomAt(IDENTITY, 100, 100, 0.001).scale).toBe(MIN_SCALE);
    // zooming at the clamp is a no-op around the same point
    const maxed = zoomAt(IDENTITY, 100, 100, 100);
    expect(zoomAt(maxed, 40, 40, 2)).toEqual(maxed);
  });

  it('center zoom keeps the canvas center stationary', () => {
    const from = { x: 40, y: -20, scale: 1.3 };
    const next = zoomCenter(from, 1280, 800, 0.8);
    // the world point that sat under the canvas center before the zoom
    // stays there after it
    const worldUnderCenter = { x: (640 - from.x) / from.scale, y: (400 - from.y) / from.scale };
    expect(toCanvas(next, worldUnderCenter.x, worldUnderCenter.y).x).toBeCloseTo(640);
    expect(toCanvas(next, worldUnderCenter.x, worldUnderCenter.y).y).toBeCloseTo(400);
  });

  it('fit reveals the whole world, centered, without magnifying', () => {
    // viewport smaller than the world: scale < 1, world centered
    const small = fitView(800, 600, 1280, 800);
    expect(small.scale).toBeLessThan(1);
    expect(small.scale).toBeCloseTo(Math.min((800 - 48) / 1280, (600 - 48) / 800));
    expect(small.x).toBeCloseTo((800 - 1280 * small.scale) / 2);
    expect(small.y).toBeCloseTo((600 - 800 * small.scale) / 2);
    // world corners stay inside the viewport
    for (const [wx, wy] of [
      [0, 0],
      [1280, 0],
      [0, 800],
      [1280, 800],
    ]) {
      const c = toCanvas(small, wx, wy);
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x).toBeLessThanOrEqual(800);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeLessThanOrEqual(600);
    }
    // viewport larger than the world: never zooms in past 1
    const big = fitView(1920, 1080, 1280, 800);
    expect(big.scale).toBe(1);
    expect(big.x).toBeCloseTo((1920 - 1280) / 2);
  });

  it('content fit keeps the identity camera while everything is visible at 1:1', () => {
    // the e2e contract (task 76): content fully inside the canvas at 1:1 →
    // identity, never a centered view — coordinate clicks depend on it
    const rects = [
      { x: 80, y: 200, w: 120, h: 48 },
      { x: 1760, y: 340, w: 120, h: 48 },
    ];
    expect(fitContent(1920, 800, rects)).toBe(IDENTITY);
    // no content (fresh sandbox) — identity too
    expect(fitContent(760, 800, [])).toBe(IDENTITY);
  });

  it('content fit reveals every block on narrow viewports, without magnifying', () => {
    // 1800px of content (anti-corruption-layer reaches x 1880) in a 760px
    // canvas: the fit may fall below MIN_SCALE, but every rect lands inside
    const rects = [
      { x: 80, y: 120, w: 120, h: 48 },
      { x: 1760, y: 120, w: 120, h: 48 },
    ];
    const v = fitContent(760, 800, rects);
    expect(v.scale).toBeLessThan(MIN_SCALE);
    expect(v.scale).toBeCloseTo(Math.min((760 - 48) / 1800, (800 - 48) / 48));
    for (const r of rects) {
      const tl = toCanvas(v, r.x, r.y);
      const br = toCanvas(v, r.x + r.w, r.y + r.h);
      expect(tl.x).toBeGreaterThanOrEqual(0);
      expect(br.x).toBeLessThanOrEqual(760);
      expect(tl.y).toBeGreaterThanOrEqual(0);
      expect(br.y).toBeLessThanOrEqual(800);
    }
    // fit reveals — it does not magnify: a lone far-off block fits at 1:1
    const tiny = fitContent(1920, 800, [{ x: 1100, y: 700, w: 120, h: 48 }]);
    expect(tiny.scale).toBe(1);
  });

  it('a deep content fit zooms around its own scale instead of snapping to 0.5', () => {
    const deep = { x: 0, y: 0, scale: 0.4 };
    // zoom-out has a soft floor at the current scale …
    expect(zoomAt(deep, 100, 100, 1 / 1.1).scale).toBeCloseTo(0.4);
    // … and zoom-in climbs normally
    expect(zoomAt(deep, 100, 100, 1.1).scale).toBeCloseTo(0.44);
  });
});
