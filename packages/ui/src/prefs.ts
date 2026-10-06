// UI preferences persistence (praxis.prefs.v1): the active terminology profile
// (data-model § 9), the Library mode filter and the playback speed survive a
// reload. Precedents: praxis.locale (i18n.ts initLocale) and praxis.route.v1
// (routePersist.ts) — restore before the first render, write on change, all
// storage access best-effort and injectable for unit tests.
import { useStore } from './store';
import { safeStorage } from './packs';
import type { StorageLike } from './packs';
import { PROFILE_IDS } from './profiles';

export const PREFS_KEY = 'praxis.prefs.v1';

export interface Prefs {
  /** Active language profile (data-model § 9); null = raw ids. */
  profileId: string | null;
  /** Library level-list filter: 'all' or one of the six core modes. */
  modeFilter: string;
  /** Playback speed multiplier (RunControls). */
  speed: number;
}

const DEFAULT_PREFS: Prefs = { profileId: null, modeFilter: 'all', speed: 1 };

/** Tolerant reader — a corrupted or outdated payload degrades field by field
 *  (one bad field never discards the rest). */
export function readPrefs(storage: StorageLike | null = safeStorage()): Prefs {
  const prefs: Prefs = { ...DEFAULT_PREFS };
  if (!storage) return prefs;
  let raw: string | null = null;
  try {
    raw = storage.getItem(PREFS_KEY);
  } catch {
    return prefs;
  }
  if (!raw) return prefs;
  try {
    const doc = JSON.parse(raw) as Record<string, unknown>;
    // a profile that no longer exists (removed pack) degrades to raw ids
    if (typeof doc.profileId === 'string' && (PROFILE_IDS as readonly string[]).includes(doc.profileId)) {
      prefs.profileId = doc.profileId;
    }
    if (typeof doc.modeFilter === 'string' && doc.modeFilter.length > 0) prefs.modeFilter = doc.modeFilter;
    if (typeof doc.speed === 'number' && Number.isFinite(doc.speed) && doc.speed > 0) prefs.speed = doc.speed;
  } catch {
    // corrupted payload — the defaults stand
  }
  return prefs;
}

export function writePrefs(storage: StorageLike | null, prefs: Prefs): void {
  if (!storage) return;
  try {
    storage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // storage unavailable/full — preference persistence is best-effort
  }
}

/** Restore the persisted preferences at startup (before the first render and
 *  before restoreRoute — a fresh sandbox picks up the restored mode filter). */
export function restorePrefs(storage: StorageLike | null = safeStorage()): void {
  const prefs = readPrefs(storage);
  const st = useStore.getState();
  st.setProfile(prefs.profileId);
  st.setModeFilter(prefs.modeFilter);
  st.setSpeed(prefs.speed);
}

/** Subscribe to preference changes and persist them (the routePersist shape:
 *  writes only when one of the fields actually changed). Returns the
 *  unsubscribe handle. */
export function startPrefsPersistence(storage: StorageLike | null = safeStorage()): () => void {
  return useStore.subscribe((s, prev) => {
    if (s.profileId === prev.profileId && s.modeFilter === prev.modeFilter && s.speed === prev.speed) return;
    writePrefs(storage, { profileId: s.profileId, modeFilter: s.modeFilter, speed: s.speed });
  });
}
