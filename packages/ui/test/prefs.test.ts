// Prefs persistence (mc-54): the terms profile, the Library mode filter and
// the replay speed survive a reload through one validated praxis.prefs.v1
// record; restore runs at boot before restoreRoute, so the restored mode
// filter seeds a fresh sandbox scenario; invalid fields degrade to defaults.
import { CORE_MODES } from '@praxis/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { playback } from '../src/playback';
import { PREFS_KEY, restorePrefs, startPrefsPersistence } from '../src/prefs';
import { useStore } from '../src/store';

/** Same Record-backed stub as sandboxPersist.test.ts — node-env vitest has no DOM. */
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

// a mode that differs from the fresh-sandbox default ('concurrency') — proves
// the filter actually carries instead of coinciding with the default
const MODE = CORE_MODES.find((m) => m !== 'concurrency') ?? CORE_MODES[0];

let storage: Storage;

beforeEach(() => {
  storage = memoryStorage();
  useStore.setState({ profileId: null, modeFilter: 'all', speed: 1 });
});

describe('prefs persistence', () => {
  it('restores profile, mode filter and speed at boot', () => {
    storage.setItem(PREFS_KEY, JSON.stringify({ v: 1, profileId: 'go', modeFilter: MODE, speed: 4 }));
    restorePrefs(storage);
    const st = useStore.getState();
    expect(st.profileId).toBe('go');
    expect(st.modeFilter).toBe(MODE);
    expect(st.speed).toBe(4);
    // the replay module follows the restored speed, not just the badge
    expect(playback.speed).toBe(4);
  });

  it('the restored mode filter seeds a fresh sandbox (boot order vs restoreRoute)', () => {
    storage.setItem(PREFS_KEY, JSON.stringify({ v: 1, profileId: null, modeFilter: MODE, speed: 1 }));
    restorePrefs(storage);
    useStore.getState().openSandbox();
    expect(useStore.getState().scenario?.metadata.mode).toBe(MODE);
  });

  it('keeps defaults for invalid fields and corrupt bytes', () => {
    storage.setItem(PREFS_KEY, JSON.stringify({ v: 1, profileId: 'cobol', modeFilter: 'quantum', speed: 3 }));
    restorePrefs(storage);
    const st = useStore.getState();
    expect(st.profileId).toBeNull();
    expect(st.modeFilter).toBe('all');
    expect(st.speed).toBe(1);

    storage.setItem(PREFS_KEY, '{oops');
    expect(() => restorePrefs(storage)).not.toThrow();
    expect(useStore.getState().profileId).toBeNull();
  });

  it('missing fields keep their current values', () => {
    storage.setItem(PREFS_KEY, JSON.stringify({ v: 1, profileId: 'python' }));
    restorePrefs(storage);
    const st = useStore.getState();
    expect(st.profileId).toBe('python');
    expect(st.modeFilter).toBe('all');
    expect(st.speed).toBe(1);
  });

  it('persists pref changes and skips churn', () => {
    const writes: string[] = [];
    const spy = Object.create(storage, {
      setItem: {
        value(k: string, v: string) {
          writes.push(k);
          storage.setItem(k, v);
        },
      },
    }) as Storage;
    startPrefsPersistence(spy);

    useStore.getState().setProfile('rust');
    useStore.getState().setModeFilter(MODE);
    useStore.getState().setSpeed(2);
    const raw = storage.getItem(PREFS_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toMatchObject({ v: 1, profileId: 'rust', modeFilter: MODE, speed: 2 });

    // selection/run churn writes nothing
    const writeCount = writes.length;
    useStore.setState({ selection: null, playing: true });
    expect(writes.length).toBe(writeCount);
  });
});
