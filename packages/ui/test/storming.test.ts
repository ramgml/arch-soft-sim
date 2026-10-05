// mc-24 — event-storming workbench: sticker placement and declaration-order
// grouping (data-model § 2, § 11; architecture § 2 Sandbox).
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../src/store';

const ids = () => useStore.getState().scenario?.blocks.map((b) => b.id) ?? [];

describe('storming workbench', () => {
  beforeEach(() => {
    useStore.getState().openSandbox();
  });

  it('stormPlace is a no-op while the tool is off', () => {
    useStore.getState().stormPlace(200, 200);
    expect(useStore.getState().scenario?.blocks.length).toBe(0);
  });

  it('toggling resets the active group', () => {
    useStore.setState({ stormGroup: 'ctx-x' });
    useStore.getState().toggleStorm();
    expect(useStore.getState().storm).toBe(true);
    expect(useStore.getState().stormGroup).toBe('ctx-x');
    useStore.getState().toggleStorm();
    expect(useStore.getState().storm).toBe(false);
    expect(useStore.getState().stormGroup).toBeNull();
  });

  it('appends stickers when no group is selected', () => {
    useStore.getState().toggleStorm();
    useStore.getState().stormPlace(200, 200);
    useStore.getState().stormPlace(340, 280);
    expect(ids()).toEqual(['domain-event-1', 'domain-event-2']);
    const sticker = useStore.getState().scenario?.blocks[0];
    expect(sticker?.type).toBe('domain-event');
    expect(sticker?.x).toBe(200);
    expect(sticker?.y).toBe(200);
  });

  it('splices stickers right after the grouped bounded-context (declaration-order membership)', () => {
    useStore.getState().addBlock('bounded-context');
    useStore.getState().addBlock('source');
    useStore.getState().toggleStorm();
    useStore.getState().setStormGroup('bounded-context-1');
    useStore.getState().stormPlace(200, 200);
    expect(ids()).toEqual(['bounded-context-1', 'domain-event-3', 'source-2']);
    useStore.getState().stormPlace(240, 240);
    // each new sticker lands directly after the context, so every group member
    // still has the context as its nearest preceding bounded-context
    expect(ids()).toEqual(['bounded-context-1', 'domain-event-4', 'domain-event-3', 'source-2']);
  });

  it('ignores a stale group id (block deleted) and appends', () => {
    useStore.getState().toggleStorm();
    useStore.getState().setStormGroup('gone');
    useStore.getState().stormPlace(200, 200);
    expect(ids()).toEqual(['domain-event-1']);
  });

  it('clears the glossary palette highlight like addBlock', () => {
    useStore.setState({ paletteHit: 'bounded-context' });
    useStore.getState().toggleStorm();
    useStore.getState().stormPlace(200, 200);
    expect(useStore.getState().paletteHit).toBeNull();
  });
});
