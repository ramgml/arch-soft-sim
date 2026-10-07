// P3 DoD — the level-toggle control state (data-model § Level toggles):
// setToggle re-derives the working snapshot from the base snapshot (the swap
// touches only the listed blocks/edges), is idempotent, reversible, and is a
// pre-run control (refused while a run is in flight). Task 73 data loss #1: a
// switch that would discard document edits requires a confirmation and the
// switch never erases undo/redo history.
import { describe, expect, it } from 'vitest';
import type { SandboxScenario, Scenario } from '@praxis/schema';
import { useStore, visibleToggles } from '../src/store';
import { emptySandbox } from '../src/sandbox';

describe('level toggle (store)', () => {
  it('setToggle swaps the adapter without touching the domain blocks', () => {
    useStore.getState().openLevel('ports-adapters');
    const base = structuredClone(useStore.getState().scenario!);
    useStore.getState().setToggle('in-memory');
    const variant = useStore.getState().scenario!;
    // only the listed entries change; the domain side is byte-identical
    for (const id of ['src', 'repo', 'snk']) {
      expect(variant.blocks.find((b) => b.id === id), id).toStrictEqual(base.blocks.find((b) => b.id === id));
    }
    expect(variant.blocks.find((b) => b.id === 'pg')).toBeUndefined();
    expect(variant.blocks.find((b) => b.id === 'db')).toBeUndefined();
    expect(variant.blocks.find((b) => b.id === 'mem')).toMatchObject({ type: 'adapter', label: 'InMemoryAdapter' });
    expect(variant.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(useStore.getState().activeToggle).toBe('in-memory');
  });

  it('switching is idempotent and reversible from the base snapshot', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.getState().setToggle('in-memory');
    const once = structuredClone(useStore.getState().scenario!);
    useStore.getState().setToggle('in-memory');
    expect(useStore.getState().scenario).toStrictEqual(once);
    // materialized variant: a standalone snapshot, no toggles of its own
    expect(once.toggles).toEqual([]);
    useStore.getState().setToggle(null);
    expect(useStore.getState().scenario).toStrictEqual(useStore.getState().baseScenario);
    expect(useStore.getState().activeToggle).toBeNull();
  });

  it('refuses to switch while a run is in flight (§ Level toggles: before the run)', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.setState({ runStatus: 'running' });
    useStore.getState().setToggle('in-memory');
    expect(useStore.getState().activeToggle).toBeNull();
    expect(useStore.getState().scenario).toStrictEqual(useStore.getState().baseScenario);
    useStore.setState({ runStatus: null });
  });
});

// Task 73 data loss #1 — the variant switch used to wipe every edit AND the
// whole undo/redo history in one go, then autosave over the working state.
// Now: a switch that discards work is gated on a confirmation, a declined one
// changes nothing, and the switch itself is one reversible gesture.
describe('variant switch: confirmation and history (task 73 data loss #1)', () => {
  const refuse = () => false;
  const accept = () => true;
  const mustNotAsk = () => {
    throw new Error('confirmation must not be asked');
  };

  it('a switch that would discard edits asks; declining keeps scenario, selector and history', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.getState().moveBlock('src', 200, 520); // an edit the switch would discard
    const before = structuredClone(useStore.getState().scenario!);
    const undoDepth = useStore.getState().undoStack.length;
    let asked = 0;
    useStore.getState().setToggle('in-memory', () => {
      asked++;
      return refuse();
    });
    expect(asked).toBe(1);
    expect(useStore.getState().scenario).toStrictEqual(before); // nothing lost
    expect(useStore.getState().activeToggle).toBeNull();
    expect(useStore.getState().undoStack.length).toBe(undoDepth); // history untouched
  });

  it('confirming switches — and undo returns the edits AND the selector together', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.getState().moveBlock('src', 200, 520);
    const edited = structuredClone(useStore.getState().scenario!);
    const undoDepth = useStore.getState().undoStack.length;
    useStore.getState().setToggle('in-memory', accept);
    expect(useStore.getState().activeToggle).toBe('in-memory');
    expect(useStore.getState().scenario).not.toStrictEqual(edited);
    // the switch did not erase history — it recorded itself as one gesture
    expect(useStore.getState().undoStack.length).toBe(undoDepth + 1);

    useStore.getState().undo();
    expect(useStore.getState().scenario).toStrictEqual(edited); // the edits come back
    expect(useStore.getState().activeToggle).toBeNull(); // the selector rewinds too

    useStore.getState().redo();
    expect(useStore.getState().activeToggle).toBe('in-memory');
    expect(useStore.getState().scenario).not.toStrictEqual(edited);
  });

  it('an unedited workspace switches without asking', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.getState().setToggle('in-memory', mustNotAsk);
    expect(useStore.getState().activeToggle).toBe('in-memory');
  });

  it('re-selecting the active variant is a no-op — no prompt, no history entry', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.getState().setToggle('in-memory', mustNotAsk);
    const depth = useStore.getState().undoStack.length;
    useStore.getState().setToggle('in-memory', mustNotAsk);
    expect(useStore.getState().undoStack.length).toBe(depth);
    expect(useStore.getState().activeToggle).toBe('in-memory');
    useStore.getState().setToggle(null, mustNotAsk);
    useStore.getState().setToggle(null, mustNotAsk);
    expect(useStore.getState().activeToggle).toBeNull();
    expect(useStore.getState().undoStack.length).toBe(depth + 1); // base switch = one gesture
  });

  it('a switch keeps the redo stack reachable (не стирает undo/redo)', () => {
    useStore.getState().openLevel('ports-adapters');
    useStore.getState().addBlock('mutex');
    useStore.getState().undo(); // pristine document again, redo pending
    expect(useStore.getState().redoStack.length).toBe(1);
    useStore.getState().setToggle('in-memory', mustNotAsk); // pristine → no prompt
    expect(useStore.getState().redoStack.length).toBe(1); // not erased by the switch
    useStore.getState().redo();
    // 5 authored blocks in ports-adapters → the placed block is mutex-6
    expect(useStore.getState().scenario?.blocks.map((b) => b.id)).toContain('mutex-6');
  });
});

