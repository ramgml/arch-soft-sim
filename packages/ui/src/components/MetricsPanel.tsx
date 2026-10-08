// Metrics — chips for the 17 core metrics; numeric value, integers as-is,
// fractional values with 2 decimals. Task 79: values belonging to a pre-edit
// run carry the stale badge — never presented as current over an edited
// scenario. Chip captions are localized chrome (`metric.label.*`); the raw
// engine § 5.2 id stays the contract and rides along as the title attribute
// (the run-inspector row split).
import { CORE_METRICS } from '@praxis/schema';
import { metricLabelKey, useT } from '../i18n';
import { resultsPresent, useStore } from '../store';
import { fmtNum } from '../format';

export function MetricsPanel() {
  const t = useT();
  const metrics = useStore((s) => s.metrics);
  const stale = useStore((s) => s.resultsStale && resultsPresent(s));
  return (
    <section className="metrics" data-stale={String(stale)}>
      <h2>
        {t('metrics.title')}
        {stale && (
          <span className="stale-badge" data-testid="metrics-stale">
            {t('results.stale')}
          </span>
        )}
      </h2>
      <div className="chip-grid">
        {/* the 17 core metric ids (engine § 5.2) stay untranslated — they are
            the chip's identity (data-testid + title); the caption localizes */}
        {CORE_METRICS.map((id) => (
          <div key={id} className="chip" data-testid={`metric-${id}`}>
            <span className="chip-name" title={id}>
              {t(metricLabelKey(id))}
            </span>
            <b className="chip-value">{fmtNum(metrics[id])}</b>
          </div>
        ))}
      </div>
    </section>
  );
}
