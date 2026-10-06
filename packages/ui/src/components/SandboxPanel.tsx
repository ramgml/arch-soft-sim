// Sandbox extras — save/export, seed, objective editor (metric + check) and
// parameter editor (add/remove), per contract § Right panel; plus publishing
// the workspace to the community service (community-backend § HTTP API — the
// publishable blob is the § 6 triple: snapshot + params + seed).
import { useState } from 'react';
import { CORE_CHECK_RULES, CORE_METRICS, METRIC_COMPARATORS } from '@praxis/schema';
import type { ScenarioParamType } from '@praxis/schema';
import { CommunityError, publishPayload } from '../community';
import { useStore } from '../store';
import { useT } from '../i18n';
import { SANDBOX_BACKUP_KEY } from '../sandbox';
import { COMPARATOR_TEXT } from '../format';

const PARAM_TYPES: ScenarioParamType[] = ['int', 'float', 'bool', 'enum'];

export function SandboxPanel() {
  const t = useT();
  const scenario = useStore((s) => s.scenario);
  const sandboxRecovered = useStore((s) => s.sandboxRecovered);
  const seed = useStore((s) => s.seed);
  const setSeed = useStore((s) => s.setSeed);
  const saveSandbox = useStore((s) => s.saveSandbox);
  const exportSandbox = useStore((s) => s.exportSandbox);
  const addMetricObjective = useStore((s) => s.addMetricObjective);
  const addCheckObjective = useStore((s) => s.addCheckObjective);
  const removeObjective = useStore((s) => s.removeObjective);
  const addParameter = useStore((s) => s.addParameter);
  const removeParameter = useStore((s) => s.removeParameter);
  const sharePayload = useStore((s) => s.sharePayload);

  const [metric, setMetric] = useState<string>(CORE_METRICS[0]);
  const [comparator, setComparator] = useState<string>('<=');
  const [threshold, setThreshold] = useState<string>('0');
  const [rule, setRule] = useState<string>(CORE_CHECK_RULES[0]?.id ?? 'dependency-rule');
  const [paramId, setParamId] = useState('');
  const [paramType, setParamType] = useState<ScenarioParamType>('int');
  const [paramMin, setParamMin] = useState('0');
  const [paramMax, setParamMax] = useState('100');
  const [paramDefault, setParamDefault] = useState('0');
  const [paramEnum, setParamEnum] = useState('a,b');
  const [pubTitle, setPubTitle] = useState('');
  const [pubNote, setPubNote] = useState('');

  if (!scenario) return null;

  // Publish (Опубликовать) — publishes snapshot + params + seed as an
  // ExtensionPack blob + published run; the service assigns id/createdAt.
  const publish = async () => {
    const payload = sharePayload();
    if (!payload) return;
    const title = (pubTitle.trim() || payload.scenario.metadata.title).slice(0, 120);
    setPubNote('publishing…');
    try {
      const item = await publishPayload(payload, title);
      setPubNote(`published ${item.metadata.id}`);
    } catch (e) {
      setPubNote(
        e instanceof CommunityError
          ? `publish failed (${e.code}): ${e.message}`
          : `publish failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  };

  const addParam = () => {
    const id = paramId.trim();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return;
    let def: number | boolean | string = paramDefault;
    if (paramType === 'int') def = Number.parseInt(paramDefault, 10) || 0;
    else if (paramType === 'float') def = Number.parseFloat(paramDefault) || 0;
    else if (paramType === 'bool') def = paramDefault === 'true';
    const min = paramMin === '' ? undefined : Number.parseFloat(paramMin);
    const max = paramMax === '' ? undefined : Number.parseFloat(paramMax);
    addParameter({
      id,
      type: paramType,
      ...(min !== undefined && Number.isFinite(min) ? { min } : {}),
      ...(max !== undefined && Number.isFinite(max) ? { max } : {}),
      default: def,
      ...(paramType === 'enum' ? { enum: paramEnum.split(',').map((v) => v.trim()).filter(Boolean) } : {}),
    });
    setParamId('');
  };

  return (
    <section className="sandbox-panel">
      <h2>Sandbox</h2>
      {sandboxRecovered && (
        <p className="hint" data-testid="sandbox-recovered">
          {t('sandbox.recovered', { key: SANDBOX_BACKUP_KEY })}
        </p>
      )}
      <div className="row">
        <label className="param-row">
          <span>Seed</span>
          <input data-testid="sandbox-seed" type="number" value={seed} onChange={(e) => setSeed(Number.parseInt(e.target.value, 10) || 0)} />
        </label>
        <button data-testid="sandbox-save" onClick={saveSandbox}>
          Save
        </button>
        <button data-testid="sandbox-export" onClick={exportSandbox}>
          Export YAML
        </button>
      </div>

      <section data-testid="obj-editor" className="editor">
        <h3>Objectives</h3>
        <ul className="editor-list">
          {scenario.objective.map((o, i) => (
            <li key={i}>
              <span>
                {o.kind === 'metric'
                  ? `metric ${o.metric.metric} ${COMPARATOR_TEXT[o.metric.comparator] ?? o.metric.comparator} ${o.metric.threshold}`
                  : `check ${o.rule}`}
              </span>
              <button data-testid={`obj-remove-${i}`} aria-label={`Remove objective ${i}`} onClick={() => removeObjective(i)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <h4>Add metric objective</h4>
        <div className="row">
          <select data-testid="obj-metric" value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="Metric">
            {CORE_METRICS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <select data-testid="obj-comparator" value={comparator} onChange={(e) => setComparator(e.target.value)} aria-label="Comparator">
            {METRIC_COMPARATORS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            data-testid="obj-threshold"
            type="number"
            value={threshold}
            aria-label="Threshold"
            onChange={(e) => setThreshold(e.target.value)}
          />
          <button
            data-testid="obj-add-metric"
            onClick={() => addMetricObjective(metric, comparator, Number.parseFloat(threshold) || 0)}
          >
            Add
          </button>
        </div>
        <h4>Add check objective</h4>
        <div className="row">
          <select data-testid="obj-rule" value={rule} onChange={(e) => setRule(e.target.value)} aria-label="Check rule">
            {CORE_CHECK_RULES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id}
              </option>
            ))}
          </select>
          <button data-testid="obj-add-check" onClick={() => addCheckObjective(rule)}>
            Add
          </button>
        </div>
      </section>

      <section data-testid="param-editor" className="editor">
        <h3>Parameters</h3>
        <ul className="editor-list">
          {scenario.parameters.map((p, i) => (
            <li key={p.id}>
              <span>
                {p.id} ({p.type})
              </span>
              <button data-testid={`param-remove-${i}`} aria-label={`Remove parameter ${p.id}`} onClick={() => removeParameter(i)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          <input data-testid="param-new-id" placeholder="id" value={paramId} onChange={(e) => setParamId(e.target.value)} />
          <select data-testid="param-new-type" value={paramType} onChange={(e) => setParamType(e.target.value as ScenarioParamType)}>
            {PARAM_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          <input data-testid="param-new-min" type="number" placeholder="min" value={paramMin} onChange={(e) => setParamMin(e.target.value)} />
          <input data-testid="param-new-max" type="number" placeholder="max" value={paramMax} onChange={(e) => setParamMax(e.target.value)} />
        </div>
        <div className="row">
          <input
            data-testid="param-new-default"
            placeholder="default"
            value={paramDefault}
            onChange={(e) => setParamDefault(e.target.value)}
          />
          {paramType === 'enum' && (
            <input data-testid="param-new-enum" placeholder="a,b,c" value={paramEnum} onChange={(e) => setParamEnum(e.target.value)} />
          )}
          <button data-testid="param-add" onClick={addParam}>
            Add parameter
          </button>
        </div>
      </section>

      <section data-testid="publish-panel" className="editor">
        <h3>Community</h3>
        <div className="row">
          <input
            data-testid="publish-title"
            placeholder="title"
            value={pubTitle}
            onChange={(e) => setPubTitle(e.target.value)}
            aria-label="Publish title"
          />
          <button data-testid="publish-btn" onClick={() => void publish()}>
            Опубликовать
          </button>
        </div>
        {pubNote !== '' && (
          <p data-testid="publish-note" className="muted">
            {pubNote}
          </p>
        )}
      </section>
    </section>
  );
}
