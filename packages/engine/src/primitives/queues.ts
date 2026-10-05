// Primitive semantics § 4 — queueing blocks: queue (§ 4.4), timeout-retry
// (§ 4.8), rate-limiter (§ 4.10). All µs params are integers; all draws come
// from ctx.rng in handler execution order (DET-2); log event types are from
// the § 8.2 closed list with the § 5.2 data-field contract.

import { PrimitiveCtx, RegisteredPrimitive, PrimitiveState } from '../registries.js';
import { transition, isTerminal, Task } from '../task.js';
import { isPuller } from './concurrency.js';

// ---- § 4.4 queue ------------------------------------------------------------

interface QueueState extends PrimitiveState {
  buffer: string[];
  /** tasks held because the buffer was full (overflow `block`), FIFO, with their producers */
  waitingAdmit: { taskId: string; fromBlock: string }[];
  /** pulls that arrived while the buffer was empty (recorded demand of a pull consumer) */
  pendingPulls: number;
  /** sticky: a pull-style successor (worker-pool/event-loop) has pulled — hold arrivals for pulls */
  pullConsumer: boolean;
}

export const queue: RegisteredPrimitive = {
  typeId: 'queue',
  ports: ['in', 'out'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as QueueState;
    s.buffer ??= [];
    s.waitingAdmit ??= [];
    s.pendingPulls ??= 0;
    s.pullConsumer ??= false;
    const capacity = Number(ctx.services.param(ctx.blockId, 'capacity'));
    const overflow = String(ctx.services.param(ctx.blockId, 'overflow'));

    if (event.kind === 'pull') {
      // § 4.3: worker-pool/event-loop units drain preceding bounded buffers as
      // they free; the first pull flips this queue into the pull protocol
      if (isPuller(ctx, String(event.data?.byBlock ?? ''))) s.pullConsumer = true;
      if (s.buffer.length > 0) dequeueForward(ctx, s, capacity);
      else s.pendingPulls++;
      return;
    }
    if (event.kind !== 'deliver') return;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return;
    const fromBlock = String(event.data?.fromBlock ?? '');

    if (s.buffer.length >= capacity) {
      applyOverflow(ctx, s, task, overflow, fromBlock);
      return;
    }
    admitToBuffer(ctx, s, task);
    // handoff feedback: the producer's unit is freed once the task left its hands
    // (§ 4.1 generalized — a parked task keeps holding its producer unit)
    if (fromBlock !== '') ctx.services.schedule(ctx.now, fromBlock, { kind: 'handed-off', data: { taskId: task.id } });
    // forward model: pull consumers drain via 'pull' events, one task per pull,
    // FIFO; every other successor is pushed to straight away on arrival
    if (s.pullConsumer && s.pendingPulls === 0) return; // hold until the next pull
    if (s.pullConsumer) s.pendingPulls--; // serve the recorded demand
    dequeueForward(ctx, s, capacity);
  },
};

/** Overflow policies when the buffer is full (§ 4.4). */
function applyOverflow(ctx: PrimitiveCtx, s: QueueState, task: Task, overflow: string, fromBlock: string): void {
  const releaseProducer = (): void => {
    if (fromBlock !== '') ctx.services.schedule(ctx.now, fromBlock, { kind: 'handed-off', data: { taskId: task.id } });
  };
  switch (overflow) {
    case 'drop-new': {
      // the arriving task is rejected: terminal dropped (only queues drop, § 8.1)
      transition(task, 'dropped');
      ctx.emit({ time: ctx.now, type: 'task-dropped', taskId: task.id, data: { taskKind: task.kind } });
      releaseProducer();
      return;
    }
    case 'drop-tail': {
      // the longest-waiting task (head, next to dequeue) is evicted; the arrival is enqueued
      const evictedId = s.buffer.shift()!;
      const evicted = ctx.services.task(evictedId)!;
      transition(evicted, 'dropped');
      ctx.emit({ time: ctx.now, type: 'task-dropped', taskId: evictedId, data: { taskKind: evicted.kind } });
      admitToBuffer(ctx, s, task);
      releaseProducer();
      return;
    }
    case 'fail': {
      // terminal failed — counts into error_rate, not drop_rate (§ 4.4)
      transition(task, 'failed');
      ctx.emit({ time: ctx.now, type: 'task-failed', taskId: task.id, data: { taskKind: task.kind, op: true } });
      releaseProducer();
      return;
    }
    default: {
      // `block` — backpressure: the producer task waits until a slot frees; no loss.
      // The producer block is notified and resumed when the slot frees (§ 4.1/§ 4.4).
      transition(task, 'waiting');
      s.waitingAdmit.push({ taskId: task.id, fromBlock });
      ctx.emit({ time: ctx.now, type: 'task-waiting', taskId: task.id, data: { bufferFull: true } });
      ctx.services.waitForSlot(task.id, ctx.blockId);
      if (fromBlock !== '') ctx.services.schedule(ctx.now, fromBlock, { kind: 'blocked', data: { taskId: task.id, bufferId: ctx.blockId } });
      return;
    }
  }
}

