// § 5.2 core metric list — exactly these 17 accumulators, all registered in the
// MetricRegistry (the core knows only the registry). Metrics are event-driven
// accumulators (§ 5.1): `recordEvent` folds each emitted log event once through
// the shared core bookkeeping, and every registered accumulator reads it back.
// Values are exact except latency percentiles (log-linear histogram, ≤ 5%
// relative error, § 5.1). Window aggregation per metric follows the § 5.2
// table; trailing windows end at run end (§ 5.3).
//
// Data-field contract between primitives and metrics (log events § 8.2):
//   task-created    {taskKind}
//   task-started    execution units: {serviceUs}; service-like blocks: {op: true}
//   task-completed  sink only: {taskKind, latencyUs}
//   task-failed     terminal: {taskKind}; op-level failure: {op: true};
//                   dead-letter terminal: {reason: 'dead-letter'}
//   task-dropped    {taskKind}
//   task-enqueued   queues/channels: {occupancy} (that buffer's new occupancy);
//                   re-attempt: {retry: true}
//   task-dequeued   queues/channels: {occupancy}
//   task-waiting    event-loop heartbeat {lagUs, lagWarning?}
//   cache-hit       {stalenessUs}; cache-miss
//   invariant-violation

import { CORE_METRICS } from '@praxis/schema';
import { LogLinearHistogram } from './histogram.js';
import type { LogEvent } from './events.js';
import type { MetricAccumulator, MetricEnv, MetricRegistry } from './registries.js';

interface Count {
  time: number;
  count: number;
}

export interface MetricsState {
  latency: LogLinearHistogram;
  /** busy µs granted to execution units (utilization, cost) */
  busy: { time: number; us: number }[];
  /** execution units per block (worker-pool N, event-loop 1) */
  units: Map<string, number>;
  created: number;
  completed: number;
  dropped: number;
  dlq: number;
  requestsTerminal: number;
  requestsCompleted: number;
  retries: number;
  invariants: number;
  cacheHits: number;
  cacheMisses: number;
  opStarted: number;
  opFailed: number;
  /** total buffer occupancy samples (peak feeds queue_depth) */
  occupancyByBlock: Map<string, number>;
  occupancy: { time: number; depth: number }[];
  queueDepthPeak: number;
  /** max-over-window samples */
  lagSamples: { time: number; value: number }[];
  stalenessSamples: { time: number; value: number }[];
  /** event-time series for windowed counts/shares */
  createdAt: Count[];
  completedAt: Count[];
  droppedAt: Count[];
  dlqAt: Count[];
  requestsTerminalAt: Count[];
  requestsCompletedAt: Count[];
  retriesAt: Count[];
  invariantsAt: Count[];
  hitsAt: Count[];
  missesAt: Count[];
  opStartedAt: Count[];
  opFailedAt: Count[];
}

export function createMetricsState(): MetricsState {
  return {
    latency: new LogLinearHistogram(),
    busy: [],
    units: new Map(),
    created: 0, completed: 0, dropped: 0, dlq: 0,
    requestsTerminal: 0, requestsCompleted: 0,
    retries: 0, invariants: 0,
    cacheHits: 0, cacheMisses: 0,
    opStarted: 0, opFailed: 0,
    occupancyByBlock: new Map(),
    occupancy: [],
    queueDepthPeak: 0,
    lagSamples: [],
    stalenessSamples: [],
    createdAt: [], completedAt: [], droppedAt: [], dlqAt: [],
    requestsTerminalAt: [], requestsCompletedAt: [],
    retriesAt: [], invariantsAt: [], hitsAt: [], missesAt: [],
    opStartedAt: [], opFailedAt: [],
  };
}

const push = (series: Count[], time: number): void => {
  series.push({ time, count: 1 });
};

/**
 * Core bookkeeping: called exactly once per emitted log event, in event order
 * (DET-2). Each field has exactly one writer, so no accumulator can double-count
 * another's observations.
 */
