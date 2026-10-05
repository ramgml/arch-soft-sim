// Primitive semantics § 4 — concurrency blocks: source, sink, worker-pool,
// channel, mutex. All µs params are integers; all draws come from ctx.rng
// in handler execution order (DET-2).

import { PrimitiveCtx, RegisteredPrimitive, PrimitiveState } from '../registries.js';
import { transition, isTerminal, Task } from '../task.js';

// ---- shared helpers ---------------------------------------------------------

/** Blocks that pull from a preceding bounded buffer (queue/channel) as units free. */
export function isPuller(ctx: PrimitiveCtx, blockId: string): boolean {
  const t = ctx.services.blockType(blockId);
  return t === 'worker-pool' || t === 'event-loop';
}

export function horizonUs(ctx: PrimitiveCtx): number {
  return ctx.services.horizonUs;
}

export function drawService(rng: PrimitiveCtx['rng'], dist: string, mean: number, spread: number): number {
  let v: number;
  switch (dist) {
    case 'uniform':
      v = rng.uniform(mean - spread, mean + spread);
      break;
    case 'exponential':
      v = rng.exponential(mean);
      break;
    case 'bimodal':
      v = rng.bimodal(mean, spread);
      break;
    default:
      v = mean;
  }
  return Math.max(1, Math.round(v));
}

// ---- § 4.1 source -----------------------------------------------------------

interface SourceState extends PrimitiveState {
  generated: number;
  burstRemaining: number;
  blocked: boolean;
}

export const source: RegisteredPrimitive = {
  typeId: 'source',
  ports: ['out'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as SourceState;
    s.generated ??= 0;
    s.burstRemaining ??= 0;
    s.blocked ??= false;
    const rate = Number(ctx.services.param(ctx.blockId, 'rate'));
    const pattern = String(ctx.services.param(ctx.blockId, 'pattern'));
    const burstSize = Number(ctx.services.param(ctx.blockId, 'burstSize'));
    const taskCount = Number(ctx.services.param(ctx.blockId, 'taskCount'));

    if (event.kind === 'blocked') {
      s.blocked = true;
      return;
    }
    if (event.kind === 'admitted') {
      // § 4.1: the held source resumes; arrival times shift by the wait
      s.blocked = false;
      ctx.schedule(ctx.now + nextInterval(ctx, rate, pattern), { kind: 'generate' });
      return;
    }
    if (event.kind !== 'generate' || s.blocked || s.generated >= taskCount) return;

    const emitOne = (): void => {
      const task = ctx.services.makeTask('request');
      // § 4.1 meta stamping: key/writeShare/blockingShare/blockingUs. Draw
      // order is scenario-fixed (DET-2): writeShare draw, then blockingShare.
      const key = String(ctx.services.param(ctx.blockId, 'key'));
      if (key !== '') task.meta.key = key;
      const writeShare = Number(ctx.services.param(ctx.blockId, 'writeShare'));
      if (writeShare > 0 && ctx.rng.unit() < writeShare) task.meta.write = true;
      const blockingShare = Number(ctx.services.param(ctx.blockId, 'blockingShare'));
      if (blockingShare > 0 && ctx.rng.unit() < blockingShare) {
        task.meta.blockingUs = Number(ctx.services.param(ctx.blockId, 'blockingUs'));
      }
      ctx.emit({ time: ctx.now, type: 'task-created', taskId: task.id, data: { taskKind: task.kind } });
      transition(task, 'queued');
      ctx.services.route(ctx.blockId, 'out', task);
      s.generated++;
    };

    if (pattern === 'burst') {
      if (s.burstRemaining === 0) s.burstRemaining = burstSize;
      emitOne();
      s.burstRemaining--;
      // burstSize tasks simultaneously; idle until the next burst tick (§ 4.1)
      ctx.schedule(ctx.now + (s.burstRemaining > 0 ? 0 : nextInterval(ctx, rate, pattern)), { kind: 'generate' });
      return;
    }

    emitOne();
    if (s.generated < taskCount) ctx.schedule(ctx.now + nextInterval(ctx, rate, pattern), { kind: 'generate' });
  },
};

function nextInterval(ctx: PrimitiveCtx, rate: number, pattern: string): number {
  switch (pattern) {
    case 'poisson':
      return Math.max(1, Math.round(ctx.rng.exponential(1e6 / rate)));
    case 'ramp': {
      // rate grows linearly from rate/2 to rate over the run horizon
      const progress = Math.min(1, ctx.now / Math.max(1, horizonUs(ctx)));
      return Math.max(1, Math.round(1e6 / (rate / 2 + (rate / 2) * progress)));
    }
    default:
      return Math.max(1, Math.round(1e6 / rate)); // constant
  }
}

