// Check-rule violation report (engine § 8.3 `run:end.objectives[].details`,
// data-model § 7 "the list of violating edges"): the union of the violating
// edges across check items — what the canvas highlights and the Inspector lists.
import type { ObjectiveCheckDetail, ObjectiveResult } from '@praxis/engine';

/** Violating edges across all check items, deduplicated by edgeId (several
 *  check rules may flag the same edge), in report order. Empty when the run
 *  has no report or no rule flagged an edge. */
export function checkViolations(objectives: ObjectiveResult[] | null | undefined): ObjectiveCheckDetail[] {
  const out: ObjectiveCheckDetail[] = [];
  const seen = new Set<string>();
  for (const item of objectives ?? []) {
    for (const detail of item.details ?? []) {
      if (seen.has(detail.edgeId)) continue;
      seen.add(detail.edgeId);
      out.push(detail);
    }
  }
  return out;
}
