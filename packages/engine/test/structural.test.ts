// Structural blocks tests — engine § 4.15 (bounded-context, aggregate,
// domain-event, port, adapter, layer) and § 8.1 task-kind marking.
// runScenario-level tests cover the graph flows; the aggregate conflict/retry
// paths run against a scripted record store at handler level, because
// runScenario creates its own store (untestable without run.ts support).

import { describe, expect, it } from 'vitest';
import type { Scenario } from '@praxis/schema';
import {
  adapter,
  aggregate,
  boundedContext,
  domainEvent,
  layer,
  port,
} from '../src/primitives/structural.js';
import { sink, source, workerPool } from '../src/primitives/concurrency.js';
import {
  MetricRegistry,
  ObjectiveEvaluatorRegistry,
  PrimitiveCtx,
  PrimitiveRegistry,
  PrimitiveState,
  RecordStore,
  RunEvent,
} from '../src/registries.js';
import { runScenario, RunResult } from '../src/run.js';
import { createRng } from '../src/rng.js';
import type { LogEvent } from '../src/events.js';
import type { Task } from '../src/task.js';

// ---- scenario fixtures (§ 2 SandboxScenario) --------------------------------

type ParamValue = number | boolean | string;

const SOURCE_ONCE = { rate: 1_000_000, pattern: 'constant', burstSize: 1, taskCount: 1 };
const SOURCE_BURST3 = { rate: 1_000_000, pattern: 'burst', burstSize: 3, taskCount: 3 };

function block(id: string, type: string, params: Record<string, ParamValue> = {}): Scenario['blocks'][number] {
  return { id, type, x: 0, y: 0, params };
}

function edge(id: string, fromBlock: string, toBlock: string): Scenario['edges'][number] {
  return { id, from: { block: fromBlock, port: 'out' }, to: { block: toBlock, port: 'in' }, delay: 0 };
}

function sandbox(blocks: Scenario['blocks'], edges: Scenario['edges']): Scenario {
  return {
    apiVersion: 'praxis/v1',
    kind: 'SandboxScenario',
    metadata: { id: 'structural-test', title: 'Structural blocks', mode: 'ddd', difficulty: 1, version: 1 },
    blocks,
    edges,
    parameters: [],
    objective: [],
    faults: [],
  };
}

const registry = new PrimitiveRegistry()
  .register('source', source)
  .register('sink', sink)
  .register('worker-pool', workerPool)
  .register('bounded-context', boundedContext)
  .register('aggregate', aggregate)
  .register('domain-event', domainEvent)
  .register('port', port)
  .register('adapter', adapter)
  .register('layer', layer);

function runThrough(scenario: Scenario): RunResult {
  return runScenario(
    { runId: 'structural', scenario, params: {}, seed: 42, until: 'completion' },
    registry,
    new MetricRegistry(),
    new ObjectiveEvaluatorRegistry(),
  );
}

function completedOf(res: RunResult): LogEvent[] {
  return res.log.all().filter((e) => e.type === 'task-completed');
}

// ---- runScenario-level flows ------------------------------------------------

describe('structural markers (§ 4.15)', () => {
  it('registers all six types with catalog § 3 ports', () => {
    for (const id of ['bounded-context', 'aggregate', 'domain-event', 'port', 'adapter', 'layer']) {
      expect(registry.has(id)).toBe(true);
    }
    expect(boundedContext.ports).toEqual([]);
    expect(aggregate.ports).toEqual(['in', 'out']);
    expect(domainEvent.ports).toEqual(['in', 'out']);
    expect(port.ports).toEqual(['in', 'out']);
    expect(adapter.ports).toEqual(['in', 'out']);
    expect(layer.ports).toEqual(['in', 'out']);
  });

  it('forwards a task unchanged through port → adapter → layer → sink', () => {
    const res = runThrough(sandbox(
      [
        block('src', 'source', { ...SOURCE_ONCE }),
        block('p', 'port'),
        block('ad', 'adapter', { direction: 'driven' }),
        block('ly', 'layer', { level: 2 }),
        block('sn', 'sink'),
      ],
      [edge('e1', 'src', 'p'), edge('e2', 'p', 'ad'), edge('e3', 'ad', 'ly'), edge('e4', 'ly', 'sn')],
    ));
    expect(res.status).toBe('completed');
    const completed = completedOf(res);
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ blockId: 'sn', data: { taskKind: 'request' } });
    expect(res.log.all().some((e) => e.type === 'task-failed')).toBe(false);
  });

  it('marks tasks passing through domain-event as kind: domain-event (§ 8.1)', () => {
    const res = runThrough(sandbox(
      [block('src', 'source', { ...SOURCE_ONCE }), block('de', 'domain-event'), block('sn', 'sink')],
      [edge('e1', 'src', 'de'), edge('e2', 'de', 'sn')],
    ));
    expect(res.status).toBe('completed');
    expect(completedOf(res)[0]).toMatchObject({ blockId: 'sn', data: { taskKind: 'domain-event' } });
  });

  it('leaves a portless bounded-context inert while the rest of the graph runs', () => {
    const h = handlerCtx({ records: scriptedStore([]) });
    expect(() => boundedContext.onEvent({}, { kind: 'deliver', taskId: 'x' }, h.ctx)).not.toThrow();
    expect(h.log).toEqual([]);

    const res = runThrough(sandbox(
      [block('bc', 'bounded-context'), block('src', 'source', { ...SOURCE_ONCE }), block('sn', 'sink')],
      [edge('e1', 'src', 'sn')],
    ));
    expect(res.status).toBe('completed');
    expect(res.log.all().some((e) => e.blockId === 'bc')).toBe(false);
  });
});

