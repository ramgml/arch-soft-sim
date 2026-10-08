// Run inspector — the mode overlay's featured metrics (architecture § 3) for
// the current run: for `system` — saturation (utilization), queue depth and the
// derived per-block circuit-breaker state (breaker-* events of the run log).
// Engine § 7 diagnostics (task 74 DoD 1/2) render ABOVE the mode rows and are
// independent of them — a deadlock (R6) or an invalid run must show its
// participants/violations in every mode: the wait-for cycle as participants +
// waiter→holder edges (ids untranslated — they are the engine's § 4.6 output)
// and the run-gate findings of an `invalid` run.
import { useStore } from '../store';
import { MODE_METRIC_ROWS, breakerStates } from '../modeOverlay';
import type { ModeMetricRow } from '../modeOverlay';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n';
import { fmtMetricValue } from '../format';

/** The dictionary key for a mode-overlay row label (metric/derived id → key). */
function rowLabelKey(row: ModeMetricRow): MessageKey {
  return `runInspector.row.${row.derived ?? row.metric}` as MessageKey;
}

export function RunInspector() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const scenario = useStore((s) => s.scenario);
  const metrics = useStore((s) => s.metrics);
  const events = useStore((s) => s.events);
  const diagnostics = useStore((s) => s.diagnostics);
  if (!scenario) return null;
  const rows = MODE_METRIC_ROWS[scenario.metadata.mode] ?? [];
  const deadlock = diagnostics?.deadlock;
  const violations = diagnostics?.violations ?? [];
  if (rows.length === 0 && !deadlock && violations.length === 0) return null;
  const breakers = breakerStates(scenario, events);
  return (
    <>
      {(deadlock || violations.length > 0) && (
        <section className="metrics" data-testid="run-diagnostics">
          <h2>{t('run.diagnostics')}</h2>
          {deadlock && (
            <>
              <h3 data-testid="deadlock-cycle">{t('run.deadlockCycle')}</h3>
              {/* the cycle participants (engine § 7: task/resource ids) */}
              <div className="chip" data-testid="deadlock-participants">
                <span className="chip-name">{t('run.deadlockParticipants')}</span>
                <b className="chip-value">{deadlock.participants.join(', ')}</b>
              </div>
              {/* the wait-for edges closing the cycle: waiter → holder at the resource block */}
              <div data-testid="deadlock-edges">
                {deadlock.waitForEdges.map((e) => (
                  <div key={`${e.waiter}->${e.holder}`} data-testid={`waitfor-${e.waiter}`}>
                    {t('run.waitforEdge', { waiter: e.waiter, holder: e.holder, block: e.blockId })}
                  </div>
                ))}
              </div>
            </>
          )}
          {violations.length > 0 && (
            <>
              <h3 data-testid="violations-title">{t('run.violations')}</h3>
              <ul data-testid="run-violations">
                {violations.map((v, i) => (
                  <li key={`${v.rule}-${v.path}-${i}`} data-testid={`violation-${i}`}>
                    {t('run.violation', { rule: v.rule, path: v.path, message: v.message })}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      {rows.length > 0 && (
        <section className="metrics" data-testid="run-inspector">
          <h2>{t('runInspector.title')}</h2>
          <div className="chip-grid">
            {rows.map((row) =>
              row.derived === 'breaker-state' ? (
                <div key={row.label} className="chip" data-testid="run-metric-breaker-state">
                  <span className="chip-name">{t(rowLabelKey(row))}</span>
                  {/* breaker states: the `closed|open|half-open` ids are
                      contract (the run log carries them raw) — their words
                      here are chrome and localize per UI locale */}
                  <b className="chip-value">
                    {breakers.length === 0
                      ? t('runInspector.na')
                      : breakers
                          .map((b) =>
                            t('runInspector.breaker', {
                              block: b.blockId,
                              state: t(`runInspector.state.${b.state}` as MessageKey),
                              trips: b.trips,
                            }),
                          )
                          .join(', ')}
                  </b>
                </div>
              ) : (
                <div key={row.label} className="chip" data-testid={`run-metric-${row.label.replace(/ /g, '-')}`}>
                  <span className="chip-name" title={row.metric}>
                    {t(rowLabelKey(row))}
                  </span>
                  <b className="chip-value">
                    {/* time metrics (µs) render as durations — the same formatter as the objectives */}
                    {fmtMetricValue(row.metric, metrics[row.metric!], locale)}
                  </b>
                </div>
              ),
            )}
          </div>
        </section>
      )}
    </>
  );
}
