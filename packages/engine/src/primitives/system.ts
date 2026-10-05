// Primitive semantics § 4 — system blocks: event-loop (§ 4.7), load-balancer
// (§ 4.9), cache (§ 4.11), database (§ 4.12), circuit-breaker (§ 4.13),
// service (§ 4.14). All µs params are integers; all randomness comes from
// ctx.rng in handler execution order (DET-2).
//
// Timeout-retry ack convention: a service-like block that finishes processing
// a task carrying `meta.retryBy` additionally schedules an `ack` (success) or
// `nack` (failure) run event back to that block. `meta.attempt` is owned by
// timeout-retry; service-like blocks only read it.

import { drawService } from './concurrency.js';
import { PrimitiveCtx, RegisteredPrimitive, PrimitiveState, RunEvent } from '../registries.js';
import { Task, isTerminal, transition } from '../task.js';

// ---- shared helpers ---------------------------------------------------------

/** § 4.7: the event-loop catalog declares no service-time param; the modeled
 *  per-task service time is exponential with this mean (documented
 *  simplification, slices carve it up below). The mean models cheap
 *  asynchronous work (a 200 rps heartbeat workload keeps the loop under its
 *  lagWarning); an expensive synchronous call is marked per task via
 *  `meta.blockingUs` (§ 4.1 source stamping) and occupies the loop for its
 *  full duration — the modeled "blocking task stops everything". */
const EVENT_LOOP_SERVICE_MEAN_US = 1_000;

/** § 4.9 simplification: primitives cannot observe backend completion (services
 *  do not ack plain forwards), so least-connections/ewma bookkeeping settles a
 *  fixed one mean-service-time after each pick (documented). */
const LB_MEAN_SERVICE_US = 100_000;

function incomingTask(ctx: PrimitiveCtx, event: RunEvent): Task | undefined {
  if (event.kind !== 'deliver') return undefined;
  const task = event.taskId ? ctx.services.task(event.taskId) : undefined;
  return task && !isTerminal(task) ? task : undefined;
}

function admit(ctx: PrimitiveCtx, task: Task): void {
  if (task.state === 'created') transition(task, 'queued');
}

/** Ack convention: success signal to the wrapping block (timeout-retry, circuit-breaker).
 *  `attempt` pins the number under which the call was made — a late response of a
 *  superseded attempt must not ack the current one. */
function ackTo(ctx: PrimitiveCtx, task: Task, attempt = Number(task.meta.attempt ?? 0)): void {
  if (task.meta.retryBy === undefined) return;
  ctx.services.schedule(ctx.now, String(task.meta.retryBy), {
    kind: 'ack',
    data: { taskId: task.id, attempt },
  });
}

/** Ack convention: a failed downstream op signals failure to `meta.retryBy`. */
function nackTo(ctx: PrimitiveCtx, task: Task, attempt = Number(task.meta.attempt ?? 0)): void {
  if (task.meta.retryBy === undefined) return;
  ctx.services.schedule(ctx.now, String(task.meta.retryBy), {
    kind: 'nack',
    data: { taskId: task.id, attempt },
  });
}

/** § 8.1: a rejected op is terminal `failed` — the task-failed event fires at
 *  the rejection point, then the fail port routes the (already terminal) task
 *  onward for the teardown path. */
function failOp(ctx: PrimitiveCtx, task: Task, reason: string): void {
  if (!isTerminal(task)) transition(task, 'failed');
  ctx.emit({ time: ctx.now, type: 'task-failed', taskId: task.id, data: { taskKind: task.kind, reason } });
  nackTo(ctx, task);
  ctx.services.route(ctx.blockId, 'fail', task);
}

// ---- § 4.7 event-loop -------------------------------------------------------

interface EventLoopState extends PrimitiveState {
  /** FIFO of {taskId, queuedAt} waiting for the single execution unit */
  queue: { id: string; at: number }[];
  current: { taskId: string; remainingUs: number } | null;
}

