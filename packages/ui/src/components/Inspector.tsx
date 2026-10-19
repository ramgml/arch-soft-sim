// Inspector — scenario.parameters in declaration order; control type per § 5
// (number for int/float with min/max/step, checkbox for bool, select for enum).
// After a run the check-rule report (engine § 8.3 details) lists the violating
// edges here — mirroring the deadlock diagnostics of engine § 7.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { localizedTitle, t, useT, type Locale } from '../i18n';
import { blockTerm } from '../profiles';
import { checkViolations } from '../violations';
import { fmtDuration, isTimeLabel, parseDuration } from '../format';
import { CORE_BLOCKS } from '@praxis/schema';
import type { ScenarioBlock, ScenarioParam } from '@praxis/schema';

/** Virtual-time parameter input (inputs contract): shows the µs value formatted
 *  with the shared unit picker ("60 s", localized label) and accepts BOTH
 *  formats — a bare number is µs (60000000), a suffixed value is a duration
 *  ("60 s" / "60000 ms" / "500 µs", en + ru unit labels). An unparseable edit
 *  is marked (aria-invalid) and never committed; blur restores the formatted
 *  value of the store. */
function TimeInput({
  value,
  locale,
  onCommit,
  testId,
  title,
}: {
  value: number;
  locale: Locale;
  onCommit: (us: number) => void;
  testId: string;
  title?: string;
}) {
  const [text, setText] = useState(() => fmtDuration(value, locale));
  const focused = useRef(false);
  // Re-sync the display when the value changes under us (undo/redo, preset,
  // slider) — never mid-edit.
  useEffect(() => {
    if (!focused.current) setText(fmtDuration(value, locale));
  }, [value, locale]);
  const invalid = text.trim() !== '' && parseDuration(text) === undefined;
  const hint = t(locale, 'time.inputHint');
  return (
    <input
      data-testid={testId}
      type="text"
      inputMode="decimal"
      value={text}
      aria-invalid={invalid}
      title={title ? `${title}\n${hint}` : hint}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(e) => {
        setText(e.target.value);
        const us = parseDuration(e.target.value);
        if (us !== undefined) onCommit(us);
      }}
      onBlur={() => {
        focused.current = false;
        setText(fmtDuration(value, locale));
      }}
    />
  );
}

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
  const t = useT();
  const decl = CORE_BLOCKS.find((b) => b.id === type);
  const entries = Object.entries(decl?.params ?? {});
  if (entries.length === 0) return null;
  return (
    <div className="muted" data-testid="inspector-block-params">
      <h3>{t('inspector.blockParamsDefaults')}</h3>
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

/** Sandbox editor for the selected block's catalog parameters (mc-45): control
 *  shape per § 3 type, range from the catalog (store clamps), hint pair as the
 *  row tooltip. Levels never render this — authored block params are the lesson. */
function BlockParamEditor({ block }: { block: ScenarioBlock }) {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const setBlockParam = useStore((s) => s.setBlockParam);
  const decl = CORE_BLOCKS.find((b) => b.id === block.type);
  const entries = Object.entries(decl?.params ?? {});
  if (entries.length === 0) return null;
  return (
    <div data-testid="inspector-block-params">
      <h3>{t('inspector.blockParams')}</h3>
      {entries.map(([name, p]) => {
        const value = block.params[name] ?? p.default;
        const hint = [p.doc, p.docRu].filter(Boolean).join('\n');
        return (
          <label key={name} className="param-row" title={hint}>
            <span className="param-label">{name}</span>
            {p.type === 'bool' ? (
              <input
                data-testid={`block-param-${name}`}
                title={hint}
                type="checkbox"
                checked={Boolean(value)}
                onChange={(e) => setBlockParam(block.id, name, e.target.checked)}
              />
            ) : p.type === 'enum' ? (
              <select
                data-testid={`block-param-${name}`}
                title={hint}
                value={String(value)}
                onChange={(e) => setBlockParam(block.id, name, e.target.value)}
              >
                {(p.values ?? []).map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            ) : p.type === 'string' ? (
              <input
                data-testid={`block-param-${name}`}
                title={hint}
                type="text"
                value={String(value)}
                onChange={(e) => setBlockParam(block.id, name, e.target.value)}
              />
            ) : isTimeLabel(p.doc, p.docRu) ? (
              <TimeInput
                testId={`block-param-${name}`}
                locale={locale}
                value={typeof value === 'number' ? value : 0}
                title={hint}
                onCommit={(us) => setBlockParam(block.id, name, p.type === 'int' ? Math.round(us) : us)}
              />
            ) : (
              <input
                data-testid={`block-param-${name}`}
                title={hint}
                type="number"
                min={p.min}
                max={p.max}
                step={p.type === 'int' ? 1 : 0.01}
                value={typeof value === 'number' ? value : ''}
                onChange={(e) => {
                  const parsed = p.type === 'int' ? Number.parseInt(e.target.value, 10) : Number.parseFloat(e.target.value);
                  if (Number.isFinite(parsed)) setBlockParam(block.id, name, parsed);
                }}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}

function ParamControl({ param }: { param: ScenarioParam }) {
  const locale = useStore((s) => s.locale);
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
  // µs-labeled parameters ("Breaker window, µs"): duration input — formatted
  // display, both input formats (raw µs or a duration with a unit).
  if (isTimeLabel(param.label) && Number.isFinite(numeric)) {
    return (
      <TimeInput
        testId={`param-${param.id}`}
        locale={locale}
        value={numeric}
        onCommit={(us) => setParam(param.id, param.type === 'int' ? Math.round(us) : us)}
      />
    );
  }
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
  const t = useT();
  const locale = useStore((s) => s.locale);
  const scenario = useStore((s) => s.scenario);
  const selection = useStore((s) => s.selection);
  const profileId = useStore((s) => s.profileId);
  const objectives = useStore((s) => s.objectives);
  const sandbox = useStore((s) => s.route.view === 'workspace' && s.route.kind === 'sandbox');
  if (!scenario) return null;
  const selected = selection?.kind === 'block' ? scenario.blocks.find((b) => b.id === selection.id) : undefined;
  const violations = checkViolations(objectives);
  return (
    <section className="inspector">
      <h2>{t('inspector.title')}</h2>
      {selected && <BlockTermLine type={selected.type} id={selected.id} profileId={profileId} />}
      {selected && sandbox && <BlockParamEditor block={selected} />}
      {selected && !sandbox && <BlockParamHints type={selected.type} />}
      {scenario.parameters.length === 0 && <p className="muted">{t('inspector.noParams')}</p>}
      {scenario.parameters.map((p) => (
        <label key={p.id} className="param-row">
          {/* the caption is en/ru content (`label`/`labelRu`) — the active
              locale picks one, like the titleRu of a level (fallback: label) */}
          <span className="param-label" title={p.id}>
            {localizedTitle({ title: p.label, titleRu: p.labelRu }, locale)}
          </span>
          <ParamControl param={p} />
        </label>
      ))}
      {objectives && (
        <div className="check-violations" data-testid="check-violations">
          <h3>{t('inspector.checkViolations')}</h3>
          {violations.length === 0 ? (
            <p className="muted">{t('inspector.noViolations')}</p>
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
