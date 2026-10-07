// Run identity (§ 8.3 run protocol) + the task 71 win gate — every engine
// message carries the runId of the run that produced it:
//   - messages that do not match the run attached to the workspace are dropped
//     (foreign runIds must never touch the store);
//   - navigation (open*) orphans an in-flight run: its win is COMPUTED for the
//     level captured in the run context at run() start and parked there
//     (pendingWin) — never credited blindly, never for the level open at
//     delivery time, and nothing of it paints into the new workspace;
//   - `solved:true` is written ONLY by releaseWin(): either the replay played
//     the run out to the end of the log (watched) or the user confirmed the
//     computed result explicitly — an instant Run never solves a level;
//   - a win needs the terminal status `completed` AND every objective
//     satisfied (the RunControls banner condition is the same `isWin`
//     predicate); invalid/deadlock/deadline runs compute no win;
//   - run() refuses a second run while one is in flight and clears
//     metrics/events so no stale numbers show before the first batch.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogEvent, ObjectiveResult } from '@praxis/engine';
import { useStore } from '../src/store';
import { engine } from '../src/engineClient';
import { markLevelSolved } from '../src/progress';
import { clearPendingWin, readPendingWin } from '../src/pendingWin';
import { playback } from '../src/playback';

vi.mock('../src/progress', () => ({ markLevelSolved: vi.fn() }));

/** The registered routing table is private; tests reach it through a narrow typed view. */
type Routing = {
  handlers: {
    batch: (m: { runId: string; metrics: Record<string, number> }) => void;
    events: (m: { runId: string; events: unknown[] }) => void;
    end: (m: { runId: string; status: string; objectives: unknown[] }) => void;
  } | null;
};

const routing = engine as unknown as Routing;
const solved = vi.mocked(markLevelSolved);
const runSpy = vi.spyOn(engine, 'run').mockImplementation(() => {});

const A = 'sequential-processing';
const B = 'worker-pool';
const WIN: ObjectiveResult[] = [{ kind: 'metric', satisfied: true, value: 1 }];

function startRun(levelId: string): string {
  useStore.getState().openLevel(levelId);
  useStore.getState().run();
  return useStore.getState().activeRunId!;
}