export const eventLoop: RegisteredPrimitive = {
  typeId: 'event-loop',
  ports: ['in', 'out'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as EventLoopState;
    s.queue ??= [];
    s.current ??= null;
    const sliceLimit = Number(ctx.services.param(ctx.blockId, 'sliceLimit'));
    const lagWarning = Number(ctx.services.param(ctx.blockId, 'lagWarning'));

    if (event.kind === 'heartbeat') {
      // zero-delay heartbeat at the slice boundary: § 5.2 models
      // event_loop_lag as the heartbeat's scheduling lateness. In a
      // time-ordered heap an event never fires late, so the lateness is the
      // loop's backlog at the boundary: how long the oldest queued task has
      // already waited (0 when the loop keeps up). data.lagUs feeds the
      // event_loop_lag metric (metrics data contract)
      const head = s.queue[0];
      const lagUs = head ? Math.max(0, ctx.now - head.at) : 0;
      if (lagUs > 0) {
        ctx.emit({
          time: ctx.now,
          type: 'task-waiting',
          data: lagUs > lagWarning ? { lagUs, lagWarning: true } : { lagUs },
        });
      }
      return;
    }
    if (event.kind === 'slice-end') {
      const cur = s.current;
      if (!cur || cur.taskId !== String(event.data?.taskId)) return;
      cur.remainingUs -= Number(event.data?.usedUs);
      if (cur.remainingUs > 0) {
        runSlice(ctx, cur, sliceLimit);
        return;
      }
      const task = ctx.services.task(cur.taskId);
      s.current = null;
      if (task && !isTerminal(task)) ctx.services.route(ctx.blockId, 'out', task);
      startNext(ctx, s, sliceLimit);
      return;
    }
    const task = incomingTask(ctx, event);
    if (!task) return;
    admit(ctx, task);
    // while a task is running the loop is occupied: incoming tasks wait in the
    // FIFO — the modeled "synchronous downstream call is not preemptible"
    s.queue.push({ id: task.id, at: ctx.now });
    startNext(ctx, s, sliceLimit);
  },
};

function startNext(ctx: PrimitiveCtx, s: EventLoopState, sliceLimit: number): void {
  if (s.current || s.queue.length === 0) return;
  const taskId = s.queue.shift()!.id;
  const task = ctx.services.task(taskId);
  if (!task) return;
  transition(task, 'running');
  // a task carrying meta.blockingUs (§ 4.1 source stamping) is the modeled
  // synchronous downstream call: the loop is occupied for the full duration,
  // slice after slice — the call is not preemptible (§ 4.7)
  const blockingUs = Number(task.meta.blockingUs ?? 0);
  const serviceUs = blockingUs > 0
    ? Math.max(1, Math.round(blockingUs))
    : drawService(ctx.rng, 'exponential', EVENT_LOOP_SERVICE_MEAN_US, 0);
  ctx.emit({ time: ctx.now, type: 'task-started', taskId, data: { serviceUs } });
  const current = { taskId, remainingUs: serviceUs };
  s.current = current;
  runSlice(ctx, current, sliceLimit);
}

/** Runs up to sliceLimit µs, then yields: a heartbeat marks the boundary and
 *  pending events are processed FIFO before the next slice. */
function runSlice(ctx: PrimitiveCtx, current: { taskId: string; remainingUs: number }, sliceLimit: number): void {
  const usedUs = Math.min(sliceLimit, current.remainingUs);
  const boundary = ctx.now + usedUs;
  // heartbeat is scheduled first → lower seq → opens the boundary wave (§ 4.7)
  ctx.schedule(boundary, { kind: 'heartbeat', data: { scheduledAt: boundary } });
  ctx.schedule(boundary, { kind: 'slice-end', data: { taskId: current.taskId, usedUs } });
}

// ---- § 4.9 load-balancer ----------------------------------------------------

interface LoadBalancerState extends PrimitiveState {
  nextIndex: number;
  /** per pick-index in-flight estimate (least-connections) */
  outstanding: number[];
  /** per pick-index ewma latency in µs, init LB_MEAN_SERVICE_US (ewma) */
  ewmaUs: number[];
  sentAt: Map<string, { index: number; at: number }>;
}

