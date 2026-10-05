// Objective evaluator tests — engine § 5.3 (trailing window), § 8.3
// (objectives: [{kind, satisfied, value, details?}]) and data-model.md § 7 check
// rules. `details` must carry exactly the violating edges. Graphs are
// constructed literally; no run needed (except the run:end pass-through leg).

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { scenarioSchema, type Scenario } from '@praxis/schema';
import { registerObjectiveEvaluators } from '../src/objectives.js';
import { createRegistries, runScenario } from '../src/index.js';
import {
  ObjectiveEvaluatorRegistry,
  type ObjectiveCheckDetail,
  type ObjectiveEnv,
  type ObjectiveItemView,
} from '../src/registries.js';

type BlockSpec = { id: string; type: string; params?: Record<string, number | boolean | string> };

const registry = registerObjectiveEvaluators(new ObjectiveEvaluatorRegistry());

function block(id: string, type: string, params?: Record<string, number | boolean | string>): BlockSpec {
  return params ? { id, type, params } : { id, type };
}

function namedContext(id: string, name: string): BlockSpec {
  return { id, type: 'bounded-context', params: { name } };
}

function envOf(
  blocks: BlockSpec[],
  edges: { id: string; from: string; to: string }[],
  metrics: Record<string, number> = {},
): ObjectiveEnv {
  return {
    metricValue: (metricId) => {
      const value = metrics[metricId];
      return value === undefined ? Number.NaN : value;
    },
    graph: {
      blocks: blocks.map((b) => ({ id: b.id, type: b.type, params: b.params ?? {} })),
      edges: edges.map((e) => ({
        id: e.id,
        from: { block: e.from, port: 'out' },
        to: { block: e.to, port: 'in' },
      })),
    },
  };
}

function evalMetric(env: ObjectiveEnv, item: ObjectiveItemView): { satisfied: boolean; value: number | boolean } {
  return registry.get('metric')!.evaluate(item, env);
}

function evalCheck(
  env: ObjectiveEnv,
  rule: string,
  params?: Record<string, number | boolean | string>,
): { satisfied: boolean; value: number | boolean; details?: ObjectiveCheckDetail[] } {
  return registry.get('check')!.evaluate(params ? { kind: 'check', rule, params } : { kind: 'check', rule }, env);
}

describe('registry registration (§ 9)', () => {
  it('registers the metric and check evaluators and returns the registry', () => {
    const fresh = registerObjectiveEvaluators(new ObjectiveEvaluatorRegistry());
    expect(fresh).toBeInstanceOf(ObjectiveEvaluatorRegistry);
    expect(fresh.get('metric')?.kind).toBe('metric');
    expect(fresh.get('check')?.kind).toBe('check');
  });
});

describe('metric evaluator — comparator table (§ 5, § 8.3)', () => {
  const item = (comparator: string, threshold: number, window?: number): ObjectiveItemView => ({
    kind: 'metric',
    metric: { metric: 'throughput', comparator, threshold, window },
  });

  it.each([
    ['<=', 5, 5, true],
    ['<=', 6, 5, false],
    ['>=', 5, 5, true],
    ['>=', 4, 5, false],
    ['==', 5, 5, true],
    ['==', 6, 5, false],
  ])('comparator %s with value %i vs threshold %i → satisfied %s', (comparator, value, threshold, satisfied) => {
    expect(evalMetric(envOf([], [], { throughput: value }), item(comparator, threshold))).toEqual({
      satisfied,
      value,
    });
  });

  it('passes the trailing window through to metricValue (§ 5.3)', () => {
    const seen: { metric: string; window: number | undefined }[] = [];
    const env: ObjectiveEnv = {
      metricValue: (metric, windowUs) => {
        seen.push({ metric, window: windowUs });
        return 42;
      },
      graph: { blocks: [], edges: [] },
    };
    expect(evalMetric(env, item('<=', 100, 10000000))).toEqual({ satisfied: true, value: 42 });
    expect(evalMetric(env, item('<=', 100))).toEqual({ satisfied: true, value: 42 });
    expect(seen).toEqual([
      { metric: 'throughput', window: 10000000 }, // trailing window ending at run end
      { metric: 'throughput', window: undefined }, // absent window → whole run
    ]);
  });

  it('unknown metric yields NaN and cannot hold', () => {
    expect(evalMetric(envOf([], []), item('<=', 100))).toEqual({ satisfied: false, value: Number.NaN });
  });

  it('unknown comparator cannot hold but still reports the value', () => {
    expect(evalMetric(envOf([], [], { throughput: 5 }), item('!=', 5))).toEqual({ satisfied: false, value: 5 });
  });
});

