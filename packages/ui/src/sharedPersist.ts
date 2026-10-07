// Shared/imported workspace persistence (task 73 #2): a `shared` route — a
// share-link snapshot, a YAML import, a community open (architecture § 6) —
// used to persist NOWHERE: the route record dropped `shared` routes and the
// autosave subscriptions filtered them out, so F5 threw the whole session
// away. The working triple (scenario + params + seed, the § 6 share payload)
// now lives in its own slot:
//   praxis.shared.v1 — { v, scenario, params, seed }
//
// The record is written when the workspace opens (an import has no other
// source to reload from) and on every change after that. Restore validation is
// strict — record shape + scenario schema + a non-negative integer seed; a
// broken record restores nothing (the caller self-heals the ROUTE record to
// the Library) but its bytes are never deleted here — only an explicit
// overwrite (the next open/edit) replaces them.
import { scenarioSchema } from '@praxis/schema';
import type { Scenario, ScenarioParam } from '@praxis/schema';

export const SHARED_KEY = 'praxis.shared.v1';

const RECORD_VERSION = 1;

/** Same shape as the sandbox/level working-state params — defined here (not
 *  imported from the store) to keep the store→persist dependency one-way. */
export type SharedParamValue = number | boolean | string;

/** The shared working state — exactly the § 6 share triple (SharePayload). */
export interface SharedWorkingState {
  scenario: Scenario;
  params: Record<string, SharedParamValue>;
  seed: number;
}

type SharedStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): SharedStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Per-param type check of a restored value (§ 5 types) — a mismatched value
 *  degrades to the authored default instead of poisoning the parameter. */
function matchesParamType(p: ScenarioParam, v: unknown): v is SharedParamValue {
  if (p.type === 'bool') return typeof v === 'boolean';
  if (p.type === 'enum') return typeof v === 'string' && (p.enum ?? []).includes(v);
  return typeof v === 'number' && Number.isFinite(v);
}

/** Keep only entries the restored scenario actually declares with a matching
 *  type — unknown ids and type mismatches fall back to the defaults. */
function validParams(scenario: Scenario, params: unknown): Record<string, SharedParamValue> {
  const out: Record<string, SharedParamValue> = {};
  if (!isRecord(params)) return out;
  for (const p of scenario.parameters) {
    const v = params[p.id];
    if (matchesParamType(p, v)) out[p.id] = v;
  }
  return out;
}

/** Autosave path: one record write covers the whole § 6 triple. Returns
 *  whether the bytes landed — the caller consumes a stale share fragment only
 *  after a successful save (a lost record must keep the link as fallback). */
export function saveSharedState(state: SharedWorkingState, storage: SharedStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      SHARED_KEY,
      JSON.stringify({ v: RECORD_VERSION, scenario: state.scenario, params: state.params, seed: state.seed }),
    );
    return true;
  } catch {
    return false; // storage full/unavailable — keep the session usable
  }
}

/** Restore the shared working state. Strict: an unreadable record (truncated
 *  JSON, a schema mismatch, a foreign version) returns null — the caller falls
 *  back to the Library — and the stored bytes are never touched here. */
export function loadSharedState(storage: SharedStorage | null = defaultStorage()): SharedWorkingState | null {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(SHARED_KEY) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== RECORD_VERSION) return null;
  const scenario = scenarioSchema.safeParse(parsed.scenario);
  if (!scenario.success) return null;
  const seed = parsed.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0) return null;
  return { scenario: scenario.data, params: validParams(scenario.data, parsed.params), seed };
}

/** Task 73 #2: once an edit is persisted, a stale `#s=…` fragment in the URL
 *  no longer describes the session — on reload the link would re-open its
 *  ORIGINAL payload and clobber the saved record. The link is therefore
 *  consumed (the URL is cleaned, never navigated) exactly when the record
 *  holds fresher work; a plain link open without edits keeps its URL, so the
 *  share fragment still outranks route persistence as documented. Kept here
 *  (not in shareRoute) to avoid a store↔shareRoute import cycle. */
export function consumeShareFragment(): void {
  if (typeof window === 'undefined') return;
  if (!/[#&]s=/.test(window.location.hash)) return;
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    // history API unavailable (sandboxed) — the link stays and keeps outranking
  }
}