export const loadBalancer: RegisteredPrimitive = {
  typeId: 'load-balancer',
  ports: ['in', 'out'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as LoadBalancerState;
    s.nextIndex ??= 0;
    s.outstanding ??= [];
    s.ewmaUs ??= [];
    s.sentAt ??= new Map();
    const strategy = String(ctx.services.param(ctx.blockId, 'strategy'));

    if (event.kind === 'lb-done') {
      // fixed-settle bookkeeping (documented simplification, LB_MEAN_SERVICE_US)
      const index = Number(event.data?.index);
      const taskId = String(event.data?.taskId);
      if (strategy === 'least-connections') {
        s.outstanding[index] = Math.max(0, (s.outstanding[index] ?? 0) - 1);
      } else if (strategy === 'ewma') {
        const sent = s.sentAt.get(taskId);
        s.sentAt.delete(taskId);
        if (sent && sent.index === index) {
          // factor 0.5 (§ 4.9); under the fixed-settle simplification the
          // observed latency is constant, so the ewma stays flat and ties
          // resolve by declaration order
          s.ewmaUs[index] = 0.5 * (s.ewmaUs[index] ?? LB_MEAN_SERVICE_US) + 0.5 * (ctx.now - sent.at);
        }
      }
      return;
    }
    const task = incomingTask(ctx, event);
    if (!task) return;
    admit(ctx, task);
    // each task routed to exactly one backend; pick returns the edge index (§ 4.9)
    ctx.services.route(ctx.blockId, 'out', task, pickFor(ctx, s, strategy, task));
  },
};

function pickFor(ctx: PrimitiveCtx, s: LoadBalancerState, strategy: string, task: Task): (edgeCount: number) => number {
  switch (strategy) {
    case 'random':
      return (n) => Math.floor(ctx.rng.unit() * n);
    case 'least-connections':
      return (n) => {
        ensureSized(s, n);
        const index = argmin(s.outstanding, n);
        s.outstanding[index] = (s.outstanding[index] ?? 0) + 1;
        ctx.schedule(ctx.now + LB_MEAN_SERVICE_US, { kind: 'lb-done', data: { taskId: task.id, index } });
        return index;
      };
    case 'ewma':
      return (n) => {
        ensureSized(s, n);
        const index = argmin(s.ewmaUs, n);
        s.sentAt.set(task.id, { index, at: ctx.now });
        ctx.schedule(ctx.now + LB_MEAN_SERVICE_US, { kind: 'lb-done', data: { taskId: task.id, index } });
        return index;
      };
    default: // round-robin: cycle over backends in edge declaration order
      return (n) => {
        const index = s.nextIndex % n;
        s.nextIndex = (s.nextIndex + 1) % n;
        return index;
      };
  }
}

function ensureSized(s: LoadBalancerState, n: number): void {
  while (s.outstanding.length < n) s.outstanding.push(0);
  while (s.ewmaUs.length < n) s.ewmaUs.push(LB_MEAN_SERVICE_US);
}

/** Lowest value wins, ties by declaration order (§ 4.9). */
function argmin(values: number[], n: number): number {
  let best = 0;
  for (let i = 1; i < n; i++) {
    if ((values[i] ?? 0) < (values[best] ?? 0)) best = i;
  }
  return best;
}

// ---- § 4.11 cache -----------------------------------------------------------

interface CacheState extends PrimitiveState {
  /** key → expiresAt (µs); Map insertion order doubles as the eviction order */
  entries: Map<string, number>;
}

