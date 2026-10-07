// mc-60 — undo/redo in the scenario editor: one gesture = one reversible
// command; history dies on any load or run start.
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../src/store';

const st = () => useStore.getState();
const blocks = () => st().scenario?.blocks ?? [];
const edges = () => st().scenario?.edges ?? [];

describe('undo/redo', () => {
  beforeEach(() => {
    st().openSandbox();
    expect(st().undoStack.length).toBe(0);
  });

  it('undoes place → wire → delete edge one step at a time, redo restores', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().startWire('source-1');
    st().completeWire('sink-2');
    expect(edges().length).toBe(1);
    st().select({ kind: 'edge', id: 'e1' });
    st().deleteSelection();
    expect(edges().length).toBe(0);
    expect(blocks().length).toBe(2);

    // four gestures: add source, add sink, wire, delete edge
    expect(st().undoStack.length).toBe(4);
    st().undo();
    expect(edges().length).toBe(1);
    expect(blocks().length).toBe(2);
    st().undo();
    expect(edges().length).toBe(0);
    expect(blocks().length).toBe(2);
    st().undo();
    expect(blocks().length).toBe(1);
    st().undo();
    expect(blocks().length).toBe(0);

    st().redo();
    expect(blocks().map((b) => b.id)).toEqual(['source-1']);
    st().redo();
    // uniqueBlockId counts placed blocks: source-1 occupied slot 1
    expect(blocks().map((b) => b.id)).toEqual(['source-1', 'sink-2']);
    st().redo();
    expect(edges().map((e) => e.id)).toEqual(['e1']);
    st().redo();
    expect(edges().length).toBe(0);
    expect(st().undoStack.length).toBe(4);
    expect(st().redoStack.length).toBe(0);
  });

  it('a whole drag collapses into one entry', () => {
    st().addBlock('source');
    const before = blocks()[0];
    // CanvasHost: pointerdown on a block → begin, moves → moveBlock, up → commit
    st().beginEdit();
    st().moveBlock('source-1', 300, 200);
    st().moveBlock('source-1', 400, 300);
    st().commitEdit();
    expect(blocks()[0]).toMatchObject({ x: 400, y: 300 });

    expect(st().undoStack.length).toBe(2); // place + the whole drag
    st().undo();
    expect(blocks()[0]).toMatchObject({ x: before.x, y: before.y });
    st().redo();
    expect(blocks()[0]).toMatchObject({ x: 400, y: 300 });
  });

  it('a click without move records nothing', () => {
    st().addBlock('source');
    st().beginEdit();
    st().commitEdit(); // document unchanged
    expect(st().undoStack.length).toBe(1); // only the place
    st().undo();
    expect(blocks().length).toBe(0);
  });

  it('a new command after undo forks history (redo stack drops)', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().undo();
    expect(st().redoStack.length).toBe(1);
    st().addBlock('queue');
    expect(st().redoStack.length).toBe(0);
    st().undo();
    st().undo();
    expect(blocks().map((b) => b.id)).toEqual([]);
  });

  it('history dies on level load (run boundary is covered by e2e — jsdom has no Worker)', () => {
    st().addBlock('source');
    st().openLevel('sequential-processing');
    expect(st().undoStack.length).toBe(0);
    expect(st().redoStack.length).toBe(0);
    expect(st().gestureBefore).toBeNull();
  });

  it('undo → redo → undo restores the same document (regression: redo pushed the pre-redo state as the undo target)', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().startWire('source-1');
    st().completeWire('sink-2');
    st().select({ kind: 'edge', id: 'e1' });
    st().deleteSelection();
    st().undo(); // edge back
    expect(edges().length).toBe(1);
    st().redo(); // edge removed again
    expect(edges().length).toBe(0);
    st().undo(); // must restore the edge, not the redone (edgeless) doc
    expect(edges().length).toBe(1);
  });

  it('param and fault edits are commands too', () => {
    st().addBlock('source');
    st().setBlockParam('source-1', 'rate', 25);
    st().addFault({ target: 'source-1', action: 'service-down', at: 100 });
    expect(st().undoStack.length).toBe(3);
    st().undo();
    expect(st().scenario?.faults.length).toBe(0);
    st().undo();
    expect(blocks()[0]?.params.rate).not.toBe(25);
  });
});
