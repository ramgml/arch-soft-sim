// Task mc-9 — engine § 6.2 fault injection and § 7 failure/edge semantics.
// One table row per § 7 semantic: input (scenario + faults) → the spec'd
// outcome; plus fault-set determinism (same seed + faults → byte-identical
// log) and the machine-readable `run:end` diagnostics snapshot.

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { Scenario } from '@praxis/schema';
import { scenarioSchema } from '@praxis/schema';
import { mutex, sink, source, workerPool } from '../src/primitives/concurrency.js';
import { queue, timeoutRetry } from '../src/primitives/queues.js';
import { database, service } from '../src/primitives/system.js';
import { registerAllMetrics } from '../src/metrics.js';
import {
  MetricRegistry,
  ObjectiveEvaluatorRegistry,
  PrimitiveRegistry,
  RegisteredPrimitive,
} from '../src/registries.js';
import { runScenario, type RunResult } from '../src/run.js';
import { isTerminal } from '../src/task.js';

const CORE = [source, sink, workerPool, mutex] as const;
const MORE = [queue, timeoutRetry, database, service] as const;

function localRegistry(): PrimitiveRegistry {
  const reg = new PrimitiveRegistry();
  for (const p of [...CORE, ...MORE, keyMarker]) reg.register(p.typeId, p);
  return reg;
}

interface FaultSpec {
  at: number;
  action: string;
  target: string;
  params?: Record<string, number>;
}

function sandbox(
  blocks: { id: string; type: string; params?: Record<string, unknown> }[],
  edges: { id: string; from: string; fromPort: string; to: string; toPort: string; delay?: number }[],
  opts: { faults?: FaultSpec[]; deadline?: number; until?: number | 'completion' } = {},
): Scenario {
  return {
    apiVersion: 'praxis/v1',
    kind: 'SandboxScenario',
    metadata: { id: 'faults-test', title: 'Faults', mode: 'concurrency', difficulty: 1, version: 1 },
    blocks: blocks.map((b) => ({ id: b.id, type: b.type, x: 0, y: 0, params: (b.params ?? {}) as Record<string, never> })),
    edges: edges.map((e) => ({ id: e.id, from: { block: e.from, port: e.fromPort as 'in' | 'out' }, to: { block: e.to, port: e.toPort as 'in' | 'out' }, delay: e.delay ?? 0 })),
    parameters: [],
    objective: [],
    faults: (opts.faults ?? []).map((f) => ({ at: f.at, action: f.action as never, target: f.target, params: f.params })),
    until: opts.until ?? 'completion',
    deadline: opts.deadline ?? 100_000_000,
  } as unknown as Scenario;
}

function run(doc: Scenario, seed = 7): RunResult {
  return runScenario(
    { runId: 'faults-test', scenario: doc, params: {}, seed, until: doc.until ?? 'completion', deadline: doc.deadline },
    localRegistry(),
    registerAllMetrics(new MetricRegistry()),
    new ObjectiveEvaluatorRegistry(),
  );
}

function ofType(result: RunResult, type: string) {
  return result.log.all().filter((e) => e.type === type);
}

/** Tags tasks with record keys so database shard placement is exercisable
 *  (source → marker → database; keys round-robin k0, k1, …). */
const keyMarker: RegisteredPrimitive = {
  typeId: 'key-marker',
  ports: ['in', 'out'],
  params: {},
  onEvent(_state, event, ctx) {
    if (event.kind !== 'deliver') return;
    const task = event.taskId ? ctx.services.task(event.taskId) : undefined;
    if (!task || isTerminal(task)) return;
    const s = _state as { marked?: number };
    s.marked ??= 0;
    task.meta.key = `k${s.marked}`;
    task.meta.write = true;
    s.marked++;
    ctx.services.route(ctx.blockId, 'out', task);
  },
};