export const cache: RegisteredPrimitive = {
  typeId: 'cache',
  ports: ['in', 'out', 'miss'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as CacheState;
    s.entries ??= new Map();
    const capacity = Number(ctx.services.param(ctx.blockId, 'capacity'));
    const ttl = Number(ctx.services.param(ctx.blockId, 'ttl'));
    const hitLatency = Number(ctx.services.param(ctx.blockId, 'hitLatency'));
    const missLatency = Number(ctx.services.param(ctx.blockId, 'missLatency'));
    const invalidation = String(ctx.services.param(ctx.blockId, 'invalidation'));

    if (event.kind === 'hit-respond' || event.kind === 'miss-respond') {
      const task = event.taskId ? ctx.services.task(event.taskId) : undefined;
      if (!task || isTerminal(task)) return;
      if (event.kind === 'miss-respond') {
        // insert on return; capacity eviction drops the oldest entry (Map order)
        const key = String(task.meta.key ?? task.id);
        if (s.entries.size >= capacity) {
          const oldest = s.entries.keys().next().value;
          if (oldest !== undefined) s.entries.delete(oldest);
        }
        s.entries.set(key, ctx.now + ttl);
      }
      ctx.services.route(ctx.blockId, 'out', task);
      return;
    }
    const task = incomingTask(ctx, event);
    if (!task) return;

    if (task.meta.missReturn === true || task.meta.writeApplied === true) {
      // returning from the origin over the miss path — or the response of a
      // write the origin already applied (`meta.writeApplied`, § 4.12, e.g.
      // one that reached the origin over a bypass edge): the entry is
      // inserted/refreshed and the task served after missLatency (§ 4.11)
      ctx.schedule(ctx.now + missLatency, { kind: 'miss-respond', taskId: task.id });
      return;
    }
    // explicit invalidation: a task carrying meta.invalidate evicts at arrival (§ 4.11)
    if (invalidation === 'explicit' && task.meta.invalidate !== undefined) {
      s.entries.delete(String(task.meta.invalidate));
      ctx.services.route(ctx.blockId, 'out', task);
      return;
    }

    const key = String(task.meta.key ?? task.id);
    // § 4.11 write-through: a write that is not yet applied at the origin is
    // never served from the cache and is not a lookup (no cache-hit/cache-miss
    // accounting) — it goes through to the origin over the miss path and the
    // entry is inserted/refreshed on return. The origin commit moves the
    // record's last write time, so staleness of later hits is measured
    // against the new write.
    if (task.meta.write === true || task.kind === 'write') {
      task.meta.key = key;
      task.meta.missReturn = true;
      ctx.services.route(ctx.blockId, 'miss', task);
      return;
    }
    const expiresAt = s.entries.get(key);
    if (expiresAt !== undefined && expiresAt > ctx.now) {
      // hit: staleness = serve time − last write of the record at the origin (§ 4.11)
      const stalenessUs = Math.max(0, ctx.now - ctx.services.records.lastWriteTime(key));
      ctx.emit({ time: ctx.now, type: 'cache-hit', taskId: task.id, data: { stalenessUs } });
      ctx.schedule(ctx.now + hitLatency, { kind: 'hit-respond', taskId: task.id });
      return;
    }
    // miss; TTL expiry is lazy — expired entries are dropped on access (§ 4.11)
    if (expiresAt !== undefined) s.entries.delete(key);
    ctx.emit({ time: ctx.now, type: 'cache-miss', taskId: task.id });
    task.meta.cacheMissAt = ctx.now;
    task.meta.key = key;
    task.meta.missReturn = true;
    ctx.services.route(ctx.blockId, 'miss', task);
  },
};

// ---- § 4.12 database --------------------------------------------------------

interface DatabaseState extends PrimitiveState {
  /** `${shard}:${replica}` of replicas that stopped applying (replica-down) */
  replicaDown: Set<string>;
  partitionActive: boolean;
  /** service-down/up fault landed on the database block itself */
  down: boolean;
  /** taskId → outstanding replica applies (sync acks after all live applied) */
  pendingApplies: Map<string, number>;
  zipfCdf: number[] | null;
  zipfShards: number;
}

