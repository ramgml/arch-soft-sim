// Run inspector — the mode overlay's featured metrics (architecture § 3) for
// the current run: for `system` — saturation (utilization), queue depth and the
// derived per-block circuit-breaker state (breaker-* events of the run log).
import { useStore } from '../store';
import { MODE_METRIC_ROWS, breakerStates } from '../modeOverlay';
import { fmtNum } from '../format';

export function RunInspector() {
  const scenario = useStore((s) => s.scenario);
  const metrics = useStore((s) => s.metrics);
  const events = useStore((s) => s.events);
  if (!scenario) return null;
  const rows = MODE_METRIC_ROWS[scenario.metadata.mode] ?? [];
  if (rows.length === 0) return null;
  const breakers = breakerStates(scenario, events);
  return (
    <section className="metrics" data-testid="run-inspector">
      <h2>Run inspector</h2>
      <div className="chip-grid">
        {rows.map((row) =>
          row.derived === 'breaker-state' ? (
            <div key={row.label} className="chip" data-testid="run-metric-breaker-state">
              <span className="chip-name">{row.label}</span>
              <b className="chip-value">
                {breakers.length === 0
                  ? 'n/a'
                  : breakers.map((b) => `${b.blockId}: ${b.state} (trips: ${b.trips})`).join(', ')}
              </b>
            </div>
          ) : (
            <div key={row.label} className="chip" data-testid={`run-metric-${row.label.replace(/ /g, '-')}`}>
              <span className="chip-name" title={row.metric}>
                {row.label}
              </span>
              <b className="chip-value">{fmtNum(metrics[row.metric!])}</b>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
