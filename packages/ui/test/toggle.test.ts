// P3 DoD — the level-toggle control state (data-model § Level toggles):
// setToggle re-derives the working snapshot from the base snapshot (the swap
// touches only the listed blocks/edges), is idempotent, reversible, and is a
// pre-run control (refused while a run is in flight).
import { describe, expect, it } from 'vitest';
import { useStore } from '../src/store';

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
