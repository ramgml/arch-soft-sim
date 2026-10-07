// Level progress + offline queue — architecture § 7 (progress saving) and
// community-backend § /progress + § /items/{id}/rate. The localStorage record
// is the local truth: a won level is recorded immediately (completion badges
// survive reloads and service outages) and queued for the community service in
// a local outbox. The outbox flushes on every sync (app start, Community tab
// open) through the same upsert endpoints — a reachable service receives the
// queued `PUT /progress/{levelId}` / `POST /items/{id}/rate`, an unreachable
// one leaves them queued and nothing is lost (community-backend § 1: the SPA
// stays self-sufficient and every community feature degrades gracefully).
// Records fetched from the service merge in as a union — the same anonymous
// identity may hold progress solved on another device.

import type { RatingAggregate } from '@praxis/schema';
import { CommunityError, clearDevice, ensureDevice, listProgress, putProgress, rateItem as postRating, readDevice } from './community';

export const PROGRESS_KEY = 'praxis.progress.v1';
export const OUTBOX_KEY = 'praxis.outbox.v1';

export interface SolvedRecord {
  solved: boolean;
  solvedAt?: string;
  updatedAt: string;
}

/** Local solved map: levelId → record (local writes ∪ service records). */
export type SolvedMap = Record<string, SolvedRecord>;

