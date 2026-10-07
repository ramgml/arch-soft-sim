// Sandbox working-state persistence (mc-54): the sandbox autosave carries the
// envelope { v, scenario, params } — Inspector param values survive the
// close/open cycle and reloads; a legacy bare-scenario payload still restores
// and is upgraded by the next save; an unreadable payload (truncated JSON, a
// newer version's extra field) is copied to praxis.sandbox.v1.bak BEFORE the
// first autosave can overwrite it, with a visible note in the store.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SANDBOX_KEY, emptySandbox } from '../src/sandbox';
import { SANDBOX_BAK_KEY, storedScenarioJson } from '../src/sandboxPersist';
import { useStore } from '../src/store';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map: Record<string, string> = { ...initial };
  return {
    getItem: (k) => map[k] ?? null,
    setItem: (k, v) => void (map[k] = v),
    removeItem: (k) => void delete map[k],
    clear: () => {
      for (const k of Object.keys(map)) delete map[k];
    },
    key: (i) => Object.keys(map)[i] ?? null,
    get length() {
      return Object.keys(map).length;
    },
  };
}

let storage: Storage;

beforeEach(() => {
  storage = memoryStorage();
  globalThis.localStorage = storage;
  useStore.setState({
    route: { view: 'library' },
    scenario: null,
    baseScenario: null,
    activeToggle: null,
    paramValues: {},
    modeFilter: 'all',
    sandboxConflict: false,
    sandboxNote: null,
  });
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('sandbox working-state persistence', () => {
  it('paramValues survive the close/open cycle', () => {
    useStore.getState().openSandbox();
    useStore.getState().addParameter({ id: 'throughput', type: 'int', min: 0, max: 100, default: 0 });
    useStore.getState().setParam('throughput', 42);

    // one envelope record carries scenario + params
    const raw = storage.getItem(SANDBOX_KEY);
    expect(raw).not.toBeNull();
    const record = JSON.parse(raw!);
    expect(record.v).toBe(1);
    expect(record.scenario.kind).toBe('SandboxScenario');
    expect(record.params.throughput).toBe(42);

    // leave to the Library and reopen — the reload/reopen path
    useStore.getState().openLibrary();
    useStore.getState().openSandbox();
    const st = useStore.getState();
    expect(st.paramValues.throughput).toBe(42);
    expect(st.scenario?.parameters.map((p) => p.id)).toContain('throughput');
  });

  it('a param edit alone is save-worthy; selection churn is not', () => {
    useStore.getState().openSandbox();
    useStore.getState().addParameter({ id: 'flag', type: 'bool', default: false });
    const before = storage.getItem(SANDBOX_KEY);
    useStore.getState().setParam('flag', true);
    const saved = storage.getItem(SANDBOX_KEY);
    expect(saved).not.toBeNull();
    expect(JSON.parse(saved!).params.flag).toBe(true);

    const afterParam = storage.getItem(SANDBOX_KEY);
    useStore.getState().select({ kind: 'block', id: 'mutex-1' });
    expect(storage.getItem(SANDBOX_KEY)).toBe(afterParam);
    expect(before).not.toBe(afterParam);
  });

  it('a legacy bare scenario restores and is upgraded by the next save', () => {
    const legacy = emptySandbox();
    legacy.blocks.push({ id: 'mutex-1', type: 'mutex', x: 10, y: 20, params: {} });
    storage.setItem(SANDBOX_KEY, JSON.stringify(legacy));

    useStore.getState().openSandbox();
    expect(useStore.getState().scenario?.blocks).toHaveLength(1);
    // nothing unreadable — no backup, no warning
    expect(storage.getItem(SANDBOX_BAK_KEY)).toBeNull();
    expect(useStore.getState().sandboxNote).toBeNull();

    // the next autosave writes the envelope, keeping the document
    useStore.getState().addBlock('source');
    const raw = storage.getItem(SANDBOX_KEY);
    expect(raw).not.toBeNull();
    const record = JSON.parse(raw!);
    expect(record.v).toBe(1);
    expect(record.scenario.blocks.map((b: { id: string }) => b.id)).toEqual(['mutex-1', 'source-2']);
  });

  it('truncated JSON is backed up before the first autosave overwrites it', () => {
    const truncated = '{"kind":"SandboxScenario","metadata":{"id":"sand';
    storage.setItem(SANDBOX_KEY, truncated);

    useStore.getState().openSandbox();
    // backed up + warned; the workspace starts fresh
    expect(storage.getItem(SANDBOX_BAK_KEY)).toBe(truncated);
    expect(useStore.getState().sandboxNote).toEqual({ key: 'sandbox.unreadable' });
    expect(useStore.getState().scenario?.blocks).toHaveLength(0);

    // the first autosave overwrites the main key — the backup keeps the bytes
    useStore.getState().addBlock('mutex');
    expect(storage.getItem(SANDBOX_KEY)).not.toBe(truncated);
    expect(storage.getItem(SANDBOX_BAK_KEY)).toBe(truncated);
  });

  it('an extra field from a newer version is backed up too (strict schema)', () => {
    const newer = JSON.stringify({ ...emptySandbox(), revision: 2 });
    storage.setItem(SANDBOX_KEY, newer);

    useStore.getState().openSandbox();
    expect(storage.getItem(SANDBOX_BAK_KEY)).toBe(newer);
    expect(useStore.getState().sandboxNote).toEqual({ key: 'sandbox.unreadable' });
  });

  it('the recovery note clears on the next clean open', () => {
    storage.setItem(SANDBOX_KEY, '{broken');
    useStore.getState().openSandbox();
    expect(useStore.getState().sandboxNote).not.toBeNull();

    useStore.getState().addBlock('mutex'); // autosave writes a valid envelope
    useStore.getState().openLibrary();
    useStore.getState().openSandbox();
    expect(useStore.getState().sandboxNote).toBeNull();
    // the one backup slot keeps the original incident until the next one
    expect(storage.getItem(SANDBOX_BAK_KEY)).toBe('{broken');
  });

  it('a param value of a mismatched type degrades to the default', () => {
    const scenario = emptySandbox();
    scenario.parameters.push(
      { id: 'throughput', label: 'throughput', type: 'int', min: 0, max: 100, default: 7 },
      { id: 'strategy', label: 'strategy', type: 'enum', enum: ['fifo', 'lifo'], default: 'fifo' },
    );
    storage.setItem(SANDBOX_KEY, JSON.stringify({ v: 1, scenario, params: { throughput: 'fast', strategy: 'lifo', unknown: 1 } }));

    useStore.getState().openSandbox();
    const pv = useStore.getState().paramValues;
    expect(pv.throughput).toBe(7); // string for an int param → default
    expect(pv.strategy).toBe('lifo'); // valid enum value survives
    expect(pv.unknown).toBeUndefined();
  });

  it('the conflict compare sees documents, not envelope wrappers', () => {
    const scenario = emptySandbox();
    expect(storedScenarioJson(null)).toBeNull();
    expect(storedScenarioJson(JSON.stringify({ v: 1, scenario, params: { a: 1 } }))).toBe(JSON.stringify(scenario));
    const legacy = JSON.stringify(scenario);
    expect(storedScenarioJson(legacy)).toBe(legacy);
    expect(storedScenarioJson('not json')).toBe('not json');
  });
});

// Task 73 data loss #3 — seed:-5 used to poison the autosave envelope (the
// schema requires seed >= 0): on reload the sandbox was wiped to fresh and the
// .bak copy was write-only. Now the seed is clamped at the single entry point
// and an invalid autosave is recoverable from the backup with one click.
describe('backup recovery and seed clamp (task 73 data loss #3)', () => {
  it('a negative seed cannot poison the autosave — clamped at setSeed', () => {
    useStore.getState().openSandbox();
    useStore.getState().addBlock('mutex');
    useStore.getState().setSeed(-5);
    expect(useStore.getState().seed).toBe(0);
    expect(useStore.getState().scenario?.seed).toBe(0);
    useStore.getState().setSeed(2.7);
    expect(useStore.getState().seed).toBe(2); // an integer, always

    useStore.getState().openLibrary();
    useStore.getState().openSandbox();
    const st = useStore.getState();
    expect(st.sandboxNote).toBeNull(); // the envelope stayed valid — no wipe
    expect(st.scenario?.blocks.map((b) => b.id)).toEqual(['mutex-1']);
    expect(st.seed).toBe(2);
  });

  it('an invalid autosave is restored from .bak with the button (seed out of range)', () => {
    const doc = emptySandbox();
    doc.blocks.push({ id: 'mutex-1', type: 'mutex', x: 10, y: 20, params: {} });
    (doc as { seed?: number }).seed = -5; // the bug reproduction
    storage.setItem(SANDBOX_KEY, JSON.stringify({ v: 1, scenario: doc, params: {} }));

    useStore.getState().openSandbox();
    expect(useStore.getState().sandboxNote).toEqual({ key: 'sandbox.unreadable' });
    expect(useStore.getState().sandboxBackup).toBe(true); // the button appears
    expect(useStore.getState().scenario?.blocks).toHaveLength(0); // fresh start

    useStore.getState().restoreSandboxBackup();
    const st = useStore.getState();
    expect(st.scenario?.blocks.map((b) => b.id)).toEqual(['mutex-1']); // the work is back
    expect(st.scenario?.seed).toBe(0); // clamped into the schema range
    expect(st.sandboxNote).toBeNull();
    expect(st.sandboxBackup).toBe(false);

    // the recovered state is re-persisted as a VALID envelope — reload keeps it
    useStore.getState().openLibrary();
    useStore.getState().openSandbox();
    expect(useStore.getState().scenario?.blocks.map((b) => b.id)).toEqual(['mutex-1']);
  });

  it("a newer version's extra field is salvageable from the backup too", () => {
    const doc = emptySandbox();
    doc.blocks.push({ id: 'mutex-1', type: 'mutex', x: 10, y: 20, params: {} });
    storage.setItem(SANDBOX_KEY, JSON.stringify({ v: 1, scenario: { ...doc, revision: 2 }, params: {} }));

    useStore.getState().openSandbox();
    expect(storage.getItem(SANDBOX_BAK_KEY)).not.toBeNull();
    useStore.getState().restoreSandboxBackup();
    const st = useStore.getState();
    expect(st.scenario?.blocks.map((b) => b.id)).toEqual(['mutex-1']);
    expect(st.sandboxNote).toBeNull();
  });

  it('unrestorable bytes report the failure, keep the backup and leave the workspace alone', () => {
    const truncated = '{"kind":"SandboxScen';
    storage.setItem(SANDBOX_KEY, truncated);
    useStore.getState().openSandbox();
    expect(useStore.getState().sandboxBackup).toBe(true);

    useStore.getState().restoreSandboxBackup();
    const st = useStore.getState();
    expect(st.sandboxNote).toEqual({ key: 'sandbox.restoreFailed' });
    expect(st.sandboxBackup).toBe(true); // the button stays — retry stays possible
    expect(st.scenario?.blocks).toHaveLength(0); // nothing half-restored
    expect(storage.getItem(SANDBOX_BAK_KEY)).toBe(truncated); // bytes never deleted
  });
});