function admitToBuffer(ctx: PrimitiveCtx, s: QueueState, task: Task): void {
  if (task.state === 'waiting') {
    ctx.services.unwaitFor(task.id);
    ctx.services.unwaitForSlot(task.id);
  }
  if (task.state === 'created' || task.state === 'waiting') transition(task, 'queued');
  s.buffer.push(task.id);
  ctx.emit({ time: ctx.now, type: 'task-enqueued', taskId: task.id, data: { totalOccupancy: s.buffer.length } });
}

function dequeueForward(ctx: PrimitiveCtx, s: QueueState, capacity: number): void {
  const taskId = s.buffer.shift()!;
  const task = ctx.services.task(taskId)!;
  if (task.state === 'waiting') ctx.services.unwaitFor(task.id);
  ctx.emit({ time: ctx.now, type: 'task-dequeued', taskId, data: { totalOccupancy: s.buffer.length } });
  ctx.services.route(ctx.blockId, 'out', task);
  // a freed slot admits the oldest blocked task (FIFO) and unblocks its producer (§ 4.4)
  if (s.buffer.length < capacity && s.waitingAdmit.length > 0) {
    const { taskId: admittedId, fromBlock } = s.waitingAdmit.shift()!;
    const admitted = ctx.services.task(admittedId);
    if (admitted && !isTerminal(admitted)) {
      admitToBuffer(ctx, s, admitted);
      if (fromBlock !== '') ctx.services.schedule(ctx.now, fromBlock, { kind: 'admitted', data: { taskId: admittedId } });
    }
  }
}

// ---- § 4.8 timeout-retry ----------------------------------------------------

interface RetryState extends PrimitiveState {
  /** taskId → attempt number currently in flight downstream, awaiting its ack */
  pending: Map<string, number>;
}

export const timeoutRetry: RegisteredPrimitive = {
  typeId: 'timeout-retry',
  ports: ['in', 'out', 'dlq'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as RetryState;
    s.pending ??= new Map<string, number>();
    const timeout = Number(ctx.services.param(ctx.blockId, 'timeout'));
    const retries = Number(ctx.services.param(ctx.blockId, 'retries'));

    if (event.kind === 'ack') {
      // downstream signals completion of attempt N (task.meta.retryBy convention, § 4.8).
      // The ack is a success signal only: the downstream forwards the task onward
      // itself, so there is nothing to route here — just stop supervising the attempt.
      const taskId = String(event.data?.taskId ?? '');
      const attempt = Number(event.data?.attempt ?? -1);
      if (s.pending.get(taskId) !== attempt) return; // stale: that attempt already timed out
      s.pending.delete(taskId);
      return;
    }
    if (event.kind === 'probe') {
      const taskId = String(event.data?.taskId ?? '');
      const attempt = Number(event.data?.attempt ?? -1);
      if (s.pending.get(taskId) !== attempt) return; // acked or superseded — nothing to time out
      s.pending.delete(taskId);
      const task = ctx.services.task(taskId);
      if (!task || isTerminal(task)) return;
      // § 7.4: the probe may fire while the task is parked in a wait (mutex,
      // buffer slot) — the attempt is superseded, its wait edges are gone
      ctx.services.cancelWaits(task.id);
      if (attempt >= retries) {
        // exhausted: total attempts = retries + 1 (§ 4.8). Dead-letter terminal is
        // handled by route; an unconnected dlq ends the task terminal failed.
        ctx.services.route(ctx.blockId, 'dlq', task);
        return;
      }
      // re-attempt after backoff + jitter — the only draws of the policy (DET-2)
      const backoff = String(ctx.services.param(ctx.blockId, 'backoff'));
      const backoffBase = Number(ctx.services.param(ctx.blockId, 'backoffBase'));
      const jitter = Number(ctx.services.param(ctx.blockId, 'jitter'));
      const delay = backoffDelayUs(ctx, backoff, backoffBase, attempt, jitter);
      ctx.emit({ time: ctx.now, type: 'task-enqueued', taskId: task.id, data: { retry: true } });
      task.meta.attempt = attempt + 1;
      s.pending.set(task.id, attempt + 1);
      ctx.schedule(ctx.now + delay, { kind: 'retry', data: { taskId: task.id } });
      ctx.schedule(ctx.now + delay + timeout, { kind: 'probe', data: { taskId: task.id, attempt: attempt + 1 } });
      return;
    }
    if (event.kind === 'nack') {
      // a downstream op failed (§ 4.14 errorRate): the wrapper owns the retry
      // policy — same exhausted/backoff rules as a timeout probe. A stale nack
      // (its attempt was already superseded or acked) is dropped.
      const taskId = String(event.data?.taskId ?? '');
      const attempt = Number(event.data?.attempt ?? -1);
      if (s.pending.get(taskId) !== attempt) return;
      s.pending.delete(taskId);
      const task = ctx.services.task(taskId);
      if (!task || isTerminal(task)) return;
      // same § 7.4 rule as the probe: a waiting task's attempt is superseded
      ctx.services.cancelWaits(task.id);
      if (attempt >= retries) {
        ctx.services.route(ctx.blockId, 'dlq', task);
        return;
      }
      const backoff = String(ctx.services.param(ctx.blockId, 'backoff'));
      const backoffBase = Number(ctx.services.param(ctx.blockId, 'backoffBase'));
      const jitter = Number(ctx.services.param(ctx.blockId, 'jitter'));
      const delay = backoffDelayUs(ctx, backoff, backoffBase, attempt, jitter);
      ctx.emit({ time: ctx.now, type: 'task-enqueued', taskId: task.id, data: { retry: true } });
      task.meta.attempt = attempt + 1;
      s.pending.set(task.id, attempt + 1);
      ctx.schedule(ctx.now + delay, { kind: 'retry', data: { taskId: task.id } });
      ctx.schedule(ctx.now + delay + timeout, { kind: 'probe', data: { taskId: task.id, attempt: attempt + 1 } });
      return;
    }
    if (event.kind === 'retry') {
      const taskId = String(event.data?.taskId ?? '');
      const task = ctx.services.task(taskId);
      if (!task || isTerminal(task)) return;
      // meta.retryBy stays: the downstream keeps acking this block per attempt
      ctx.services.route(ctx.blockId, 'out', task);
      return;
    }
    if (event.kind !== 'deliver') return;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return;
    // a supervised task redelivered over a connected fail edge is already
    // owned: its nack drove (or will drive) the retry — never reset the count
    if (s.pending.has(task.id)) return;
    task.meta.attempt = 0;
    task.meta.retryBy = ctx.blockId;
    s.pending.set(task.id, 0);
    // the call goes out immediately; the probe bounds the wait for its ack
    ctx.services.route(ctx.blockId, 'out', task);
    ctx.schedule(ctx.now + timeout, { kind: 'probe', data: { taskId: task.id, attempt: 0 } });
  },
};

