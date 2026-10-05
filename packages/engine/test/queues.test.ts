// T401 — queueing primitives: queue overflow policies and backpressure (§ 4.4),
// timeout-retry re-attempts and dead-lettering (§ 4.8), token-bucket rate
// limiting (§ 4.10). Observable through § 8.2 log events and § 5.2 metrics.
//
// The registry under test holds only the primitives each scenario needs: the
// concurrency blocks from concurrency.ts plus the queues.ts blocks and a
// § 4.14-style service stub that speaks the task.meta.retryBy ack convention.

import { describe, expect, it } from 'vitest';
import type { SandboxScenario, Scenario } from '@praxis/schema';
import { MetricRegistry, ObjectiveEvaluatorRegistry, PrimitiveRegistry, RegisteredPrimitive } from '../src/registries.js';
import { runScenario, type RunResult } from '../src/run.js';
import { registerAllMetrics } from '../src/metrics.js';
import { sink, source, workerPool } from '../src/primitives/concurrency.js';
import { queue, rateLimiter, timeoutRetry } from '../src/primitives/queues.js';
import { isTerminal } from '../src/task.js';
import type { LogEvent } from '../src/events.js';

// ---- § 4.14-style dependency stub for the timeout-retry contract ------------

/** Responds after `latency0` (first attempt) / `latency` (re-attempts) µs, with
 *  the same convention as the core service (system.ts): ack task.meta.retryBy
 *  with {taskId, attempt} and forward the task onward itself. */
const testService: RegisteredPrimitive = {
  typeId: 'test-service',
  ports: ['in', 'out'],
  params: {},
  onEvent(_state, event, ctx) {
    if (event.kind === 'respond') {
      const task = ctx.services.task(String(event.data?.taskId ?? ''));
      if (!task || isTerminal(task)) return;
      const retryBy = task.meta.retryBy;
      if (typeof retryBy === 'string' && retryBy !== '') {
        ctx.services.schedule(ctx.now, retryBy, { kind: 'ack', data: { taskId: task.id, attempt: Number(event.data?.attempt ?? 0) } });
      }
      ctx.services.route(ctx.blockId, 'out', task);
      return;
    }
    if (event.kind !== 'deliver') return;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return;
    const attempt = Number(task.meta.attempt ?? 0);
    const latency = attempt === 0
      ? Number(ctx.services.param(ctx.blockId, 'latency0'))
      : Number(ctx.services.param(ctx.blockId, 'latency'));
    ctx.emit({ time: ctx.now, type: 'task-started', taskId: task.id, data: { op: true } });
    ctx.schedule(ctx.now + latency, { kind: 'respond', data: { taskId: task.id, attempt } });
  },
};

// ---- harness -----------------------------------------------------------------

type ParamValue = number | boolean | string;
type PortName = 'in' | 'out' | 'fail' | 'miss' | 'dlq';

interface BlockSpec { id: string; type: string; params?: Record<string, ParamValue> }
interface EdgeSpec { id: string; from: string; fromPort: PortName; to: string; toPort: PortName; delay?: number }

function scenario(blocks: BlockSpec[], edges: EdgeSpec[], opts: { deadline?: number } = {}): Scenario {
  const doc: SandboxScenario = {
    apiVersion: 'praxis/v1',
    kind: 'SandboxScenario',
    metadata: { id: 'queues-test', title: 'Queueing primitives', mode: 'queues', difficulty: 1, version: 1 },
    blocks: blocks.map((b) => ({ id: b.id, type: b.type, x: 0, y: 0, params: b.params ?? {} })),
    edges: edges.map((e) => ({ id: e.id, from: { block: e.from, port: e.fromPort }, to: { block: e.to, port: e.toPort }, delay: e.delay ?? 0 })),
    parameters: [],
    objective: [],
    faults: [],
    until: 'completion',
    deadline: opts.deadline ?? 3_600_000_000,
  };
  return doc;
}

function run(doc: Scenario, seed = 7): RunResult {
  const primitives = new PrimitiveRegistry();
  for (const p of [source, sink, workerPool, queue, timeoutRetry, rateLimiter, testService]) {
    primitives.register(p.typeId, p);
  }
  return runScenario(
    { runId: 'queues-test', scenario: doc, params: {}, seed, until: doc.until ?? 'completion', deadline: doc.deadline },
    primitives,
    registerAllMetrics(new MetricRegistry()),
    new ObjectiveEvaluatorRegistry(),
  );
}