describe('dependency-rule (data-model § 7)', () => {
  it('adapter → port is legal (inward)', () => {
    const env = envOf([block('a', 'adapter'), block('p', 'port')], [{ id: 'e1', from: 'a', to: 'p' }]);
    expect(evalCheck(env, 'dependency-rule')).toEqual({ satisfied: true, value: 0, details: [] });
  });

  it('port → adapter is a violation', () => {
    const env = envOf([block('p', 'port'), block('a', 'adapter')], [{ id: 'e1', from: 'p', to: 'a' }]);
    expect(evalCheck(env, 'dependency-rule')).toEqual({
      satisfied: false,
      value: 1,
      details: [{ edgeId: 'e1', from: 'p', to: 'a' }],
    });
  });

  it('domain → port is a violation', () => {
    const env = envOf([block('agg', 'aggregate'), block('p', 'port')], [{ id: 'e1', from: 'agg', to: 'p' }]);
    expect(evalCheck(env, 'dependency-rule')).toEqual({
      satisfied: false,
      value: 1,
      details: [{ edgeId: 'e1', from: 'agg', to: 'p' }],
    });
  });

  it('layer level 2 → layer level 1 is legal (inward)', () => {
    const env = envOf(
      [block('outer', 'layer', { level: 2 }), block('inner', 'layer', { level: 1 })],
      [{ id: 'e1', from: 'outer', to: 'inner' }],
    );
    expect(evalCheck(env, 'dependency-rule')).toEqual({ satisfied: true, value: 0, details: [] });
  });

  it('layer level 1 → layer level 2 is a violation', () => {
    const env = envOf(
      [block('inner', 'layer', { level: 1 }), block('outer', 'layer', { level: 2 })],
      [{ id: 'e1', from: 'inner', to: 'outer' }],
    );
    expect(evalCheck(env, 'dependency-rule')).toEqual({
      satisfied: false,
      value: 1,
      details: [{ edgeId: 'e1', from: 'inner', to: 'outer' }],
    });
  });

  it('layer edges to the same level are violations (level ≥ L)', () => {
    const env = envOf(
      [block('l1', 'layer', { level: 1 }), block('l1b', 'layer', { level: 1 })],
      [{ id: 'e1', from: 'l1', to: 'l1b' }],
    );
    expect(evalCheck(env, 'dependency-rule')).toEqual({
      satisfied: false,
      value: 1,
      details: [{ edgeId: 'e1', from: 'l1', to: 'l1b' }],
    });
  });

  it('details carry exactly the violating edges: value counts every one, legal edges stay out', () => {
    const env = envOf(
      [
        block('p', 'port'),
        block('a', 'adapter'),
        block('inner', 'layer', { level: 1 }),
        block('outer', 'layer', { level: 2 }),
      ],
      [
        { id: 'e1', from: 'p', to: 'a' }, // port → adapter
        { id: 'e2', from: 'inner', to: 'outer' }, // level 1 → level 2
        { id: 'e3', from: 'outer', to: 'inner' }, // legal
      ],
    );
    expect(evalCheck(env, 'dependency-rule')).toEqual({
      satisfied: false,
      value: 2,
      details: [
        { edgeId: 'e1', from: 'p', to: 'a' },
        { edgeId: 'e2', from: 'inner', to: 'outer' },
      ],
    });
  });

  it('unknown rule cannot hold', () => {
    expect(evalCheck(envOf([], []), 'acme/unknown')).toEqual({ satisfied: false, value: 0 });
  });
});

