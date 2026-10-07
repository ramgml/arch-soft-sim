// Level working-state persistence (companion #44): route persistence restores
// the workspace on reload, but openLevel always cloned the AUTHORED snapshot —
// the learner's work (moved blocks, added blocks/edges, faults, parameter
// values, the active toggle) died with every reload and the restored level
// looked reset. Now a level workspace autosaves its working state per levelId
// and openLevel restores it.
//
// Storage (sandbox autosave precedent — praxis.sandbox.v1):
//   praxis.level.<levelId>.v1 — one record: { v, levelId, scenario, paramValues, activeToggle }
//   praxis.level.index.v1     — MRU-first levelId index (LRU volume control)
//
// Save events are the same store changes as the sandbox autosave, minus route
// transitions: opening a level is a LOAD (restore or authored fallback) and
// must never write — a corrupted or stale record keeps its bytes recoverable.
// Restore validation is strict: record shape + scenario schema + the level id
// exists in CONTENT and matches the record; anything broken or outdated falls
// back to the authored snapshot WITHOUT deleting the bytes — only the explicit
// «Reset level» button (the confirmation) removes them. Volume: snapshots are
// capped at LEVEL_SNAPSHOT_LIMIT levels; saving beyond the cap evicts the least
// recently edited one (LRU). The cap covers every core level (19) with
// headroom for pack levels — a full playthrough never evicts anyone silently
// (task 73 #4); an eviction above the cap is surfaced (console warning + the
// returned evicted ids) instead of staying silent.
import { scenarioSchema } from '@praxis/schema';
import type { Scenario, ScenarioParam } from '@praxis/schema';
import { CONTENT } from './content';

export type LevelParamValue = number | boolean | string;

/** The working state of one level workspace: the document as edited, the
 *  effective Inspector parameter values and the active level toggle id. */
export interface LevelWorkingState {
  levelId: string;
  scenario: Scenario;
  paramValues: Record<string, LevelParamValue>;
  activeToggle: string | null;
}

/** The snapshot as saved/loaded — levelId comes from the key/record. */
export type LevelWorkingDraft = Omit<LevelWorkingState, 'levelId'>;

export const LEVEL_INDEX_KEY = 'praxis.level.index.v1';
/** LRU cap: the least recently edited snapshot above it is evicted on save.
 *  ≥ every core level (19, content/levels) so a full playthrough of the core
 *  tracks never loses a snapshot; the LRU only bounds pack-level sprawl —
 *  and an eviction at the cap warns instead of staying silent (task 73 #4). */
export const LEVEL_SNAPSHOT_LIMIT = 32;
const SNAPSHOT_VERSION = 1;

type LevelStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function levelSnapshotKey(levelId: string): string {
  return `praxis.level.${levelId}.v1`;
}

