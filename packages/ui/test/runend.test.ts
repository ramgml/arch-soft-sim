// mc-37 — run end must stop the dot playback: the last event batches kept
// their dots frozen on canvas after `run:end`, and dragging blocks afterwards
// left dots pointing at stale coordinates (off-wire residue).
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from '../src/store';
import { engine } from '../src/engineClient';

/** The registered routing table is private; tests reach it through a narrow typed view. */
type RoutingTable = {
  handlers: {
    end: (m: { status: string; objectives: unknown[] }) => void;
    events: (m: { events: unknown[] }) => void;
  } | null;
};

const routing = engine as unknown as RoutingTable;

describe('run:end cleanup', () => {
  beforeEach(() => {
    useStore.getState().openSandbox();
  });

  it('stops playback when the engine reports run end', () => {
    useStore.setState({ playing: true });
    routing.handlers!.end({ status: 'completed', objectives: [] });
    expect(useStore.getState().playing).toBe(false);
    expect(useStore.getState().runStatus).toBe('completed');
  });

  it('ends with a non-terminal status the same way (deadline)', () => {
    useStore.setState({ playing: true });
    routing.handlers!.end({ status: 'deadline', objectives: [] });
    expect(useStore.getState().playing).toBe(false);
    expect(useStore.getState().runStatus).toBe('deadline');
  });
});