export const database: RegisteredPrimitive = {
  typeId: 'database',
  ports: ['in', 'out', 'fail'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as DatabaseState;
    s.replicaDown ??= new Set();
    s.partitionActive ??= false;
    s.down ??= false;
    s.pendingApplies ??= new Map();
    s.zipfCdf ??= null;
    s.zipfShards ??= 0;
    const shards = Number(ctx.services.param(ctx.blockId, 'shards'));
    const replicas = Number(ctx.services.param(ctx.blockId, 'replicas'));
    const replication = String(ctx.services.param(ctx.blockId, 'replication'));
    const serviceTime = Number(ctx.services.param(ctx.blockId, 'serviceTime'));
    const keyDistribution = String(ctx.services.param(ctx.blockId, 'keyDistribution'));

    if (event.kind === 'fault') {
      applyFault(ctx, s, event);
      return;
    }
    if (event.kind === 'read-done') {
      finishOp(ctx, String(event.data?.taskId));
      return;
    }
    if (event.kind === 'write-commit') {
      commitWrite(ctx, s, event, replicas, replication, serviceTime);
      return;
    }
    if (event.kind === 'replica-apply') {
      const replica = Number(event.data?.replica);
      const shard = Number(event.data?.shard ?? 0);
      const taskId = String(event.data?.taskId);
      const isDown = s.replicaDown.has(`${shard}:${replica}`);
      // the isolated minority never applies while split (§ 6.2 — its reads go
      // stale); writes reach it again after healing, silently
      const isIsolated = s.partitionActive && replica >= Math.floor(replicas / 2) + 1;
      if ((isDown || isIsolated) && replication === 'async') {
        // § 6.2: the loss model is `async`-only — an async write acked by the
        // leader but not applied by a replica that went down before applying is
        // lost at failover: each loss emits `invariant-violation` and
        // increments the counter (a modeled effect, not a bug). An
        // isolated-but-alive replica heals after partition-end and catches up,
        // so it loses nothing.
        if (isDown) {
          ctx.emit({ time: ctx.now, type: 'invariant-violation', data: { kind: 'lost-write', shard, replica } });
        }
        return;
      }
      // sync (§ 4.12): the ack waits for the live replicas only — a replica
      // that dropped out of the ack set loses nothing (the write survives on
      // the replicas that applied it), so it just settles the pending ack.
      settleApply(ctx, s, taskId);
      return;
    }
    const task = incomingTask(ctx, event);
    if (!task) return;
    admit(ctx, task);

    if (s.down) {
      failOp(ctx, task, 'service-down');
      return;
    }
    const key = String(task.meta.key ?? task.id);
    const shard = pickShard(ctx, s, key, shards, keyDistribution);
    // leader = replica 0 of the shard; a down leader makes the shard unavailable
    if (s.replicaDown.has(`${shard}:0`)) {
      failOp(ctx, task, 'leader-down');
      return;
    }
    // § 8.1 convention: a write is stamped meta.write (§ 4.1 source stamping)
    // or marked kind: write by an aggregate — both mean read-modify-write
    const isWrite = task.meta.write === true || task.kind === 'write';
    // § 6.2: a partition isolates the minority replicas [⌊n/2⌋+1, n). Under
    // sync replication a WRITE needs every live replica to acknowledge — with
    // the minority isolated the quorum is unreachable and the write rejects;
    // reads are served by the majority. Async keeps serving — the minority
    // never applies while split (its reads go stale).
    if (s.partitionActive && replication === 'sync' && isWrite) {
      failOp(ctx, task, 'partition-quorum');
      return;
    }

    if (!isWrite) {
      // read: the block applies serviceTime deterministically (§ 4.12)
      ctx.schedule(ctx.now + serviceTime, { kind: 'read-done', data: { taskId: task.id } });
      return;
    }
    // write: base version as read at arrival (an aggregate carries it in meta);
    // a concurrent commit moving the version counts as a lost update (§ 4.12)
    const baseVersion = task.meta.baseVersion !== undefined
      ? Number(task.meta.baseVersion)
      : ctx.services.records.version(key);
    ctx.schedule(ctx.now + serviceTime, {
      kind: 'write-commit',
      data: { taskId: task.id, key, baseVersion, shard },
    });
  },
};

