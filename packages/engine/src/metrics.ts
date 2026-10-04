// § 5.2 core metric list — exactly these 17 accumulators, all registered in the
// MetricRegistry (the core knows only the registry). Each is a pure fold over
// log events in event order (DET-2); values are exact except latency
// percentiles (log-linear histogram, ≤ 5% relative error, § 5.1).
//
// Data-field contract between primitives and metrics (log events § 8.2):
//   task-created    {taskKind}
//   task-started    execution units: {serviceUs}; service-like blocks: {op: true}
//   task-completed  sink only: {taskKind, latencyUs}
//   task-failed     terminal: {taskKind}; op-level failure: {op: true};
//                   dead-letter terminal: {reason: 'dead-letter'}
//   task-dropped    {taskKind}
//   task-enqueued   queues/channels: {totalOccupancy}; re-attempt: {retry: true}
//   task-dequeued   queues/channels: {totalOccupancy}
//   task-waiting    mutex starvation {starved: true, waitedUs}; event-loop lag {lagWarning: true}
//   cache-hit       {stalenessUs}; cache-miss
//   invariant-violation

import { CORE_METRICS } from '@praxis/schema';
import { LogLinearHistogram } from './histogram.js';
import type { MetricAccumulator, MetricEnv, MetricRegistry } from './registries.js';

export interface MetricsState {
  latency: LogLinearHistogram;
  /** busy µs per execution-unit block (utilization, cost) */
  busyUs: Map<string, number>;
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
  queueDepthPeak: number;
  eventLoopLagMax: number;
  cacheHits: number;
  cacheMisses: number;
  stalenessMax: number;
  opStarted: number;
  opFailed: number;
  occupancy: { time: number; depth: number }[];
  createdAt: { time: number; count: number }[];
  completedAt: { time: number; count: number }[];
  droppedAt: { time: number; count: number }[];
  opStartedAt: { time: number; count: number }[];
  opFailedAt: { time: number; count: number }[];
}

export function createMetricsState(): MetricsState {
  return {
    latency: new LogLinearHistogram(),
    busyUs: new Map(),
    units: new Map(),
    created: 0, completed: 0, dropped: 0, dlq: 0,
    requestsTerminal: 0, requestsCompleted: 0,
    retries: 0, invariants: 0,
    queueDepthPeak: 0, eventLoopLagMax: 0,
    cacheHits: 0, cacheMisses: 0, stalenessMax: 0,
    opStarted: 0, opFailed: 0,
    occupancy: [], createdAt: [], completedAt: [], droppedAt: [], opStartedAt: [], opFailedAt: [],
  };
}