function ofType(result: RunResult, type: string): LogEvent[] {
  return result.log.all().filter((e) => e.type === type);
}

const CHAIN = (from: string, mid: string, to: string): EdgeSpec[] => [
  { id: 'e1', from, fromPort: 'out', to: mid, toPort: 'in' },
  { id: 'e2', from: mid, fromPort: 'out', to, toPort: 'in' },
];

// ---- § 4.4 queue -------------------------------------------------------------

describe('§ 4.4 queue', () => {
  it('drop-tail evicts the oldest buffered task and enqueues the arrival', () => {
    const r = run(scenario(
      [
        { id: 'src', type: 'source', params: { rate: 200000, pattern: 'constant', burstSize: 10, taskCount: 40 } },
        { id: 'q', type: 'queue', params: { capacity: 2, overflow: 'drop-tail' } },
        { id: 'pool', type: 'worker-pool', params: { workers: 1, dist: 'constant', mean: 10, spread: 0 } },
        { id: 'done', type: 'sink' },
      ],
      CHAIN('src', 'q', 'pool').concat({ id: 'e3', from: 'pool', fromPort: 'out', to: 'done', toPort: 'in' }),
    ));

    expect(r.status).toBe('completed');
    const created = ofType(r, 'task-created').map((e) => e.taskId!);
    const dropped = ofType(r, 'task-dropped').map((e) => e.taskId!);
    const completed = ofType(r, 'task-completed').map((e) => e.taskId!);

    expect(dropped.length).toBeGreaterThanOrEqual(5);
    // evictions are unique and strictly FIFO: each dropped task arrived after the previous one
    expect(new Set(dropped).size).toBe(dropped.length);
    for (let i = 1; i < dropped.length; i++) {
      expect(created.indexOf(dropped[i]!)).toBeGreaterThan(created.indexOf(dropped[i - 1]!));
    }
    // exactly one terminal state per task: dropped at the queue or completed at the sink
    expect(completed.length + dropped.length).toBe(created.length);
    // the arriving task is enqueued — every admission emits task-enqueued with occupancy
    const enqueued = ofType(r, 'task-enqueued');
    expect(enqueued).toHaveLength(created.length);
    expect(enqueued.every((e) => typeof e.data?.totalOccupancy === 'number')).toBe(true);
    expect(ofType(r, 'task-dequeued')).toHaveLength(created.length - dropped.length);
    // the never-evicted first task flows through
    expect(completed).toContain('task-0');
    expect(r.metrics.drop_rate).toBeCloseTo(dropped.length / created.length, 10);
    expect(r.metrics.queue_depth).toBe(2);
  });

  it('overflow block pushes back: the source pauses while the buffer is full', () => {
    const blocked = run(scenario(
      [
        { id: 'src', type: 'source', params: { rate: 10000, pattern: 'constant', burstSize: 10, taskCount: 100000 } },
        { id: 'q', type: 'queue', params: { capacity: 1, overflow: 'block' } },
        { id: 'pool', type: 'worker-pool', params: { workers: 1, dist: 'constant', mean: 5000, spread: 0 } },
        { id: 'done', type: 'sink' },
      ],
      CHAIN('src', 'q', 'pool').concat({ id: 'e3', from: 'pool', fromPort: 'out', to: 'done', toPort: 'in' }),
      { deadline: 1_000_000 },
    ));
    // control: the same source feeding a fast-draining pool directly over the same horizon
    const fast = run(scenario(
      [
        { id: 'src', type: 'source', params: { rate: 10000, pattern: 'constant', burstSize: 10, taskCount: 100000 } },
        { id: 'pool', type: 'worker-pool', params: { workers: 1, dist: 'constant', mean: 10, spread: 0 } },
        { id: 'done', type: 'sink' },
      ],
      CHAIN('src', 'pool', 'done'),
      { deadline: 1_000_000 },
    ));

    const createdBlocked = ofType(blocked, 'task-created').length;
    const createdFast = ofType(fast, 'task-created').length;
    // the unblocked control generates the full horizon of arrivals
    expect(createdFast).toBe(10000);
    // backpressure throttles generation hard (fewer arrivals than a fast drain)
    expect(createdBlocked).toBeLessThan(2000);
    expect(blocked.status).toBe('deadline');
    // no loss under block: the arrival waits instead, the producer is held
    expect(ofType(blocked, 'task-dropped')).toHaveLength(0);
    expect(ofType(blocked, 'task-waiting').some((e) => e.data?.bufferFull === true)).toBe(true);
    expect(blocked.metrics.drop_rate).toBe(0);
  });
});

