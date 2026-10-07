// Objectives — list from run:end, index-aligned with scenario.objective;
// per-item data-satisfied, human comparator text and final value.
// The run-status badge and level-complete banner live in RunControls.
import type { ObjectiveResult } from '@praxis/engine';
import { t } from '../i18n';
import type { Locale } from '../i18n';
import { useStore } from '../store';
import { comparatorText, fmtNum } from '../format';

function describe(index: number, result: ObjectiveResult, locale: Locale): string {
  const item = useStore.getState().scenario?.objective[index];
  if (!item) return result.kind;
  if (item.kind === 'metric' && result.kind === 'metric') {
    // metric names (engine § 5.2) stay raw ids — only the words around them translate
    return t(locale, 'objectives.metric', {
      metric: item.metric.metric,
      comparator: comparatorText(item.metric.comparator, locale),
      threshold: fmtNum(item.metric.threshold),
    });
  }
  if (item.kind === 'check') return t(locale, 'objectives.check', { rule: item.rule });
  return result.kind;
}

export function ObjectivesPanel() {
  const locale = useStore((s) => s.locale);
  const objectives = useStore((s) => s.objectives);
  const scenario = useStore((s) => s.scenario);
  const hasObjectives = (scenario?.objective.length ?? 0) > 0;
  const satisfied = objectives?.filter((o) => o.satisfied).length ?? 0;
  return (
    <section className="objectives">
      <h2>
        {t(locale, 'objectives.title')}
        {objectives && (
          <span className="objectives-count" data-testid="objectives-count">
            {satisfied}/{objectives.length}
          </span>
        )}
      </h2>
      {!objectives && (
        <p className="muted">{hasObjectives ? t(locale, 'objectives.runToEvaluate') : t(locale, 'objectives.none')}</p>
      )}
      {objectives?.map((o, i) => (
        <div key={i} data-testid={`objective-${i}`} data-satisfied={String(o.satisfied)} className={`objective ${o.satisfied ? 'ok' : 'bad'}`}>
          <span className="objective-desc">{describe(i, o, locale)}</span>
          <span className="objective-value">
            {t(locale, 'objectives.value', { value: typeof o.value === 'boolean' ? String(o.value) : fmtNum(o.value) })} ·{' '}
            {o.satisfied ? t(locale, 'objectives.satisfied') : t(locale, 'objectives.notSatisfied')}
          </span>
        </div>
      ))}
    </section>
  );
}
