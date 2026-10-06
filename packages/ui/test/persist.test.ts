// UI-state persistence cluster (praxis.sandbox.v1 precedent):
//  1. sandbox paramValues persist beside the scenario (praxis.sandbox.params.v1)
//     and survive a close/open cycle of the sandbox;
//  2. UI prefs (praxis.prefs.v1: profileId / modeFilter / speed) restore at boot;
//  3. an unparsable sandbox payload is copied to praxis.sandbox.v1.bak BEFORE
//     the fresh scenario overwrites the slot — the old bytes are never lost.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PREFS_KEY, readPrefs, restorePrefs, startPrefsPersistence } from '../src/prefs';
import { SANDBOX_BACKUP_KEY, SANDBOX_KEY, SANDBOX_PARAMS_KEY, emptySandbox } from '../src/sandbox';
import { useStore } from '../src/store';

/** Same shape as the routePersist/i18n memory stubs — node-env vitest has no DOM. */
function memoryStorage(initial: Record<string, string> = {}): Storage & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
    dump: () => Object.fromEntries(map),
  };
}

let storage: ReturnType<typeof memoryStorage>;
let unsubPrefs: () => void;

beforeEach(() => {
  storage = memoryStorage();
  // the store reads the persistence slots through safeStorage() → the global
  globalThis.localStorage = storage;
  useStore.setState({
    route: { view: 'library' },
    scenario: null,
    paramValues: {},
    profileId: null,
    modeFilter: 'all',
    speed: 1,
    sandboxRecovered: false,
  });
});

afterEach(() => {
  unsubPrefs?.();
  unsubPrefs = () => {};
  delete (globalThis as { localStorage?: Storage }).localStorage;
});

describe('sandbox paramValues (praxis.sandbox.params.v1)', () => {
  it('survive a close/open cycle of the sandbox', () => {
    useStore.getState().openSandbox();
    useStore.getState().addParameter({ id: 'n', type: 'int', default: 1 });
    useStore.getState().setParam('n', 7);
    // autosave persisted the pair — the value is in the params slot
    expect(JSON.parse(storage.getItem(SANDBOX_PARAMS_KEY) ?? '{}')).toEqual({ n: 7 });

    useStore.getState().openLibrary();
    useStore.getState().openSandbox();
    expect(useStore.getState().paramValues['n']).toBe(7);
  });

  it('survive a reload (memory gone — the boot re-reads the slots)', () => {
    useStore.getState().openSandbox();
    useStore.getState().addParameter({ id: 'n', type: 'int', default: 1 });
    useStore.getState().setParam('n', 7);
    useStore.getState().openLibrary();

    // a reload: everything the store held in memory is gone, only storage is left
    useStore.setState({ scenario: null, paramValues: {} });
    useStore.getState().openSandbox();
    expect(useStore.getState().paramValues['n']).toBe(7);
    expect(useStore.getState().scenario?.parameters.map((p) => p.id)).toEqual(['n']);
  });

  it('stale values of removed parameters degrade to the declared defaults', () => {
    useStore.getState().openSandbox();
    useStore.getState().addParameter({ id: 'n', type: 'int', default: 1 });
    useStore.getState().setParam('n', 7);
    useStore.getState().openLibrary();
    useStore.getState().openSandbox();
    useStore.getState().removeParameter(0);
    useStore.getState().addParameter({ id: 'm', type: 'int', default: 3 });
    useStore.getState().openLibrary();
    useStore.setState({ paramValues: {} });
    useStore.getState().openSandbox();
    expect(useStore.getState().paramValues).toEqual({ m: 3 });
  });
});

describe('UI prefs (praxis.prefs.v1)', () => {
  it('profileId, modeFilter and speed persist on change and restore at boot', () => {
    unsubPrefs = startPrefsPersistence(storage);
    useStore.getState().setProfile('python');
    useStore.getState().setModeFilter('concurrency');
    useStore.getState().setSpeed(4);
    expect(readPrefs(storage)).toEqual({ profileId: 'python', modeFilter: 'concurrency', speed: 4 });

    // a reload: the old session ends (no more writes), the store starts from
    // the defaults, the boot restores the prefs from the persisted bytes
    unsubPrefs();
    useStore.setState({ profileId: null, modeFilter: 'all', speed: 1 });
    restorePrefs(storage);
    expect(useStore.getState().profileId).toBe('python');
    expect(useStore.getState().modeFilter).toBe('concurrency');
    expect(useStore.getState().speed).toBe(4);
  });

  it('a corrupted or outdated payload degrades to the defaults field by field', () => {
    storage.setItem(PREFS_KEY, '{"profileId": 5, "modeFilter": "", "speed": -1}');
    restorePrefs(storage);
    expect(useStore.getState().profileId).toBeNull();
    expect(useStore.getState().modeFilter).toBe('all');
    expect(useStore.getState().speed).toBe(1);

    storage.setItem(PREFS_KEY, 'not json');
    expect(readPrefs(storage)).toEqual({ profileId: null, modeFilter: 'all', speed: 1 });
  });
});

describe('unparsable sandbox payload (praxis.sandbox.v1.bak)', () => {
  it('truncated JSON is backed up before the fresh scenario overwrites the slot', () => {
    const broken = '{"apiVersion":"praxis/v1","kind":"SandboxScen'; // truncated
    storage.setItem(SANDBOX_KEY, broken);

    useStore.getState().openSandbox();
    // the backup holds the exact old bytes …
    expect(storage.getItem(SANDBOX_BACKUP_KEY)).toBe(broken);
    expect(useStore.getState().sandboxRecovered).toBe(true);
    // … and the slot already carries the fresh scenario
    expect(storage.getItem(SANDBOX_KEY)).not.toBe(broken);
    expect(JSON.parse(storage.getItem(SANDBOX_KEY) ?? '{}').kind).toBe('SandboxScenario');

    // later autosaves never touch the backup
    useStore.getState().addBlock('mutex');
    expect(storage.getItem(SANDBOX_BACKUP_KEY)).toBe(broken);
  });

  it('a payload that fails the strict schema (extra field from a newer version) is backed up too', () => {
    const foreign = JSON.stringify({ ...emptySandbox(), extraFieldFromTheFuture: true });
    storage.setItem(SANDBOX_KEY, foreign);

    useStore.getState().openSandbox();
    expect(storage.getItem(SANDBOX_BACKUP_KEY)).toBe(foreign);
    expect(useStore.getState().sandboxRecovered).toBe(true);
  });

  it('a valid payload loads without a backup and without the warning', () => {
    useStore.getState().openSandbox();
    useStore.getState().addParameter({ id: 'n', type: 'int', default: 1 });
    useStore.getState().setParam('n', 5);
    useStore.getState().openLibrary();
    useStore.setState({ paramValues: {} });

    useStore.getState().openSandbox();
    expect(useStore.getState().paramValues['n']).toBe(5);
    expect(useStore.getState().sandboxRecovered).toBe(false);
    expect(storage.getItem(SANDBOX_BACKUP_KEY)).toBeNull();
  });
});
