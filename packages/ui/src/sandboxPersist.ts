// Sandbox working-state persistence (mc-54): the sandbox autosave used to
// store the scenario document only, so the Inspector parameter values
// (scenario.parameters) reset on every reopen and a reload looked like a
// reset. Now the same key carries the whole working state as one validated
// envelope, mirroring the level working-state record (levelPersist.ts).
//
// Storage (key names unchanged — the format is the compat surface):
//   praxis.sandbox.v1     — { v, scenario, params }; the LEGACY payload (a
//                           bare scenario JSON) still restores and is upgraded
//                           to the envelope by the next save
//   praxis.sandbox.v1.bak — the raw bytes of the last UNREADABLE payload,
//                           written before anything can overwrite them
//                           (single slot: the most recent incident wins)
//
// The envelope is one record rather than a sibling params key: scenario and
// params are one document version — a single write cannot tear them, and the
// cross-tab conflict watch (the praxis.sandbox.v1 storage event, mc-56) keeps
// covering both. Restore validation is strict — record shape + scenario schema
// + per-param type check; anything unreadable (a newer version's extra field,
// truncated JSON) is backed up to .bak and the caller starts fresh — the bytes
// are never deleted silently, only replaced after the copy exists. Since task
// 73 the bytes are not write-only: readSandboxBackup (the explicit restore
// button, store.restoreSandboxBackup) salvages them back into the workspace.
import { sandboxScenarioSchema } from '@praxis/schema';
import type { SandboxScenario, ScenarioParam } from '@praxis/schema';
import { SANDBOX_KEY } from './sandbox';

export const SANDBOX_BAK_KEY = 'praxis.sandbox.v1.bak';

const ENVELOPE_VERSION = 1;

/** Same shape as the level working-state params (levelPersist) — defined here
 *  (not imported from the store) to keep the store→persist dependency one-way. */
export type SandboxParamValue = number | boolean | string;

/** The sandbox working state: the document as edited + the effective Inspector
 *  parameter values (scenario.parameters resolution, same as run()). */
export interface SandboxWorkingState {
  scenario: SandboxScenario;
  params: Record<string, SandboxParamValue>;
}

/** What loadSandboxState found in storage: `state` is null when the payload
 *  was unreadable (the caller starts fresh), `backedUp` — a broken payload's
 *  raw bytes landed in praxis.sandbox.v1.bak before anything could overwrite
 *  them (the caller surfaces a warning). */
export interface SandboxRestore {
  state: SandboxWorkingState | null;
  backedUp: boolean;
}

type SandboxStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): SandboxStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Structural check only — the scenario inside is schema-validated separately
 *  (strict: a newer version's extra field must land in the broken path, not be
 *  stripped silently). A bare legacy scenario never has a `scenario` field, so
 *  the two payload generations are told apart unambiguously. */
function isEnvelope(v: unknown): v is { v: number; scenario: unknown; params: unknown } {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.v === 'number' && typeof r.scenario === 'object' && r.scenario !== null && typeof r.params === 'object' && r.params !== null;
}

/** Per-param type check of a restored value (§ 5 types) — a mismatched value
 *  degrades to the authored default instead of poisoning the parameter. */
function matchesParamType(p: ScenarioParam, v: unknown): v is SandboxParamValue {
  if (p.type === 'bool') return typeof v === 'boolean';
  if (p.type === 'enum') return typeof v === 'string' && (p.enum ?? []).includes(v);
  return typeof v === 'number' && Number.isFinite(v);
}

/** Keep only entries the restored scenario actually declares with a matching
 *  type — unknown ids and type mismatches fall back to the defaults. */
function validParams(scenario: SandboxScenario, params: unknown): Record<string, SandboxParamValue> {
  const out: Record<string, SandboxParamValue> = {};
  if (typeof params !== 'object' || params === null) return out;
  const byId = params as Record<string, unknown>; // JSON object shape — checked above
  for (const p of scenario.parameters) {
    const v = byId[p.id];
    if (matchesParamType(p, v)) out[p.id] = v;
  }
  return out;
}

/** Autosave/explicit-save path: one envelope write covers scenario + params.
 *  Best-effort — a full/unavailable storage never breaks the session. */
export function saveSandboxState(state: SandboxWorkingState, storage: SandboxStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(SANDBOX_KEY, JSON.stringify({ v: ENVELOPE_VERSION, scenario: state.scenario, params: state.params }));
  } catch {
    // storage full/unavailable — keep the session usable
  }
}

/** Restore the sandbox working state. Validation is strict: an unreadable
 *  payload (truncated JSON, a schema mismatch — e.g. an extra field from a
 *  newer version) yields `state: null` so the caller starts fresh, but ONLY
 *  after its raw bytes are copied to praxis.sandbox.v1.bak — the first
 *  autosave would otherwise erase them for good. The main key itself is never
 *  deleted here. A failed copy (storage full) warns on the console instead —
 *  `backedUp` must not claim a backup that does not exist. */
