// Run inspector — the mode overlay's featured metrics (architecture § 3) for
// the current run: for `system` — saturation (utilization), queue depth and the
// derived per-block circuit-breaker state (breaker-* events of the run log).
import { useStore } from '../store';
import { MODE_METRIC_ROWS, breakerStates } from '../modeOverlay';
import type { ModeMetricRow } from '../modeOverlay';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n';
import { fmtNum } from '../format';

/** The dictionary key for a mode-overlay row label (metric/derived id → key). */
function rowLabelKey(row: ModeMetricRow): MessageKey {
  return `runInspector.row.${row.derived ?? row.metric}` as MessageKey;
}

export function RunInspector() {
  const t = useT();
  const scenario = useStore((s) => s.scenario);
  const metrics = useStore((s) => s.metrics);
  const events = useStore((s) => s.events);
  if (!scenario) return null;
  const rows = MODE_METRIC_ROWS[scenario.metadata.mode] ?? [];
  if (rows.length === 0) return null;
  const breakers = breakerStates(scenario, events);
  return (
    <section className="metrics" data-testid="run-inspector">
      <h2>{t('runInspector.title')}</h2>
      <div className="chip-grid">
        {rows.map((row) =>
          row.derived === 'breaker-state' ? (
            <div key={row.label} className="chip" data-testid="run-metric-breaker-state">
              <span className="chip-name">{t(rowLabelKey(row))}</span>
              {/* breaker states (closed/open/half-open) are untranslated ids */}
              <b className="chip-value">
                {breakers.length === 0
                  ? t('runInspector.na')
                  : breakers.map((b) => t('runInspector.breaker', { block: b.blockId, state: b.state, trips: b.trips })).join(', ')}
              </b>
            </div>
          ) : (
            <div key={row.label} className="chip" data-testid={`run-metric-${row.label.replace(/ /g, '-')}`}>
              <span className="chip-name" title={row.metric}>
                {t(rowLabelKey(row))}
              </span>
              <b className="chip-value">{fmtNum(metrics[row.metric!])}</b>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
