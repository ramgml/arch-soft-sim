// Fault injection panel — edits `scenario.faults` (data-model § 2) for both
// level and sandbox workspaces: add a fault from the closed core action
// catalog (engine § 6.2 semantics), target an existing block, pick the firing
// moment on a virtual-time slider. Round-trips through dump/load (§ 11).
import { useState } from 'react';
import { FAULT_ACTIONS } from '@praxis/schema';
import type { FaultAction } from '@praxis/schema';
import { useT } from '../i18n';
import { useStore } from '../store';
import { fmtDuration } from '../format';

/** Moment slider horizon: the scenario's own time budget when finite. */
function sliderMax(until: number | 'completion' | undefined, deadline: number | undefined): number {
  if (typeof until === 'number') return until;
  if (deadline !== undefined) return deadline;
  return 120_000_000;
}

/** replica faults take {shard, replica}; other actions have no params. */
function needsParams(action: FaultAction): boolean {
  return action === 'replica-down' || action === 'replica-up';
}

export function FaultsPanel() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const scenario = useStore((s) => s.scenario);
  const addFault = useStore((s) => s.addFault);
  const removeFault = useStore((s) => s.removeFault);

  const [action, setAction] = useState<FaultAction>('service-down');
  const [target, setTarget] = useState<string>('');
  const [at, setAt] = useState<number>(0);
  const [shard, setShard] = useState<string>('0');
  const [replica, setReplica] = useState<string>('0');

  if (!scenario) return null;

  const blockIds = scenario.blocks.map((b) => b.id);
  const effectiveTarget = target || blockIds[0] || '';
  const max = sliderMax(scenario.until, scenario.deadline);

  const add = () => {
    if (!effectiveTarget) return;
    const params = needsParams(action)
      ? { shard: Math.max(0, Number.parseInt(shard, 10) || 0), replica: Math.max(0, Number.parseInt(replica, 10) || 0) }
      : undefined;
    addFault({
      at: Math.max(0, Math.round(at)),
      action,
      target: effectiveTarget,
      ...(params !== undefined ? { params } : {}),
    });
  };

  return (
    <section data-testid="faults-panel" className="editor">
      <h2>{t('faults.title')}</h2>
      <ul className="editor-list">
        {scenario.faults.map((f, i) => (
          <li key={i} data-testid={`fault-row-${i}`}>
            {/* fault actions/targets are engine ids — untranslated; the moment
                renders through the shared virtual-time formatter (same units as
                the inspector) */}
            <span>
              {fmtDuration(f.at, locale)} · {f.action} → {f.target}
              {f.params ? ` (${Object.entries(f.params).map(([k, v]) => `${k}=${v}`).join(', ')})` : ''}
            </span>
            <button data-testid={`fault-remove-${i}`} aria-label={t('faults.remove', { index: i })} onClick={() => removeFault(i)}>
              ✕
            </button>
          </li>
        ))}
        {scenario.faults.length === 0 && <li className="muted">{t('faults.empty')}</li>}
      </ul>

      <div className="row">
        <select data-testid="fault-new-action" value={action} onChange={(e) => setAction(e.target.value as FaultAction)} aria-label={t('faults.action')}>
          {FAULT_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <select data-testid="fault-new-target" value={effectiveTarget} onChange={(e) => setTarget(e.target.value)} aria-label={t('faults.target')}>
          {blockIds.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
      </div>
      <div className="row">
        <input
          data-testid="fault-new-at-slider"
          type="range"
          min={0}
          max={max}
          step={500_000}
          value={Math.min(at, max)}
          aria-label={t('faults.momentSlider')}
          onChange={(e) => setAt(Number.parseInt(e.target.value, 10) || 0)}
        />
        <input
          data-testid="fault-new-at"
          type="number"
          min={0}
          value={at}
          aria-label={t('faults.moment')}
          onChange={(e) => setAt(Number.parseInt(e.target.value, 10) || 0)}
        />
      </div>
      {needsParams(action) && (
        <div className="row">
          <input data-testid="fault-new-shard" type="number" min={0} value={shard} aria-label={t('faults.shard')} onChange={(e) => setShard(e.target.value)} />
          <input data-testid="fault-new-replica" type="number" min={0} value={replica} aria-label={t('faults.replica')} onChange={(e) => setReplica(e.target.value)} />
        </div>
      )}
      <div className="row">
        <button data-testid="fault-add" onClick={add} disabled={blockIds.length === 0}>
          {t('faults.add')}
        </button>
      </div>
    </section>
  );
}