// openShared regression — the Variant selector is a level-workspace control
// only. openShared (share links, YAML import, community) must drop the
// level-toggle state: a stale baseScenario/activeToggle used to render a
// foreign Variant dropdown in the shared workspace, and selecting a variant
// replaced the user's shared/imported snapshot with a variant of the
// previously visited level (applyToggle over the stale base) — silent loss of
// work.
describe('shared workspace vs level toggles (openShared regression)', () => {
  /** A user-owned snapshot (share/import) — distinct from any level variant. */
  function importedSandbox(): SandboxScenario {
    return {
      ...emptySandbox(),
      metadata: { ...emptySandbox().metadata, id: 'imported', title: 'Imported' },
      blocks: [{ id: 'source-1', type: 'source', x: 80, y: 200, params: {} }],
    };
  }

  /** The bug reproduction: visit a level with toggles, pick a variant, then
   *  open a shared/imported snapshot on top of that state. Returns the shared
   *  snapshot and the stale level variant that must never resurface. */
  function openSharedAfterToggledLevel(): { shared: SandboxScenario; staleVariant: Scenario } {
    useStore.getState().openLevel('ports-adapters');
    // contrast: on the level route the selector is visible
    expect(visibleToggles(useStore.getState()).map((t) => t.id)).toEqual(['in-memory']);
    useStore.getState().setToggle('in-memory');
    const staleVariant = structuredClone(useStore.getState().scenario!);
    const shared = importedSandbox();
    useStore.getState().openShared({ scenario: structuredClone(shared), params: {}, seed: 7 });
    return { shared, staleVariant };
  }

  it('openShared resets baseScenario/activeToggle — the selector is hidden', () => {
    openSharedAfterToggledLevel();
    const st = useStore.getState();
    expect(st.route).toStrictEqual({ view: 'workspace', kind: 'shared' });
    expect(st.baseScenario).toBeNull();
    expect(st.activeToggle).toBeNull();
    // no level toggles on a shared route → no Variant selector is rendered
    expect(visibleToggles(st)).toEqual([]);
  });

  it('setToggle cannot replace the shared snapshot with a stale level variant', () => {
    const { shared, staleVariant } = openSharedAfterToggledLevel();
    const st = useStore.getState();
    expect(st.scenario).toStrictEqual(shared);
    st.setToggle('in-memory');
    st.setToggle(null);
    const after = useStore.getState();
    // the user's shared/imported snapshot is untouched — never swapped for
    // the old level's variant (or its base document)
    expect(after.scenario).toStrictEqual(shared);
    expect(after.scenario).not.toStrictEqual(staleVariant);
    expect(after.activeToggle).toBeNull();
  });
});
