// mc-62 heat map — the "see the bottleneck" layer (PhET principle: the result
// is visible on the diagram, not only in the metrics table). Derived purely
// UI-side from the already-delivered run log (store.events) — no engine
// changes, no recomputation: per-block utilization (§ 5.2, block-scoped) is
// Σ task-started.serviceUs / simTime where simTime is the last event's time.
// Blocks that never start a task (sources, sinks) get no entry — they stay at
// their base look instead of a fake idle green.

import type { LogEvent } from '@praxis/engine';

/** Per-block busy share at the end of the run: blockId → value in 0..1. */
export function blockHeat(events: readonly LogEvent[]): Record<string, number> {
  const busy = new Map<string, number>();
  let simTime = 0;
  for (const e of events) {
    if (e.time > simTime) simTime = e.time;
    if (e.type === 'task-started' && typeof e.data?.serviceUs === 'number' && e.blockId) {
      busy.set(e.blockId, (busy.get(e.blockId) ?? 0) + e.data.serviceUs);
    }
  }
  if (simTime <= 0) return {};
  const heat: Record<string, number> = {};
  for (const [id, us] of busy) heat[id] = Math.min(1, us / simTime);
  return heat;
}

/** Green→red ramp for a 0..1 heat value: hue 120 (green) → 0 (red), fixed
 *  saturation/lightness so the color alone never carries meaning. */
export function heatColor(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return hslToHex(120 * (1 - t), 0.85, 0.45);
}

function hslToHex(h: number, s: number, l: number): number {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return (Math.round(f(0) * 255) << 16) | (Math.round(f(8) * 255) << 8) | Math.round(f(4) * 255);
}