describe('§ 7.1 errors and drops are counted separately', () => {
  it('a failing service produces errors, no drops', () => {
    const r = run(sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 100000, pattern: 'constant', burstSize: 10, taskCount: 20 } },
        { id: 'svc', type: 'service', params: { latency: 1000, dist: 'constant', errorRate: 1 } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'svc', toPort: 'in' },
        { id: 'e2', from: 'svc', fromPort: 'fail', to: 'done', toPort: 'in' },
      ],
    ));
    expect(r.metrics.error_rate).toBe(1);
    expect(r.metrics.drop_rate).toBe(0);
    expect(ofType(r, 'task-failed').length).toBeGreaterThan(0);
    expect(ofType(r, 'task-dropped')).toHaveLength(0);
  });

  it('queue overflow produces drops, no errors', () => {
    const r = run(sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 200000, pattern: 'constant', burstSize: 10, taskCount: 40 } },
        { id: 'q', type: 'queue', params: { capacity: 2, overflow: 'drop-tail' } },
        { id: 'pool', type: 'worker-pool', params: { workers: 1, dist: 'constant', mean: 100, spread: 0 } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'q', toPort: 'in' },
        { id: 'e2', from: 'q', fromPort: 'out', to: 'pool', toPort: 'in' },
        { id: 'e3', from: 'pool', fromPort: 'out', to: 'done', toPort: 'in' },
      ],
    ));
    expect(r.metrics.drop_rate).toBeGreaterThan(0);
    expect(r.metrics.error_rate).toBe(0);
    expect(ofType(r, 'task-dropped').length).toBeGreaterThan(0);
    expect(ofType(r, 'task-failed')).toHaveLength(0);
  });
});

describe('§ 7.2 deadlock ends the run with a wait-for graph', () => {
  it('diagnostics carry waiter → holder edges with block ids and participants', () => {
    // AB-BA: A takes mutex-a then mutex-b, B takes mutex-b then mutex-a
    const r = run(sandbox(
      [
        { id: 'src-a', type: 'source', params: { rate: 10000, pattern: 'constant', burstSize: 10, taskCount: 3 } },
        { id: 'src-b', type: 'source', params: { rate: 10000, pattern: 'constant', burstSize: 10, taskCount: 3 } },
        { id: 'mutex-a', type: 'mutex', params: { holdTime: 50000, fairness: 'fifo' } },
        { id: 'mutex-b', type: 'mutex', params: { holdTime: 50000, fairness: 'fifo' } },
        { id: 'snk-a', type: 'sink' },
        { id: 'snk-b', type: 'sink' },
      ],
      [
        { id: 'ea1', from: 'src-a', fromPort: 'out', to: 'mutex-a', toPort: 'in' },
        { id: 'ea2', from: 'mutex-a', fromPort: 'out', to: 'mutex-b', toPort: 'in' },
        { id: 'ea3', from: 'mutex-b', fromPort: 'out', to: 'snk-a', toPort: 'in' },
        { id: 'eb1', from: 'src-b', fromPort: 'out', to: 'mutex-b', toPort: 'in' },
        { id: 'eb2', from: 'mutex-b', fromPort: 'out', to: 'mutex-a', toPort: 'in' },
        { id: 'eb3', from: 'mutex-a', fromPort: 'out', to: 'snk-b', toPort: 'in' },
      ],
      { deadline: 50_000_000 },
    ));
    expect(r.status).toBe('deadlock');
    expect(r.diagnostics?.deadlock).toBeDefined();
    // machine-readable snapshot: every edge is waiter → holder on a mutex block
    expect(JSON.stringify(r.diagnostics!.deadlock)).toMatch(/"blockId":"mutex-[ab]"/);
    for (const edge of r.diagnostics!.deadlock!.waitForEdges) {
      expect(edge.waiter).not.toBe(edge.holder);
    }
    expect(r.diagnostics!.deadlock!.participants.length).toBeGreaterThanOrEqual(2);
  });
});