export function recordEvent(state: MetricsState, event: LogEvent): void {
  const s = state;
  const d = event.data ?? {};

  switch (event.type) {
    case 'task-created':
      s.created++;
      push(s.createdAt, event.time);
      return;
    case 'task-completed':
      s.completed++;
      push(s.completedAt, event.time);
      if (typeof d.latencyUs === 'number') s.latency.observe(d.latencyUs, event.time);
      break;
    case 'task-dropped':
      s.dropped++;
      push(s.droppedAt, event.time);
      break;
    case 'task-failed':
      if (d.reason === 'dead-letter') {
        s.dlq++;
        push(s.dlqAt, event.time);
      }
      if (d.op === true) {
        s.opFailed++;
        push(s.opFailedAt, event.time);
        if (d.taskKind !== undefined) {
          // terminal op failure (queue overflow `fail`, § 4.4): the operation
          // both began and failed at this event — keeps failed ≤ started
          s.opStarted++;
          push(s.opStartedAt, event.time);
        }
      }
      break;
    case 'task-started':
      if (d.op === true) {
        s.opStarted++;
        push(s.opStartedAt, event.time);
      }
      if (typeof d.serviceUs === 'number' && event.blockId) {
        s.busy.push({ time: event.time, us: d.serviceUs });
      }
      return;
    case 'task-enqueued':
      if (d.retry === true) {
        s.retries++;
        push(s.retriesAt, event.time);
      }
      applyOccupancy(s, event);
      return;
    case 'task-dequeued':
      applyOccupancy(s, event);
      return;
    case 'task-waiting':
      if (typeof d.lagUs === 'number') s.lagSamples.push({ time: event.time, value: d.lagUs });
      return;
    case 'cache-hit':
      s.cacheHits++;
      push(s.hitsAt, event.time);
      if (typeof d.stalenessUs === 'number') s.stalenessSamples.push({ time: event.time, value: d.stalenessUs });
      return;
    case 'cache-miss':
      s.cacheMisses++;
      push(s.missesAt, event.time);
      return;
    case 'invariant-violation':
      s.invariants++;
      push(s.invariantsAt, event.time);
      return;
    default:
      return;
  }

  // request-level terminal accounting (availability, § 5.2 — request level):
  // every terminal state of a `request` task (completed / failed / dropped /
  // dead-lettered) is observed exactly once above
  if (d.taskKind === 'request') {
    s.requestsTerminal++;
    push(s.requestsTerminalAt, event.time);
    if (event.type === 'task-completed') {
      s.requestsCompleted++;
      push(s.requestsCompletedAt, event.time);
    }
  }
}

function applyOccupancy(s: MetricsState, event: LogEvent): void {
  const d = event.data ?? {};
  if (typeof d.occupancy !== 'number' || !event.blockId) return;
  s.occupancyByBlock.set(event.blockId, d.occupancy);
  let total = 0;
  for (const v of s.occupancyByBlock.values()) total += v;
  s.occupancy.push({ time: event.time, depth: total });
  if (total > s.queueDepthPeak) s.queueDepthPeak = total;
}

// ---- window helpers (§ 5.3: trailing window ending at run end) --------------

function countWithin(series: Count[], simTime: number, windowUs?: number): number {
  if (windowUs === undefined) return series.reduce((acc, e) => acc + e.count, 0);
  const from = simTime - windowUs;
  return series.reduce((acc, e) => acc + (e.time >= from ? e.count : 0), 0);
}

function peakWithin(samples: { time: number; depth: number }[], simTime: number, windowUs?: number): number {
  let peak = 0;
  const from = windowUs === undefined ? Number.NEGATIVE_INFINITY : simTime - windowUs;
  for (const sample of samples) if (sample.time >= from && sample.depth > peak) peak = sample.depth;
  return peak;
}

