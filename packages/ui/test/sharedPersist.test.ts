// Task 73 data loss #2 — a shared/imported workspace (share link, YAML
// import, community open) used to persist nowhere: the route record dropped
// `shared` routes and the autosave subscriptions filtered them out, so F5
// threw the session away. Now the § 6 triple (scenario + params + seed)
// autosaves to praxis.shared.v1 on open and on every change, route
// persistence restores it, and an edit consumes a stale `#s=` fragment (the
// link would otherwise re-open its ORIGINAL payload on reload and clobber the
// record). A plain link open keeps its URL — share links still outrank.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dumpScenario } from '@praxis/schema';
import type { SandboxScenario } from '@praxis/schema';
import { ROUTE_KEY, restoreRoute, startRoutePersistence } from '../src/routePersist';
import { SHARED_KEY, consumeShareFragment, loadSharedState, saveSharedState } from '../src/sharedPersist';
import { useStore } from '../src/store';
import { emptySandbox } from '../src/sandbox';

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

/** A user-owned snapshot (import) with a valid § 6 chain source → service → sink. */
function importedDoc(): SandboxScenario {
  const doc = emptySandbox();
  doc.metadata.id = 'imported';
  doc.metadata.title = 'Imported';
  doc.blocks = [
    { id: 'source-1', type: 'source', x: 80, y: 200, params: {} },
    { id: 'service-2', type: 'service', x: 300, y: 200, params: {} },
    { id: 'sink-3', type: 'sink', x: 520, y: 200, params: {} },
  ];
  doc.edges = [
    { id: 'e1', from: { block: 'source-1', port: 'out' }, to: { block: 'service-2', port: 'in' }, delay: 0 },
    { id: 'e2', from: { block: 'service-2', port: 'out' }, to: { block: 'sink-3', port: 'in' }, delay: 0 },
  ];
  return doc;
}

/** Browser stub for the share-fragment consumption (node vitest has no DOM). */
function stubWindow(hash: string): { replaced: string[]; restore: () => void } {
  const replaced: string[] = [];
  const prev = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    location: { hash, pathname: '/', search: '' },
    history: { replaceState: (_s: unknown, _t: string, url: string) => void replaced.push(url) },
  };
  return { replaced, restore: () => void ((globalThis as { window?: unknown }).window = prev) };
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
    seed: 0,
  });
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('shared/imported workspace persistence', () => {
  it('an imported scenario persists on open and survives a reload (F5)', () => {
    startRoutePersistence(storage);
    const res = useStore.getState().importScenario(dumpScenario(importedDoc()));
    expect(res.ok).toBe(true);
    expect(useStore.getState().route).toEqual({ view: 'workspace', kind: 'shared' });

    // the session record is written on open — an untouched import survives too
    const shared = storage.getItem(SHARED_KEY);
    expect(shared).not.toBeNull();
    expect(storage.getItem(ROUTE_KEY)).toBe(JSON.stringify({ kind: 'shared' }));

    // "F5": the route record + the session slot restore the workspace directly
    const reloaded = memoryStorage({
      [ROUTE_KEY]: storage.getItem(ROUTE_KEY) as string,
      [SHARED_KEY]: shared as string,
    });
    restoreRoute(reloaded);
    const st = useStore.getState();
    expect(st.route).toEqual({ view: 'workspace', kind: 'shared' });
    expect(st.scenario?.blocks.map((b) => b.id)).toEqual(['source-1', 'service-2', 'sink-3']);
  });

  it('edits, params and the seed land in the record and restore with it', () => {
    startRoutePersistence(storage);
    useStore.getState().importScenario(dumpScenario(importedDoc()));
    useStore.getState().addBlock('mutex');
    useStore.getState().setSeed(4242);

    const record = JSON.parse(storage.getItem(SHARED_KEY) as string);
    expect(record.scenario.blocks.map((b: { id: string }) => b.id)).toContain('mutex-4');
    expect(record.seed).toBe(4242);

    // "F5" — the restored session is the EDITED one
    const reloaded = memoryStorage({
      [ROUTE_KEY]: storage.getItem(ROUTE_KEY) as string,
      [SHARED_KEY]: storage.getItem(SHARED_KEY) as string,
    });
    restoreRoute(reloaded);
    const st = useStore.getState();
    expect(st.scenario?.blocks.map((b) => b.id)).toContain('mutex-4');
    expect(st.seed).toBe(4242);
  });

  it('a link open keeps its URL; the first edit consumes the stale fragment', () => {
    const win = stubWindow('#s=s1.stale');
    try {
      useStore.getState().openShared({ scenario: importedDoc(), params: {}, seed: 3 });
      // the load seeds the record but must not consume the user's link
      expect(storage.getItem(SHARED_KEY)).not.toBeNull();
      expect(win.replaced).toEqual([]);

      // an edit diverges the session from the fragment: persisted first, then
      // the link is consumed so reload restores the record, not the original
      useStore.getState().addBlock('mutex');
      expect(win.replaced).toEqual(['/']);
      expect(JSON.parse(storage.getItem(SHARED_KEY) as string).scenario.blocks).toHaveLength(4);
    } finally {
      win.restore();
    }
  });

  it('a route without a #s= fragment never touches the URL', () => {
    const win = stubWindow('');
    try {
      useStore.getState().openShared({ scenario: importedDoc(), params: {}, seed: 3 });
      useStore.getState().addBlock('mutex');
      expect(win.replaced).toEqual([]);
    } finally {
      win.restore();
    }
    // and outside the browser the consumption is a no-op, not a crash
    consumeShareFragment();
  });

  it('a record with a foreign version or a broken seed restores nothing and keeps its bytes', () => {
    const scenario = importedDoc();
    for (const raw of [
      JSON.stringify({ v: 2, scenario, params: {}, seed: 0 }),
      JSON.stringify({ v: 1, scenario, params: {}, seed: -5 }),
      JSON.stringify({ v: 1, scenario, params: {}, seed: 1.5 }),
      '{broken',
    ]) {
      const s = memoryStorage({ [SHARED_KEY]: raw });
      expect(loadSharedState(s)).toBeNull();
      expect(s.getItem(SHARED_KEY)).toBe(raw); // never deleted here
    }
  });

  it('saveSharedState reports failure so a share fragment can stay as fallback', () => {
    const broken = {
      getItem: () => null,
      setItem: () => {
        throw new Error('storage full');
      },
    } as unknown as Storage;
    expect(saveSharedState({ scenario: importedDoc(), params: {}, seed: 1 }, broken)).toBe(false);
    expect(loadSharedState(broken)).toBeNull();
  });
});
