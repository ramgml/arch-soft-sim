// Prefs persistence (mc-54): the terms profile (data-model § 9), the Library
// mode filter, the Library tab (task 83 #1) and the replay speed used to reset
// on every reload — after one the block labels fell back to raw ids and the
// Library showed all tracks again. One validated record (praxis.prefs.v1), the
// route-persistence pattern (routePersist.ts): a subscribe-to-write +
// restore-at-boot pair with injectable storage (unit tests pass a memory stub).
//
// Boot order matters: restorePrefs() runs BEFORE restoreRoute() (main.tsx) —
// openSandbox seeds a fresh scenario's metadata.mode from the mode filter, so
// the restored sandbox route must already see the restored filter. Per-field
// validation: an unknown profile id (content no longer registered) or an
// off-list speed degrades to the default instead of poisoning the UI.
import { CORE_MODES } from '@praxis/schema';
import { PLAYBACK_SPEEDS } from './playback';
import { profileById } from './profiles';
import { useStore } from './store';

export const PREFS_KEY = 'praxis.prefs.v1';

const PREFS_VERSION = 1;

/** Subscribe to pref changes; writes only when a pref actually changed.
 *  Best-effort — storage unavailable (private mode) keeps the session
 *  usable, the next successful write persists the full record. */
export function startPrefsPersistence(storage: Storage = globalThis.localStorage): void {
  useStore.subscribe((s, prev) => {
    if (
      s.profileId === prev.profileId &&
      s.modeFilter === prev.modeFilter &&
      s.speed === prev.speed &&
      s.libraryTab === prev.libraryTab
    )
      return;
    try {
      storage.setItem(
        PREFS_KEY,
        JSON.stringify({ v: PREFS_VERSION, profileId: s.profileId, modeFilter: s.modeFilter, speed: s.speed, libraryTab: s.libraryTab }),
      );
    } catch {
      // storage unavailable — prefs persistence is best-effort
    }
  });
}

/** Restore the persisted prefs at startup: before the first render (and before
 *  restoreRoute — see the boot-order note above). Corrupted records are
 *  ignored, not deleted: the store keeps its defaults and the next pref
 *  change rewrites the whole record anyway. */
export function restorePrefs(storage: Storage = globalThis.localStorage): void {
  let raw: string | null = null;
  try {
    raw = storage.getItem(PREFS_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  if (typeof parsed !== 'object' || parsed === null) return;
  const r = parsed as Record<string, unknown>;
  if (typeof r.profileId === 'string' && profileById(r.profileId)) useStore.setState({ profileId: r.profileId });
  if (typeof r.modeFilter === 'string' && (r.modeFilter === 'all' || (CORE_MODES as readonly string[]).includes(r.modeFilter))) {
    useStore.setState({ modeFilter: r.modeFilter });
  }
  if (typeof r.speed === 'number' && (PLAYBACK_SPEEDS as number[]).includes(r.speed)) useStore.getState().setSpeed(r.speed);
  if (r.libraryTab === 'library' || r.libraryTab === 'community') useStore.setState({ libraryTab: r.libraryTab });
}