/** One queued community write — at most one op per target (upsert semantics). */
export type OutboxOp =
  | { kind: 'progress'; levelId: string; solved: boolean; solvedAt?: string }
  | { kind: 'rate'; itemId: string; value: number };

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** RFC 3339 UTC, second precision — the timestamp format of the service (§ HTTP API). */
function nowIso(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// ---- local solved map --------------------------------------------------------

let snapshot: SolvedMap | null = null;
const listeners = new Set<() => void>();

function loadSolved(): SolvedMap {
  const s = storage();
  if (!s) return {};
  try {
    const doc = JSON.parse(s.getItem(PROGRESS_KEY) ?? '{}') as Record<string, unknown>;
    const next: SolvedMap = {};
    for (const [levelId, raw] of Object.entries(doc)) {
      const r = raw as Partial<SolvedRecord>;
      if (typeof r?.solved !== 'boolean') continue;
      next[levelId] = {
        solved: r.solved,
        ...(typeof r.solvedAt === 'string' ? { solvedAt: r.solvedAt } : {}),
        updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : nowIso(new Date(0)),
      };
    }
    return next;
  } catch {
    return {};
  }
}

function commit(next: SolvedMap): void {
  snapshot = next;
  try {
    storage()?.setItem(PROGRESS_KEY, JSON.stringify(next));
  } catch {
    // storage full/unavailable — the in-memory map keeps the session consistent
  }
  for (const l of listeners) l();
}

/** Current solved map — stable reference between changes (useSyncExternalStore). */
export function readSolved(): SolvedMap {
  if (snapshot === null) snapshot = loadSolved();
  return snapshot;
}

export function subscribeSolved(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Solved-union merge — the § /progress service semantics applied to every
 * merge: a record only ever widens the map, the earliest `solvedAt` wins and
 * `solved: false` never downgrades a win. Returns null when `prev` already
 * holds the winning record (nothing to change).
 */
function mergedRecord(prev: SolvedRecord | undefined, incoming: SolvedRecord): SolvedRecord | null {
  if (!incoming.solved) return null;
  const solvedAt = [prev?.solvedAt, incoming.solvedAt].filter((t): t is string => typeof t === 'string').sort()[0];
  if (prev?.solved === true && prev.solvedAt === solvedAt) return null;
  return { solved: true, ...(solvedAt !== undefined ? { solvedAt } : {}), updatedAt: incoming.updatedAt };
}

function mergeSolved(base: SolvedMap, incoming: SolvedMap): { next: SolvedMap; changed: boolean } {
  const next = { ...base };
  let changed = false;
  for (const [levelId, record] of Object.entries(incoming)) {
    const merged = mergedRecord(next[levelId], record);
    if (merged === null) continue;
    changed = true;
    next[levelId] = merged;
  }
  return { next, changed };
}

/**
 * Cross-tab healing (mc-56): another tab's commit overwrites the shared
 * record with its own map — the storage event re-reads it and merges by the
 * solved-union semantics above, so a win in this tab is never erased by the
 * other tab's write, and a win in the other tab appears here without a
 * reload. The merged union is written back for the next reload; the merge is
 * monotone and idempotent, so the one echo event the write-back triggers in
 * the other tabs converges (no change → no second write).
 */
function onStorageEvent(e: StorageEvent): void {
  if (e.key !== PROGRESS_KEY) return;
  const { next, changed } = mergeSolved(readSolved(), loadSolved());
  if (changed) commit(next);
}

if (typeof window !== 'undefined') window.addEventListener('storage', onStorageEvent);

// ---- outbox -----------------------------------------------------------------

/**
 * Web Locks serialize the outbox read-modify-write across tabs (mc-56): two
 * tabs enqueueing concurrently would each read the same queue and write their
 * own copy back, losing the other tab's op. The critical sections here are
 * synchronous, so the lock is held for microseconds. Where the API is
 * unavailable (older browsers, non-secure contexts) the write falls back to
 * best-effort — the queue still self-heals because every flush re-reads
 * storage and the same-target upsert semantics bound the damage.
 */
const OUTBOX_LOCK = 'praxis.outbox.v1';

function withOutboxLock(fn: () => void): Promise<void> {
  const locks = globalThis.navigator?.locks;
  if (!locks) {
    fn();
    return Promise.resolve();
  }
  return locks.request(OUTBOX_LOCK, () => fn());
}

function loadOps(): OutboxOp[] {
  const s = storage();
  if (!s) return [];
  try {
    const doc = JSON.parse(s.getItem(OUTBOX_KEY) ?? '[]') as unknown[];
    return Array.isArray(doc) ? (doc.filter((o) => typeof (o as OutboxOp)?.kind === 'string') as OutboxOp[]) : [];
  } catch {
    return [];
  }
}

function writeOps(ops: OutboxOp[]): void {
  try {
    storage()?.setItem(OUTBOX_KEY, JSON.stringify(ops));
  } catch {
    // storage failures lose nothing at runtime — the next enqueue retries
  }
}

function targetOf(op: OutboxOp): string {
  return op.kind === 'progress' ? `progress:${op.levelId}` : `rate:${op.itemId}`;
}

/** Queues one write per target: a re-win / re-rate upserts the queued entry.
 *  Resolves after the read-modify-write landed — a flush started afterwards
 *  sees the op (withOutboxLock serializes the write across tabs). */
export function enqueue(op: OutboxOp): Promise<void> {
  return withOutboxLock(() => {
    const ops = loadOps().filter((o) => targetOf(o) !== targetOf(op));
    ops.push(op);
    writeOps(ops);
  });
}

/** Errors that a later retry can still resolve — the op stays queued. */
function retryable(e: unknown): boolean {
  return e instanceof CommunityError && (e.code === 'unavailable' || e.code === 'rate-limited' || e.code === 'internal');
}

// ---- public API --------------------------------------------------------------

/**
 * Records a level win: the local map first (badges persist regardless of the
 * service), then the queued service sync. Duplicate wins upsert both.
 */
export function markLevelSolved(levelId: string, at: Date = new Date()): void {
  const solvedAt = nowIso(at);
  commit({ ...readSolved(), [levelId]: { solved: true, solvedAt, updatedAt: solvedAt } });
  // The flush chains on the enqueue: with cross-tab locking the write is
  // async, and the flush must read a queue that already holds the op.
  void enqueue({ kind: 'progress', levelId, solved: true, solvedAt }).then(() => flushOutbox());
}

/**
 * Rates an item (value 1..5): upserts through the service, or queues the
 * rating when the service is unreachable/over quota — the outbox replays the
 * upsert on the next sync, so no rating is lost.
 */
export async function submitRating(itemId: string, value: number): Promise<{ aggregate: RatingAggregate | null; queued: boolean }> {
  try {
    const r = await postRating(itemId, value);
    // a direct success supersedes any queued rate for the same item — replaying
    // it later would overwrite the fresher value with the older one
    await withOutboxLock(() => {
      writeOps(loadOps().filter((o) => !(o.kind === 'rate' && o.itemId === itemId)));
    });
    return { aggregate: r, queued: false };
  } catch (e) {
    if (retryable(e)) {
      await enqueue({ kind: 'rate', itemId, value });
      return { aggregate: null, queued: true };
    }
    throw e;
  }
}

/**
 * Flushes the outbox in order. Single-flight: concurrent callers (boot,
 * Community tab open, a win) join one run instead of racing copies of the
 * queue; the head is removed by identity from a freshly-read queue so an op
 * enqueued mid-flush is never lost. Unauthorized means the device identity is
 * gone server-side: credentials are re-issued and the same op retried —
 * nothing is dropped as poison while a re-issue can still succeed. A
 * retryable error keeps the op for the next sync; any other definitive error
 * drops the single op so it cannot block the queue.
 */
let flushing: Promise<void> = Promise.resolve();

export function flushOutbox(): Promise<void> {
  const run = flushing.catch(() => undefined).then(flushOnce);
  flushing = run;
  return run;
}

async function flushOnce(): Promise<void> {
  for (;;) {
    const ops = loadOps();
    const op = ops[0];
    if (!op) return;
    try {
      if (op.kind === 'progress') {
        await putProgress(op.levelId, {
          solved: op.solved,
          ...(op.solvedAt !== undefined ? { solvedAt: op.solvedAt } : {}),
        });
      } else {
        await postRating(op.itemId, op.value);
      }
    } catch (e) {
      if (e instanceof CommunityError && e.code === 'unauthorized') {
        clearDevice();
        await ensureDevice();
        continue; // same op, fresh token
      }
      if (retryable(e)) return;
      // definitive rejection (validation, not-found) — a poison op must not
      // block the queue; drop it and move on
    }
    // Remove exactly the op we sent (ops are plain JSON objects freshly parsed
    // on every read — identity comparison across generations never matches).
    // A same-target op enqueued while the PUT was in flight serializes
    // differently and survives: the newer value must win. The removal itself
    // is a read-modify-write — locked like enqueue, so a concurrent tab's
    // enqueue landing between the read and the write above is never dropped.
    const sent = JSON.stringify(op);
    await withOutboxLock(() => {
      writeOps(loadOps().filter((o) => JSON.stringify(o) !== sent));
    });
  }
}

/**
 * Best-effort sync with the community service: flush the outbox, then merge
 * the device's server-side records into the local map (union of solved
 * levels). No device identity and an empty outbox means nothing to sync —
 * identity itself is issued lazily (§ Identification).
 */
export async function syncProgress(): Promise<void> {
  await flushOutbox();
  if (readDevice() === null) return;
  let items: Awaited<ReturnType<typeof listProgress>>['items'];
  try {
    items = (await listProgress()).items;
  } catch {
    return; // unreachable/over-quota service — local state stays as it is
  }
  const next = { ...readSolved() };
  let changed = false;
  for (const record of items) {
    const merged = mergedRecord(next[record.levelId], { solved: record.solved, solvedAt: record.solvedAt, updatedAt: record.updatedAt });
    if (merged === null) continue;
    changed = true;
    next[record.levelId] = merged;
  }
  if (changed) commit(next);
}

// ---- sync scheduling ---------------------------------------------------------

let schedulerStarted = false;

/**
 * Flush/sync triggers beyond the explicit ones (boot, Community tab open, a
 * win): a regained network connection flushes immediately, and a slow interval
 * sweeps anything that aged while offline. Idempotent — StrictMode or multiple
 * imports must not stack schedules.
 */
export function startSyncScheduler(): void {
  if (schedulerStarted || typeof window === 'undefined') return;
  schedulerStarted = true;
  window.addEventListener('online', () => void syncProgress());
  setInterval(() => void syncProgress(), 60_000);
}

/** Number of operations still queued for the service (CommunityPanel surfaces
 *  a stuck outbox in the ready phase instead of failing silently). */
export function outboxSize(): number {
  return loadOps().length;
}
