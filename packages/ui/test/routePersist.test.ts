// mc-44 — route persistence: a reload restores level/sandbox/glossary through
// the regular open* actions; corrupted storage self-heals to the Library; an
// unregistered level id (removed pack) stays in the Library; a share fragment
// (#s=…) outranks the persisted route and `shared` routes are not persisted.
import { beforeEach, describe, expect, it } from 'vitest';
import { ROUTE_KEY, restoreRoute, startRoutePersistence } from '../src/routePersist';
import { useStore } from '../src/store';

/** Same shape as the packs test memory stub — node-env vitest has no DOM. */
function memoryStorage(initial: Record<string, string> = {}): Storage {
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
  };
}

function route() {
  return useStore.getState().route;
}

let storage: Storage;

beforeEach(() => {
  storage = memoryStorage();
  useStore.setState({ route: { view: 'library' } });
});

describe('route persistence', () => {
  it('restores a level route through openLevel after a reload', () => {
    startRoutePersistence(storage);
    useStore.getState().openLevel('sequential-processing');
    expect(storage.getItem(ROUTE_KEY)).toBe(JSON.stringify({ kind: 'level', levelId: 'sequential-processing' }));
    // the record the subscriber wrote is what a reload finds on disk
    const saved = storage.getItem(ROUTE_KEY) as string;
    storage = memoryStorage({ [ROUTE_KEY]: saved });
    restoreRoute(storage);
    expect(route()).toEqual({ view: 'workspace', kind: 'level', levelId: 'sequential-processing' });
    expect(useStore.getState().scenario?.metadata.id).toBe('sequential-processing');
  });

  it('restores the sandbox with its autosaved scenario after a reload', () => {
    startRoutePersistence(storage);
    useStore.getState().openSandbox();
    const saved = storage.getItem(ROUTE_KEY) as string;
    storage = memoryStorage({ [ROUTE_KEY]: saved });
    restoreRoute(storage);
    expect(route()).toEqual({ view: 'workspace', kind: 'sandbox' });
  });

  it('restores the glossary view after a reload', () => {
    startRoutePersistence(storage);
    useStore.getState().openGlossary();
    const saved = storage.getItem(ROUTE_KEY) as string;
    storage = memoryStorage({ [ROUTE_KEY]: saved });
    restoreRoute(storage);
    expect(route()).toEqual({ view: 'glossary' });
  });

  it('a deliberate trip to the Library clears the record', () => {
    startRoutePersistence(storage);
    useStore.getState().openLevel('sequential-processing');
    expect(storage.getItem(ROUTE_KEY)).not.toBeNull();
    useStore.setState({ route: { view: 'library' } });
    expect(storage.getItem(ROUTE_KEY)).toBeNull();
  });

  it('self-heals corrupted storage to the Library', () => {
    storage = memoryStorage({ [ROUTE_KEY]: '{not json' });
    restoreRoute(storage);
    expect(route()).toEqual({ view: 'library' });
    expect(storage.getItem(ROUTE_KEY)).toBeNull();
  });

  it('stays in the Library for an unregistered level id (removed pack)', () => {
    storage = memoryStorage({ [ROUTE_KEY]: JSON.stringify({ kind: 'level', levelId: 'some-pack/removed-level' }) });
    restoreRoute(storage);
    expect(route()).toEqual({ view: 'library' });
  });

  it('a share fragment outranks the persisted route', () => {
    storage = memoryStorage({ [ROUTE_KEY]: JSON.stringify({ kind: 'level', levelId: 'sequential-processing' }) });
    restoreRoute(storage, '#s=ZXhhbXBsZQ');
    expect(route()).toEqual({ view: 'library' });
  });

  it('never persists a shared route', () => {
    startRoutePersistence(storage);
    useStore.setState({ route: { view: 'workspace', kind: 'shared' } });
    expect(storage.getItem(ROUTE_KEY)).toBeNull();
    useStore.setState({ route: { view: 'workspace', kind: 'level', levelId: 'sequential-processing' } });
    expect(storage.getItem(ROUTE_KEY)).not.toBeNull();
  });
});
