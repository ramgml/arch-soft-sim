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
//
// Multi-tab (fix(ui) мульти-таб): localStorage is shared between browser tabs
// and raw writes are last-writer-wins. Every write therefore MERGES (solved
// maps join per record — the earliest solvedAt wins; the outbox joins per
// target) and `storage` events re-read + merge the foreign write instead of
// letting it clobber: a win made in one tab survives writes made in another.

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

function parseSolved(raw: string | null): SolvedMap {
  if (!raw) return {};
  try {
    const doc = JSON.parse(raw) as Record<string, unknown>;
    const next: SolvedMap = {};
    for (const [levelId, r] of Object.entries(doc)) {
      const rec = r as Partial<SolvedRecord>;
      if (typeof rec?.solved !== 'boolean') continue;
      next[levelId] = {
        solved: rec.solved,
        ...(typeof rec.solvedAt === 'string' ? { solvedAt: rec.solvedAt } : {}),
        updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : nowIso(new Date(0)),
      };
    }
    return next;
  } catch {
    return {};
  }
}

function loadSolved(): SolvedMap {
  return parseSolved(storage()?.getItem(PROGRESS_KEY) ?? null);
}

/** Per-record join of two views of the same level (cross-tab writes and the
 *  service merge share it): `solved` is sticky, the EARLIEST solvedAt wins
 *  (the first win is the win — syncProgress's existing semantics), updatedAt
 *  tracks the latest touch. Commutative/associative/idempotent, so repeated
 *  merges across tabs converge instead of ping-ponging writes. */
function mergeRecord(a: SolvedRecord, b: SolvedRecord): SolvedRecord {
  const solvedAt = [a.solvedAt, b.solvedAt].filter((t): t is string => typeof t === 'string').sort()[0];
  return {
    solved: a.solved || b.solved,
    ...(solvedAt !== undefined ? { solvedAt } : {}),
    updatedAt: a.updatedAt > b.updatedAt ? a.updatedAt : b.updatedAt,
  };
}

/** Union of two solved maps via the record join above. */
function mergeSolved(base: SolvedMap, extra: SolvedMap): SolvedMap {
  const next: SolvedMap = { ...base };
  for (const [levelId, record] of Object.entries(extra)) {
    const prev = next[levelId];
    next[levelId] = prev ? mergeRecord(prev, record) : record;
  }
  return next;
}

/** Publishes the solved map. Everything is a JOIN, never an overwrite: the
 *  fresh storage contents and this tab's cached snapshot are merged with the
 *  incoming records, so a concurrent write from another tab (or one this tab
 *  never saw — the snapshot is cached) is preserved instead of clobbered.
 *  Subscribers fire only when the merged view actually changed; the write is
 *  skipped when storage already holds the same document (no event storms). */
