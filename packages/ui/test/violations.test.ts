// Check-rule report (engine § 8.3 `run:end.objectives[].details`, data-model § 7
// dependency-rule): the Inspector/Canvas source — exactly the violating edges,
// deduplicated across check items.
import { describe, expect, it } from 'vitest';
import type { ObjectiveResult } from '@praxis/engine';
import { checkViolations } from '../src/violations';

describe('checkViolations', () => {
  it('collects the violating edges of check items in report order', () => {
    const objectives: ObjectiveResult[] = [
      { kind: 'check', satisfied: false, value: 2, details: [
        { edgeId: 'e1', from: 'port-1', to: 'adapter-2' },
        { edgeId: 'e2', from: 'agg-3', to: 'port-4' },
      ] },
    ];
    expect(checkViolations(objectives)).toEqual([
      { edgeId: 'e1', from: 'port-1', to: 'adapter-2' },
      { edgeId: 'e2', from: 'agg-3', to: 'port-4' },
    ]);
  });

  it('deduplicates the same edge flagged by several rules', () => {
    const edge = { edgeId: 'e1', from: 'a', to: 'b' };
    const objectives: ObjectiveResult[] = [
      { kind: 'check', satisfied: false, value: 1, details: [edge] },
      { kind: 'check', satisfied: false, value: 1, details: [edge] },
    ];
    expect(checkViolations(objectives)).toEqual([edge]);
  });

  it('is empty without a report, without details and on a clean run', () => {
    expect(checkViolations(null)).toEqual([]);
    expect(checkViolations(undefined)).toEqual([]);
    expect(checkViolations([{ kind: 'metric', satisfied: true, value: 5 }])).toEqual([]);
    expect(checkViolations([{ kind: 'check', satisfied: true, value: 0, details: [] }])).toEqual([]);
  });
});
