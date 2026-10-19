// Objective result rows for ObjectivesPanel (task 79). The pairing contract:
// run:result i belongs to the objective DEFINITION the run was evaluated
// against — the scenario.objective snapshot taken at run() (store
// `runObjectiveDefs`, restored with a parked win) — never to the i-th item of
// the CURRENT scenario.objective. add/removeObjective reshapes the current
// list under a parked run:end result: indexing the current list misaligned
// threshold/value pairs (row i described definition j) and rendered the raw
// `result.kind` where the shifted neighbour was not a matching kind.
import type { ObjectiveResult } from '@praxis/engine';
import type { ObjectiveItem } from '@praxis/schema';
import { t, type Locale } from './i18n';
import { comparatorText, fmtMetricValue } from './format';

/** One rendered objective row: the description of the RUN's definition paired
 *  with the RUN's value — same index, same run, always. `metric` (metric items
 *  only) lets the panel format the value with the metric's unit. */
export interface ObjectiveRow {
  desc: string;
  satisfied: boolean;
  value: number | boolean;
  metric?: string;
}

/** Human description of one objective definition. The definition comes from
 *  the run snapshot; a missing one (a result beyond the snapshot — a record
 *  from before the snapshot existed) renders the raw kind and NEVER borrows a
 *  neighbouring definition. */
export function describeObjective(def: ObjectiveItem | undefined, result: ObjectiveResult, locale: Locale): string {
  if (!def) return result.kind;
  if (def.kind === 'metric' && result.kind === 'metric') {
    // metric names (engine § 5.2) stay raw ids — only the words around them translate;
    // time thresholds render through the virtual-time formatter ("600 ms", never 600000)
    return t(locale, 'objectives.metric', {
      metric: def.metric.metric,
      comparator: comparatorText(def.metric.comparator, locale),
      threshold: fmtMetricValue(def.metric.metric, def.metric.threshold, locale),
    });
  }
  if (def.kind === 'check') return t(locale, 'objectives.check', { rule: def.rule });
  return result.kind;
}

/** Pair run results with the run's objective definitions by index. Results
 *  beyond the definitions keep their raw kind; definitions beyond the results
 *  produce no row (there is no value to show). */
export function objectiveRows(
  defs: readonly ObjectiveItem[] | null | undefined,
  results: readonly ObjectiveResult[] | null | undefined,
  locale: Locale,
): ObjectiveRow[] {
  if (!results) return [];
  return results.map((result, i) => {
    const def = defs?.[i];
    return {
      desc: describeObjective(def, result, locale),
      satisfied: result.satisfied,
      value: result.value,
      ...(def?.kind === 'metric' ? { metric: def.metric.metric } : {}),
    };
  });
}
