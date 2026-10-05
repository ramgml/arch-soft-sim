// T401 — system primitives (§ 4.7, 4.9, 4.11–4.14): service, circuit-breaker,
// load-balancer, database, event-loop, cache. Local PrimitiveRegistry from
// concurrency.js + system.js; scenarios are `praxis/v1` documents.

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { Scenario } from '@praxis/schema';
import { scenarioSchema } from '@praxis/schema';
import { channel, mutex, sink, source, workerPool } from '../src/primitives/concurrency.js';
import { cache, circuitBreaker, database, eventLoop, loadBalancer, service } from '../src/primitives/system.js';
import { registerAllMetrics } from '../src/metrics.js';
import {
  MetricRegistry,
  ObjectiveEvaluatorRegistry,
  PrimitiveRegistry,
  RegisteredPrimitive,
} from '../src/registries.js';
import { runScenario, type RunResult } from '../src/run.js';
import { isTerminal } from '../src/task.js';

const CORE = [source, sink, workerPool, channel, mutex] as const;
const SYSTEM = [eventLoop, loadBalancer, cache, database, circuitBreaker, service] as const;

function localRegistry(extra: readonly RegisteredPrimitive[] = []): PrimitiveRegistry {
  const reg = new PrimitiveRegistry();
  for (const p of [...CORE, ...SYSTEM, ...extra]) reg.register(p.typeId, p);
  return reg;
}

function run(yaml: string, extra: readonly RegisteredPrimitive[] = [], seed = 7): RunResult {
  return runScenario(
    {
      runId: 'system-test',
      scenario: scenarioSchema.parse(parse(yaml)) as Scenario,
      params: {},
      seed,
      until: 'completion',
      deadline: 100_000_000,
    },
    localRegistry(extra),
    registerAllMetrics(new MetricRegistry()),
    new ObjectiveEvaluatorRegistry(),
  );
}

function ofType(result: RunResult, type: string) {
  return result.log.all().filter((e) => e.type === type);
}

/** Test-only pass-through: tags tasks with a record key (and optionally the
 *  write mark — `true` marks every task, a number marks only the task at that
 *  arrival index) so cache/database semantics are exercisable without the ddd
 *  aggregate (runScenario only seeds `type: 'source'` blocks). */
function keyMarker(write: boolean | number): RegisteredPrimitive {
  return {
    typeId: 'key-marker',
    ports: ['in', 'out'],
    params: {},
    onEvent(state, event, ctx) {
      if (event.kind !== 'deliver') return;
      const task = event.taskId ? ctx.services.task(event.taskId) : undefined;
      if (!task || isTerminal(task)) return;
      const s = state as { marked?: number };
      s.marked ??= 0;
      const keyCount = Number(ctx.services.param(ctx.blockId, 'keyCount'));
      task.meta.key = `k${s.marked % keyCount}`;
      if (write === true || write === s.marked) task.meta.write = true;
      s.marked++;
      ctx.services.route(ctx.blockId, 'out', task);
    },
  };
}

describe('§ 4.14 service', () => {
  it('completes tasks with errorRate 0 → error_rate metric 0', () => {
    const result = run(`
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: svc-ok, title: "service ok", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 10000, pattern: constant, burstSize: 1, taskCount: 50 } }
  - { id: svc, type: service, x: 10, y: 0, params: { latency: 1000, errorRate: 0, dist: constant } }
  - { id: snk, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: svc, port: in } }
  - { id: e2, from: { block: svc, port: out }, to: { block: snk, port: in } }
`);
    expect(result.status).toBe('completed');
    expect(result.metrics.completed_tasks).toBe(50);
    expect(result.metrics.error_rate).toBe(0);
    expect(result.metrics.availability).toBe(1);
    // op-level accounting: one task-started {op: true} per call, no op failures
    const started = ofType(result, 'task-started').filter((e) => e.data?.op === true);
    expect(started).toHaveLength(50);
    expect(ofType(result, 'task-failed')).toHaveLength(0);
  });
});

