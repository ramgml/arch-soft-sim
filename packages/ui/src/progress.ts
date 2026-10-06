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
import { CommunityError, listProgress, putProgress, rateItem as postRating, readDevice } from './community';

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

// ---- outbox -----------------------------------------------------------------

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

/** Queues one write per target: a re-win / re-rate upserts the queued entry. */
function enqueue(op: OutboxOp): void {
  const ops = loadOps().filter((o) => targetOf(o) !== targetOf(op));
  ops.push(op);
  writeOps(ops);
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
    return { aggregate: await postRating(itemId, value), queued: false };
  } catch (e) {
    if (retryable(e)) {
      enqueue({ kind: 'rate', itemId, value });
      return { aggregate: null, queued: true };
    }
    throw e;
  }
}

/**
 * Flushes the outbox in order: each op is delivered through its upsert
 * endpoint and dropped on success (or on a definitive rejection — a poison op
 * must not block the queue). A retryable error keeps the op and the rest of
 * the queue for the next sync.
 */
export async function flushOutbox(): Promise<void> {
  let ops = loadOps();
  while (ops.length > 0) {
    const op = ops[0]!;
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
      if (retryable(e)) return;
    }
    ops = ops.slice(1);
    writeOps(ops);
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
    if (!record.solved) continue;
    const prev = next[record.levelId];
    const solvedAt = [prev?.solvedAt, record.solvedAt].filter((t): t is string => typeof t === 'string').sort()[0];
    if (prev?.solved === true && prev.solvedAt === solvedAt) continue;
    changed = true;
    next[record.levelId] = { solved: true, ...(solvedAt !== undefined ? { solvedAt } : {}), updatedAt: record.updatedAt };
  }
  if (changed) commit(next);
}