function defaultStorage(): LevelStorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readRaw(storage: LevelStorageLike | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function defaultsOf(scenario: Scenario): Record<string, LevelParamValue> {
  const values: Record<string, LevelParamValue> = {};
  for (const p of scenario.parameters) values[p.id] = p.default;
  return values;
}

/** Per-param type check of a restored value (§ 5 types); a mismatched value
 *  degrades to the authored default instead of poisoning the parameter. */
function matchesParamType(p: ScenarioParam, v: unknown): v is LevelParamValue {
  if (p.type === 'bool') return typeof v === 'boolean';
  if (p.type === 'enum') return typeof v === 'string' && (p.enum ?? []).includes(v);
  return typeof v === 'number' && Number.isFinite(v);
}

function readIndex(storage: LevelStorageLike): string[] {
  const raw = readRaw(storage, LEVEL_INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** MRU bookkeeping: `levelId` becomes the most recent entry and everything
 *  beyond LEVEL_SNAPSHOT_LIMIT is evicted (LRU volume control). Returns the
 *  evicted level ids so the caller can surface the eviction. */
function touchIndex(levelId: string, storage: LevelStorageLike): string[] {
  const ids = readIndex(storage).filter((id) => id !== levelId);
  ids.unshift(levelId);
  const evicted = ids.slice(LEVEL_SNAPSHOT_LIMIT);
  for (const id of evicted) {
    storage.removeItem(levelSnapshotKey(id));
  }
  storage.setItem(LEVEL_INDEX_KEY, JSON.stringify(ids.slice(0, LEVEL_SNAPSHOT_LIMIT)));
  return evicted;
}

/** Autosave path: persist the working state under its levelId and touch the
 *  LRU index. Best-effort — a full/unavailable storage never breaks the
 *  session. Returns the level ids evicted by the LRU cap (empty in the normal
 *  case) — an eviction is a warning-worthy event, never a silent one
 *  (task 73 #4). */
export function saveLevelSnapshot(
  levelId: string,
  state: LevelWorkingDraft,
  storage: LevelStorageLike | null = defaultStorage(),
): string[] {
  if (!storage) return [];
  try {
    const record = { v: SNAPSHOT_VERSION, levelId, ...state };
    storage.setItem(levelSnapshotKey(levelId), JSON.stringify(record));
    const evicted = touchIndex(levelId, storage);
    if (evicted.length > 0) {
      console.warn(`level working-state snapshots evicted by the LRU cap: ${evicted.join(', ')}`);
    }
    return evicted;
  } catch {
    // storage full/unavailable — keep the session usable
    return [];
  }
}

/** The ONLY deletion path — the explicit «Reset level» confirmation. Removes
 *  the snapshot bytes and drops the level from the LRU index. */
export function clearLevelSnapshot(levelId: string, storage: LevelStorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(levelSnapshotKey(levelId));
    storage.setItem(LEVEL_INDEX_KEY, JSON.stringify(readIndex(storage).filter((id) => id !== levelId)));
  } catch {
    // ignore storage failures — the in-memory reset already happened
  }
}

/** Restore the working state of `levelId`. Validation is strict — record shape,
 *  scenario schema, the level exists in CONTENT and the record belongs to it
 *  (same levelId + document id) and its toggle still exists in the authored
 *  document. Anything broken or stale returns null (the caller falls back to
 *  the authored snapshot) and NEVER touches the stored bytes: they stay
 *  recoverable until the explicit «Reset level» confirms their removal. */
export function loadLevelSnapshot(
  levelId: string,
  storage: LevelStorageLike | null = defaultStorage(),
): LevelWorkingState | null {
  const authored = CONTENT.levels.get(levelId);
  if (!authored) return null; // unregistered level (removed pack) — nothing to restore into
  const raw = readRaw(storage, levelSnapshotKey(levelId));
  if (!raw) return null;
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return null; // broken bytes — authored fallback, bytes untouched
  }
  if (typeof doc !== 'object' || doc === null) return null;
  const rec = doc as Record<string, unknown>;
  if (rec.v !== SNAPSHOT_VERSION || rec.levelId !== levelId) return null; // unknown version / foreign record — stale
  const activeToggle = rec.activeToggle;
  if (activeToggle !== null && typeof activeToggle !== 'string') return null;
  const parsed = scenarioSchema.safeParse(rec.scenario);
  if (!parsed.success || parsed.data.kind !== 'Level') return null;
  const scenario = parsed.data;
  if (scenario.metadata.id !== levelId) return null; // a snapshot of another level's document — stale
  const toggles = authored.kind === 'Level' ? authored.toggles : [];
  if (activeToggle !== null && !toggles.some((t) => t.id === activeToggle)) return null; // content changed — stale
  const saved = rec.paramValues;
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return null;
  // authored defaults + restored values; a value of the wrong type degrades to
  // its default, foreign ids (params since removed) are dropped
  const paramValues = defaultsOf(scenario);
  for (const p of scenario.parameters) {
    const v = (saved as Record<string, unknown>)[p.id];
    if (matchesParamType(p, v)) paramValues[p.id] = v;
  }
  return { levelId, scenario, paramValues, activeToggle };
}