describe('aggregate (§ 4.15)', () => {
  it('commits optimistic writes for distinct keys without conflicts or retries', () => {
    const res = runThrough(sandbox(
      [
        block('src', 'source', { ...SOURCE_BURST3 }),
        block('ag', 'aggregate', { optimistic: true, maxRetries: 3 }),
        block('sn', 'sink'),
      ],
      [edge('e1', 'src', 'ag'), edge('e2', 'ag', 'sn')],
    ));
    expect(res.status).toBe('completed');
    const all = res.log.all();
    const completed = completedOf(res);
    expect(completed).toHaveLength(3);
    for (const e of completed) expect(e.data).toMatchObject({ taskKind: 'write' });
    const started = all.filter((e) => e.type === 'task-started');
    expect(started).toHaveLength(3);
    for (const e of started) expect(e.data).toMatchObject({ op: true, attempt: 0 });
    // distinct keys (meta.key unset → task id) never conflict: no retries, no failures
    expect(all.some((e) => e.type === 'task-enqueued')).toBe(false);
    expect(all.some((e) => e.type === 'task-failed')).toBe(false);
  });

  it('serializes writes through the internal mutex when optimistic: false', () => {
    const res = runThrough(sandbox(
      [
        block('src', 'source', { ...SOURCE_BURST3 }),
        block('ag', 'aggregate', { optimistic: false, maxRetries: 3 }),
        block('sn', 'sink'),
      ],
      [edge('e1', 'src', 'ag'), edge('e2', 'ag', 'sn')],
    ));
    expect(res.status).toBe('completed');
    const all = res.log.all();
    const completed = completedOf(res);
    expect(completed).toHaveLength(3);
    for (const e of completed) expect(e.data).toMatchObject({ taskKind: 'write' });
    // one mutex wave per task: holders start in FIFO arrival order
    expect(all.filter((e) => e.type === 'task-started').map((e) => e.taskId)).toEqual(['task-0', 'task-1', 'task-2']);
    expect(all.some((e) => e.type === 'task-enqueued')).toBe(false);
    expect(all.some((e) => e.type === 'task-failed')).toBe(false);
  });
});

// ---- handler-level harness (direct primitive.onEvent, scripted ctx) ---------
// The record store inside runScenario is not injectable, so conflict-driven
// optimistic retries are exercised with a scripted store here.

interface Harness {
  ctx: PrimitiveCtx;
  clock: { now: number };
  log: LogEvent[];
  selfScheduled: { time: number; event: RunEvent }[];
  otherScheduled: { time: number; blockId: string | undefined; event: RunEvent }[];
  routes: { blockId: string; port: string; taskId: string }[];
}

function handlerCtx(opts: { params?: Record<string, ParamValue>; records: RecordStore; tasks?: ReadonlyMap<string, Task> }): Harness {
  const clock = { now: 0 };
  const log: LogEvent[] = [];
  const selfScheduled: { time: number; event: RunEvent }[] = [];
  const otherScheduled: { time: number; blockId: string | undefined; event: RunEvent }[] = [];
  const routes: { blockId: string; port: string; taskId: string }[] = [];
  const pushLog = (event: Omit<LogEvent, 'seq'>): LogEvent => {
    const full: LogEvent = { seq: log.length, ...event };
    log.push(full);
    return full;
  };
  const ctx: PrimitiveCtx = {
    get now() {
      return clock.now;
    },
    blockId: 'ag',
    schedule: (time, event) => {
      selfScheduled.push({ time, event });
    },
    rng: createRng(2026),
    emit: pushLog,
    services: {
      route: (blockId, port, task) => {
        routes.push({ blockId, port, taskId: task.id });
      },
      param: (_blockId, name) => {
        const v = opts.params?.[name];
        if (v === undefined) throw new Error(`param ${String(name)} unresolvable`);
        return v;
      },
      blockType: () => 'aggregate',
      records: opts.records,
      waitFor: () => {},
      unwaitFor: () => {},
      isAborted: () => false,
      task: (taskId) => opts.tasks?.get(taskId),
      makeTask: () => {
        throw new Error('not used in handler-level tests');
      },
      now: () => clock.now,
      schedule: (time, blockId, event) => {
        otherScheduled.push({ time, blockId, event });
      },
      emitLog: pushLog,
      rng: createRng(2026),
      horizonUs: 3_600_000_000,
      predecessorBuffers: () => [],
      waitForSlot: () => {},
      unwaitForSlot: () => {},
      cancelWaits: () => {},
      drainBlockedBy: () => {},
      successorOf: () => '',
      outTargets: () => [],
      inEdgeIndex: () => -1,
    },
  };
  return { ctx, clock, log, selfScheduled, otherScheduled, routes };
}