describe('§ 7.3 invalid scenarios are rejected before the scheduler', () => {
  it('unknown fault target and unknown edge block produce status invalid with violations', () => {
    const r = run(sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000, pattern: 'constant', burstSize: 1, taskCount: 1 } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'done', toPort: 'in' },
        { id: 'e2', from: 'src', fromPort: 'out', to: 'ghost', toPort: 'in' },
      ],
      { faults: [{ at: 100, action: 'service-down', target: 'ghost-db' }] },
    ));
    expect(r.status).toBe('invalid');
    expect(r.log.all()).toHaveLength(0); // nothing scheduled
    expect(r.diagnostics?.violations).toBeDefined();
    // machine-readable snapshot: {path, rule, message} triples only
    expect(JSON.stringify(r.diagnostics!.violations)).toBe(
      JSON.stringify([
        { path: 'edges[1].to.block', rule: 'edge-endpoints', message: 'edge references unknown block "ghost"', severity: 'error' },
        { path: 'faults[0].target', rule: 'fault-target', message: 'fault targets unknown block "ghost-db"', severity: 'error' },
      ]),
    );
  });
});

describe('§ 7.4 a waiting task whose counterpart disappears', () => {
  // Victim B waits on mutex held by A; A's write dies at the partitioned
  // database (service-down), so B's wake-up counterpart goes terminal.
  function strandScenario(opts: { partitionEnd?: number; deadline: number }) {
    return sandbox(
      [
        { id: 'src-a', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'src-b', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'mutex', type: 'mutex', params: { holdTime: 20000000, fairness: 'fifo' } },
        { id: 'pool', type: 'worker-pool', params: { workers: 1, dist: 'constant', mean: 150000, spread: 0 } },
        { id: 'db', type: 'database', params: { shards: 1, replicas: 1, replication: 'sync', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'ea1', from: 'src-a', fromPort: 'out', to: 'mutex', toPort: 'in' },
        { id: 'ea2', from: 'mutex', fromPort: 'out', to: 'pool', toPort: 'in' },
        { id: 'ea3', from: 'pool', fromPort: 'out', to: 'db', toPort: 'in' },
        { id: 'eb1', from: 'src-b', fromPort: 'out', to: 'mutex', toPort: 'in' },
        { id: 'edl', from: 'db', fromPort: 'fail', to: 'done', toPort: 'in' },
      ],
      {
        faults: [
          { at: 50000, action: 'service-down', target: 'db' },
          ...(opts.partitionEnd !== undefined ? [{ at: opts.partitionEnd, action: 'partition-end', target: 'db' }] : []),
        ],
        deadline: opts.deadline,
      },
    );
  }

  it('wakes with a failure at partition-end', () => {
    const r = run(strandScenario({ partitionEnd: 400000, deadline: 500000 }));
    const bFailed = ofType(r, 'task-failed').filter((e) => e.data?.reason === 'counterpart-isolated');
    expect(bFailed).toHaveLength(1);
    expect(bFailed[0]!.time).toBe(400000); // exactly at partition-end
    // exactly two failures total: holder A died at the down database, B woke stranded
    expect(ofType(r, 'task-failed')).toHaveLength(2);
  });

  it('without a partition-end it waits until the run ends (deadline), visible in the graph', () => {
    const r = run(strandScenario({ deadline: 1000000 }));
    expect(r.status).toBe('deadline');
    expect(r.diagnostics).toEqual({ reachedBound: 1000000 });
    const b = ofType(r, 'task-waiting').at(-1);
    expect(b).toBeDefined();
    // B never reached a terminal state — no task-failed/completed for the waiter
    const terminalForB = r.log.all().filter((e) => e.taskId === b!.taskId && ['task-failed', 'task-completed', 'task-dropped'].includes(e.type));
    expect(terminalForB).toHaveLength(0);
  });
});

describe('§ 6.2 partition semantics per replication mode', () => {
  // Marker without the write stamp: models a read arriving at the database.
  const readMarker: RegisteredPrimitive = {
    typeId: 'read-marker',
    ports: ['in', 'out'],
    params: {},
    onEvent(state, event, ctx) {
      if (event.kind !== 'deliver') return;
      const task = event.taskId ? ctx.services.task(event.taskId) : undefined;
      if (!task || isTerminal(task)) return;
      task.meta.key = 'k0';
      ctx.services.route(ctx.blockId, 'out', task);
    },
  };

  function registry(): PrimitiveRegistry {
    const reg = new PrimitiveRegistry();
    for (const p of [source, sink, database, keyMarker, readMarker]) reg.register(p.typeId, p);
    return reg;
  }

  function runWith(doc: Scenario, seed = 7): RunResult {
    return runScenario(
      { runId: 'faults-test', scenario: doc, params: {}, seed, until: doc.until ?? 'completion', deadline: doc.deadline },
      registry(),
      registerAllMetrics(new MetricRegistry()),
      new ObjectiveEvaluatorRegistry(),
    );
  }

  it('sync + partition: a write rejects on the unreachable quorum, a read is served by the majority', () => {
    const doc = sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 2 } },
        { id: 'mark', type: 'key-marker', params: {} },
        { id: 'db', type: 'database', params: { shards: 1, replicas: 2, replication: 'sync', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
        { id: 'dead', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'mark', toPort: 'in', delay: 1000 },
        { id: 'e2', from: 'mark', fromPort: 'out', to: 'db', toPort: 'in', delay: 1000 },
        { id: 'e3', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
        { id: 'e4', from: 'db', fromPort: 'fail', to: 'dead', toPort: 'in' },
      ],
      { faults: [{ at: 100, action: 'partition-start', target: 'db' }], deadline: 2000000 },
    );
    const r = runWith(doc);
    // both writes arrive after the split: quorum unreachable → both reject
    expect(ofType(r, 'task-failed').map((e) => e.data?.reason)).toEqual(['partition-quorum', 'partition-quorum']);
    expect(ofType(r, 'task-completed')).toHaveLength(0);

    // same shape, but reads: the majority keeps serving
    const readDoc = sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'mark', type: 'read-marker', params: {} },
        { id: 'db', type: 'database', params: { shards: 1, replicas: 2, replication: 'sync', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'mark', toPort: 'in', delay: 1000 },
        { id: 'e2', from: 'mark', fromPort: 'out', to: 'db', toPort: 'in', delay: 1000 },
        { id: 'e3', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
      ],
      { faults: [{ at: 100, action: 'partition-start', target: 'db' }], deadline: 2000000 },
    );
    const rr = runWith(readDoc);
    expect(ofType(rr, 'task-completed')).toHaveLength(1);
    expect(ofType(rr, 'task-failed')).toHaveLength(0);
  });

  it('async + partition: the split is invisible to the leader side — the write completes', () => {
    const doc = sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 2 } },
        { id: 'mark', type: 'key-marker', params: {} },
        { id: 'db', type: 'database', params: { shards: 2, replicas: 2, replication: 'async', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'mark', toPort: 'in', delay: 1000 },
        { id: 'e2', from: 'mark', fromPort: 'out', to: 'db', toPort: 'in', delay: 1000 },
        { id: 'e3', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
      ],
      { faults: [{ at: 100, action: 'partition-start', target: 'db' }], deadline: 2000000 },
    );
    const r = runWith(doc);
    expect(r.status).toBe('completed');
    expect(ofType(r, 'task-completed')).toHaveLength(2);
    expect(ofType(r, 'invariant-violation')).toHaveLength(0);
  });

  it('async: a write acked by the leader but unapplied at replica-down is lost', () => {
    const doc = sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'mark', type: 'key-marker', params: {} },
        { id: 'db', type: 'database', params: { shards: 1, replicas: 2, replication: 'async', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'mark', toPort: 'in', delay: 1000 },
        { id: 'e2', from: 'mark', fromPort: 'out', to: 'db', toPort: 'in', delay: 1000 },
        { id: 'e3', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
      ],
      // arrival 2000, commit ~12000; down at 5000 → the write is committed
      // while the follower is down: never applied there → lost
      { faults: [{ at: 5000, action: 'replica-down', target: 'db', params: { shard: 0, replica: 1 } }], deadline: 2000000 },
    );
    const r = runWith(doc);
    expect(r.status).toBe('completed');
    const lost = ofType(r, 'invariant-violation');
    expect(lost).toHaveLength(1);
    expect(lost[0]!.data?.kind).toBe('lost-write');
    expect(lost[0]!.time).toBe(12000); // the loss is visible at commit time
    expect(r.metrics.invariant_violations).toBe(1);
  });

  it('async: a write committed live whose follower dies before applying is lost at apply time', () => {
    const doc = sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'mark', type: 'key-marker', params: {} },
        { id: 'db', type: 'database', params: { shards: 1, replicas: 2, replication: 'async', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'mark', toPort: 'in', delay: 1000 },
        { id: 'e2', from: 'mark', fromPort: 'out', to: 'db', toPort: 'in', delay: 1000 },
        { id: 'e3', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
      ],
      // commit ~12000 schedules the follower apply at ~22000; down at 15000
      { faults: [{ at: 15000, action: 'replica-down', target: 'db', params: { shard: 0, replica: 1 } }], deadline: 2000000 },
    );
    const r = runWith(doc);
    expect(r.status).toBe('completed');
    const lost = ofType(r, 'invariant-violation');
    expect(lost).toHaveLength(1);
    expect(lost[0]!.time).toBe(22000); // the loss materializes at the apply attempt
    expect(r.metrics.invariant_violations).toBe(1);
  });

  it('sync: a replica down before the commit loses nothing — sync acks wait for the live replicas only (§ 4.12)', () => {
    const doc = sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'mark', type: 'key-marker', params: {} },
        { id: 'db', type: 'database', params: { shards: 1, replicas: 2, replication: 'sync', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'mark', toPort: 'in', delay: 1000 },
        { id: 'e2', from: 'mark', fromPort: 'out', to: 'db', toPort: 'in', delay: 1000 },
        { id: 'e3', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
      ],
      // arrival 2000, commit ~12000; down at 5000 — same shape as the async
      // regression above, but sync replication removes the losses (§ 6.2)
      { faults: [{ at: 5000, action: 'replica-down', target: 'db', params: { shard: 0, replica: 1 } }], deadline: 2000000 },
    );
    const r = runWith(doc);
    expect(r.status).toBe('completed');
    expect(ofType(r, 'task-completed')).toHaveLength(1);
    expect(ofType(r, 'invariant-violation')).toHaveLength(0);
    expect(r.metrics.invariant_violations).toBe(0);
  });

  it('sync: a follower dying before its apply settles the ack and loses nothing', () => {
    const doc = sandbox(
      [
        { id: 'src', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'mark', type: 'key-marker', params: {} },
        { id: 'db', type: 'database', params: { shards: 1, replicas: 2, replication: 'sync', serviceTime: 10000, keyDistribution: 'uniform' } },
        { id: 'done', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'src', fromPort: 'out', to: 'mark', toPort: 'in', delay: 1000 },
        { id: 'e2', from: 'mark', fromPort: 'out', to: 'db', toPort: 'in', delay: 1000 },
        { id: 'e3', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
      ],
      // commit ~12000 schedules the follower apply at ~22000; down at 15000 —
      // the down follower drops out of the ack set: the write survives on the
      // replicas that applied it, the task still completes, no violation
      { faults: [{ at: 15000, action: 'replica-down', target: 'db', params: { shard: 0, replica: 1 } }], deadline: 2000000 },
    );
    const r = runWith(doc);
    expect(r.status).toBe('completed');
    expect(ofType(r, 'task-completed')).toHaveLength(1);
    expect(ofType(r, 'invariant-violation')).toHaveLength(0);
    expect(r.metrics.invariant_violations).toBe(0);
  });
});

