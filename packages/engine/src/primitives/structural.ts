// Primitive semantics § 4.15 — structural blocks: bounded-context, aggregate,
// domain-event, port, adapter, layer. Structural markers carry no latency of
// their own (edge `delay` only); `adapter.direction` / `layer.level` /
// `bounded-context` grouping matter to the STATIC check rules (`dependency-rule`,
// `context-isolation`, data-model § 7) which read the declared graph, not task
// meta. All µs params are integers; all draws come from ctx.rng in handler
// execution order (DET-2).

import { PrimitiveCtx, RegisteredPrimitive, PrimitiveState, RunEvent } from '../registries.js';
import { Task, isTerminal, transition } from '../task.js';

// ---- shared helpers ---------------------------------------------------------

/** Delivered task or nothing: missing ids and terminal tasks are ignored
 *  (dead-lettered/failed copies are never re-processed). */
function takeTask(ctx: PrimitiveCtx, event: RunEvent): Task | undefined {
  const task = ctx.services.task(event.taskId ?? '');
  return task && !isTerminal(task) ? task : undefined;
}

/** § 8.1 kind marking: existing markers are not overwritten (`domain-event`
 *  wins over `write`) — only an unmarked `request` is upgraded. */
function markKind(task: Task, kind: 'domain-event' | 'write'): void {
  if (task.kind === 'request') task.kind = kind;
}

/** § 4.8 wrapper convention: a task carrying `meta.retryBy` (the wrapping
 *  timeout-retry block) is acknowledged there: `ack` after a successful
 *  commit, `nack` after an exhausted one. */
function ackOps(ctx: PrimitiveCtx, task: Task, kind: 'ack' | 'nack'): void {
  const retryBy = task.meta.retryBy;
  if (typeof retryBy === 'string' && retryBy !== '') {
    ctx.services.schedule(ctx.now, retryBy, { kind, data: { taskId: task.id } });
  }
}

// ---- § 4.15 bounded-context -------------------------------------------------
//
// Groups blocks; no ports — nothing is ever delivered to it, so the § 4.15
// "marks tasks passing through" clause has no runtime surface here (a portless
// block sits on no path). Skeleton simplification: the block is an inert
// placeholder whose grouping feeds the static `context-isolation` check only;
// kind marking for cross-context traffic happens at `domain-event` blocks.

export const boundedContext: RegisteredPrimitive = {
  typeId: 'bounded-context',
  ports: [],
  params: {
    name: { type: 'string', default: 'context' },
  },
  onEvent() {
    // no ports → receives nothing (kept for registry uniformity)
  },
};

// ---- § 4.15 aggregate -------------------------------------------------------

const AGGREGATE_BACKOFF_BASE_US = 50_000;

interface AggregateState extends PrimitiveState {
  /** pessimistic mode: current holder of the internal mutex (§ 4.15) */
  active: string | null;
  /** pessimistic mode: FIFO of tasks waiting for the mutex */
  queue: string[];
  /** optimistic mode: next attempt index per task in flight (0-based) */
  attempts: Map<string, number>;
}

export const aggregate: RegisteredPrimitive = {
  typeId: 'aggregate',
  // § 3 catalog ports (`in`, `out`); exhausted conflicts route on `fail`,
  // which is unconnected by arity rules → terminal failed (run.ts § 4 semantics).
  ports: ['in', 'out'],
  params: {
    optimistic: { type: 'bool', default: true },
    maxRetries: { type: 'int', min: 0, max: 20, default: 3 },
  },
  onEvent(state, event, ctx) {
    const s = state as AggregateState;
    s.active ??= null;
    s.queue ??= [];
    s.attempts ??= new Map<string, number>();
    if (event.kind !== 'deliver' && event.kind !== 'commit' && event.kind !== 'process') return;
    const optimistic = Boolean(ctx.services.param(ctx.blockId, 'optimistic'));
    const maxRetries = Number(ctx.services.param(ctx.blockId, 'maxRetries'));

    if (event.kind === 'deliver') {
      const task = takeTask(ctx, event);
      if (!task) return;
      markKind(task, 'write'); // § 8.1: tasks writing through an aggregate are `write`
      if (!optimistic) {
        // pessimistic: serialize via the internal mutex — one holder, FIFO waiters
        if (s.active !== null) {
          s.queue.push(task.id);
          return;
        }
        s.active = task.id;
        ctx.schedule(ctx.now, { kind: 'process' });
        return;
      }
      commitAttempt(ctx, s, task, s.attempts.get(task.id) ?? 0, maxRetries);
      return;
    }

    if (event.kind === 'commit') {
      // optimistic retry wake-up after the backoff draw
      const task = ctx.services.task(String(event.data?.taskId ?? ''));
      if (!task || isTerminal(task)) return;
      commitAttempt(ctx, s, task, s.attempts.get(task.id) ?? 0, maxRetries);
      return;
    }

    // process — one pessimistic mutex wave: the holder commits and releases,
    // then the FIFO admits the next waiter (one task per scheduler wave)
    const holder = ctx.services.task(s.active ?? '');
    s.active = null;
    if (holder && !isTerminal(holder)) {
      transition(holder, 'running');
      ctx.emit({ time: ctx.now, type: 'task-started', taskId: holder.id, data: { op: true, attempt: 0 } });
      const key = String(holder.meta.key ?? holder.id); // § 4.15 write key: meta.key, else task id
      // mutex held: no concurrent writer through this aggregate; the shared
      // store applies the write and bumps the version (last-writer-wins § 4.12)
      ctx.services.records.commit(key, ctx.services.records.version(key), ctx.now);
      holder.meta.writeApplied = true; // § 4.12 response contract (§ 4.11 write-through)
      ctx.services.route(ctx.blockId, 'out', holder);
      ackOps(ctx, holder, 'ack');
    }
    if (s.queue.length > 0) {
      s.active = s.queue.shift()!;
      ctx.schedule(ctx.now, { kind: 'process' });
    }
  },
};