describe('run identity', () => {
  beforeEach(() => {
    runSpy.mockClear();
    solved.mockClear();
    clearPendingWin(A);
    clearPendingWin(B);
  });

  it('drops messages that carry a foreign runId', () => {
    const runId = startRun(A);
    routing.handlers!.batch({ runId: 'run-foreign', metrics: { throughput: 7 } });
    routing.handlers!.events({ runId: 'run-foreign', events: [{ seq: 0 }] });
    routing.handlers!.end({ runId: 'run-foreign', status: 'completed', objectives: WIN });
    expect(useStore.getState().metrics).toEqual({});
    expect(useStore.getState().events).toEqual([]);
    expect(useStore.getState().runStatus).toBe('running');
    expect(useStore.getState().activeRunId).toBe(runId);
    expect(solved).not.toHaveBeenCalled();
    expect(readPendingWin(A)).toBeNull(); // a foreign run computes nothing for A
  });

  it("navigation mid-run parks the computed win for the run's level and never credits it blindly", () => {
    const runId = startRun(A);
    useStore.getState().openLevel(B); // navigate away before run:end
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    // task 71: the run was never watched — no solved write may happen
    expect(solved).not.toHaveBeenCalled();
    // the computed win is parked for the level captured at run() start …
    expect(readPendingWin(A)?.levelId).toBe(A);
    expect(readPendingWin(B)).toBeNull();
    // … and the orphaned run paints nothing into B's fresh workspace
    expect(useStore.getState().runStatus).toBeNull();
    expect(useStore.getState().metrics).toEqual({});
    expect(useStore.getState().events).toEqual([]);
    expect(useStore.getState().activeRunId).toBeNull();
    // the parked win is not lost: reopening A restores it and the explicit
    // confirmation is the release path that finally writes solved:true
    useStore.getState().openLevel(A);
    expect(useStore.getState().winPending).toBe(true);
    expect(useStore.getState().winLevelId).toBe(A);
    expect(useStore.getState().runStatus).toBe('completed');
    useStore.getState().releaseWin();
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved).toHaveBeenCalledWith(A);
    expect(solved).not.toHaveBeenCalledWith(B);
    expect(readPendingWin(A)).toBeNull();
  });

  it('a computed win survives a return to the Library mid-run', () => {
    const runId = startRun(A);
    useStore.getState().openLibrary();
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    expect(solved).not.toHaveBeenCalled(); // not watched, not confirmed
    expect(useStore.getState().runStatus).toBeNull();
    useStore.getState().openLevel(A);
    expect(useStore.getState().winPending).toBe(true);
    useStore.getState().releaseWin();
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved).toHaveBeenCalledWith(A);
  });

  it('a sandbox run credits nobody', () => {
    useStore.getState().openSandbox();
    useStore.getState().run();
    routing.handlers!.end({ runId: useStore.getState().activeRunId!, status: 'completed', objectives: WIN });
    expect(solved).not.toHaveBeenCalled();
    expect(useStore.getState().runStatus).toBe('completed');
    // even an explicit release of the computed win credits nobody
    expect(useStore.getState().winPending).toBe(true);
    useStore.getState().releaseWin();
    expect(solved).not.toHaveBeenCalled();
  });

  it('records a win only for status completed with every objective satisfied', () => {
    for (const status of ['invalid', 'deadlock', 'deadline']) {
      solved.mockClear();
      const runId = startRun(A);
      routing.handlers!.end({ runId, status, objectives: WIN });
      expect(useStore.getState().winPending, `status=${status} must compute no win`).toBe(false);
      useStore.getState().releaseWin();
      expect(solved, `status=${status} must record no win`).not.toHaveBeenCalled();
    }
    // completed, but an unsatisfied objective → no win
    let runId = startRun(A);
    routing.handlers!.end({
      runId,
      status: 'completed',
      objectives: [{ kind: 'metric', satisfied: false, value: 0 }],
    });
    expect(useStore.getState().winPending).toBe(false);
    useStore.getState().releaseWin();
    expect(solved).not.toHaveBeenCalled();
    // completed, no objectives at all → no win (nothing was proven)
    runId = startRun(A);
    routing.handlers!.end({ runId, status: 'completed', objectives: [] });
    expect(useStore.getState().winPending).toBe(false);
    useStore.getState().releaseWin();
    expect(solved).not.toHaveBeenCalled();
  });

  it('the happy path: the win is computed at run:end and counted only on release', () => {
    const runId = startRun(A);
    routing.handlers!.batch({ runId, metrics: { throughput: 3 } });
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    expect(useStore.getState().runStatus).toBe('completed');
    expect(useStore.getState().metrics).toEqual({ throughput: 3 });
    expect(useStore.getState().activeRunId).toBeNull();
    // task 71: the instant Run computed the win but wrote no solved:true
    expect(solved).not.toHaveBeenCalled();
    expect(useStore.getState().winPending).toBe(true);
    useStore.getState().releaseWin(); // explicit confirmation
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved).toHaveBeenCalledWith(A);
  });

  it('watching the replay out to the end of the log counts the win on its own', () => {
    const runId = startRun(A);
    routing.handlers!.events({
      runId,
      events: [
        { seq: 0, time: 0, type: 'task-created', taskId: 't1', blockId: 'src' },
        { seq: 1, time: 20_000, type: 'task-completed', taskId: 't1', blockId: 'snk' },
      ],
    });
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    expect(solved).not.toHaveBeenCalled(); // mid-replay — not watched yet
    playback.tick(50); // the ticker plays the log out to its end
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved).toHaveBeenCalledWith(A);
    expect(useStore.getState().winPending).toBe(false);
    expect(useStore.getState().replayDone).toBe(true);
  });

  it('a second Run while a run is in flight is refused', () => {
    const runId = startRun(A);
    useStore.getState().run();
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(useStore.getState().activeRunId).toBe(runId);
    // … and once the run is over a new run starts fine
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    useStore.getState().run();
    expect(runSpy).toHaveBeenCalledTimes(2);
    expect(useStore.getState().activeRunId).not.toBeNull();
    // the fresh run supersedes the parked computed win of the previous one
    expect(readPendingWin(A)).toBeNull();
  });

  it('run() clears metrics/events of the previous run', () => {
    useStore.getState().openLevel(A);
    useStore.setState({
      metrics: { throughput: 9 },
      events: [{ seq: 0, time: 0, type: 'task/submitted' }] as unknown as LogEvent[],
      objectives: WIN,
    });
    useStore.getState().run();
    expect(useStore.getState().metrics).toEqual({});
    expect(useStore.getState().events).toEqual([]);
    expect(useStore.getState().objectives).toBeNull();
    expect(useStore.getState().winPending).toBe(false);
    expect(useStore.getState().winReleased).toBe(false);
    expect(useStore.getState().replayDone).toBe(false);
  });
});