describe('§ 4.13 circuit-breaker', () => {
  const breakerYaml = (errorRate: number, cooldown: number, taskCount: number, faults: string) => `
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: breaker, title: "breaker", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 200, pattern: constant, burstSize: 1, taskCount: ${taskCount} } }
  - { id: brk, type: circuit-breaker, x: 10, y: 0, params: { errorRateThreshold: 0.5, window: 10000000, cooldown: ${cooldown}, halfOpenProbes: 2 } }
  - { id: svc, type: service, x: 20, y: 0, params: { latency: 1000, errorRate: ${errorRate}, dist: constant } }
  - { id: snk, type: sink, x: 30, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: brk, port: in } }
  - { id: e2, from: { block: brk, port: out }, to: { block: svc, port: in } }
  - { id: e3, from: { block: svc, port: out }, to: { block: snk, port: in } }
faults: ${faults}
`;

  it('opens on a fully failing dependency; later tasks fail fast', () => {
    // cooldown longer than the source span: exactly one open, one idle half-open
    const result = run(breakerYaml(1, 5_000_000, 40, '[]'));
    const opens = ofType(result, 'breaker-open');
    expect(opens).toHaveLength(1);
    // ack convention: the failing service signals nack → error rate 1 ≥ 0.5
    expect(ofType(result, 'task-failed').some((e) => e.data?.op === true)).toBe(true);
    // tasks after breaker-open never reach the dependency: terminal failed via the unconnected fail port
    const openAt = opens[0]!.time;
    const fastFailed = ofType(result, 'task-failed').filter(
      (e) => e.time > openAt && e.data?.reason === 'unconnected-fail',
    );
    expect(fastFailed.length).toBeGreaterThanOrEqual(1);
    expect(result.metrics.completed_tasks).toBe(0);
  });

  it('closes again after cooldown once probes succeed (service-down/up faults)', () => {
    // source spans the whole run so arrivals cross every cooldown window
    const result = run(breakerYaml(
      0,
      2_000_000,
      6000,
      `[{ at: 1000000, action: service-down, target: svc }, { at: 12000000, action: service-up, target: svc }]`,
    ));
    // dependency fails while down → open; each cooldown re-probes; probes keep
    // failing until service-up at 12 ms, then both probes succeed → close
    expect(ofType(result, 'breaker-open').length).toBeGreaterThanOrEqual(2);
    expect(ofType(result, 'breaker-half-open').length).toBeGreaterThanOrEqual(2);
    expect(ofType(result, 'breaker-close')).toHaveLength(1);
    const closeAt = ofType(result, 'breaker-close')[0]!.time;
    expect(closeAt).toBeGreaterThan(12_000_000); // only closes with a healthy dependency
    expect(result.metrics.completed_tasks).toBeGreaterThan(0);
  });
});

describe('§ 4.9 load-balancer', () => {
  const lbYaml = (strategy: string) => `
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: lb, title: "lb", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 1000, pattern: constant, burstSize: 1, taskCount: 12 } }
  - { id: lb, type: load-balancer, x: 10, y: 0, params: { strategy: ${strategy} } }
  - { id: p1, type: worker-pool, x: 20, y: 0, params: { workers: 1, dist: constant, mean: 5000, spread: 0 } }
  - { id: p2, type: worker-pool, x: 20, y: 5, params: { workers: 1, dist: constant, mean: 5000, spread: 0 } }
  - { id: snk, type: sink, x: 30, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: lb, port: in } }
  - { id: e2, from: { block: lb, port: out }, to: { block: p1, port: in } }
  - { id: e3, from: { block: lb, port: out }, to: { block: p2, port: in } }
  - { id: e4, from: { block: p1, port: out }, to: { block: snk, port: in } }
  - { id: e5, from: { block: p2, port: out }, to: { block: snk, port: in } }
`;

  it('round-robin cycles over backends in edge declaration order', () => {
    const result = run(lbYaml('round-robin'));
    const starts = ofType(result, 'task-started').map((e) => e.blockId);
    expect(starts).toHaveLength(12);
    expect(starts).toEqual(Array.from({ length: 6 }, () => ['p1', 'p2']).flat());
  });

  it('least-connections keeps backends evenly loaded', () => {
    const result = run(lbYaml('least-connections'));
    const starts = ofType(result, 'task-started').map((e) => e.blockId);
    expect(starts.filter((b) => b === 'p1')).toHaveLength(6);
    expect(starts.filter((b) => b === 'p2')).toHaveLength(6);
    expect(result.metrics.completed_tasks).toBe(12);
  });
});