function commit(next: SolvedMap): void {
  const merged = mergeSolved(mergeSolved(loadSolved(), snapshot ?? {}), next);
  const raw = JSON.stringify(merged);
  const changed = snapshot === null || JSON.stringify(snapshot) !== raw;
  snapshot = merged;
  try {
    const s = storage();
    if (s && s.getItem(PROGRESS_KEY) !== raw) s.setItem(PROGRESS_KEY, raw);
  } catch {
    // storage full/unavailable — the in-memory map keeps the session consistent
  }
  if (changed) for (const l of listeners) l();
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

// ---- outbox -----------------------------------------------------------------

function loadStored(): OutboxOp[] {
  const s = storage();
  if (!s) return [];
  try {
    const doc = JSON.parse(s.getItem(OUTBOX_KEY) ?? '[]') as unknown[];
    return Array.isArray(doc) ? (doc.filter((o) => typeof (o as OutboxOp)?.kind === 'string') as OutboxOp[]) : [];
  } catch {
    return [];
  }
}

function persistOps(ops: OutboxOp[]): void {
  try {
    storage()?.setItem(OUTBOX_KEY, JSON.stringify(ops));
  } catch {
    // storage failures lose nothing at runtime — the next enqueue retries
  }
}

function targetOf(op: OutboxOp): string {
  return op.kind === 'progress' ? `progress:${op.levelId}` : `rate:${op.itemId}`;
}

/** Ops this tab enqueued and has not seen flushed yet. The raw localStorage
 *  slot is last-writer-wins across tabs — this list is what turns a foreign
 *  write into a MERGE instead of a clobber: every read joins the stored queue
 *  with these, so an op another tab overwrote is healed back instead of lost.
 *  Entries die once the flush confirms them (dropOps) or a direct success
 *  supersedes them. All endpoints are upserts, so the duplicate delivery a
 *  cross-tab heal can cause is harmless. */
let pending: OutboxOp[] | null = null;

/** Union of two queues — one op per target (upsert semantics). On a collision
 *  the `stored` copy wins (it is the fresher write); ops missing from storage
 *  are appended from `extra`. */
function mergeOps(stored: OutboxOp[], extra: OutboxOp[]): OutboxOp[] {
  const seen = new Set(stored.map(targetOf));
  return [...stored, ...extra.filter((o) => !seen.has(targetOf(o)))];
}

/** The queue as this tab sees it: storage merged with its own pending ops. */
function loadOps(): OutboxOp[] {
  return mergeOps(loadStored(), pending ?? []);
}

/** Queues one write per target: a re-win / re-rate upserts the queued entry.
 *  The new op is ours and fresher — it replaces any same-target entry. */
export function enqueue(op: OutboxOp): void {
  const keep = (o: OutboxOp) => targetOf(o) !== targetOf(op);
  pending = [...(pending ?? []).filter(keep), op];
  persistOps([...loadOps().filter(keep), op]);
}

/** Drops the ops failing `keep` from both views — by JSON identity where the
 *  caller sends exactly one op (see flushOnce). */
function dropOps(keep: (o: OutboxOp) => boolean): void {
  pending = (pending ?? []).filter(keep);
  persistOps(loadOps().filter(keep));
}

/** Errors that a later retry can still resolve — the op stays queued. */
function retryable(e: unknown): boolean {
  return e instanceof CommunityError && (e.code === 'unavailable' || e.code === 'rate-limited' || e.code === 'internal');
}

// ---- public API --------------------------------------------------------------

/**
 * Records a level win: the local map first (badges persist regardless of the
 * service), then the queued service sync. Duplicate wins upsert both. The
 * write joins what storage and this tab already hold (commit) — a win made in
 * another tab is kept, never overwritten.
 */
export function markLevelSolved(levelId: string, at: Date = new Date()): void {
  const solvedAt = nowIso(at);
  commit({ [levelId]: { solved: true, solvedAt, updatedAt: solvedAt } });
  enqueue({ kind: 'progress', levelId, solved: true, solvedAt });
  void flushOutbox(); // fire-and-forget: a failure keeps the op queued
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
    dropOps((o) => !(o.kind === 'rate' && o.itemId === itemId));
    return { aggregate: r, queued: false };
  } catch (e) {
    if (retryable(e)) {
      enqueue({ kind: 'rate', itemId, value });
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
    // differently and survives: the newer value must win.
    const sent = JSON.stringify(op);
    dropOps((o) => JSON.stringify(o) !== sent);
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
  const incoming: SolvedMap = {};
  for (const record of items) {
    if (!record.solved) continue;
    incoming[record.levelId] = {
      solved: true,
      ...(record.solvedAt !== undefined ? { solvedAt: record.solvedAt } : {}),
      updatedAt: record.updatedAt,
    };
  }
  commit(incoming); // the record join keeps the earliest solvedAt (mergeRecord)
}

// ---- sync scheduling ---------------------------------------------------------

let schedulerStarted = false;

/**
 * Cross-tab sync: the `storage` event delivers every write another tab made
 * to the shared slots. The foreign value is re-read and MERGED (see commit /
 * loadOps) — never adopted raw — so wins and queued ops made in one tab join
 * the state of every other tab without a reload and without either side
 * clobbering the other.
 */
export function handleStorageEvent(event: { key: string | null; newValue: string | null }): void {
  if (event.key === PROGRESS_KEY) {
    commit(parseSolved(event.newValue));
    return;
  }
  if (event.key === OUTBOX_KEY) {
    // The foreign queue is already in storage when the event fires — the merge
    // is loadOps() (storage ∪ this tab's pending ops), and any clobbered own op
    // is written back so another tab can flush it too.
    const merged = loadOps();
    const raw = JSON.stringify(merged);
    try {
      const s = storage();
      if (s && s.getItem(OUTBOX_KEY) !== raw) s.setItem(OUTBOX_KEY, raw);
    } catch {
      // storage unavailable — the in-memory merge still holds
    }
  }
}

/**
 * Flush/sync triggers beyond the explicit ones (boot, Community tab open, a
 * win): a regained network connection flushes immediately, a slow interval
 * sweeps anything that aged while offline, and `storage` events merge foreign
 * writes into this tab live (multi-tab). Idempotent — StrictMode or multiple
 * imports must not stack schedules.
 */
export function startSyncScheduler(): void {
  if (schedulerStarted || typeof window === 'undefined') return;
  schedulerStarted = true;
  window.addEventListener('online', () => void syncProgress());
  window.addEventListener('storage', (e) => handleStorageEvent({ key: e.key, newValue: e.newValue }));
  setInterval(() => void syncProgress(), 60_000);
}

/** Number of operations still queued for the service (CommunityPanel surfaces
 *  a stuck outbox in the ready phase instead of failing silently). */
export function outboxSize(): number {
  return loadOps().length;
}