function countWithin(series: { time: number; count: number }[], simTime: number, windowUs?: number): number {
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

function registerCoreMetrics(registry: MetricRegistry): MetricRegistry {
  const rate = (count: number, env: MetricEnv, window?: number): number => (window ?? env.simTime) / 1e6 === 0 ? 0 : count / ((window ?? env.simTime) / 1e6);

  registry.register('completed_tasks', {
    metricId: 'completed_tasks',
    fold: (state, event) => {
      const s = state as MetricsState;
      if (event.type === 'task-created') { s.created++; s.createdAt.push({ time: event.time, count: 1 }); }
      if (event.type === 'task-completed') { s.completed++; s.completedAt.push({ time: event.time, count: 1 }); }
      if (event.type === 'task-dropped') { s.dropped++; s.droppedAt.push({ time: event.time, count: 1 }); }
      if (event.type === 'task-failed' && event.data?.reason === 'dead-letter') s.dlq++;
      if (event.data?.taskKind === 'request' && (event.type === 'task-completed' || event.type === 'task-failed' || event.type === 'task-dropped' || event.data?.reason === 'dead-letter')) {
        s.requestsTerminal++;
        if (event.type === 'task-completed') s.requestsCompleted++;
      }
      return state;
    },
    value: (state) => (state as MetricsState).completed,
  });

  registry.register('throughput', {
    metricId: 'throughput',
    fold: (state) => state,
    value: (state, env) => rate((state as MetricsState).completed, env),
    windowValue: (state, window, env) => rate(countWithin((state as MetricsState).completedAt, env.simTime, window), env, window),
  });

  const latencyMetric = (p: number, id: string): MetricAccumulator => ({
    metricId: id,
    fold: (state, event) => {
      if (event.type === 'task-completed' && typeof event.data?.latencyUs === 'number') {
        (state as MetricsState).latency.observe(event.data.latencyUs, event.time);
      }
      return state;
    },
    value: (state) => (state as MetricsState).latency.percentile(p),
    windowValue: (state, window, env) => (state as MetricsState).latency.percentile(p, env.simTime - window),
  });
  registry.register('latency_p50', latencyMetric(0.5, 'latency_p50'));
  registry.register('latency_p95', latencyMetric(0.95, 'latency_p95'));
  registry.register('latency_p99', latencyMetric(0.99, 'latency_p99'));

  registry.register('queue_depth', {
    metricId: 'queue_depth',
    fold: (state, event) => {
      const s = state as MetricsState;
      if ((event.type === 'task-enqueued' || event.type === 'task-dequeued') && typeof event.data?.totalOccupancy === 'number') {
        s.occupancy.push({ time: event.time, depth: event.data.totalOccupancy });
        if (event.data.totalOccupancy > s.queueDepthPeak) s.queueDepthPeak = event.data.totalOccupancy;
      }
      return state;
    },
    value: (state) => (state as MetricsState).queueDepthPeak,
    windowValue: (state, window, env) => peakWithin((state as MetricsState).occupancy, env.simTime, window),
  });

  registry.register('drop_rate', {
    metricId: 'drop_rate',
    fold: (state) => state,
    value: (state) => {
      const s = state as MetricsState;
      return s.created === 0 ? 0 : s.dropped / s.created;
    },
    windowValue: (state, window, env) => {
      const s = state as MetricsState;
      const created = countWithin(s.createdAt, env.simTime, window);
      const dropped = countWithin(s.droppedAt, env.simTime, window);
      return created === 0 ? 0 : dropped / created;
    },
  });

  registry.register('error_rate', {
    metricId: 'error_rate',
    fold: (state, event) => {
      const s = state as MetricsState;
      if (event.type === 'task-started' && event.data?.op === true) { s.opStarted++; s.opStartedAt.push({ time: event.time, count: 1 }); }
      if (event.type === 'task-failed' && event.data?.op === true) { s.opFailed++; s.opFailedAt.push({ time: event.time, count: 1 }); }
      return state;
    },
    value: (state) => {
      const s = state as MetricsState;
      return s.opStarted === 0 ? 0 : s.opFailed / s.opStarted;
    },
    windowValue: (state, window, env) => {
      const s = state as MetricsState;
      const started = countWithin(s.opStartedAt, env.simTime, window);
      const failed = countWithin(s.opFailedAt, env.simTime, window);
      return started === 0 ? 0 : failed / started;
    },
  });

  registry.register('dlq_count', {
    metricId: 'dlq_count',
    fold: (state, event) => {
      if (event.type === 'task-failed' && event.data?.reason === 'dead-letter') (state as MetricsState).dlq++;
      return state;
    },
    value: (state) => (state as MetricsState).dlq,
  });

  registry.register('event_loop_lag', {
    metricId: 'event_loop_lag',
    fold: (state, event) => {
      const s = state as MetricsState;
      if (typeof event.data?.lagUs === 'number' && event.data.lagUs > s.eventLoopLagMax) s.eventLoopLagMax = event.data.lagUs;
      return state;
    },
    value: (state) => (state as MetricsState).eventLoopLagMax,
  });

  registry.register('utilization', {
    metricId: 'utilization',
    fold: (state, event) => {
      const s = state as MetricsState;
      if (event.type === 'task-started' && typeof event.data?.serviceUs === 'number' && event.blockId) {
        s.busyUs.set(event.blockId, (s.busyUs.get(event.blockId) ?? 0) + event.data.serviceUs);
      }
      return state;
    },
    value: (state, env) => utilizationOf(state as MetricsState, env.simTime),
    windowValue: (state, window) => utilizationOf(state as MetricsState, window),
  });

  registry.register('retries', {
    metricId: 'retries',
    fold: (state, event) => {
      if (event.data?.retry === true) (state as MetricsState).retries++;
      return state;
    },
    value: (state) => (state as MetricsState).retries,
  });

  registry.register('cache_hit_ratio', {
    metricId: 'cache_hit_ratio',
    fold: (state, event) => {
      const s = state as MetricsState;
      if (event.type === 'cache-hit') s.cacheHits++;
      if (event.type === 'cache-miss') s.cacheMisses++;
      return state;
    },
    value: (state) => {
      const s = state as MetricsState;
      const n = s.cacheHits + s.cacheMisses;
      return n === 0 ? 0 : s.cacheHits / n;
    },
  });

  registry.register('staleness', {
    metricId: 'staleness',
    fold: (state, event) => {
      const s = state as MetricsState;
      if (typeof event.data?.stalenessUs === 'number' && event.data.stalenessUs > s.stalenessMax) {
        s.stalenessMax = event.data.stalenessUs;
      }
      return state;
    },
    value: (state) => (state as MetricsState).stalenessMax,
  });

  registry.register('availability', {
    metricId: 'availability',
    fold: (state) => state,
    value: (state) => {
      const s = state as MetricsState;
      return s.requestsTerminal === 0 ? 0 : s.requestsCompleted / s.requestsTerminal;
    },
  });

  registry.register('invariant_violations', {
    metricId: 'invariant_violations',
    fold: (state, event) => {
      if (event.type === 'invariant-violation') (state as MetricsState).invariants++;
      return state;
    },
    value: (state) => (state as MetricsState).invariants,
  });

  registry.register('cost', {
    metricId: 'cost',
    fold: (state) => state,
    value: (state, env) => costOf(state as MetricsState, env.simTime),
    windowValue: (state, window) => costOf(state as MetricsState, window),
  });

  return registry;
}

/** Σ per-block coefficient × active time (§ 5.2 `cost`); Phase 1 tuning constants. */
const COST_PER_BUSY_US = 1e-6;
const COST_PER_UNIT_US = 1e-6;

function utilizationOf(s: MetricsState, horizonUs: number): number {
  let busy = 0;
  let capacity = 0;
  for (const b of s.busyUs.values()) busy += b;
  for (const u of s.units.values()) capacity += u * horizonUs;
  return capacity === 0 ? 0 : busy / capacity;
}

function costOf(s: MetricsState, horizonUs: number): number {
  let cost = 0;
  for (const busy of s.busyUs.values()) cost += busy * COST_PER_BUSY_US;
  for (const units of s.units.values()) cost += units * horizonUs * COST_PER_UNIT_US;
  return Math.round(cost);
}

export function registerAllMetrics(registry: MetricRegistry): MetricRegistry {
  const all = registerCoreMetrics(registry);
  if (all.ids().length !== CORE_METRICS.length) {
    throw new Error(`metric registry must register exactly the ${CORE_METRICS.length} core metrics`);
  }
  return all;
}