export function loadSandboxState(storage: SandboxStorage | null = defaultStorage()): SandboxRestore {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(SANDBOX_KEY) ?? null;
  } catch {
    return { state: null, backedUp: false };
  }
  if (raw === null) return { state: null, backedUp: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined; // truncated JSON — the broken path below
  }

  const candidate = isEnvelope(parsed) ? parsed.scenario : parsed;
  const scenario = sandboxScenarioSchema.safeParse(candidate);
  if (scenario.success) {
    // legacy payload: a bare scenario restores as-is (params → defaults) and
    // is upgraded to the envelope by the next save
    return {
      state: { scenario: scenario.data, params: validParams(scenario.data, isEnvelope(parsed) ? parsed.params : {}) },
      backedUp: false,
    };
  }

  try {
    storage?.setItem(SANDBOX_BAK_KEY, raw);
    return { state: null, backedUp: true };
  } catch {
    console.warn('sandbox restore failed and the backup could not be written (storage full?)');
    return { state: null, backedUp: false };
  }
}

/** Scenario bytes of a stored payload for the cross-tab conflict compare
 *  (mc-56): the storage event must compare documents, not envelope wrappers —
 *  a params-only change in the other tab is not a document conflict. Returns
 *  the raw string for non-JSON/legacy payloads and null for no payload. */
export function storedScenarioJson(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isEnvelope(parsed)) return JSON.stringify(parsed.scenario);
  } catch {
    // not JSON — compare the raw bytes
  }
  return raw;
}

// ---- explicit backup recovery (task 73 #3) ---------------------------------

/** The zod issues the salvager understands (structural — zod-internal typing
 *  stays out of here): unknown keys are dropped, numbers outside their
 *  declared range are clamped, non-integer numbers are truncated. */
interface RepairableIssue {
  code?: string;
  path?: readonly (string | number)[];
  keys?: readonly string[];
  minimum?: unknown;
  maximum?: unknown;
  inclusive?: unknown;
  expected?: unknown;
}

function nodeAt(root: unknown, path: readonly (string | number)[]): unknown {
  let cur: unknown = root;
  for (const key of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

function setAt(root: unknown, path: readonly (string | number)[], value: unknown): void {
  if (path.length === 0) return; // root replacement is never a repair
  const parent = nodeAt(root, path.slice(0, -1));
  if (parent === null || typeof parent !== 'object') return;
  (parent as Record<string | number, unknown>)[path[path.length - 1] as string | number] = value;
}

/** Salvage parse — the RECOVERY counterpart of the strict restore path. The
 *  silent path must reject a newer version's extra field (it lands in .bak);
 *  the explicit restore button may relax exactly that: unknown keys are
 *  dropped and out-of-range scalars are clamped back into their declared
 *  ranges (the `seed: -5` incident of task 73 #3), then the document is
 *  schema-validated again. Type corruption (and anything the schema still
 *  rejects) restores nothing. */
function salvageScenario(candidate: unknown): SandboxScenario | null {
  const direct = sandboxScenarioSchema.safeParse(candidate);
  if (direct.success) return direct.data;
  let working: unknown;
  try {
    working = structuredClone(candidate);
  } catch {
    return null;
  }
  for (let round = 0; round < 32; round++) {
    const res = sandboxScenarioSchema.safeParse(working);
    if (res.success) return res.data;
    let repaired = false;
    for (const raw of res.error.issues as unknown as readonly RepairableIssue[]) {
      const path = raw.path ?? [];
      if (raw.code === 'unrecognized_keys' && raw.keys?.length) {
        const obj = nodeAt(working, path);
        if (obj !== null && typeof obj === 'object') {
          for (const k of raw.keys) delete (obj as Record<string, unknown>)[k];
          repaired = true;
        }
      } else if (raw.code === 'too_small' || raw.code === 'too_big') {
        const bound = raw.code === 'too_small' ? raw.minimum : raw.maximum;
        const node = nodeAt(working, path);
        if (typeof bound === 'number' && typeof node === 'number' && Number.isFinite(node)) {
          const step = raw.inclusive === false ? 1 : 0;
          setAt(working, path, raw.code === 'too_small' ? bound + step : bound - step);
          repaired = true;
        }
      } else if (raw.code === 'invalid_type' && raw.expected === 'int') {
        const node = nodeAt(working, path);
        if (typeof node === 'number' && Number.isFinite(node)) {
          setAt(working, path, Math.trunc(node));
          repaired = true;
        }
      }
    }
    if (!repaired) return null; // nothing the salvager may touch — give up
  }
  return null;
}

/** The explicit restore path (task 73 #3): salvage the backed-up bytes of the
 *  last unreadable autosave (praxis.sandbox.v1.bak) back into a working state.
 *  Returns null when nothing is recoverable (truncated JSON, type corruption) —
 *  the bytes stay in place for the user either way; this function never
 *  deletes or rewrites them. */
export function readSandboxBackup(storage: SandboxStorage | null = defaultStorage()): SandboxWorkingState | null {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(SANDBOX_BAK_KEY) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null; // truncated bytes — nothing to salvage
  }
  const candidate = isEnvelope(parsed) ? parsed.scenario : parsed;
  const scenario = salvageScenario(candidate);
  if (!scenario) return null;
  return { scenario, params: validParams(scenario, isEnvelope(parsed) ? parsed.params : {}) };
}
