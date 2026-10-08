// Task 79 DoD 1 — stale run results: any scenario edit (blocks, edges,
// params, faults, objectives, seed, undo/redo) marks the attached run results
// STALE and drops the win banners together with the parked computed win —
// a victory banner must never survive (or come back from pendingWin after a
// reload) over an edited scenario. A fresh run clears the mark.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObjectiveResult } from '@praxis/engine';
import { useStore } from '../src/store';
import { engine } from '../src/engineClient';
import { clearPendingWin, readPendingWin } from '../src/pendingWin';
import { markLevelSolved } from '../src/progress';

vi.mock('../src/progress', () => ({ markLevelSolved: vi.fn() }));
vi.spyOn(engine, 'run').mockImplementation(() => {});

/** The registered routing table is private; tests reach it through a narrow typed view. */
type Routing = {
  handlers: {
    end: (m: { runId: string; status: string; objectives: unknown[] }) => void;
  } | null;
};

const routing = engine as unknown as Routing;
const solved = vi.mocked(markLevelSolved);
const st = () => useStore.getState();

const A = 'sequential-processing';
const WIN: ObjectiveResult[] = [{ kind: 'metric', satisfied: true, value: 1 }];
const NO_WIN: ObjectiveResult[] = [{ kind: 'metric', satisfied: false, value: 0 }];

/** Fresh sandbox + optional pre-run setup + a finished (non-win) run. */
function finishedRun(setup?: () => void): void {
  st().openSandbox();
  setup?.();
  st().run();
  routing.handlers!.end({ runId: st().activeRunId!, status: 'completed', objectives: NO_WIN });
  expect(st().resultsStale, 'precondition: the fresh run result is not stale').toBe(false);
}

/** One edit kind per row: [name, pre-run setup, the single post-run edit]. */
const EDITS: [string, () => void, () => void][] = [
  ['block add', () => {}, () => st().addBlock('source')],
  ['block move (drag gesture)', () => st().addBlock('source'), () => {
    st().beginEdit();
    st().moveBlock('source-1', 300, 200);
    st().commitEdit();
  }],
  ['block delete', () => st().addBlock('source'), () => {
    st().select({ kind: 'block', id: 'source-1' });
    st().deleteSelection();
  }],
  ['edge add', () => {
    st().addBlock('source');
    st().addBlock('sink');
  }, () => {
    st().startWire('source-1');
    st().completeWire('sink-2');
  }],
  ['edge delete', () => {
    st().addBlock('source');
    st().addBlock('sink');
    st().startWire('source-1');
    st().completeWire('sink-2');
  }, () => {
    st().select({ kind: 'edge', id: 'e1' });
    st().deleteSelection();
  }],
  ['scenario parameter value', () => st().addParameter({ id: 'rate', type: 'float', default: 1 }), () => st().setParam('rate', 42)],
  ['block param', () => st().addBlock('source'), () => st().setBlockParam('source-1', 'rate', 500)],
  ['fault add', () => st().addBlock('source'), () => st().addFault({ at: 1000, action: 'service-down', target: 'source-1' })],
  ['fault remove', () => {
    st().addBlock('source');
    st().addFault({ at: 1000, action: 'service-down', target: 'source-1' });
  }, () => st().removeFault(0)],
  ['objective add', () => {}, () => st().addMetricObjective('completed_tasks', '>=', 1)],
  ['objective remove', () => st().addCheckObjective('dependency-rule'), () => st().removeObjective(0)],
  ['parameter add', () => {}, () => st().addParameter({ id: 'rate', type: 'float', default: 1 })],
  ['parameter remove', () => st().addParameter({ id: 'rate', type: 'float', default: 1 }), () => st().removeParameter(0)],
  ['seed change', () => {}, () => st().setSeed(99)],
  ['mode change', () => {}, () => st().setMode('clean')],
  // undo/redo rewrite the document through the same STALE_RESULTS marker but
  // cannot be isolated here: run() clears the history stacks (mc-60), so an
  // undo/redo only ever rewrites an already-stale document
];

describe('any scenario edit marks the run results stale', () => {
  for (const [name, setup, edit] of EDITS) {
    it(name, () => {
      finishedRun(setup);
      edit();
      expect(st().resultsStale, `${name} must mark the results stale`).toBe(true);
    });
  }

  it('a fresh run clears the mark', () => {
    finishedRun(() => st().addBlock('source'));
    st().addBlock('sink');
    expect(st().resultsStale).toBe(true);
    st().run();
    expect(st().resultsStale).toBe(false);
    expect(st().winPending).toBe(false);
    expect(st().winReleased).toBe(false);
  });
});

describe('the win banners die with the edit', () => {
  beforeEach(() => {
    clearPendingWin(A);
    solved.mockClear();
  });

  it('a computed win is dropped AND its parked record cleared (no restore-over-edit)', () => {
    st().openLevel(A);
    st().run();
    routing.handlers!.end({ runId: st().activeRunId!, status: 'completed', objectives: WIN });
    expect(st().winPending).toBe(true);
    expect(readPendingWin(A)).not.toBeNull();

    st().addBlock('source');
    expect(st().resultsStale).toBe(true);
    expect(st().winPending).toBe(false);
    expect(st().winReleased).toBe(false);
    // the banner must not come back after a reload over the edited document
    expect(readPendingWin(A)).toBeNull();
  });

  it('a released (celebrating) win banner does not survive an edit', () => {
    st().openLevel(A);
    st().run();
    routing.handlers!.end({ runId: st().activeRunId!, status: 'completed', objectives: WIN });
    st().releaseWin();
    expect(st().winReleased).toBe(true);

    st().select({ kind: 'edge', id: 'e1' });
    st().deleteSelection();
    expect(st().winReleased).toBe(false);
    expect(st().resultsStale).toBe(true);
    // the confirmed credit stands — only the presentation goes stale
    expect(solved).toHaveBeenCalledWith(A);
  });

  it('an edit mid-run: the delivered win is neither parked nor released', () => {
    st().openLevel(A);
    st().run();
    st().addBlock('source'); // edit while the run is in flight
    expect(st().resultsStale).toBe(true);
    routing.handlers!.end({ runId: st().activeRunId!, status: 'completed', objectives: WIN });
    expect(st().winPending).toBe(false);
    expect(st().winReleased).toBe(false);
    expect(readPendingWin(A)).toBeNull();
  });
});