// ---- § 4.2 sink -------------------------------------------------------------

interface SinkState extends PrimitiveState {
  completed: number;
}

export const sink: RegisteredPrimitive = {
  typeId: 'sink',
  ports: ['in'],
  params: {},
  onEvent(state, event, ctx) {
    if (event.kind !== 'deliver') return;
    const s = state as SinkState;
    s.completed ??= 0;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return; // dead-lettered copies are not re-completed
    transition(task, 'completed');
    s.completed++;
    ctx.emit({
      time: ctx.now,
      type: 'task-completed',
      taskId: task.id,
      data: { taskKind: task.kind, latencyUs: ctx.now - task.createdAt },
    });
  },
};

// ---- § 4.3 worker-pool ------------------------------------------------------

interface PoolState extends PrimitiveState {
  ingress: string[];
  /** tasks in handoff: routed out but not yet accepted (buffer-full parks them) */
  handoff: Set<string>;
  busy: number;
}

export const workerPool: RegisteredPrimitive = {
  typeId: 'worker-pool',
  ports: ['in', 'out', 'fail'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as PoolState;
    s.ingress ??= [];
    s.handoff ??= new Set<string>();
    s.busy ??= 0;
    const workers = Number(ctx.services.param(ctx.blockId, 'workers'));
    const dist = String(ctx.services.param(ctx.blockId, 'dist'));
    const mean = Number(ctx.services.param(ctx.blockId, 'mean'));
    const spread = Number(ctx.services.param(ctx.blockId, 'spread'));

    if (event.kind === 'handed-off' || event.kind === 'admitted') {
      // the successor accepted the parked task (or parked it as its own waiting state);
      // one held unit is freed per signal
      const tid = event.data?.taskId as string | undefined;
      if (tid !== undefined) s.handoff.delete(tid);
      s.busy--;
      pullFromBuffers(ctx, ctx.blockId);
      startNext(ctx, s, workers, dist, mean, spread);
      return;
    }
    if (event.kind === 'blocked') {
      // overflow=block pushed back: this worker stays occupied by the parked task
      // until 'admitted' arrives. § 4.6 cycle edges: the pool is the consumer of
      // its OTHER predecessor buffers — while held, those cannot drain. The park
      // target itself is excluded (its drain depends on its own consumer).
      const taskId = event.data!.taskId as string;
      const parkTarget = event.data!.bufferId as string;
      for (const pb of ctx.services.predecessorBuffers(ctx.blockId)) {
        if (pb !== parkTarget) ctx.services.drainBlockedBy(pb, taskId);
      }
      return;
    }
    if (event.kind === 'worker-done') {
      const task = ctx.services.task(event.data!.taskId as string);
      if (!task || isTerminal(task)) return;
      const target = ctx.services.successorOf(ctx.blockId, 'out');
      if (target === 'queue' || target === 'channel') {
        // bounded buffer: hold the unit until accept ('handed-off') or park+admit
        s.handoff.add(task.id);
        ctx.services.route(ctx.blockId, 'out', task);
        return;
      }
      ctx.services.route(ctx.blockId, 'out', task);
      s.busy--;
      pullFromBuffers(ctx, ctx.blockId);
      startNext(ctx, s, workers, dist, mean, spread);
      return;
    }
    if (event.kind !== 'deliver') return;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return;
    if (task.state === 'created') transition(task, 'queued');
    s.ingress.push(task.id);
    startNext(ctx, s, workers, dist, mean, spread);
  },
};

function startNext(ctx: PrimitiveCtx, s: PoolState, workers: number, dist: string, mean: number, spread: number): void {
  while (s.busy < workers && s.ingress.length > 0) {
    const taskId = s.ingress.shift()!;
    const task = ctx.services.task(taskId)!;
    transition(task, 'running');
    const serviceUs = drawService(ctx.rng, dist, mean, spread);
    ctx.emit({ time: ctx.now, type: 'task-started', taskId, data: { serviceUs } });
    s.busy++;
    ctx.schedule(ctx.now + serviceUs, { kind: 'worker-done', data: { taskId } });
  }
}

/** A freed unit pulls from preceding bounded buffers (declaration order); without
 *  them, § 4.3 applies: excess accumulates in this pool's ingress. */
export function pullFromBuffers(ctx: PrimitiveCtx, blockId: string): void {
  const predecessors = ctx.services.predecessorBuffers?.(blockId) ?? [];
  for (const bufferId of predecessors) {
    ctx.services.schedule(ctx.now, bufferId, { kind: 'pull', data: { byBlock: blockId } });
  }
}

