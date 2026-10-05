// Inspector — scenario.parameters in declaration order; control type per § 5
// (number for int/float with min/max/step, checkbox for bool, select for enum).
import { useStore } from '../store';
import type { ScenarioParam } from '@praxis/schema';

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
  if (!scenario) return null;
  return (
    <section className="inspector">
      <h2>Inspector</h2>
      {scenario.parameters.length === 0 && <p className="muted">No parameters.</p>}
      {scenario.parameters.map((p) => (
        <label key={p.id} className="param-row">
          <span className="param-label" title={p.id}>
            {p.label}
          </span>
          <ParamControl param={p} />
        </label>
      ))}
    </section>
  );
}