describe('context-isolation (data-model § 7)', () => {
  it('a direct edge between two contexts is a violation', () => {
    const env = envOf(
      [namedContext('ctxA', 'Orders'), block('a1', 'aggregate'), namedContext('ctxB', 'Payments'), block('b1', 'aggregate')],
      [{ id: 'e1', from: 'a1', to: 'b1' }],
    );
    expect(evalCheck(env, 'context-isolation')).toEqual({
      satisfied: false,
      value: 1,
      details: [{ edgeId: 'e1', from: 'a1', to: 'b1' }],
    });
  });

  it('a path through domain-event is legal', () => {
    const env = envOf(
      [
        namedContext('ctxA', 'Orders'),
        block('a1', 'aggregate'),
        block('de', 'domain-event'), // declared inside Orders, bridges to Payments
        namedContext('ctxB', 'Payments'),
        block('b1', 'aggregate'),
      ],
      [
        { id: 'e1', from: 'a1', to: 'de' }, // within Orders
        { id: 'e2', from: 'de', to: 'b1' }, // cross-context, bridged via domain-event
      ],
    );
    expect(evalCheck(env, 'context-isolation')).toEqual({ satisfied: true, value: 0, details: [] });
  });

  it('direct edges accumulate in value and details; 2 transitions stay within the default limit', () => {
    const env = envOf(
      [
        namedContext('ctxA', 'A'),
        block('a1', 'aggregate'),
        namedContext('ctxB', 'B'),
        block('b1', 'aggregate'),
        namedContext('ctxC', 'C'),
        block('c1', 'aggregate'),
      ],
      [
        { id: 'e1', from: 'a1', to: 'b1' }, // direct A → B
        { id: 'e2', from: 'b1', to: 'c1' }, // direct B → C
      ],
    );
    // two violating edges; the single a1→c1 path crosses 2 boundaries = limit, not over
    expect(evalCheck(env, 'context-isolation')).toEqual({
      satisfied: false,
      value: 2,
      details: [
        { edgeId: 'e1', from: 'a1', to: 'b1' },
        { edgeId: 'e2', from: 'b1', to: 'c1' },
      ],
    });
  });

  it('a path crossing more than maxCrossCallsPerUseCase is a violation with no edge representation', () => {
    const blocks = [
      namedContext('ctxA', 'A'),
      block('a1', 'aggregate'),
      namedContext('ctxB', 'B'),
      block('deAB', 'domain-event'),
      namedContext('ctxC', 'C'),
      block('deBC', 'domain-event'),
      namedContext('ctxD', 'D'),
      block('d1', 'aggregate'),
    ];
    const edges = [
      { id: 'e1', from: 'a1', to: 'deAB' }, // A → B, bridged
      { id: 'e2', from: 'deAB', to: 'deBC' }, // B → C, bridged
      { id: 'e3', from: 'deBC', to: 'd1' }, // C → D, bridged
    ];
    // 3 boundary crossings over the default limit of 2 — a path violation is
    // not an edge violation, so details stays empty
    expect(evalCheck(envOf(blocks, edges), 'context-isolation')).toEqual({ satisfied: false, value: 1, details: [] });
    // raised limit → the same path holds
    expect(evalCheck(envOf(blocks, edges), 'context-isolation', { maxCrossCallsPerUseCase: 3 })).toEqual({
      satisfied: true,
      value: 0,
      details: [],
    });
  });

  it('minContexts requires bounded-context blocks', () => {
    const oneCtx = envOf([namedContext('ctxA', 'Orders'), block('a1', 'aggregate')], []);
    expect(evalCheck(oneCtx, 'context-isolation', { minContexts: 1 })).toEqual({ satisfied: true, value: 0, details: [] });
    // the minContexts shortfall is not an edge violation either
    expect(evalCheck(oneCtx, 'context-isolation', { minContexts: 3 })).toEqual({ satisfied: false, value: 1, details: [] });
  });

  it('a bounded-context without params.name opens no context and counts as none', () => {
    const env = envOf([block('anon', 'bounded-context'), block('a1', 'aggregate')], []);
    expect(evalCheck(env, 'context-isolation', { minContexts: 1 })).toEqual({ satisfied: false, value: 1, details: [] });
  });

  it('blocks before the first context belong to no context, so their edges never cross', () => {
    const env = envOf(
      [block('x', 'aggregate'), block('y', 'aggregate'), namedContext('ctxA', 'Orders'), block('a1', 'aggregate')],
      [{ id: 'e1', from: 'x', to: 'y' }],
    );
    expect(evalCheck(env, 'context-isolation')).toEqual({ satisfied: true, value: 0, details: [] });
  });
});

describe('run:end objectives carry details (§ 8.3 pass-through)', () => {
  const SCENARIO = (from: string, to: string): string => `
apiVersion: praxis/v1
kind: Level
metadata:
  id: dr-report
  track: runtime
  title: "Dependency report"
  mode: clean
  difficulty: 1
  version: 1
blocks:
  - { id: p, type: port, x: 0, y: 0 }
  - { id: a, type: adapter, x: 10, y: 0 }
edges:
  - { id: e1, from: { block: ${from}, port: out }, to: { block: ${to}, port: in } }
objective:
  - { kind: check, rule: dependency-rule }
until: 1000000
`;

  function runDetails(yaml: string) {
    const { primitives, metrics, evaluators } = createRegistries();
    return runScenario(
      {
        runId: 'r',
        scenario: scenarioSchema.parse(parse(yaml)) as Scenario,
        params: {},
        seed: 1,
        until: 'completion',
      },
      primitives,
      metrics,
      evaluators,
    ).objectives[0];
  }

  it('violating edge reaches run:end objectives[].details', () => {
    expect(runDetails(SCENARIO('p', 'a'))).toEqual({
      kind: 'check',
      satisfied: false,
      value: 1,
      details: [{ edgeId: 'e1', from: 'p', to: 'a' }],
    });
  });

  it('a legal graph reports an empty details list', () => {
    expect(runDetails(SCENARIO('a', 'p'))).toEqual({ kind: 'check', satisfied: true, value: 0, details: [] });
  });
});