function applyFault(ctx: PrimitiveCtx, s: DatabaseState, event: RunEvent): void {
  const action = String(event.data?.action);
  const params = (event.data?.params ?? {}) as Record<string, unknown>;
  const shard = Number(params.shard ?? 0);
  const replica = Number(params.replica ?? 0);
  switch (action) {
    case 'partition-start':
      s.partitionActive = true;
      ctx.emit({ time: ctx.now, type: 'partition-start' });
      return;
    case 'partition-end':
      s.partitionActive = false;
      ctx.emit({ time: ctx.now, type: 'partition-end' });
      return;
    case 'replica-down':
      s.replicaDown.add(`${shard}:${replica}`);
      ctx.emit({ time: ctx.now, type: 'replica-down', data: { shard, replica } });
      return;
    case 'replica-up':
      s.replicaDown.delete(`${shard}:${replica}`);
      return;
    case 'service-down':
      s.down = true;
      return;
    case 'service-up':
      s.down = false;
      return;
    default:
      return;
  }
}

function commitWrite(
  ctx: PrimitiveCtx,
  s: DatabaseState,
  event: RunEvent,
  replicas: number,
  replication: string,
  serviceTime: number,
): void {
  const taskId = String(event.data?.taskId);
  const task = ctx.services.task(taskId);
  if (!task || isTerminal(task)) return;
  const key = String(event.data?.key);
  const baseVersion = Number(event.data?.baseVersion);
  const { conflict } = ctx.services.records.commit(key, baseVersion, ctx.now);
  // § 4.12 response contract: an applied write is stamped for downstream
  // write-through caches (§ 4.11)
  task.meta.writeApplied = true;
  if (conflict) {
    // lost update counted; last-writer-wins — the commit is already applied (§ 4.12)
    ctx.emit({ time: ctx.now, type: 'invariant-violation', taskId, data: { key, kind: 'lost-update' } });
  }
  // leader (replica 0) applied at commit; live followers apply after serviceTime
  const followers = liveFollowers(s, replicas, Number(event.data?.shard));
  // § 6.2: the loss model is `async`-only — an async write acked by the leader
  // while a replica is already down is never applied there, so each lost
  // replica-copy is an invariant violation (isolated-but-alive replicas heal
  // after partition-end, so no event). `sync` replication removes the losses
  // (§ 4.12): the write is acknowledged only after the live replicas applied
  // it, so a down replica loses nothing.
  if (replication === 'async') {
    const shardOfWrite = Number(event.data?.shard);
    for (let r = 1; r < replicas; r++) {
      if (s.replicaDown.has(`${shardOfWrite}:${r}`)) {
        ctx.emit({ time: ctx.now, type: 'invariant-violation', taskId, data: { kind: 'lost-write', shard: shardOfWrite, replica: r } });
      }
    }
  }
  if (replication === 'sync' && followers.length > 0) {
    // sync: ack only after ALL live replicas of the shard applied (§ 4.12)
    s.pendingApplies.set(taskId, followers.length);
  }
  for (const r of followers) {
    ctx.schedule(ctx.now + serviceTime, { kind: 'replica-apply', data: { taskId, replica: r, shard: Number(event.data?.shard ?? 0) } });
  }
  if (!(replication === 'sync' && followers.length > 0)) {
    // async: ack after the leader applied (replication lag is the scheduled applies)
    finishOp(ctx, taskId);
  }
}

/** Live follower indexes: not down, and inside the § 6.2 majority [0, ⌊n/2⌋+1)
 *  while partitioned — minority replicas never apply during a split. */
function liveFollowers(s: DatabaseState, replicas: number, shard: number): number[] {
  const majoritySize = Math.floor(replicas / 2) + 1;
  const followers: number[] = [];
  for (let r = 1; r < replicas; r++) {
    if (s.replicaDown.has(`${shard}:${r}`)) continue;
    if (s.partitionActive && r >= majoritySize) continue;
    followers.push(r);
  }
  return followers;
}

/** Sync ack bookkeeping: each replica leaving the ack set (applied, or dropped
 *  out — down/isolated) decrements the pending count; the last one routes the
 *  task onward. Async applies are silent (no entry). */