/** Record store whose commits conflict per the scripted answer sequence. */
function scriptedStore(conflicts: boolean[]): RecordStore {
  let call = 0;
  const versions = new Map<string, number>();
  return {
    version: (key) => versions.get(key) ?? 0,
    commit: (key, _base) => {
      const conflict = conflicts[call] ?? false;
      call++;
      const version = (versions.get(key) ?? 0) + 1;
      versions.set(key, version);
      return { version, conflict };
    },
    lastWriteTime: () => 0,
  };
}

function taskOf(id: string, meta: Record<string, unknown> = {}, kind: Task['kind'] = 'request'): Task {
  return { id, createdAt: 0, kind, meta, state: 'queued' };
}

describe('aggregate conflict path (handler-level, scripted record store)', () => {
  it('retries once with backoff after a conflict, then commits and acks the retry wrapper', () => {
    const tasks = new Map([['task-1', taskOf('task-1', { key: 'acc-1', retryBy: 'retry-1' })]]);
    const h = handlerCtx({ params: { optimistic: true, maxRetries: 3 }, records: scriptedStore([true, false]), tasks });
    const state: PrimitiveState = {};
    const task = tasks.get('task-1')!;

    aggregate.onEvent(state, { kind: 'deliver', taskId: 'task-1' }, h.ctx);
    expect(task.kind).toBe('write'); // § 8.1: marked on arrival
    expect(h.log[0]).toMatchObject({ type: 'task-started', data: { op: true, attempt: 0 } });
    expect(h.routes).toEqual([]);
    // full-jitter backoff ∈ [½·50000, 50000] µs for attempt 0 (one PRNG draw, DET-2)
    expect(h.selfScheduled).toHaveLength(1);
    const retry = h.selfScheduled[0]!;
    expect(retry.event).toEqual({ kind: 'commit', data: { taskId: 'task-1' } });
    expect(retry.time).toBeGreaterThanOrEqual(25_000);
    expect(retry.time).toBeLessThanOrEqual(50_000);

    h.clock.now = retry.time;
    aggregate.onEvent(state, retry.event, h.ctx);
    expect(h.log[1]).toMatchObject({ type: 'task-enqueued', data: { retry: true } });
    expect(h.log[2]).toMatchObject({ type: 'task-started', data: { op: true, attempt: 1 } });
    expect(h.routes).toEqual([{ blockId: 'ag', port: 'out', taskId: 'task-1' }]);
    expect(h.otherScheduled).toEqual([
      { time: retry.time, blockId: 'retry-1', event: { kind: 'ack', data: { taskId: 'task-1' } } },
    ]);
    expect(task.state).toBe('running');
  });

  it('routes to fail and nacks when retries are exhausted', () => {
    const tasks = new Map([['task-2', taskOf('task-2', { key: 'acc-2', retryBy: 'retry-2' })]]);
    const h = handlerCtx({ params: { optimistic: true, maxRetries: 1 }, records: scriptedStore([true, true]), tasks });
    const state: PrimitiveState = {};

    aggregate.onEvent(state, { kind: 'deliver', taskId: 'task-2' }, h.ctx);
    expect(h.log[1]).toMatchObject({ type: 'task-enqueued', data: { retry: true } }); // attempt 0 → one retry left

    h.clock.now = h.selfScheduled[0]!.time;
    aggregate.onEvent(state, h.selfScheduled[0]!.event, h.ctx);
    // attempt 1 (= maxRetries) conflicts → exhausted: op-level failure, fail port, nack
    expect(h.log[3]).toMatchObject({
      type: 'task-failed',
      data: { op: true, reason: 'conflict-exhausted', attempts: 2, key: 'acc-2' },
    });
    expect(h.routes).toEqual([{ blockId: 'ag', port: 'fail', taskId: 'task-2' }]);
    expect(h.otherScheduled).toEqual([
      { time: h.clock.now, blockId: 'retry-2', event: { kind: 'nack', data: { taskId: 'task-2' } } },
    ]);
  });

  it('keeps kind: domain-event when a marked task writes through an aggregate (§ 8.1 precedence)', () => {
    const tasks = new Map([['task-3', taskOf('task-3', { key: 'acc-3' }, 'domain-event')]]);
    const h = handlerCtx({ params: { optimistic: true, maxRetries: 0 }, records: scriptedStore([false]), tasks });

    aggregate.onEvent({}, { kind: 'deliver', taskId: 'task-3' }, h.ctx);
    expect(tasks.get('task-3')!.kind).toBe('domain-event'); // not downgraded to write
    expect(h.routes).toEqual([{ blockId: 'ag', port: 'out', taskId: 'task-3' }]);
    expect(h.otherScheduled).toEqual([]); // no meta.retryBy → no ack
  });
});
