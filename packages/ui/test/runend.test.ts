// mc-37 — run end must stop the dot playback: the last event batches kept
// their dots frozen on canvas after `run:end`, and dragging blocks afterwards
// left dots pointing at stale coordinates (off-wire residue).
// `run:end` is only heeded for the run attached to the workspace (run
// identity, § 8.3), so the tests dispatch it with the runId run() stamped.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../src/store';
import { engine } from '../src/engineClient';

/** The registered routing table is private; tests reach it through a narrow typed view. */
type RoutingTable = {
  handlers: {
    end: (m: { runId: string; status: string; objectives: unknown[] }) => void;
    events: (m: { runId: string; events: unknown[] }) => void;
  } | null;
};

const routing = engine as unknown as RoutingTable;

describe('run:end cleanup', () => {
  beforeEach(() => {
    vi.spyOn(engine, 'run').mockImplementation(() => {});
    useStore.getState().openSandbox();
    useStore.getState().run();
    useStore.setState({ playing: true });
  });

  it('stops playback when the engine reports run end', () => {
    routing.handlers!.end({ runId: useStore.getState().activeRunId!, status: 'completed', objectives: [] });
    expect(useStore.getState().playing).toBe(false);
    expect(useStore.getState().runStatus).toBe('completed');
  });

  it('ends with a non-terminal status the same way (deadline)', () => {
    routing.handlers!.end({ runId: useStore.getState().activeRunId!, status: 'deadline', objectives: [] });
    expect(useStore.getState().playing).toBe(false);
    expect(useStore.getState().runStatus).toBe('deadline');
  });
});
