// Metrics — chips for the 17 core metrics; numeric value, integers as-is,
// fractional values with 2 decimals.
import { CORE_METRICS } from '@praxis/schema';
import { useStore } from '../store';
import { fmtNum } from '../format';

export function MetricsPanel() {
  const metrics = useStore((s) => s.metrics);
  return (
    <section className="metrics">
      <h2>Metrics</h2>
      <div className="chip-grid">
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