describe('§ 4.12 database', () => {
  it('sync write is acknowledged only after the replica applies; no lost updates', () => {
    const result = run(
      `
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: db-sync, title: "db sync", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 10000, pattern: constant, burstSize: 1, taskCount: 20 } }
  - { id: mark, type: key-marker, x: 5, y: 0, params: { keyCount: 20 } }
  - { id: db, type: database, x: 10, y: 0, params: { shards: 4, replicas: 2, replication: sync, serviceTime: 50000, keyDistribution: uniform } }
  - { id: snk, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: mark, port: in } }
  - { id: e2, from: { block: mark, port: out }, to: { block: db, port: in } }
  - { id: e3, from: { block: db, port: out }, to: { block: snk, port: in } }
`,
      [keyMarker(true)],
    );
    expect(result.status).toBe('completed');
    expect(result.metrics.completed_tasks).toBe(20);
    expect(result.metrics.invariant_violations).toBe(0);
    // sync ack: commit (leader apply) at +serviceTime, follower apply at
    // +2·serviceTime — out is forwarded only after the replica applied
    const latencies = ofType(result, 'task-completed').map((e) => e.data?.latencyUs ?? 0);
    expect(latencies).toHaveLength(20);
    for (const latency of latencies) expect(latency).toBeGreaterThanOrEqual(100_000);
  });

  it('counts a lost update when two writes race the same record', () => {
    const result = run(
      `
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: db-race, title: "db race", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 100000, pattern: constant, burstSize: 1, taskCount: 4 } }
  - { id: mark, type: key-marker, x: 5, y: 0, params: { keyCount: 1 } }
  - { id: db, type: database, x: 10, y: 0, params: { shards: 1, replicas: 1, replication: async, serviceTime: 50000, keyDistribution: uniform } }
  - { id: snk, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: mark, port: in } }
  - { id: e2, from: { block: mark, port: out }, to: { block: db, port: in } }
  - { id: e3, from: { block: db, port: out }, to: { block: snk, port: in } }
`,
      [keyMarker(true)],
    );
    // four writes to the same key arrive within one serviceTime: the first
    // commit wins, the rest carry a stale base version (lost updates, LWW)
    expect(ofType(result, 'invariant-violation')).toHaveLength(3);
    expect(result.metrics.invariant_violations).toBe(3);
    expect(result.metrics.completed_tasks).toBe(4);
  });
});