// ---- § 4.6 mutex ------------------------------------------------------------
// The mutex is a LOCK ON A RESOURCE, not a staging area: acquiring forwards the
// task immediately; ownership is held for holdTime µs and released by a
// scheduled event. This is what makes the AB-BA wait-for cycle of levels.md R6
// expressible: a task can wait on mutex B while (its producer chain) still
// occupies A, and the wait-for graph closes the cycle (§ 4.6).

interface MutexState extends PrimitiveState {
  holderTaskId: string | null;
  waiters: { taskId: string; arrival: number; viaEdge?: string }[];
  starvedNotified: Set<string>;
}

export const mutex: RegisteredPrimitive = {
  typeId: 'mutex',
  ports: ['in', 'out'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as MutexState;
    s.holderTaskId ??= null;
    s.waiters ??= [];
    s.starvedNotified ??= new Set<string>();
    const holdTime = Number(ctx.services.param(ctx.blockId, 'holdTime'));
    const fairness = String(ctx.services.param(ctx.blockId, 'fairness'));

    if (event.kind === 'release') {
      s.holderTaskId = null;
      ctx.emit({ time: ctx.now, type: 'lock-released' });
      admitNext(ctx, s, holdTime, fairness);
      return;
    }
    if (event.kind !== 'deliver') return;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return;

    if (s.holderTaskId === null) {
      acquire(ctx, s, task, holdTime, event.data?.viaEdge as string | undefined);
      return;
    }
    // wait: exclusive ownership is taken
    transition(task, 'waiting');
    s.waiters.push({ taskId: task.id, arrival: ctx.now, viaEdge: event.data?.viaEdge as string | undefined });
    ctx.emit({ time: ctx.now, type: 'task-waiting', taskId: task.id, data: { waitedUs: 0 } });
    ctx.services.waitFor(task.id, s.holderTaskId, ctx.blockId);
  },
};

function acquire(ctx: PrimitiveCtx, s: MutexState, task: Task, holdTime: number, arrivedViaEdge: string | undefined): void {
  s.holderTaskId = task.id;
  if (task.state === 'waiting') ctx.services.unwaitFor(task.id);
  transition(task, 'running');
  ctx.emit({ time: ctx.now, type: 'lock-acquired', taskId: task.id });
  // the task passes through immediately; ownership is held for holdTime µs
  // multi-out routing (§ 4.6): in/out edges are paired by declaration order —
  // the task entered by the k-th in edge and leaves by the k-th out edge
  const targets = ctx.services.outTargets(ctx.blockId, 'out');
  const k = arrivedViaEdge !== undefined ? ctx.services.inEdgeIndex(ctx.blockId, arrivedViaEdge) : 0;
  const idx = targets.length === 0 ? 0 : Math.min(k, targets.length - 1);
  ctx.services.route(ctx.blockId, 'out', task, () => idx);
  ctx.schedule(ctx.now + holdTime, { kind: 'release' });
}

function admitNext(ctx: PrimitiveCtx, s: MutexState, holdTime: number, fairness: string): void {
  if (s.waiters.length === 0) return;
  // § 7.4: purge entries superseded while waiting (timeout-retry re-sent the
  // task, or it woke stranded) — a task appears at most once, freshest entry.
  const seen = new Set<string>();
  s.waiters = s.waiters.filter((w) => {
    if (seen.has(w.taskId)) return false;
    const t = ctx.services.task(w.taskId);
    if (!t || isTerminal(t) || t.state !== 'waiting') return false;
    seen.add(w.taskId);
    return true;
  });
  if (s.waiters.length === 0) return;
  // starvation flag: waiting longer than 10 × holdTime (§ 4.6)
  for (const w of s.waiters) {
    const waited = ctx.now - w.arrival;
    if (waited > 10 * holdTime && !s.starvedNotified.has(w.taskId)) {
      s.starvedNotified.add(w.taskId);
      ctx.emit({ time: ctx.now, type: 'task-waiting', taskId: w.taskId, data: { starved: true, waitedUs: waited } });
    }
  }
  let idx = 0;
  if (fairness === 'priority') {
    // highest meta.priority first, ties by arrival order (seq of wait)
    for (let i = 1; i < s.waiters.length; i++) {
      const task = ctx.services.task(s.waiters[i]!.taskId);
      const best = ctx.services.task(s.waiters[idx]!.taskId);
      if (task && best && Number(task.meta.priority ?? 0) > Number(best.meta.priority ?? 0)) idx = i;
    }
  }
  const entry = s.waiters.splice(idx, 1)[0]!;
  const task = ctx.services.task(entry.taskId)!;
  acquire(ctx, s, task, holdTime, entry.viaEdge);
}
// ---- § 4.5 channel ----------------------------------------------------------

