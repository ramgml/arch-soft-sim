// Objectives — list from run:end, index-aligned with scenario.objective;
// per-item data-satisfied, human comparator text and final value.
// The run-status badge and level-complete banner live in RunControls.
import type { ObjectiveResult } from '@praxis/engine';
import { useStore } from '../store';
import { COMPARATOR_TEXT, fmtNum } from '../format';

function describe(index: number, result: ObjectiveResult): string {
  const item = useStore.getState().scenario?.objective[index];
  if (!item) return result.kind;
  if (item.kind === 'metric' && result.kind === 'metric') {
    return `${item.metric.metric} ${COMPARATOR_TEXT[item.metric.comparator] ?? item.metric.comparator} ${fmtNum(item.metric.threshold)}`;
  }
  if (item.kind === 'check') return `check: ${item.rule}`;
  return result.kind;
}

export function ObjectivesPanel() {
  const objectives = useStore((s) => s.objectives);
  const scenario = useStore((s) => s.scenario);
  const hasObjectives = (scenario?.objective.length ?? 0) > 0;
  const satisfied = objectives?.filter((o) => o.satisfied).length ?? 0;
  return (
    <section className="objectives">
      <h2>
        Objectives
        {objectives && (
          <span className="objectives-count" data-testid="objectives-count">
            {satisfied}/{objectives.length}
          </span>
        )}
      </h2>
      {!objectives && <p className="muted">{hasObjectives ? 'Run to evaluate objectives.' : 'No objectives.'}</p>}
      {objectives?.map((o, i) => (
        <div key={i} data-testid={`objective-${i}`} data-satisfied={String(o.satisfied)} className={`objective ${o.satisfied ? 'ok' : 'bad'}`}>
          <span className="objective-desc">{describe(i, o)}</span>
          <span className="objective-value">
            value: {typeof o.value === 'boolean' ? String(o.value) : fmtNum(o.value)} · {o.satisfied ? 'satisfied' : 'not satisfied'}
          </span>
        </div>
      ))}
    </section>
  );
}
