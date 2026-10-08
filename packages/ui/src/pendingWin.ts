// Computed-but-uncounted run wins (task 71). Run:end computes a win in <100 ms
// of wall time, but `solved:true` (architecture § 7) is written only once the
// run has been WATCHED — the replay plays out to the end of the log — or the
// user confirms the result explicitly. Until then the computed win is PARKED
// here, per level, so neither a navigation nor a reload can lose it: reopening
// the level restores it as the workspace result (RunControls offers the
// confirmation again). A parked entry dies when the win is released
// (markLevelSolved) or when a fresh run of the same level supersedes it.
// The localStorage slot is best-effort (private mode, unit tests) — the
// in-memory map is the source of truth within a session.
import type { ObjectiveResult } from '@praxis/engine';
import type { ObjectiveItem } from '@praxis/schema';
import { safeStorage } from './packs';

export interface PendingWin {
  levelId: string;
  /** run:end status — always `completed` in practice (only wins are parked). */
  status: string;
  objectives: ObjectiveResult[];
  /** Task 79: the objective definitions the parked values were measured
   *  against (the run() snapshot) — ObjectivesPanel pairs them by index.
   *  Optional for records written before task 79: those pair as raw kinds
   *  instead of borrowing shifted neighbours from the current document. */
  defs?: ObjectiveItem[];
  /** Parked-at timestamp (ISO) — diagnostics only. */
  at: string;
}

export const PENDING_WIN_KEY = 'praxis.pendingWin.v1';

const pending = new Map<string, PendingWin>();

/** Lenient restore validator: the shape run:end produced, nothing more. */
function isPendingWin(v: unknown): v is PendingWin {
  const p = v as Partial<PendingWin> | null;
  return (
    !!p &&
    typeof p.levelId === 'string' &&
    typeof p.status === 'string' &&
    typeof p.at === 'string' &&
    Array.isArray(p.objectives) &&
    p.objectives.every((o) => !!o && typeof o.satisfied === 'boolean') &&
    (p.defs === undefined || Array.isArray(p.defs))
  );
}

function readStored(): Record<string, unknown> {
  const storage = safeStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(PENDING_WIN_KEY);
    const doc = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return doc && typeof doc === 'object' ? doc : {};
  } catch {
    return {}; // unreadable payload — the in-memory map still carries the session
  }
}

function writeStored(next: Record<string, PendingWin>): void {
  const storage = safeStorage();
  try {
    storage?.setItem(PENDING_WIN_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable or full — the in-memory map is enough for the session
  }
}

/** The parked computed win for a level, if any (memory ∪ persisted). */
export function readPendingWin(levelId: string): PendingWin | null {
  const local = pending.get(levelId);
  if (local) return local;
  const stored = readStored()[levelId];
  if (!isPendingWin(stored) || stored.levelId !== levelId) return null;
  pending.set(levelId, stored);
  return stored;
}

/** Park a computed win until it is watched/confirmed or superseded. */
export function writePendingWin(win: PendingWin): void {
  pending.set(win.levelId, win);
  const all = readStored();
  all[win.levelId] = win;
  writeStored(all as Record<string, PendingWin>);
}

/** The win was released (or a fresh run supersedes it) — forget it. */
export function clearPendingWin(levelId: string): void {
  pending.delete(levelId);
  const all = readStored();
  delete all[levelId];
  writeStored(all as Record<string, PendingWin>);
}