function maxWithin(samples: { time: number; value: number }[], simTime: number, windowUs?: number): number {
  let max = 0;
  const from = windowUs === undefined ? Number.NEGATIVE_INFINITY : simTime - windowUs;
  for (const sample of samples) if (sample.time >= from && sample.value > max) max = sample.value;
  return max;
}

function busyWithin(s: MetricsState, simTime: number, windowUs?: number): number {
  const from = windowUs === undefined ? Number.NEGATIVE_INFINITY : simTime - windowUs;
  let busy = 0;
  for (const b of s.busy) if (b.time >= from) busy += b.us;
  return busy;
}

function unitsTotal(s: MetricsState): number {
  let units = 0;
  for (const u of s.units.values()) units += u;
  return units;
}

/** Σ per-block coefficient × active time (§ 5.2 `cost`); Phase 1 tuning constants. */
const COST_PER_BUSY_US = 1e-6;
const COST_PER_UNIT_US = 1e-6;

function utilizationOf(s: MetricsState, simTime: number, windowUs?: number): number {
  const lengthUs = windowUs ?? simTime;
  const capacity = unitsTotal(s) * lengthUs;
  return capacity === 0 ? 0 : busyWithin(s, simTime, windowUs) / capacity;
}

function costOf(s: MetricsState, simTime: number, windowUs?: number): number {
  const lengthUs = windowUs ?? simTime;
  return Math.round(busyWithin(s, simTime, windowUs) * COST_PER_BUSY_US + unitsTotal(s) * lengthUs * COST_PER_UNIT_US);
}

function rateOf(count: number, simTime: number, windowUs?: number): number {
  const lengthUs = windowUs ?? simTime;
  return lengthUs === 0 ? 0 : count / (lengthUs / 1e6);
}

