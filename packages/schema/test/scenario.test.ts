// Schema tests — shape rules of data-model § 2/§ 5/§ 11 and positional errors.

import { describe, expect, it } from 'vitest';
import { loadScenarioText } from '../src/load.js';

const valid = `
apiVersion: praxis/v1
kind: Level
metadata:
  id: worker-pool
  track: runtime
  title: "Worker pool"
  mode: concurrency
  difficulty: 2
  version: 1
blocks:
  - { id: src, type: source, x: 0, y: 0 }
  - { id: q, type: queue, x: 10, y: 0 }
  - { id: pool, type: worker-pool, x: 20, y: 0, params: { workers: "$workers", mean: "$mean" } }
  - { id: out, type: sink, x: 30, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: q, port: in } }
  - { id: e2, from: { block: q, port: out }, to: { block: pool, port: in } }
  - { id: e3, from: { block: pool, port: out }, to: { block: out, port: in } }
parameters:
  - { id: workers, label: "Workers", type: int, min: 1, max: 32, default: 4, step: 1 }
  - { id: mean, label: "Service time", type: int, min: 10000, max: 500000, default: 100000, step: 5000 }
objective:
  - { kind: metric, metric: { metric: completed_tasks, comparator: ">=", threshold: 1000 } }
until: 10000000
seed: 12345
`;

describe('scenario schema (§ 2)', () => {
  it('accepts a well-formed level', () => {
    const res = loadScenarioText(valid);
    expect(res.errors).toEqual([]);
    expect(res.scenario?.kind).toBe('Level');
  });

  it('reports the yaml rule with line/col for syntax errors', () => {
    const res = loadScenarioText('kind: Level\n  bad: [\n');
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatchObject({ rule: 'yaml' });
    expect(res.errors[0]?.line).toBeGreaterThan(0);
  });

  it('reports positional schema errors deep in the document', () => {
    const src = valid.replace('min: 1, max: 32, default: 4, step: 1', 'min: 1, max: 32, default: "four", step: 1');
    const res = loadScenarioText(src);
    expect(res.ok).toBe(false);
    const dflt = res.errors.find((f) => f.path.endsWith('parameters[0].default'));
    expect(dflt).toBeDefined();
    expect(dflt?.rule).toBe('schema');
    expect(dflt?.line).toBeGreaterThan(10);
  });

  it('rejects a SandboxScenario carrying a track field (§ 11)', () => {
    const src = valid.replace('kind: Level', 'kind: SandboxScenario');
    const res = loadScenarioText(src);
    expect(res.ok).toBe(false);
    expect(res.errors.some((f) => f.rule === 'schema' && f.path.includes('metadata'))).toBe(true);
  });

  it('rejects unknown kind (closed list)', () => {
    const res = loadScenarioText(valid.replace('kind: Level', 'kind: Scenario'));
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('requires apiVersion praxis/v1', () => {
    const res = loadScenarioText(valid.replace('apiVersion: praxis/v1', 'apiVersion: praxis/v2'));
    expect(res.ok).toBe(false);
  });

  it('rejects an edge port outside the § 4 closed set', () => {
    const src = valid.replace('port: out }, to: { block: q', 'port: east }, to: { block: q');
    const res = loadScenarioText(src);
    expect(res.ok).toBe(false);
    expect(res.errors[0]?.rule).toBe('schema');
  });

  it('requires deadline when until is "completion" (§ 2)', () => {
    const src = valid.replace('until: 10000000', 'until: "completion"');
    const res = loadScenarioText(src);
    expect(res.errors.some((f) => f.rule === 'deadline-required')).toBe(true);
  });

  it('accepts until "completion" with a deadline', () => {
    const src = valid.replace('until: 10000000', 'until: "completion"\ndeadline: 60000000');
    expect(loadScenarioText(src).errors).toEqual([]);
  });
});

describe('parameters (§ 5)', () => {
  const PARAM = '{ id: workers, label: "Workers", type: int, min: 1, max: 32, default: 4, step: 1 }';

  it('rejects enum default outside the value list', () => {
    const src = valid.replace(PARAM, '{ id: strat, label: "Strategy", type: enum, enum: [sync, async], default: eventual }');
    const res = loadScenarioText(src);
    expect(res.errors.some((f) => f.path.includes('parameters[0].default'))).toBe(true);
  });

  it('rejects bool parameter carrying min/max', () => {
    const src = valid.replace(PARAM, '{ id: flag, label: "Flag", type: bool, min: 0, default: true }');
    expect(loadScenarioText(src).errors.length).toBeGreaterThan(0);
  });

  it('accepts the optional labelRu caption and keeps it on the parsed parameter', () => {
    const src = valid.replace(PARAM, '{ id: workers, label: "Workers", labelRu: "Воркеры", type: int, min: 1, max: 32, default: 4, step: 1 }');
    const res = loadScenarioText(src);
    expect(res.errors).toEqual([]);
    expect(res.scenario?.parameters[0]?.label).toBe('Workers');
    expect(res.scenario?.parameters[0]?.labelRu).toBe('Воркеры');
  });

  it('rejects an empty labelRu (a caption is never blank)', () => {
    const src = valid.replace(PARAM, '{ id: workers, label: "Workers", labelRu: "", type: int, min: 1, max: 32, default: 4, step: 1 }');
    expect(loadScenarioText(src).errors.length).toBeGreaterThan(0);
  });
});