/** One optimistic commit attempt: read version → apply → conditional commit
 *  (§ 4.15). Conflict → exponential backoff retry up to `maxRetries`
 *  (total attempts = maxRetries + 1, mirroring § 4.8); exhausted → `fail`. */
function commitAttempt(ctx: PrimitiveCtx, s: AggregateState, task: Task, attempt: number, maxRetries: number): void {
  transition(task, 'running');
  ctx.emit({ time: ctx.now, type: 'task-started', taskId: task.id, data: { op: true, attempt } });
  const key = String(task.meta.key ?? task.id); // § 4.15 write key: meta.key, else task id
  const base = ctx.services.records.version(key);
  const res = ctx.services.records.commit(key, base, ctx.now);
  task.meta.writeApplied = true; // § 4.12 response contract (§ 4.11 write-through)
  if (!res.conflict) {
    s.attempts.delete(task.id);
    ctx.services.route(ctx.blockId, 'out', task);
    ackOps(ctx, task, 'ack');
    return;
  }
  if (attempt < maxRetries) {
    s.attempts.set(task.id, attempt + 1);
    ctx.emit({ time: ctx.now, type: 'task-enqueued', taskId: task.id, data: { retry: true } });
    ctx.schedule(ctx.now + backoffDelayUs(ctx, attempt), { kind: 'commit', data: { taskId: task.id } });
    return;
  }
  // op-level failure: the task itself is not terminal — it moves on the `fail`
  // port (unconnected → terminal failed); the retry wrapper gets a nack
  s.attempts.delete(task.id);
  ctx.emit({
    time: ctx.now,
    type: 'task-failed',
    taskId: task.id,
    data: { op: true, reason: 'conflict-exhausted', attempts: maxRetries + 1, key },
  });
  ctx.services.route(ctx.blockId, 'fail', task);
  ackOps(ctx, task, 'nack');
}

/** Exponential backoff, base 50000 µs doubling per attempt (§ 4.15), scaled by
 *  one run-PRNG draw (full jitter): delay ∈ [½·cap, cap], cap = base·2^attempt. */
function backoffDelayUs(ctx: PrimitiveCtx, attempt: number): number {
  const cap = AGGREGATE_BACKOFF_BASE_US * 2 ** attempt;
  return Math.max(1, Math.round(cap * (0.5 + 0.5 * ctx.rng.unit())));
}

// ---- § 4.15 domain-event ----------------------------------------------------

export const domainEvent: RegisteredPrimitive = {
  typeId: 'domain-event',
  ports: ['in', 'out'],
  params: {
    name: { type: 'string', default: 'event' },
  },
  onEvent(state, event, ctx) {
    if (event.kind !== 'deliver') return;
    const task = takeTask(ctx, event);
    if (!task) return;
    markKind(task, 'domain-event'); // the legal cross-context path (§ 4.15)
    ctx.services.route(ctx.blockId, 'out', task);
  },
};

// ---- § 4.15 port / adapter / layer ------------------------------------------
//
// Transparent forwarders: route out immediately on deliver, unchanged.
// `adapter.direction` / `layer.level` are read only by the static
// `dependency-rule` check (data-model § 7) — no runtime behavior; `layer`
// emits nothing.

export const port: RegisteredPrimitive = {
  typeId: 'port',
  ports: ['in', 'out'],
  params: {
    name: { type: 'string', default: 'port' },
  },
  onEvent(state, event, ctx) {
    if (event.kind !== 'deliver') return;
    const task = takeTask(ctx, event);
    if (!task) return;
    ctx.services.route(ctx.blockId, 'out', task);
  },
};

export const adapter: RegisteredPrimitive = {
  typeId: 'adapter',
  ports: ['in', 'out'],
  params: {
    name: { type: 'string', default: 'adapter' },
    direction: { type: 'string', values: ['driving', 'driven'], default: 'driving' },
  },
  onEvent(state, event, ctx) {
    if (event.kind !== 'deliver') return;
    const task = takeTask(ctx, event);
    if (!task) return;
    ctx.services.route(ctx.blockId, 'out', task);
  },
};

export const layer: RegisteredPrimitive = {
  typeId: 'layer',
  ports: ['in', 'out'],
  params: {
    name: { type: 'string', default: 'layer' },
    level: { type: 'int', min: 0, max: 9, default: 0 },
  },
  onEvent(state, event, ctx) {
    if (event.kind !== 'deliver') return;
    const task = takeTask(ctx, event);
    if (!task) return;
    ctx.services.route(ctx.blockId, 'out', task);
  },
};
