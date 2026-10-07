// task 77 — pending-wire lifecycle: the gesture never outlives its source
// block and a broken edge (an endpoint block that no longer exists) is
// impossible. The renderer silently drops such edges — the document would
// keep them invisible forever, so the store refuses to write them at all.
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../src/store';

const st = () => useStore.getState();
const blocks = () => st().scenario?.blocks ?? [];
const edges = () => st().scenario?.edges ?? [];
const blockIds = () => blocks().map((b) => b.id);

/** Every edge endpoint resolves to a live block. */
const noBrokenEdges = (): boolean => {
  const live = new Set(blockIds());
  return edges().every((e) => live.has(e.from.block) && live.has(e.to.block));
};

describe('pending wire lifecycle', () => {
  beforeEach(() => {
    st().openSandbox();
    expect(st().pendingWire).toBeNull();
    expect(edges().length).toBe(0);
  });

  it('deleting the source block drops the gesture — completeWire adds nothing', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().select({ kind: 'block', id: 'source-1' });
    st().startWire('source-1');
    expect(st().pendingWire).toEqual({ blockId: 'source-1' });

    // the Delete key path: the source dies while its wire gesture is live
    st().deleteSelection();
    expect(blockIds()).toEqual(['sink-2']);
    expect(st().pendingWire).toBeNull();

    // a late completing click must not resurrect the gesture or write an
    // edge from the deleted block
    st().completeWire('sink-2');
    expect(edges()).toEqual([]);
    expect(st().pendingWire).toBeNull();
    expect(noBrokenEdges()).toBe(true);
  });

  it('deleting an unrelated block keeps the gesture (the source is intact)', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().addBlock('mutex');
    st().startWire('source-1');
    st().select({ kind: 'block', id: 'mutex-3' });
    st().deleteSelection();
    expect(st().pendingWire).toEqual({ blockId: 'source-1' });

    st().completeWire('sink-2');
    expect(edges().map((e) => [e.from.block, e.to.block])).toEqual([['source-1', 'sink-2']]);
  });

  it('starting a drag (cancelWire) drops the gesture', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().startWire('source-1');
    // CanvasHost calls cancelWire() when a block-body drag starts
    st().cancelWire();
    expect(st().pendingWire).toBeNull();
    st().completeWire('sink-2');
    expect(edges()).toEqual([]);
  });

  it('an undo that removes the source can never complete a broken edge', () => {
    st().addBlock('sink'); // 'sink-1' — placed first, survives the undo
    st().addBlock('source'); // 'source-2' — the gesture source, placed last
    st().startWire('source-2');
    st().undo(); // the source's placement is the top of history
    expect(blockIds()).toEqual(['sink-1']);

    st().completeWire('sink-1');
    expect(edges()).toEqual([]);
    expect(st().pendingWire).toBeNull();
    expect(noBrokenEdges()).toBe(true);
  });

  it('completeWire refuses a target that vanished mid-gesture', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().startWire('source-1');
    st().select({ kind: 'block', id: 'sink-2' });
    st().deleteSelection();
    // the gesture source is alive, so the gesture survives the deletion …
    expect(st().pendingWire).toEqual({ blockId: 'source-1' });

    // … but an edge to the deleted block is still impossible
    st().completeWire('sink-2');
    expect(edges()).toEqual([]);
    expect(st().pendingWire).toBeNull();
    expect(noBrokenEdges()).toBe(true);
  });

  it('self-wire is refused and cancels the gesture', () => {
    st().addBlock('source');
    st().startWire('source-1');
    st().completeWire('source-1');
    expect(edges()).toEqual([]);
    expect(st().pendingWire).toBeNull();
    expect(noBrokenEdges()).toBe(true);
  });
});
