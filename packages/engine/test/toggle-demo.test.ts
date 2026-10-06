// Level toggle demo (P3): `content/levels/ports-adapters.yaml` — the A3 lesson
// (data-model § Level toggles, levels.md § A3). The base snapshot is the
// authored trap: the wiring calls outward, so the `dependency-rule` check fails
// and its `details` list the two violating edges (engine § 8.3). Applying the
// `in-memory` toggle materializes the alternative snapshot — the driven
// InMemoryAdapter in front of the same port, the dependency turned inward — and
// that variant wins as authored. Both runs stay deterministic: same seed →
// byte-identical log.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyToggle, loadContent } from '@praxis/schema';
import { createRegistries, runScenario } from '../src/index.js';

const CONTENT_ROOT = join(import.meta.dirname, '../../../content');

function loadCore() {
  const files = [{ path: 'blocks.yaml', text: readFileSync(join(CONTENT_ROOT, 'blocks.yaml'), 'utf8') }];
  for (const dir of ['tracks', 'palettes', 'levels'] as const) {
    for (const f of readdirSync(join(CONTENT_ROOT, dir)).sort()) {
      files.push({ path: `${dir}/${f}`, text: readFileSync(join(CONTENT_ROOT, dir, f), 'utf8') });
    }
  }
  const { findings, content } = loadContent(files);
  expect(findings, JSON.stringify(findings)).toEqual([]);
  return content!;
}

const { primitives, metrics, evaluators } = createRegistries();
const content = loadCore();
const base = content.levels.get('ports-adapters')!;
const toggle = base.kind === 'Level' ? base.toggles.find((t) => t.id === 'in-memory')! : undefined;

function run(scenario: typeof base, runId: string) {
  const params: Record<string, number | boolean | string> = {};
  for (const p of scenario.parameters) params[p.id] = p.default;
  return runScenario(
    {
      runId,
      scenario,
      params,
      seed: scenario.seed ?? 12345,
      until: scenario.until ?? 'completion',
      deadline: scenario.deadline,
    },
    primitives,
    metrics,
    evaluators,
  );
}

describe('ports-adapters: level toggle demo (P3)', () => {
  it('base (PostgresAdapter): the authored trap — dependency-rule fails with 2 violating edges', () => {
    const first = run(base, 'toggle-base');
    expect(first.status).toBe('completed');
    expect(first.objectives.length).toBeGreaterThan(0);
    // the check item is the report: violated, with the violating edges listed
    const check = first.objectives.find((o) => o.kind === 'check')!;
    expect(check.satisfied).toBe(false);
    expect(check.details?.map((d) => d.edgeId)).toEqual(['e1', 'e2']);
    // determinism holds for the trap too: same seed → byte-identical log
    const second = run(base, 'toggle-base');
    expect(second.log.serialize()).toBe(first.log.serialize());
    expect(second.metrics).toEqual(first.metrics);
  });

  it('in-memory (InMemoryAdapter): the applied variant wins; same seed → byte-identical log', () => {
    const variant = applyToggle(base, toggle!);
    const first = run(variant, 'toggle-in-memory');
    expect(first.status).toBe('completed');
    expect(first.objectives.every((o) => o.satisfied)).toBe(true);
    expect(first.metrics.completed_tasks).toBe(1000);
    expect(first.metrics.invariant_violations).toBe(0);
    const second = run(variant, 'toggle-in-memory');
    expect(second.log.serialize()).toBe(first.log.serialize());
    expect(second.metrics).toEqual(first.metrics);
  });
});