function settleApply(ctx: PrimitiveCtx, s: DatabaseState, taskId: string): void {
  if (!s.pendingApplies.has(taskId)) return; // async: followers apply silently after the ack
  const left = (s.pendingApplies.get(taskId) ?? 0) - 1;
  if (left > 0) {
    s.pendingApplies.set(taskId, left);
    return;
  }
  s.pendingApplies.delete(taskId);
  finishOp(ctx, taskId);
}

function finishOp(ctx: PrimitiveCtx, taskId: string): void {
  const task = ctx.services.task(taskId);
  if (!task || isTerminal(task)) return;
  ackTo(ctx, task);
  ctx.services.route(ctx.blockId, 'out', task);
}

/** uniform: hash of the record key modulo shards; zipf: Zipf(1.0) draw from
 *  the run PRNG over shard indexes (§ 4.12). */
function pickShard(ctx: PrimitiveCtx, s: DatabaseState, key: string, shards: number, keyDistribution: string): number {
  if (keyDistribution === 'zipf') {
    if (s.zipfShards !== shards || !s.zipfCdf) {
      const cdf: number[] = [];
      let total = 0;
      for (let i = 0; i < shards; i++) {
        total += 1 / (i + 1);
        cdf.push(total);
      }
      s.zipfCdf = cdf;
      s.zipfShards = shards;
    }
    const cdf = s.zipfCdf;
    const u = ctx.rng.unit() * cdf[cdf.length - 1]!;
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid]! > u) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
  return hashKey(key) % shards;
}

/** FNV-1a 32-bit — deterministic key hash (DET-3: no hash-order iteration). */
function hashKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ---- § 4.13 circuit-breaker -------------------------------------------------

type BreakerPhase = 'closed' | 'open' | 'half-open';

interface BreakerState extends PrimitiveState {
  phase: BreakerPhase;
  /** outcomes observed while closed, pruned to the trailing window (§ 4.13) */
  outcomes: { time: number; ok: boolean }[];
  probesSent: number;
  probesOk: number;
}

export const circuitBreaker: RegisteredPrimitive = {
  typeId: 'circuit-breaker',
  ports: ['in', 'out', 'fail'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as BreakerState;
    s.phase ??= 'closed';
    s.outcomes ??= [];
    s.probesSent ??= 0;
    s.probesOk ??= 0;
    const threshold = Number(ctx.services.param(ctx.blockId, 'errorRateThreshold'));
    const window = Number(ctx.services.param(ctx.blockId, 'window'));
    const cooldown = Number(ctx.services.param(ctx.blockId, 'cooldown'));
    const halfOpenProbes = Number(ctx.services.param(ctx.blockId, 'halfOpenProbes'));

    if (event.kind === 'ack' || event.kind === 'nack') {
      const ok = event.kind === 'ack';
      if (s.phase === 'closed') {
        // closed-state error rate = nack / (ack + nack) over the trailing window
        recordOutcome(s, ctx.now, ok, window);
        if (errorRate(s) >= threshold) openBreaker(ctx, s, cooldown);
        return;
      }
      if (s.phase === 'half-open') {
        // probe outcomes: any failure → open again; all probes succeed → closed
        if (!ok) {
          openBreaker(ctx, s, cooldown);
          return;
        }
        s.probesOk++;
        if (s.probesOk >= halfOpenProbes) {
          s.phase = 'closed';
          ctx.emit({ time: ctx.now, type: 'breaker-close' });
        }
      }
      // open: outcomes of pre-open in-flight calls do not change the state
      return;
    }
    if (event.kind === 'cooldown-elapsed') {
      if (s.phase !== 'open') return;
      s.phase = 'half-open';
      s.probesSent = 0;
      s.probesOk = 0;
      ctx.emit({ time: ctx.now, type: 'breaker-half-open' });
      return;
    }
    const task = incomingTask(ctx, event);
    if (!task) return;
    if (s.phase === 'open') {
      failFast(ctx, task);
      return;
    }
    if (s.phase === 'half-open') {
      // exactly halfOpenProbes probes get through; other arrivals fail fast
      if (s.probesSent >= halfOpenProbes) {
        failFast(ctx, task);
        return;
      }
      s.probesSent++;
    }
    // success/failure is decided downstream via the ack convention
    task.meta.retryBy = ctx.blockId;
    ctx.services.route(ctx.blockId, 'out', task);
  },
};

