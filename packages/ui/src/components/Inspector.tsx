// Inspector — scenario.parameters in declaration order; control type per § 5
// (number for int/float with min/max/step, checkbox for bool, select for enum).
// After a run the check-rule report (engine § 8.3 details) lists the violating
// edges here — mirroring the deadlock diagnostics of engine § 7.
import { useStore } from '../store';
import { blockTerm } from '../profiles';
import { checkViolations } from '../violations';
import { CORE_BLOCKS } from '@praxis/schema';
import type { ScenarioParam } from '@praxis/schema';

/** Selected-block header (mc-20): type id + the active profile's term — the
 *  node keeps its exact one-line contract (e2e toHaveText). The catalog hint
 *  pair (mc-38) renders as sibling lines beneath: what this block is, EN+RU. */
function BlockTermLine({ type, id, profileId }: { type: string; id: string; profileId: string | null }) {
  const t = blockTerm(profileId, type);
  const decl = CORE_BLOCKS.find((b) => b.id === type);
  return (
    <>
      <p className="muted" data-testid="inspector-block">
        {id} · {t ? `${t.abstraction} — ${t.term}` : type}
      </p>
      {decl?.doc && (
        <p className="muted" data-testid="inspector-block-doc">
          {decl.doc}
          {decl.docRu ? `\n${decl.docRu}` : ''}
        </p>
      )}
    </>
  );
}

/** Read-only reference of the selected block's catalog parameters (mc-38 hints):
 *  the catalog is the only source — no invented mappings for level params. */
function BlockParamHints({ type }: { type: string }) {
  const decl = CORE_BLOCKS.find((b) => b.id === type);
  const entries = Object.entries(decl?.params ?? {});
  if (entries.length === 0) return null;
  return (
    <div className="muted" data-testid="inspector-block-params">
      <h3>Block parameters (defaults)</h3>
      <ul>
        {entries.map(([name, p]) => (
          <li key={name}>
            <code>{name}</code> — {p.doc}
            {p.docRu ? ` / ${p.docRu}` : ''}
          </li>
        ))}
      </ul>
    </div>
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
      {selected && <BlockParamHints type={selected.type} />}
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
