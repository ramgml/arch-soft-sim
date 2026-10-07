// Metrics — chips for the 17 core metrics; numeric value, integers as-is,
// fractional values with 2 decimals.
import { CORE_METRICS } from '@praxis/schema';
import { useT } from '../i18n';
import { useStore } from '../store';
import { fmtNum } from '../format';

export function MetricsPanel() {
  const t = useT();
  const metrics = useStore((s) => s.metrics);
  return (
    <section className="metrics">
      <h2>{t('metrics.title')}</h2>
      <div className="chip-grid">
        {/* the 17 core metric names (engine § 5.2) are untranslated ids */}
        {CORE_METRICS.map((id) => (
          <div key={id} className="chip" data-testid={`metric-${id}`}>
            <span className="chip-name">{id}</span>
            <b className="chip-value">{fmtNum(metrics[id])}</b>
          </div>
        ))}
      </div>
    </section>
  );
}