describe('§ 4.7 event-loop', () => {
  it('serves tasks serially in slices and reports zero heartbeat lag', () => {
    const result = run(`
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: loop, title: "loop", mode: async, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 100, pattern: constant, burstSize: 1, taskCount: 5 } }
  - { id: loop, type: event-loop, x: 10, y: 0, params: { sliceLimit: 4000, lagWarning: 50000 } }
  - { id: snk, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: loop, port: in } }
  - { id: e2, from: { block: loop, port: out }, to: { block: snk, port: in } }
`);
    expect(result.status).toBe('completed');
    expect(result.metrics.completed_tasks).toBe(5);
    const starts = ofType(result, 'task-started');
    expect(starts).toHaveLength(5);
    for (const e of starts) expect(Number(e.data?.serviceUs)).toBeGreaterThanOrEqual(1);
    // the loop keeps up with 100 rps: nothing ever waits in the FIFO, so
    // every boundary heartbeat finds an empty queue → no modeled lag
    expect(result.metrics.event_loop_lag).toBe(0);
    expect(ofType(result, 'task-waiting')).toHaveLength(0);
  });

  it('reports backlog lag while a blocking call occupies the loop (§ 4.1 meta.blockingUs)', () => {
    const result = run(`
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: loop-busy, title: "loop busy", mode: async, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 200, pattern: constant, burstSize: 1, taskCount: 40, blockingShare: 0.5, blockingUs: 1000000 } }
  - { id: loop, type: event-loop, x: 10, y: 0, params: { sliceLimit: 4000, lagWarning: 50000 } }
  - { id: snk, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: loop, port: in } }
  - { id: e2, from: { block: loop, port: out }, to: { block: snk, port: in } }
`);
    // ~20 blocking calls × 1e6 µs each occupy the single execution unit: the
    // 200 rps arrivals pile up behind them and every boundary heartbeat
    // observes a backlog — lag far above lagWarning
    expect(result.metrics.event_loop_lag).toBeGreaterThan(50000);
    const waiting = ofType(result, 'task-waiting');
    expect(waiting.some((e) => e.data?.lagWarning === true)).toBe(true);
  });
});

describe('DET-1 determinism through system primitives', () => {
  it('same seed → byte-identical log (timers, acks, faults, zipf/hash paths)', () => {
    const yaml = `
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: det-sys, title: "det sys", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 2, pattern: constant, burstSize: 1, taskCount: 30, writeShare: 0.5 } }
  - { id: mark, type: key-marker, x: 5, y: 0, params: { keyCount: 4 } }
  - { id: brk, type: circuit-breaker, x: 7, y: 0, params: { errorRateThreshold: 0.5, window: 10000000, cooldown: 2000000, halfOpenProbes: 2 } }
  - { id: cach, type: cache, x: 10, y: 0, params: { capacity: 4, ttl: 30000000, hitLatency: 1000, missLatency: 100000, invalidation: ttl } }
  - { id: db, type: database, x: 20, y: 0, params: { shards: 4, replicas: 3, replication: sync, serviceTime: 20000, keyDistribution: zipf } }
  - { id: svc, type: service, x: 25, y: 0, params: { latency: 50000, errorRate: 0, dist: exponential } }
  - { id: snk, type: sink, x: 30, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: mark, port: in } }
  - { id: e2, from: { block: mark, port: out }, to: { block: brk, port: in } }
  - { id: e3, from: { block: brk, port: out }, to: { block: cach, port: in } }
  - { id: e4, from: { block: cach, port: miss }, to: { block: db, port: in } }
  - { id: e5, from: { block: db, port: out }, to: { block: cach, port: in } }
  - { id: e6, from: { block: cach, port: out }, to: { block: svc, port: in } }
  - { id: e7, from: { block: svc, port: fail }, to: { block: snk, port: in } }
  - { id: e8, from: { block: svc, port: out }, to: { block: snk, port: in } }
faults:
  - { at: 3000000, action: replica-down, target: db, params: { shard: 1, replica: 1 } }
`;
    const a = run(yaml, [keyMarker(false)], 11);
    const b = run(yaml, [keyMarker(false)], 11);
    expect(b.log.serialize()).toBe(a.log.serialize());
    // the composed pipeline actually exercised hits, misses, failures and
    // replicas; writeShare stamps the write-through half of the stream
    expect(ofType(a, 'cache-hit').length).toBeGreaterThan(0);
    expect(ofType(a, 'cache-miss').length).toBeGreaterThan(0);
    expect(ofType(a, 'replica-down')).toHaveLength(1);
    expect(a.metrics.completed_tasks).toBeGreaterThan(0);
  });
});

