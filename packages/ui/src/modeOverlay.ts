// Mode overlay descriptor (architecture.md § 3 "Simulation modes"): which run
// metrics a mode features in the run inspector. Metric rows reference only the
// frozen core 17 (simulation-engine.md § 5.2); `breaker state` is derived from
// the run log's breaker-* events (§ 8.2) per circuit-breaker block.
import type { LogEvent } from '@praxis/engine';
import type { Scenario } from '@praxis/schema';

export interface ModeMetricRow {
  /** the mode's name for the metric (saturation, queue depth, breaker state) */
  label: string;
  /** core metric id (engine § 5.2) — omitted for derived rows */
  metric?: string;
  /** run-log-derived state instead of a metric id */
  derived?: 'breaker-state';
}

/** The `system` overlay (Task 17): saturation, queue depth, breaker state. */
export const MODE_METRIC_ROWS: Readonly<Record<string, readonly ModeMetricRow[]>> = {
  system: [
    { label: 'saturation', metric: 'utilization' },
    { label: 'queue depth', metric: 'queue_depth' },
    { label: 'breaker state', derived: 'breaker-state' },
  ],
};

export interface BreakerBlockState {
  blockId: string;
  state: 'closed' | 'open' | 'half-open';
  /** number of breaker-open events over the whole run */
  trips: number;
}

/** Per circuit-breaker block state at the end of the event log (closed default). */
export function breakerStates(scenario: Scenario, events: readonly LogEvent[]): BreakerBlockState[] {
  return scenario.blocks
    .filter((b) => b.type === 'circuit-breaker')
    .map((b) => {
      let state: BreakerBlockState['state'] = 'closed';
      let trips = 0;
      for (const e of events) {
        if (e.blockId !== b.id) continue;
        if (e.type === 'breaker-open') {
          state = 'open';
          trips++;
        } else if (e.type === 'breaker-half-open') {
          state = 'half-open';
        } else if (e.type === 'breaker-close') {
          state = 'closed';
        }
      }
      return { blockId: b.id, state, trips };
    });
}