function recordOutcome(s: BreakerState, time: number, ok: boolean, window: number): void {
  s.outcomes.push({ time, ok });
  const from = time - window;
  s.outcomes = s.outcomes.filter((o) => o.time > from);
}

function errorRate(s: BreakerState): number {
  if (s.outcomes.length === 0) return 0;
  return s.outcomes.filter((o) => !o.ok).length / s.outcomes.length;
}

function openBreaker(ctx: PrimitiveCtx, s: BreakerState, cooldown: number): void {
  s.phase = 'open';
  ctx.emit({ time: ctx.now, type: 'breaker-open' });
  ctx.schedule(ctx.now + cooldown, { kind: 'cooldown-elapsed' });
}

function failFast(ctx: PrimitiveCtx, task: Task): void {
  // all tasks fail fast — they never reach the dependency (§ 4.13)
  ctx.services.route(ctx.blockId, 'fail', task);
}

// ---- § 4.14 service ---------------------------------------------------------

interface ServiceState extends PrimitiveState {
  down: boolean;
  /** taskId → attempt currently in flight; late responses of superseded
   *  attempts are dropped (a stale success must not complete the task) */
  inflight: Map<string, number>;
}

export const service: RegisteredPrimitive = {
  typeId: 'service',
  ports: ['in', 'out', 'fail'],
  params: {},
  onEvent(state, event, ctx) {
    const s = state as ServiceState;
    s.down ??= false;
    s.inflight ??= new Map();
    const latency = Number(ctx.services.param(ctx.blockId, 'latency'));
    const errorRate = Number(ctx.services.param(ctx.blockId, 'errorRate'));
    const dist = String(ctx.services.param(ctx.blockId, 'dist'));

    if (event.kind === 'fault') {
      // § 6.2: service-down fails every call until service-up
      const action = String(event.data?.action);
      if (action === 'service-down') s.down = true;
      if (action === 'service-up') s.down = false;
      return;
    }
    if (event.kind === 'respond') {
      const task = event.taskId ? ctx.services.task(event.taskId) : undefined;
      if (!task || isTerminal(task)) return;
      // attempt as of call start (§ 4.8): a late response of a superseded
      // attempt carries the old number and is dropped entirely — no ack, no
      // route, no second op-failure count
      const attempt = Number(event.data?.attempt ?? task.meta.attempt ?? 0);
      if (s.inflight.get(task.id) !== attempt) return;
      s.inflight.delete(task.id);
      if (event.data?.failed === true) {
        // op-level failure ({op: true} feeds error_rate); the fail port carries the task
        ctx.emit({ time: ctx.now, type: 'task-failed', taskId: task.id, data: { op: true } });
        nackTo(ctx, task, attempt);
        ctx.services.route(ctx.blockId, 'fail', task);
        return;
      }
      ackTo(ctx, task, attempt);
      ctx.services.route(ctx.blockId, 'out', task);
      return;
    }
    const task = incomingTask(ctx, event);
    if (!task) return;
    admit(ctx, task);
    transition(task, 'running');
    // draw order: latency, then failure (DET-2 — draws follow handler execution order)
    const serviceUs = drawService(ctx.rng, dist, latency, 0);
    // the failure draw happens even under service-down so the draw order stays
    // scenario-fixed (§ 4.14: a down service fails every call until service-up)
    const failed = s.down || ctx.rng.unit() < errorRate;
    const attempt = Number(task.meta.attempt ?? 0);
    s.inflight.set(task.id, attempt);
    ctx.emit({ time: ctx.now, type: 'task-started', taskId: task.id, data: { op: true } });
    ctx.schedule(ctx.now + serviceUs, { kind: 'respond', taskId: task.id, data: { failed, attempt } });
  },
};
