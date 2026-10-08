// Objectives — list from run:end, each row paired with the objective
// DEFINITION the run was evaluated against (store `runObjectiveDefs` — the
// run() snapshot, restored with a parked win), never with the indices of the
// CURRENT scenario.objective (task 79): add/removeObjective reshapes that
// list under a parked result and index-pairing used to misalign thresholds
// with foreign values or render raw kinds. A stale badge (task 79) marks rows
// that predate the latest scenario edit. The run-status badge and
// level-complete banner live in RunControls.
import { t } from '../i18n';
import { useStore, resultsPresent } from '../store';
import { fmtMetricValue } from '../format';
import { objectiveRows } from '../objectives';

export function ObjectivesPanel() {
  const locale = useStore((s) => s.locale);
  const objectives = useStore((s) => s.objectives);
  const runObjectiveDefs = useStore((s) => s.runObjectiveDefs);
  const stale = useStore((s) => s.resultsStale && resultsPresent(s));
  const scenario = useStore((s) => s.scenario);
  const hasObjectives = (scenario?.objective.length ?? 0) > 0;
  // pairing by the RUN's definitions (task 79) — see objectives.ts
  const rows = objectiveRows(runObjectiveDefs, objectives, locale);
  const satisfied = rows.filter((r) => r.satisfied).length;
  return (
    <section className="objectives" data-testid="objectives" data-stale={String(stale)}>
      <h2>
        {t(locale, 'objectives.title')}
        {stale && (
          <span className="stale-badge" data-testid="objectives-stale">
            {t(locale, 'results.stale')}
          </span>
        )}
        {objectives && (
          <span className="objectives-count" data-testid="objectives-count">
            {satisfied}/{rows.length}
          </span>
        )}
      </h2>
      {!objectives && (
        <p className="muted">{hasObjectives ? t(locale, 'objectives.runToEvaluate') : t(locale, 'objectives.none')}</p>
      )}
      {rows.map((row, i) => (
        <div key={i} data-testid={`objective-${i}`} data-satisfied={String(row.satisfied)} className={`objective ${row.satisfied ? 'ok' : 'bad'}`}>
          <span className="objective-desc">{row.desc}</span>
          <span className="objective-value">
            {/* time metrics (engine § 5.2 µs) render as durations — same style as the faults list */}
            {t(locale, 'objectives.value', {
              value: typeof row.value === 'boolean' ? String(row.value) : fmtMetricValue(row.metric, row.value, locale),
            })}{' '}
            ·{' '}
            {row.satisfied ? t(locale, 'objectives.satisfied') : t(locale, 'objectives.notSatisfied')}
          </span>
        </div>
      ))}
    </section>
  );
}
