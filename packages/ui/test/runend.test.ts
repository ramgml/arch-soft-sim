// mc-37 — run:end used to stop the dot playback outright: the last event
// batches kept their dots frozen on canvas after `run:end`, and dragging
// blocks afterwards left dots pointing at stale coordinates (off-wire
// residue). The residue fix must NOT wipe the timeline, though: the worker
// bursts log:events + run:end in one go (§ 8.3), and wiping on run:end killed
// the replay the moment it loaded — dots frozen instantly, vt teleported to
// the end of the log, Speed/Pause/Step dead. run:end now stops the playback
// only when no replay is left to run (no log loaded / already at its end);
// mid-replay the timeline survives and the dots animate out at the end of the
// log. `run:end` is only heeded for the run attached to the workspace (run
// identity, § 8.3), so the tests dispatch it with the runId run() stamped.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../src/store';
import { engine } from '../src/engineClient';
import { playback } from '../src/playback';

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

  it('stops playback at run end when there is no replay left to run', () => {
    routing.handlers!.end({ runId: useStore.getState().activeRunId!, status: 'completed', objectives: [] });
    expect(useStore.getState().playing).toBe(false);
    expect(useStore.getState().runStatus).toBe('completed');
  });

  it('ends with a non-terminal status the same way (deadline)', () => {
    routing.handlers!.end({ runId: useStore.getState().activeRunId!, status: 'deadline', objectives: [] });
    expect(useStore.getState().playing).toBe(false);
    expect(useStore.getState().runStatus).toBe('deadline');
  });

  it('keeps the replay alive when run:end arrives mid-replay (the log replays on)', () => {
    const runId = useStore.getState().activeRunId!;
    routing.handlers!.events({
      runId,
      events: [
        { seq: 0, time: 0, type: 'task-created', taskId: 't1', blockId: 'src' },
        { seq: 1, time: 20_000, type: 'task-completed', taskId: 't1', blockId: 'snk' },
      ],
    });
    routing.handlers!.end({ runId, status: 'completed', objectives: [] });
    // the timeline survives: the dots animate on until the ticker reaches endT
    expect(useStore.getState().playing).toBe(true);
    expect(playback.virtualTime).toBeLessThan(20_000);
  });
});