describe('§ 7.4 timeout wrapping a waiting task supersedes the wait', () => {
  it('the probe cancels the mutex wait, the retry parks again, exhaustion dead-letters once', () => {
    const r = run(sandbox(
      [
        { id: 'holder', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'victim', type: 'source', params: { rate: 1000000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'mutex', type: 'mutex', params: { holdTime: 100000000, fairness: 'fifo' } },
        { id: 'tr', type: 'timeout-retry', params: { timeout: 5000, retries: 1, backoff: 'fixed', backoffBase: 1000, jitter: 0 } },
        { id: 'done', type: 'sink' },
        { id: 'dead', type: 'sink' },
      ],
      [
        { id: 'e1', from: 'holder', fromPort: 'out', to: 'mutex', toPort: 'in' },
        { id: 'e2', from: 'victim', fromPort: 'out', to: 'tr', toPort: 'in' },
        { id: 'e3', from: 'tr', fromPort: 'out', to: 'mutex', toPort: 'in' },
        { id: 'e4', from: 'mutex', fromPort: 'out', to: 'done', toPort: 'in' },
        { id: 'e5', from: 'tr', fromPort: 'dlq', to: 'dead', toPort: 'in' },
      ],
      { deadline: 200000000 },
    ));
    expect(r.status).toBe('completed');
    // exactly one supersede → one retry → exhaustion dead-letters the victim
    expect(r.metrics.retries).toBe(1);
    expect(r.metrics.dlq_count).toBe(1);
    // the victim never acquired the mutex, and no ghost waiter surfaced after release
    expect(ofType(r, 'lock-acquired')).toHaveLength(1); // holder only
    expect(ofType(r, 'task-completed')).toHaveLength(1); // holder only
  });
});

describe('§ 6.2/§ 7 determinism with faults', () => {
  const doc = sandbox(
    [
      { id: 'src', type: 'source', params: { rate: 500000, pattern: 'constant', burstSize: 10, taskCount: 30 } },
      { id: 'svc', type: 'service', params: { latency: 2000, dist: 'uniform', errorRate: 0.3 } },
      { id: 'db', type: 'database', params: { shards: 2, replicas: 2, replication: 'async', serviceTime: 5000, keyDistribution: 'uniform' } },
      { id: 'done', type: 'sink' },
    ],
    [
      { id: 'e1', from: 'src', fromPort: 'out', to: 'svc', toPort: 'in' },
      { id: 'e2', from: 'svc', fromPort: 'fail', to: 'db', toPort: 'in' },
      { id: 'e3', from: 'svc', fromPort: 'out', to: 'db', toPort: 'in' },
      { id: 'e4', from: 'db', fromPort: 'fail', to: 'done', toPort: 'in' },
      { id: 'e5', from: 'db', fromPort: 'out', to: 'done', toPort: 'in' },
    ],
    {
      faults: [
        { at: 1000, action: 'partition-start', target: 'db' },
        { at: 20000, action: 'replica-down', target: 'db', params: { shard: 0, replica: 1 } },
        { at: 40000, action: 'partition-end', target: 'db' },
        { at: 60000, action: 'replica-up', target: 'db', params: { shard: 0, replica: 1 } },
        { at: 80000, action: 'service-down', target: 'db' },
        { at: 100000, action: 'service-up', target: 'db' },
      ],
      deadline: 5000000,
    },
  );

  it('same seed + same fault set → byte-identical log', () => {
    const a = run(doc, 7);
    const b = run(doc, 7);
    expect(a.log.serialize()).toBe(b.log.serialize());
    expect(a.log.all().length).toBeGreaterThan(50);
  });

  it('another seed → another log (sanity)', () => {
    const a = run(doc, 7);
    const b = run(doc, 8);
    expect(a.log.serialize()).not.toBe(b.log.serialize());
  });
});