function shareOf(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

// ---- registration (§ 9: the core knows only the registry) --------------------
//
// Core bookkeeping is centralized in `recordEvent` (called once per event by the
// run loop before the registered folds), so core folds are identity — extension
// accumulators fold their own state through the same contract.

const identity: MetricAccumulator['fold'] = (state) => state;

function registerCoreMetrics(registry: MetricRegistry): MetricRegistry {
  registry.register('throughput', {
    metricId: 'throughput',
    fold: identity,
    value: (state, env) => rateOf((state as MetricsState).completed, env.simTime),
    windowValue: (state, windowUs, env) => rateOf(countWithin((state as MetricsState).completedAt, env.simTime, windowUs), env.simTime, windowUs),
  });

  registry.register('completed_tasks', {
    metricId: 'completed_tasks',
    fold: identity,
    value: (state) => (state as MetricsState).completed,
    windowValue: (state, windowUs, env) => countWithin((state as MetricsState).completedAt, env.simTime, windowUs),
  });

  const latencyMetric = (p: number, id: string): MetricAccumulator => ({
    metricId: id,
    fold: identity,
    value: (state) => (state as MetricsState).latency.percentile(p),
    windowValue: (state, windowUs, env) => (state as MetricsState).latency.percentile(p, env.simTime - windowUs),
  });
  registry.register('latency_p50', latencyMetric(0.5, 'latency_p50'));
  registry.register('latency_p95', latencyMetric(0.95, 'latency_p95'));
  registry.register('latency_p99', latencyMetric(0.99, 'latency_p99'));

  registry.register('queue_depth', {
    metricId: 'queue_depth',
    fold: identity,
    value: (state) => (state as MetricsState).queueDepthPeak,
    windowValue: (state, windowUs, env) => peakWithin((state as MetricsState).occupancy, env.simTime, windowUs),
  });

  registry.register('drop_rate', {
    metricId: 'drop_rate',
    fold: identity,
    value: (state) => shareOf((state as MetricsState).dropped, (state as MetricsState).created),
    windowValue: (state, windowUs, env) =>
      shareOf(
        countWithin((state as MetricsState).droppedAt, env.simTime, windowUs),
        countWithin((state as MetricsState).createdAt, env.simTime, windowUs),
      ),
  });

  registry.register('error_rate', {
    metricId: 'error_rate',
    fold: identity,
    value: (state) => shareOf((state as MetricsState).opFailed, (state as MetricsState).opStarted),
    windowValue: (state, windowUs, env) =>
      shareOf(
        countWithin((state as MetricsState).opFailedAt, env.simTime, windowUs),
        countWithin((state as MetricsState).opStartedAt, env.simTime, windowUs),
      ),
  });

  registry.register('dlq_count', {
    metricId: 'dlq_count',
    fold: identity,
    value: (state) => (state as MetricsState).dlq,
    windowValue: (state, windowUs, env) => countWithin((state as MetricsState).dlqAt, env.simTime, windowUs),
  });

  registry.register('event_loop_lag', {
    metricId: 'event_loop_lag',
    fold: identity,
    value: (state) => maxWithin((state as MetricsState).lagSamples, Number.POSITIVE_INFINITY),
    windowValue: (state, windowUs, env) => maxWithin((state as MetricsState).lagSamples, env.simTime, windowUs),
  });

  registry.register('utilization', {
    metricId: 'utilization',
    fold: identity,
    value: (state, env) => utilizationOf(state as MetricsState, env.simTime),
    windowValue: (state, windowUs, env) => utilizationOf(state as MetricsState, env.simTime, windowUs),
  });

  registry.register('retries', {
    metricId: 'retries',
    fold: identity,
    value: (state) => (state as MetricsState).retries,
    windowValue: (state, windowUs, env) => countWithin((state as MetricsState).retriesAt, env.simTime, windowUs),
  });

  registry.register('cache_hit_ratio', {
    metricId: 'cache_hit_ratio',
    fold: identity,
    value: (state) => {
      const s = state as MetricsState;
      return shareOf(s.cacheHits, s.cacheHits + s.cacheMisses);
    },
    windowValue: (state, windowUs, env) => {
      const s = state as MetricsState;
      const hits = countWithin(s.hitsAt, env.simTime, windowUs);
      return shareOf(hits, hits + countWithin(s.missesAt, env.simTime, windowUs));
    },
  });

  registry.register('staleness', {
    metricId: 'staleness',
    fold: identity,
    value: (state) => maxWithin((state as MetricsState).stalenessSamples, Number.POSITIVE_INFINITY),
    windowValue: (state, windowUs, env) => maxWithin((state as MetricsState).stalenessSamples, env.simTime, windowUs),
  });

  registry.register('availability', {
    metricId: 'availability',
    fold: identity,
    value: (state) => shareOf((state as MetricsState).requestsCompleted, (state as MetricsState).requestsTerminal),
    windowValue: (state, windowUs, env) =>
      shareOf(
        countWithin((state as MetricsState).requestsCompletedAt, env.simTime, windowUs),
        countWithin((state as MetricsState).requestsTerminalAt, env.simTime, windowUs),
      ),
  });

  registry.register('invariant_violations', {
    metricId: 'invariant_violations',
    fold: identity,
    value: (state) => (state as MetricsState).invariants,
    windowValue: (state, windowUs, env) => countWithin((state as MetricsState).invariantsAt, env.simTime, windowUs),
  });

  registry.register('cost', {
    metricId: 'cost',
    fold: identity,
    value: (state, env) => costOf(state as MetricsState, env.simTime),
    windowValue: (state, windowUs, env) => costOf(state as MetricsState, env.simTime, windowUs),
  });

  return registry;
}

export function registerAllMetrics(registry: MetricRegistry): MetricRegistry {
  const all = registerCoreMetrics(registry);
  if (all.ids().length !== CORE_METRICS.length) {
    throw new Error(`metric registry must register exactly the ${CORE_METRICS.length} core metrics`);
  }
  return all;
}
