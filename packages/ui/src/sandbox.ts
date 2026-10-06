// Sandbox — empty scenario constructed in code (data-model § 11: no `track`
// field) and localStorage persistence (autosave on every mutation). The slot
// pair: `praxis.sandbox.v1` keeps the scenario (bare scenario payload —
// backcompat with saves made before params persisted) and the neighbouring
// `praxis.sandbox.params.v1` keeps the Inspector parameter values next to it.
// A payload that cannot be parsed is never silently dropped: the raw bytes go
// to `praxis.sandbox.v1.bak` BEFORE the fresh scenario replaces them in the
// slot, so the user can recover them by hand.
import { sandboxScenarioSchema } from '@praxis/schema';
import type { SandboxScenario, Scenario } from '@praxis/schema';
import type { StorageLike } from './packs';

export const SANDBOX_KEY = 'praxis.sandbox.v1';
/** Inspector parameter values persisted next to the scenario. */
export const SANDBOX_PARAMS_KEY = 'praxis.sandbox.params.v1';
/** Backup slot for a SANDBOX_KEY payload that could not be parsed (recovery). */
export const SANDBOX_BACKUP_KEY = 'praxis.sandbox.v1.bak';
export const SANDBOX_DEFAULT_SEED = 12345;

/** A parameter value as the Inspector edits it (§ 5). */
export type ParamValue = number | boolean | string;

export function emptySandbox(): SandboxScenario {
  return {
    apiVersion: 'praxis/v1',
    kind: 'SandboxScenario',
    metadata: {
      id: 'sandbox',
      title: 'Sandbox',
      titleRu: 'Песочница',
      mode: 'concurrency',
      difficulty: 1,
      version: 1,
    },
    blocks: [],
    edges: [],
    parameters: [],
    objective: [],
    faults: [],
  };
}

/** What readSandbox salvages from the persisted slots. */
export interface SandboxLoad {
  /** The parsed scenario, or null when nothing usable was persisted. */
  scenario: SandboxScenario | null;
  /** Parameter values persisted next to the scenario (declared ids only). */
  paramValues: Record<string, ParamValue>;
  /** True when the persisted payload was unparsable: the raw bytes are already
   *  in SANDBOX_BACKUP_KEY and the caller must warn the user before the fresh
   *  scenario overwrites the slot. */
  recovered: boolean;
}

function matchesType(value: unknown, type: string): value is ParamValue {
  if (type === 'bool') return typeof value === 'boolean';
  if (type === 'enum') return typeof value === 'string';
  return typeof value === 'number' && Number.isFinite(value);
}

/** Tolerant reader of the params slot: only values of declared parameters that
 *  match their type survive; anything else is stale and falls back to the
 *  parameter default. */
function readParamValues(storage: StorageLike, scenario: SandboxScenario): Record<string, ParamValue> {
  let stored: Record<string, unknown> = {};
  try {
    const raw = storage.getItem(SANDBOX_PARAMS_KEY);
    if (raw) {
      const doc = JSON.parse(raw) as unknown;
      if (doc && typeof doc === 'object' && !Array.isArray(doc)) stored = doc as Record<string, unknown>;
    }
  } catch {
    // corrupted params payload — the defaults stand
  }
  const values: Record<string, ParamValue> = {};
  for (const p of scenario.parameters) {
    const value = stored[p.id];
    values[p.id] = matchesType(value, p.type) ? value : p.default;
  }
  return values;
}

/** Read the persisted sandbox: the scenario slot is the single source, the
 *  params slot merges beside it. An unparsable scenario payload is backed up
 *  to SANDBOX_BACKUP_KEY here — while its bytes still exist — so the first
 *  autosave after the fresh start cannot destroy them. */
export function readSandbox(storage: StorageLike | null): SandboxLoad {
  const empty: SandboxLoad = { scenario: null, paramValues: {}, recovered: false };
  if (!storage) return empty;
  let raw: string | null = null;
  try {
    raw = storage.getItem(SANDBOX_KEY);
  } catch {
    return empty;
  }
  if (!raw) return empty;
  let scenario: SandboxScenario | null = null;
  try {
    const parsed = sandboxScenarioSchema.safeParse(JSON.parse(raw));
    if (parsed.success) scenario = parsed.data;
  } catch {
    // truncated / non-JSON payload — handled by the recovery path below
  }
  if (!scenario) {
    try {
      storage.setItem(SANDBOX_BACKUP_KEY, raw);
    } catch {
      // storage full/unavailable — the raw payload stays in the slot untouched
    }
    return { scenario: null, paramValues: {}, recovered: true };
  }
  return { scenario, paramValues: readParamValues(storage, scenario), recovered: false };
}

/** Persist the sandbox pair (scenario + parameter values) — best-effort, each
 *  slot on its own so one full slot cannot lose the other. */
export function writeSandbox(
  storage: StorageLike | null,
  scenario: Scenario,
  paramValues: Record<string, ParamValue>,
): void {
  if (!storage) return;
  try {
    storage.setItem(SANDBOX_KEY, JSON.stringify(scenario));
  } catch {
    // storage full/unavailable — keep the session usable
  }
  try {
    storage.setItem(SANDBOX_PARAMS_KEY, JSON.stringify(paramValues));
  } catch {
    // storage full/unavailable — keep the session usable
  }
}