// ---- § 4.8 timeout-retry -------------------------------------------------------

describe('§ 4.8 timeout-retry', () => {
  it('re-attempts a timed-out call; the eventual response completes the task', () => {
    const r = run(scenario(
      [
        { id: 'src', type: 'source', params: { rate: 1000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'tr', type: 'timeout-retry', params: { timeout: 5000, retries: 3, backoff: 'fixed', backoffBase: 1000, jitter: 0 } },
        { id: 'svc', type: 'test-service', params: { latency0: 8000, latency: 3000 } },
        { id: 'done', type: 'sink' },
      ],
      CHAIN('src', 'tr', 'svc').concat({ id: 'e3', from: 'svc', fromPort: 'out', to: 'done', toPort: 'in' }),
    ));

    expect(r.status).toBe('completed');
    // attempt 0 exceeded the timeout → exactly one re-attempt (§ 5.2 retries counter)
    expect(r.metrics.retries).toBe(1);
    const completed = ofType(r, 'task-completed');
    expect(completed).toHaveLength(1);
    expect(completed[0]!.taskId).toBe('task-0');
    // the re-attempt is dispatched at 6000 (timeout 5000 + backoff 1000); the late
    // first response lands at 8000 and completes the task — the duplicate re-attempt
    // response is swallowed by the sink's terminal guard
    expect(completed[0]!.data?.latencyUs).toBe(8000);
    expect(ofType(r, 'task-failed')).toHaveLength(0);
  });

  it('dead-letters through an unconnected dlq when retries are exhausted', () => {
    const r = run(scenario(
      [
        { id: 'src', type: 'source', params: { rate: 1000, pattern: 'constant', burstSize: 10, taskCount: 1 } },
        { id: 'tr', type: 'timeout-retry', params: { timeout: 5000, retries: 0, backoff: 'exponential', backoffBase: 1000, jitter: 0.5 } },
        { id: 'svc', type: 'test-service', params: { latency0: 8000, latency: 3000 } },
        { id: 'done', type: 'sink' },
      ],
      CHAIN('src', 'tr', 'svc').concat({ id: 'e3', from: 'svc', fromPort: 'out', to: 'done', toPort: 'in' }),
    ));

    expect(r.status).toBe('completed');
    const failed = ofType(r, 'task-failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]!.taskId).toBe('task-0');
    expect(failed[0]!.data?.reason).toBe('dead-letter');
    expect(r.metrics.retries).toBe(0);
    expect(ofType(r, 'task-completed')).toHaveLength(0);
  });
});

// ---- § 4.10 rate-limiter -------------------------------------------------------

describe('§ 4.10 rate-limiter', () => {
  it('paces a burst wider than the bucket: tasks wait, all complete, none dropped', () => {
    const r = run(scenario(
      [
        { id: 'src', type: 'source', params: { rate: 1000, pattern: 'burst', burstSize: 5, taskCount: 5 } },
        { id: 'rl', type: 'rate-limiter', params: { rps: 1000, burst: 2, strategy: 'token-bucket' } },
        { id: 'done', type: 'sink' },
      ],
      CHAIN('src', 'rl', 'done').map((e) => (e.id === 'e2' ? { ...e, delay: 1 } : e)),
    ));

    expect(r.status).toBe('completed');
    expect(r.metrics.completed_tasks).toBe(5);
    expect(r.metrics.drop_rate).toBe(0);
    // burst 5 against 2 bucket tokens: exactly three tasks wait for a token
    expect(ofType(r, 'task-waiting')).toHaveLength(3);
    const latencies = ofType(r, 'task-completed').map((e) => e.data!.latencyUs as number).sort((a, b) => a - b);
    // 2 tasks pass immediately, then one per 1000 µs of accrued virtual time
    // (+1 µs edge delay on the sink edge)
    expect(latencies).toEqual([1, 1, 1001, 2001, 3001]);
  });
});
