// Task 79 DoD 2 — ObjectivesPanel pairing (тест на индексы): a run result is
// paired with the objective DEFINITION the run was evaluated against (the
// run() snapshot, store `runObjectiveDefs`), never with the i-th item of the
// CURRENT scenario.objective. add/removeObjective reshapes the current list
// under a parked run:end result — the old index pairing misaligned thresholds
// with foreign values (row i described definition j) and rendered raw kinds
// where the shifted neighbour was not a matching kind.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObjectiveItem } from '@praxis/schema';
import type { ObjectiveResult } from '@praxis/engine';
import { useStore } from '../src/store';
import { engine } from '../src/engineClient';
import { objectiveRows } from '../src/objectives';

vi.spyOn(engine, 'run').mockImplementation(() => {});

/** The registered routing table is private; tests reach it through a narrow typed view. */
type Routing = {
  handlers: {
    end: (m: { runId: string; status: string; objectives: unknown[] }) => void;
  } | null;
};

const routing = engine as unknown as Routing;
const st = () => useStore.getState();

const METRIC_DEF: ObjectiveItem = {
  kind: 'metric',
  metric: { metric: 'completed_tasks', comparator: '>=', threshold: 5 },
};
const CHECK_DEF: ObjectiveItem = { kind: 'check', rule: 'dependency-rule' };
const RESULTS: ObjectiveResult[] = [
  { kind: 'metric', satisfied: true, value: 7 },
  { kind: 'check', satisfied: false, value: 2 },
];

describe('objectiveRows pairing (index contract)', () => {
  it('pairs result i with the RUN definition i — threshold and value stay together', () => {
    const rows = objectiveRows([METRIC_DEF, CHECK_DEF], RESULTS, 'en');
    expect(rows).toHaveLength(2);
    expect(rows[0].desc).toContain('completed_tasks');
    expect(rows[0].desc).toContain('5'); // the threshold the 7 was measured against
    expect(rows[0].value).toBe(7);
    expect(rows[1].desc).toBe('check: dependency-rule');
    expect(rows[1].value).toBe(2);
  });

  it('a result without its definition shows the raw kind — never a shifted neighbour', () => {
    // a legacy parked record (no defs) / a result beyond the snapshot
    const rows = objectiveRows([CHECK_DEF], RESULTS, 'en');
    expect(rows[0].value).toBe(7);
    expect(rows[1].desc).toBe('check'); // raw kind — NOT 'check: dependency-rule' borrowed from the neighbour
    expect(rows[1].value).toBe(2);
  });

  it('definitions beyond the results produce no rows (nothing to show)', () => {
    expect(objectiveRows([METRIC_DEF, CHECK_DEF], [RESULTS[0]], 'en')).toHaveLength(1);
    expect(objectiveRows([METRIC_DEF], null, 'en')).toEqual([]);
  });
});

describe('the run objective snapshot survives scenario edits', () => {
  beforeEach(() => {
    st().openSandbox();
    st().addMetricObjective('completed_tasks', '>=', 5);
    st().addCheckObjective('dependency-rule');
    st().run();
    routing.handlers!.end({ runId: st().activeRunId!, status: 'completed', objectives: RESULTS });
  });

  it('removeObjective does not re-pair the parked values (indices of the run, not of the edit)', () => {
    expect(st().runObjectiveDefs).toHaveLength(2);
    st().removeObjective(0); // the current list loses its head…
    expect(st().scenario?.objective).toHaveLength(1);
    expect(st().runObjectiveDefs).toHaveLength(2); // …the run's snapshot does not
    const rows = objectiveRows(st().runObjectiveDefs, st().objectives, 'en');
    expect(rows[0].desc).toContain('completed_tasks'); // its own metric threshold
    expect(rows[0].value).toBe(7);
    expect(rows[1].desc).toBe('check: dependency-rule');
    expect(rows[1].value).toBe(2);
  });

  it('addObjective does not shift the parked values either', () => {
    st().addCheckObjective('context-isolation');
    const rows = objectiveRows(st().runObjectiveDefs, st().objectives, 'en');
    expect(rows.map((r) => r.value)).toEqual([7, 2]);
    expect(rows[1].desc).toBe('check: dependency-rule');
    expect(rows[1].desc).not.toContain('context-isolation'); // the added neighbour never leaks in
    expect(rows).toHaveLength(2); // the added definition has no run value — no phantom row
  });
});