describe('§ 4.11 cache', () => {
  it('misses route to the origin, re-insert on return, then serve hits with staleness', () => {
    const result = run(
      `
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: cache, title: "cache", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 2, pattern: constant, burstSize: 1, taskCount: 3 } }
  - { id: mark, type: key-marker, x: 5, y: 0, params: { keyCount: 1 } }
  - { id: cach, type: cache, x: 10, y: 0, params: { capacity: 4, ttl: 30000000, hitLatency: 1000, missLatency: 100000, invalidation: ttl } }
  - { id: db, type: database, x: 20, y: 0, params: { shards: 2, replicas: 1, replication: async, serviceTime: 20000, keyDistribution: uniform } }
  - { id: snk, type: sink, x: 30, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: mark, port: in } }
  - { id: e2, from: { block: mark, port: out }, to: { block: cach, port: in } }
  - { id: e3, from: { block: cach, port: miss }, to: { block: db, port: in } }
  - { id: e4, from: { block: db, port: out }, to: { block: cach, port: in } }
  - { id: e5, from: { block: cach, port: out }, to: { block: snk, port: in } }
`,
      [keyMarker(false)],
    );
    expect(result.status).toBe('completed');
    const misses = ofType(result, 'cache-miss');
    const hits = ofType(result, 'cache-hit');
    expect(misses).toHaveLength(1);
    expect(hits).toHaveLength(2);
    expect(result.metrics.cache_hit_ratio).toBeCloseTo(2 / 3);
    // staleness of a served hit = serve time − last write at the origin (§ 4.11)
    expect(hits.every((e) => typeof e.data?.stalenessUs === 'number' && e.data.stalenessUs >= 500_000)).toBe(true);
    expect(result.metrics.completed_tasks).toBe(3);
  });

  it('write-through: a write through the cache reaches the origin and moves staleness (§ 4.11)', () => {
    // one key, three tasks at 1 s intervals: read (miss), write, read (hit)
    const result = run(
      `
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: cache-wt, title: "cache write-through", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 1, pattern: constant, burstSize: 1, taskCount: 3 } }
  - { id: mark, type: key-marker, x: 5, y: 0, params: { keyCount: 1 } }
  - { id: cach, type: cache, x: 10, y: 0, params: { capacity: 4, ttl: 30000000, hitLatency: 1000, missLatency: 5000, invalidation: ttl } }
  - { id: db, type: database, x: 20, y: 0, params: { shards: 1, replicas: 1, replication: async, serviceTime: 20000, keyDistribution: uniform } }
  - { id: snk, type: sink, x: 30, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: mark, port: in } }
  - { id: e2, from: { block: mark, port: out }, to: { block: cach, port: in } }
  - { id: e3, from: { block: cach, port: miss }, to: { block: db, port: in } }
  - { id: e4, from: { block: db, port: out }, to: { block: cach, port: in } }
  - { id: e5, from: { block: cach, port: out }, to: { block: snk, port: in } }
`,
      [keyMarker(1)], // the middle task is the write
    );
    expect(result.status).toBe('completed');
    expect(result.metrics.completed_tasks).toBe(3);
    // a write is not a lookup: exactly the read miss and the read hit are
    // accounted — the write-through itself emits neither cache-hit nor cache-miss
    expect(ofType(result, 'cache-miss')).toHaveLength(1);
    const hits = ofType(result, 'cache-hit');
    expect(hits).toHaveLength(1);
    // the write rode the miss path to the origin and committed at ~1.02 s
    // (serviceTime 20000): the hit at 2 s measures staleness against the NEW
    // write time. Without write-through the write is served as a hit, the
    // origin never sees it, lastWriteTime stays 0 and the hit reports ~2 s.
    expect(Number(hits[0]!.data?.stalenessUs)).toBe(980_000);
    expect(result.metrics.staleness).toBe(980_000);
  });
});