interface ChannelEntry {
  taskId: string;
  fromBlock: string;
}

interface ChannelState extends PrimitiveState {
  /** capacity 0: waiting senders; capacity > 0: buffered values */
  entries: ChannelEntry[];
  /** buffered-channel senders blocked because the buffer is full (never drops) */
  waitingAdmit: ChannelEntry[];
  pendingPulls: number;
}

export const channel: RegisteredPrimitive = {
  typeId: 'channel',
  ports: ['in', 'out'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as ChannelState;
    s.entries ??= [];
    s.waitingAdmit ??= [];
    s.pendingPulls ??= 0;
    const capacity = Number(ctx.services.param(ctx.blockId, 'capacity'));

    if (event.kind === 'pull') {
      if (s.entries.length > 0) dequeueForward(ctx, s);
      else s.pendingPulls++;
      return;
    }
    if (event.kind !== 'deliver') return;
    const task = ctx.services.task(event.taskId!);
    if (!task || isTerminal(task)) return;
    const entry: ChannelEntry = { taskId: task.id, fromBlock: String(event.data?.fromBlock ?? '') };

    if (capacity === 0) {
      // rendezvous: a send waits until a receiver is ready at the same instant
      if (s.pendingPulls > 0) {
        s.pendingPulls--;
        ctx.emit({ time: ctx.now, type: 'task-dequeued', taskId: task.id, data: { totalOccupancy: 0 } });
        releaseSender(ctx, entry);
        ctx.services.route(ctx.blockId, 'out', task);
        return;
      }
      parkSender(ctx, s, entry, task, capacity, { rendezvous: true });
      return;
    }

    // buffered: behaves as a queue with overflow block (never drops, § 4.5)
    if (s.entries.length < capacity) {
      admitToBuffer(ctx, s, entry, task);
      drainToPulls(ctx, s);
    } else if (s.pendingPulls > 0) {
      s.pendingPulls--;
      releaseSender(ctx, entry);
      ctx.services.route(ctx.blockId, 'out', task);
    } else {
      parkSender(ctx, s, entry, task, capacity, { bufferFull: true });
      s.waitingAdmit.push(entry);
    }
  },
};

/** Parks a sender: state waiting, slot edge for § 4.6 cycles, producer notified. */
function parkSender(ctx: PrimitiveCtx, s: ChannelState, entry: ChannelEntry, task: Task, capacity: number, data: Record<string, unknown>): void {
  void capacity;
  transition(task, 'waiting');
  s.entries.push(entry);
  ctx.emit({ time: ctx.now, type: 'task-waiting', taskId: task.id, data });
  ctx.services.waitForSlot(task.id, ctx.blockId);
  if (entry.fromBlock !== '') ctx.services.schedule(ctx.now, entry.fromBlock, { kind: 'blocked', data: { taskId: task.id, bufferId: ctx.blockId } });
}

function releaseSender(ctx: PrimitiveCtx, entry: ChannelEntry): void {
  const task = ctx.services.task(entry.taskId);
  if (task && task.state === 'waiting') {
    ctx.services.unwaitFor(task.id);
    ctx.services.unwaitForSlot(task.id);
  }
  if (entry.fromBlock !== '') ctx.services.schedule(ctx.now, entry.fromBlock, { kind: 'handed-off', data: { taskId: entry.taskId } });
}

function admitToBuffer(ctx: PrimitiveCtx, s: ChannelState, entry: ChannelEntry, task: Task): void {
  if (task.state === 'waiting') {
    ctx.services.unwaitFor(task.id);
    ctx.services.unwaitForSlot(task.id);
  }
  if (task.state === 'created' || task.state === 'waiting') transition(task, 'queued');
  s.entries.push(entry);
  ctx.emit({ time: ctx.now, type: 'task-enqueued', taskId: task.id, data: { totalOccupancy: s.entries.length } });
  if (entry.fromBlock !== '') ctx.services.schedule(ctx.now, entry.fromBlock, { kind: 'handed-off', data: { taskId: entry.taskId } });
}

function dequeueForward(ctx: PrimitiveCtx, s: ChannelState): void {
  const entry = s.entries.shift()!;
  const task = ctx.services.task(entry.taskId)!;
  ctx.emit({ time: ctx.now, type: 'task-dequeued', taskId: entry.taskId, data: { totalOccupancy: s.entries.length } });
  ctx.services.route(ctx.blockId, 'out', task);
}

function drainToPulls(ctx: PrimitiveCtx, s: ChannelState): void {
  while (s.pendingPulls > 0 && s.entries.length > 0) {
    s.pendingPulls--;
    dequeueForward(ctx, s);
  }
}
