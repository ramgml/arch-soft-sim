// Task 74 — engine § 7 diagnostics reach the UI, and a cancelled or failed run
// never sticks at "running":
//   - run:end.diagnostics (deadlock wait-for cycle, invalid run-gate violations)
//     are stored for the RunInspector list and the canvas highlight (DoD 1/2);
//   - stopRun() cancels the run in flight (engine worker terminate) and resets
//     the run state — the cancelled run computes nothing (DoD 3);
//   - run:error (a thrown primitive inside the worker, or Worker.onerror)
//     resets runStatus and parks a LOCALIZED note — an i18n Message key +
//     params rendered by RunControls (DoD 4).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore, type RunDiagnostics } from '../src/store';
import { engine } from '../src/engineClient';
import { t } from '../src/i18n';
import { clearPendingWin } from '../src/pendingWin';

/** The registered routing table is private; tests reach it through a narrow typed view. */
type Routing = {
  handlers: {
    batch: (m: { runId: string; metrics: Record<string, number> }) => void;
    events: (m: { runId: string; events: unknown[] }) => void;
    end: (m: { runId: string; status: string; objectives: unknown[]; diagnostics?: unknown }) => void;
    error: (m: { type: 'run:error'; runId: string; error: string }) => void;
  } | null;
};

const routing = engine as unknown as Routing;
const runSpy = vi.spyOn(engine, 'run').mockImplementation(() => {});
const stopSpy = vi.spyOn(engine, 'stop').mockImplementation(() => {});

const A = 'sequential-processing';

function startRun(): string {
  useStore.getState().openLevel(A);
  useStore.getState().run();
  return useStore.getState().activeRunId!;
}

describe('run diagnostics (task 74)', () => {
  beforeEach(() => {
    runSpy.mockClear();
    stopSpy.mockClear();
    clearPendingWin(A);
  });

  it('run:end stores the deadlock wait-for cycle: participants + waiter/holder/blockId edges', () => {
    const runId = startRun();
    const diagnostics: RunDiagnostics = {
      deadlock: {
        waitForEdges: [
          { waiter: 'task-0', holder: 'task-1', blockId: 'mutex-b' },
          { waiter: 'task-1', holder: 'task-0', blockId: 'mutex-a' },
        ],
        participants: ['task-0', 'task-1'],
      },
    };
    routing.handlers!.end({ runId, status: 'deadlock', objectives: [], diagnostics });
    const st = useStore.getState();
    expect(st.runStatus).toBe('deadlock');
    expect(st.diagnostics?.deadlock?.participants).toEqual(['task-0', 'task-1']);
    expect(st.diagnostics?.deadlock?.waitForEdges).toEqual([
      { waiter: 'task-0', holder: 'task-1', blockId: 'mutex-b' },
      { waiter: 'task-1', holder: 'task-0', blockId: 'mutex-a' },
    ]);
  });

  it('run:end stores the run-gate violations of an invalid run', () => {
    const runId = startRun();
    routing.handlers!.end({
      runId,
      status: 'invalid',
      objectives: [],
      diagnostics: { violations: [{ path: 'blocks[0].params.rate', rule: 'param-range', message: 'rate out of range', severity: 'error' }] },
    });
    const st = useStore.getState();
    expect(st.runStatus).toBe('invalid');
    expect(st.diagnostics?.violations).toEqual([
      { path: 'blocks[0].params.rate', rule: 'param-range', message: 'rate out of range', severity: 'error' },
    ]);
  });

  it('stopRun cancels the run in flight and the cancelled run computes nothing', () => {
    const runId = startRun();
    useStore.getState().stopRun();
    expect(stopSpy).toHaveBeenCalledTimes(1);
    const st = useStore.getState();
    expect(st.runStatus).toBeNull();
    expect(st.activeRunId).toBeNull();
    expect(st.diagnostics).toBeNull();
    // a late run:end of the cancelled run is dropped — nothing is parked
    routing.handlers!.end({ runId, status: 'completed', objectives: [{ kind: 'metric', satisfied: true, value: 1 }] });
    expect(useStore.getState().runStatus).toBeNull();
    // Stop is dead when no run is in flight
    useStore.getState().stopRun();
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });

  it('run:error resets runStatus and parks a localized note (Message key + params)', () => {
    const runId = startRun();
    routing.handlers!.error({ type: 'run:error', runId, error: 'boom' });
    const st = useStore.getState();
    expect(st.runStatus).toBeNull();
    expect(st.activeRunId).toBeNull();
    expect(st.runError).toEqual({ key: 'run.engineError', params: { error: 'boom' } });
    // localized in both locales with the raw engine text as a parameter
    expect(t('en', st.runError!.key, st.runError!.params)).toContain('boom');
    expect(t('ru', st.runError!.key, st.runError!.params)).toContain('boom');
  });

  it('run:error of a foreign run never touches the workspace', () => {
    startRun();
    routing.handlers!.error({ type: 'run:error', runId: 'run-foreign', error: 'boom' });
    const st = useStore.getState();
    expect(st.runStatus).toBe('running');
    expect(st.activeRunId).not.toBeNull();
    expect(st.runError).toBeNull();
  });

  it('run:end carries no diagnostics → the slot is empty (no stale cycle survives a new run)', () => {
    let runId = startRun();
    routing.handlers!.end({
      runId,
      status: 'deadlock',
      objectives: [],
      diagnostics: { deadlock: { waitForEdges: [], participants: ['task-0'] } },
    });
    expect(useStore.getState().diagnostics?.deadlock?.participants).toEqual(['task-0']);
    runId = startRun(); // a fresh run clears the previous diagnostics
    expect(useStore.getState().diagnostics).toBeNull();
    routing.handlers!.end({ runId, status: 'completed', objectives: [] });
    expect(useStore.getState().diagnostics).toBeNull();
  });
});