/** `fixed`: backoffBase; `exponential`: backoffBase · 2^attempt (attempt 0-based);
 *  final delay = delay · (1 + jitter · (2·unit() − 1)) (§ 4.8). */
function backoffDelayUs(ctx: PrimitiveCtx, backoff: string, backoffBase: number, attempt: number, jitter: number): number {
  const base = backoff === 'exponential' ? backoffBase * 2 ** attempt : backoffBase;
  const delay = base * (1 + jitter * (2 * ctx.rng.unit() - 1));
  return Math.max(0, Math.round(delay));
}

// ---- § 4.10 rate-limiter ------------------------------------------------------

interface LimiterState extends PrimitiveState {
  tokens: number;
  last: number;
  waiting: string[];
  wakeScheduled: boolean;
}

export const rateLimiter: RegisteredPrimitive = {
  typeId: 'rate-limiter',
  ports: ['in', 'out'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as LimiterState;
    const rps = Number(ctx.services.param(ctx.blockId, 'rps'));
    const burst = Number(ctx.services.param(ctx.blockId, 'burst'));
    s.tokens ??= burst; // the bucket starts full
    s.last ??= ctx.now;
    s.waiting ??= [];
    s.wakeScheduled ??= false;

    // deterministic float accounting: tokens = min(burst, tokensAt + (now − last) · rps / 1e6)
    const accrue = (): void => {
      s.tokens = Math.min(burst, s.tokens + ((ctx.now - s.last) * rps) / 1e6);
      s.last = ctx.now;
    };
    // exact µs until the next whole token accrues (≥ 1 µs so a wake always progresses)
    const usToNextToken = (): number => Math.max(1, Math.round(((1 - s.tokens) * 1e6) / rps));

    if (event.kind === 'refill') {
      s.wakeScheduled = false;
      accrue();
      while (s.waiting.length > 0 && s.tokens >= 1) {
        const taskId = s.waiting.shift()!;
        const task = ctx.services.task(taskId);
        if (!task || isTerminal(task)) continue;
        s.tokens -= 1;
        ctx.services.route(ctx.blockId, 'out', task);
      }
      if (s.waiting.length > 0) {
        ctx.schedule(ctx.now + usToNextToken(), { kind: 'refill' });
        s.wakeScheduled = true;
      }
      return;
    }
    if (event.kind !== 'deliver') return;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return;
    accrue();
    if (s.tokens >= 1 && s.waiting.length === 0) {
      s.tokens -= 1;
      ctx.services.route(ctx.blockId, 'out', task);
      return;
    }
    // bucket empty (or earlier tasks have priority): the task waits for a token —
    // the limiter never drops (§ 4.10)
    transition(task, 'waiting');
    s.waiting.push(task.id);
    ctx.emit({ time: ctx.now, type: 'task-waiting', taskId: task.id, data: { waitForToken: true } });
    if (!s.wakeScheduled) {
      ctx.schedule(ctx.now + usToNextToken(), { kind: 'refill' });
      s.wakeScheduled = true;
    }
  },
};
