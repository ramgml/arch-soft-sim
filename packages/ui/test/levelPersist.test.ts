// Companion #44 — level working-state persistence: a level workspace
// autosaves scenario + paramValues + activeToggle per levelId and openLevel
// restores it (a reload no longer looks like a reset). Restore is validated
// (record schema + level id in CONTENT); broken or stale bytes fall back to the
// authored snapshot WITHOUT being deleted — only the explicit «Reset level»
// removes them. Storage volume is LRU-capped.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LEVEL_INDEX_KEY,
  LEVEL_SNAPSHOT_LIMIT,
  clearLevelSnapshot,
  levelSnapshotKey,
  loadLevelSnapshot,
  saveLevelSnapshot,
} from '../src/levelPersist';
import { useStore } from '../src/store';
import { CONTENT } from '../src/content';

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
  });
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('level working-state persistence', () => {
  it('saves the working state on mutations and restores it in openLevel', () => {
    useStore.getState().openLevel('worker-pool');
    // opening is a load — nothing to restore and nothing to write
    expect(storage.getItem(levelSnapshotKey('worker-pool'))).toBeNull();

    // the working state: moved block, added block + edge, fault, param value
    useStore.getState().moveBlock('q', 400, 300);
    useStore.getState().addBlock('mutex');
    useStore.getState().startWire('pool');
    useStore.getState().completeWire('mutex-5');
    useStore.getState().addFault({ at: 1_000_000, action: 'service-down', target: 'pool' });
    useStore.getState().setParam('workers', 16);

    const raw = storage.getItem(levelSnapshotKey('worker-pool'));
    expect(raw).not.toBeNull();
    const record = JSON.parse(raw as string);
    expect(record.levelId).toBe('worker-pool');
    expect(record.activeToggle).toBeNull();
    expect(JSON.parse(storage.getItem(LEVEL_INDEX_KEY) as string)).toContain('worker-pool');

    // "reload": openLevel restores the working state instead of the authored one
    useStore.getState().openLevel('worker-pool');
    const st = useStore.getState();
    expect(st.scenario!.blocks.find((b) => b.id === 'q')).toMatchObject({ x: 400, y: 300 });
    expect(st.scenario!.blocks.some((b) => b.id === 'mutex-5')).toBe(true);
    expect(st.scenario!.edges).toHaveLength(4);
    expect(st.scenario!.faults).toHaveLength(1);
    expect(st.paramValues.workers).toBe(16);
    expect(st.activeToggle).toBeNull();
  });

  it('restores the active toggle; restore and toggle switching stay idempotent', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.getState().setToggle('in-memory');
    const variant = structuredClone(useStore.getState().scenario!);
    expect(variant.toggles).toEqual([]); // materialized variant (§ Level toggles)

    // "reload" — the toggle selection is part of the working state
    useStore.getState().openLevel('ports-adapters');
    expect(useStore.getState().activeToggle).toBe('in-memory');
    expect(useStore.getState().scenario).toStrictEqual(variant);
    // restoring twice yields the identical state (idempotent restore)
    useStore.getState().openLevel('ports-adapters');
    expect(useStore.getState().scenario).toStrictEqual(variant);
    // re-selecting the active variant is still idempotent (§ Level toggles)
    useStore.getState().setToggle('in-memory');
    const once = structuredClone(useStore.getState().scenario!);
    useStore.getState().setToggle('in-memory');
    expect(useStore.getState().scenario).toStrictEqual(once);
    expect(useStore.getState().activeToggle).toBe('in-memory');
  });

  it('falls back to the authored snapshot for broken bytes without deleting them', () => {
    const key = levelSnapshotKey('worker-pool');
    storage.setItem(key, '{not json');
    useStore.getState().openLevel('worker-pool');
    expect(useStore.getState().scenario).toStrictEqual(CONTENT.levels.get('worker-pool'));
    expect(useStore.getState().activeToggle).toBeNull();
    expect(useStore.getState().paramValues).toEqual({ workers: 4, mean: 100000 });
    // the bytes survive — only «Reset level» (the confirmation) deletes them
    expect(storage.getItem(key)).toBe('{not json');
    // non-edit store churn must not clobber them either
    useStore.getState().select({ kind: 'block', id: 'q' });
    expect(storage.getItem(key)).toBe('{not json');
  });

  it('falls back to the authored snapshot for stale records without deleting them', () => {
    const authored = CONTENT.levels.get('ports-adapters')!;
    const key = levelSnapshotKey('ports-adapters');
    // a toggle the authored document no longer defines — stale after a content change
    storage.setItem(key, JSON.stringify({ v: 1, levelId: 'ports-adapters', scenario: authored, paramValues: {}, activeToggle: 'gone-variant' }));
    useStore.getState().openLevel('ports-adapters');
    expect(useStore.getState().scenario).toStrictEqual(authored);
    expect(useStore.getState().activeToggle).toBeNull();
    expect(JSON.parse(storage.getItem(key) as string).activeToggle).toBe('gone-variant');

    // a snapshot of ANOTHER level's document — stale
    const key2 = levelSnapshotKey('worker-pool');
    storage.setItem(key2, JSON.stringify({ v: 1, levelId: 'worker-pool', scenario: CONTENT.levels.get('races-and-locks'), paramValues: {}, activeToggle: null }));
    useStore.getState().openLevel('worker-pool');
    expect(useStore.getState().scenario).toStrictEqual(CONTENT.levels.get('worker-pool'));
    expect(storage.getItem(key2)).not.toBeNull(); // bytes kept
  });

  it('refuses snapshots for levels that are not in CONTENT', () => {
    saveLevelSnapshot('some-pack/removed-level', {
      scenario: structuredClone(CONTENT.levels.get('worker-pool')!),
      paramValues: {},
      activeToggle: null,
    });
    expect(loadLevelSnapshot('some-pack/removed-level', storage)).toBeNull();
    expect(loadLevelSnapshot('no-such-level', storage)).toBeNull();
  });

  it('«Reset level» returns to the authored snapshot and clears the key', () => {
    useStore.getState().openLevel('worker-pool');
    useStore.getState().moveBlock('q', 400, 300);
    useStore.getState().setParam('workers', 16);
    const key = levelSnapshotKey('worker-pool');
    expect(storage.getItem(key)).not.toBeNull();

    useStore.getState().resetLevel();
    expect(useStore.getState().scenario).toStrictEqual(CONTENT.levels.get('worker-pool'));
    expect(useStore.getState().paramValues).toEqual({ workers: 4, mean: 100000 });
    expect(useStore.getState().activeToggle).toBeNull();
    expect(storage.getItem(key)).toBeNull(); // «Reset level» cleans the key
    expect(JSON.parse(storage.getItem(LEVEL_INDEX_KEY) as string)).not.toContain('worker-pool');
    // the cleared key stays cleared — non-edit store changes never resurrect it
    useStore.getState().select({ kind: 'block', id: 'q' });
    expect(storage.getItem(key)).toBeNull();
  });

  it('caps the stored levels with LRU eviction', () => {
    const snap = {
      scenario: structuredClone(CONTENT.levels.get('worker-pool')!),
      paramValues: {},
      activeToggle: null,
    };
    for (let i = 0; i <= LEVEL_SNAPSHOT_LIMIT; i++) saveLevelSnapshot(`lvl-${i}`, snap);
    expect(storage.getItem(levelSnapshotKey('lvl-0'))).toBeNull(); // least recently saved — evicted
    expect(storage.getItem(levelSnapshotKey(`lvl-${LEVEL_SNAPSHOT_LIMIT}`))).not.toBeNull();
    // re-saving refreshes recency: lvl-1 survives the next save, lvl-2 does not
    saveLevelSnapshot('lvl-1', snap);
    saveLevelSnapshot('lvl-next', snap);
    expect(storage.getItem(levelSnapshotKey('lvl-1'))).not.toBeNull();
    expect(storage.getItem(levelSnapshotKey('lvl-2'))).toBeNull();
  });

  it('clearLevelSnapshot removes the bytes and the index entry (explicit reset only)', () => {
    saveLevelSnapshot('worker-pool', {
      scenario: structuredClone(CONTENT.levels.get('worker-pool')!),
      paramValues: {},
      activeToggle: null,
    });
    expect(storage.getItem(levelSnapshotKey('worker-pool'))).not.toBeNull();
    clearLevelSnapshot('worker-pool');
    expect(storage.getItem(levelSnapshotKey('worker-pool'))).toBeNull();
    expect(JSON.parse(storage.getItem(LEVEL_INDEX_KEY) as string)).not.toContain('worker-pool');
  });

  it('the LRU cap covers every core level — a full playthrough never evicts (task 73 #4)', () => {
    const snap = {
      scenario: structuredClone(CONTENT.levels.get('worker-pool')!),
      paramValues: {},
      activeToggle: null,
    };
    const ids = [...CONTENT.levels.keys()];
    expect(LEVEL_SNAPSHOT_LIMIT).toBeGreaterThanOrEqual(19); // LRU >= 19 (task 73 #4)
    expect(LEVEL_SNAPSHOT_LIMIT).toBeGreaterThanOrEqual(ids.length); // …and every core level fits
    for (const id of ids) {
      expect(saveLevelSnapshot(id, snap, storage)).toEqual([]); // nothing evicted on the way
    }
    for (const id of ids) {
      expect(storage.getItem(levelSnapshotKey(id))).not.toBeNull();
    }
    expect(JSON.parse(storage.getItem(LEVEL_INDEX_KEY) as string)).toHaveLength(ids.length);
  });

  it('an eviction above the cap warns and is reported — never silent (task 73 #4)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const snap = {
        scenario: structuredClone(CONTENT.levels.get('worker-pool')!),
        paramValues: {},
        activeToggle: null,
      };
      for (let i = 0; i < LEVEL_SNAPSHOT_LIMIT; i++) saveLevelSnapshot(`lvl-${i}`, snap, storage);
      const evicted = saveLevelSnapshot('lvl-overflow', snap, storage);
      expect(evicted).toEqual(['lvl-0']); // least recently saved — and told about
      expect(storage.getItem(levelSnapshotKey('lvl-0'))).toBeNull();
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});
