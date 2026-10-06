// Run identity (§ 8.3 run protocol) — every engine message carries the runId
// of the run that produced it:
//   - messages that do not match the run attached to the workspace are dropped
//     (foreign runIds must never touch the store);
//   - navigation (open*) orphans an in-flight run: its win is still recorded
//     for the level captured in the run context at run() start, but nothing of
//     it paints into whatever workspace is open at delivery time;
//   - a win needs the terminal status `completed` AND every objective
//     satisfied (the RunControls banner condition is the same `isWin`
//     predicate); invalid/deadlock/deadline runs record no win;
//   - run() refuses a second run while one is in flight and clears
//     metrics/events so no stale numbers show before the first batch.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogEvent, ObjectiveResult } from '@praxis/engine';
import { useStore } from '../src/store';
import { engine } from '../src/engineClient';
import { markLevelSolved } from '../src/progress';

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
  });

  it('navigation mid-run does not corrupt win attribution', () => {
    const runId = startRun(A);
    useStore.getState().openLevel(B); // navigate away before run:end
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    // the win goes to the level captured at run() start …
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved).toHaveBeenCalledWith(A);
    expect(solved).not.toHaveBeenCalledWith(B);
    // … and the orphaned run paints nothing into B's fresh workspace
    expect(useStore.getState().runStatus).toBeNull();
    expect(useStore.getState().metrics).toEqual({});
    expect(useStore.getState().events).toEqual([]);
    expect(useStore.getState().activeRunId).toBeNull();
  });

  it('a win survives a return to the Library mid-run', () => {
    const runId = startRun(A);
    useStore.getState().openLibrary();
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved).toHaveBeenCalledWith(A);
    expect(useStore.getState().runStatus).toBeNull();
  });

  it('a sandbox run credits nobody', () => {
    useStore.getState().openSandbox();
    useStore.getState().run();
    routing.handlers!.end({ runId: useStore.getState().activeRunId!, status: 'completed', objectives: WIN });
    expect(solved).not.toHaveBeenCalled();
    expect(useStore.getState().runStatus).toBe('completed');
  });

  it('records a win only for status completed with every objective satisfied', () => {
    for (const status of ['invalid', 'deadlock', 'deadline']) {
      solved.mockClear();
      const runId = startRun(A);
      routing.handlers!.end({ runId, status, objectives: WIN });
      expect(solved, `status=${status} must record no win`).not.toHaveBeenCalled();
    }
    // completed, but an unsatisfied objective → no win
    let runId = startRun(A);
    routing.handlers!.end({
      runId,
      status: 'completed',
      objectives: [{ kind: 'metric', satisfied: false, value: 0 }],
    });
    expect(solved).not.toHaveBeenCalled();
    // completed, no objectives at all → no win (nothing was proven)
    runId = startRun(A);
    routing.handlers!.end({ runId, status: 'completed', objectives: [] });
    expect(solved).not.toHaveBeenCalled();
  });

  it('the happy path: the attached run completes and credits its own level', () => {
    const runId = startRun(A);
    routing.handlers!.batch({ runId, metrics: { throughput: 3 } });
    routing.handlers!.end({ runId, status: 'completed', objectives: WIN });
    expect(useStore.getState().runStatus).toBe('completed');
    expect(useStore.getState().metrics).toEqual({ throughput: 3 });
    expect(useStore.getState().activeRunId).toBeNull();
    expect(solved).toHaveBeenCalledTimes(1);
    expect(solved).toHaveBeenCalledWith(A);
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
  });
});
