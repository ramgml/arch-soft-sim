// Route persistence (mc-44): a reload restores the last route instead of
// dropping the learner back into the Library. Precedent: the sandbox autosave
// (praxis.sandbox.v1). The record stores only the route kind (+ levelId);
// restoring goes through the regular openLevel/openSandbox/openGlossary/openShared
// actions so scenario/baseScenario/paramValues are rebuilt the same way as on
// a normal click. Share links (`#s=…`, architecture § 6) outrank the persisted
// route; a `shared` route restores from its own session slot (sharedPersist,
// task 73 #2) and a missing/broken session record self-heals to the Library.
import { CONTENT } from './content';
import { loadSharedState } from './sharedPersist';
import { useStore } from './store';

export const ROUTE_KEY = 'praxis.route.v1';

type PersistedRoute =
  | { kind: 'level'; levelId: string }
  | { kind: 'sandbox' }
  | { kind: 'glossary' }
  | { kind: 'shared' };

function isPersistedRoute(v: unknown): v is PersistedRoute {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  if (r.kind === 'sandbox' || r.kind === 'glossary' || r.kind === 'shared') return true;
  return r.kind === 'level' && typeof r.levelId === 'string' && r.levelId.length > 0;
}

/** Subscribe to route changes; writes only on actual route transitions.
 *  Library clears the record (a deliberate trip home must survive reload).
 *  `storage` is injectable (unit tests pass a memory stub). */
export function startRoutePersistence(storage: Storage = globalThis.localStorage): void {
  useStore.subscribe((s, prev) => {
    if (s.route === prev.route) return;
    const r = s.route;
    let record: PersistedRoute | null = null;
    if (r.view === 'workspace' && r.kind === 'level') record = { kind: 'level', levelId: r.levelId };
    else if (r.view === 'workspace' && r.kind === 'sandbox') record = { kind: 'sandbox' };
    else if (r.view === 'workspace' && r.kind === 'shared') record = { kind: 'shared' };
    else if (r.view === 'glossary') record = { kind: 'glossary' };
    try {
      if (record) storage.setItem(ROUTE_KEY, JSON.stringify(record));
      else storage.removeItem(ROUTE_KEY);
    } catch {
      // storage unavailable (private mode) — route persistence is best-effort
    }
  });
}

/** Restore the persisted route at startup: after restoreInstalledPacks() (pack
 *  levels must be registered) and before the first render; a no-op when a
 *  share link owns the location. Corrupted records self-heal to the Library. */
export function restoreRoute(storage: Storage = globalThis.localStorage, locationHash: string = globalThis.window?.location.hash ?? ''): void {
  if (locationHash.startsWith('#s=')) return;
  let raw: string | null = null;
  try {
    raw = storage.getItem(ROUTE_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    try {
      storage.removeItem(ROUTE_KEY);
    } catch {
      /* ignore */
    }
    return;
  }
  if (!isPersistedRoute(parsed)) {
    try {
      storage.removeItem(ROUTE_KEY);
    } catch {
      /* ignore */
    }
    return;
  }
  const actions = useStore.getState();
  if (parsed.kind === 'level') {
    // openLevel is a no-op for an unregistered id (pack removed) — Library stays
    actions.openLevel(parsed.levelId);
  } else if (parsed.kind === 'sandbox') {
    actions.openSandbox();
  } else if (parsed.kind === 'shared') {
    // task 73 #2: the shared session (import / share snapshot) lives in its
    // own slot — a missing or broken record self-heals to the Library (only
    // the route record is dropped; the shared bytes stay recoverable)
    const shared = loadSharedState(storage);
    if (shared) actions.openShared(shared);
    else {
      try {
        storage.removeItem(ROUTE_KEY);
      } catch {
        /* ignore */
      }
    }
  } else {
    actions.openGlossary();
  }
}
