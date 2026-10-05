// Inspector — scenario.parameters in declaration order; control type per § 5
// (number for int/float with min/max/step, checkbox for bool, select for enum).
// After a run the check-rule report (engine § 8.3 details) lists the violating
// edges here — mirroring the deadlock diagnostics of engine § 7.
import { useStore } from '../store';
import { blockTerm } from '../profiles';
import { checkViolations } from '../violations';
import type { ScenarioParam } from '@praxis/schema';

/** Selected-block header (mc-20): type id + the active profile's term. */
function BlockTermLine({ type, id, profileId }: { type: string; id: string; profileId: string | null }) {
  const t = blockTerm(profileId, type);
  return (
    <p className="muted" data-testid="inspector-block">
      {id} · {t ? `${t.abstraction} — ${t.term}` : type}
    </p>
  );
}

function ParamControl({ param }: { param: ScenarioParam }) {
  const value = useStore((s) => s.paramValues[param.id] ?? param.default);
  const setParam = useStore((s) => s.setParam);
  if (param.type === 'bool') {
    return (
      <input
        data-testid={`param-${param.id}`}
        type="checkbox"
        checked={Boolean(value)}
        onChange={(e) => setParam(param.id, e.target.checked)}
      />
    );
  }
  if (param.type === 'enum') {
    return (
      <select
        data-testid={`param-${param.id}`}
        value={String(value)}
        onChange={(e) => setParam(param.id, e.target.value)}
      >
        {(param.enum ?? []).map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
    );
  }
  const numeric = Number(value);
  return (
    <input
      data-testid={`param-${param.id}`}
      type="number"
      min={param.min}
      max={param.max}
      step={param.step ?? (param.type === 'int' ? 1 : 0.01)}
      value={Number.isFinite(numeric) ? numeric : ''}
      onChange={(e) => {
        const parsed = param.type === 'int' ? Number.parseInt(e.target.value, 10) : Number.parseFloat(e.target.value);
        if (Number.isFinite(parsed)) setParam(param.id, parsed);
      }}
    />
  );
}

export function Inspector() {
  const scenario = useStore((s) => s.scenario);
  const selection = useStore((s) => s.selection);
  const profileId = useStore((s) => s.profileId);
  const objectives = useStore((s) => s.objectives);
  if (!scenario) return null;
  const selected = selection?.kind === 'block' ? scenario.blocks.find((b) => b.id === selection.id) : undefined;
  const violations = checkViolations(objectives);
  return (
    <section className="inspector">
      <h2>Inspector</h2>
      {selected && <BlockTermLine type={selected.type} id={selected.id} profileId={profileId} />}
      {scenario.parameters.length === 0 && <p className="muted">No parameters.</p>}
      {scenario.parameters.map((p) => (
        <label key={p.id} className="param-row">
          <span className="param-label" title={p.id}>
            {p.label}
          </span>
          <ParamControl param={p} />
        </label>
      ))}
      {objectives && (
        <div className="check-violations" data-testid="check-violations">
          <h3>Check violations</h3>
          {violations.length === 0 ? (
            <p className="muted">No violating edges.</p>
          ) : (
            <ul>
              {violations.map((v) => (
                <li key={v.edgeId} data-testid="check-violation-edge" data-edge-id={v.edgeId}>
                  <code>{v.edgeId}</code>: {v.from} → {v.to}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
