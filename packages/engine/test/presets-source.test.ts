// § 8 presets at runtime: a preset block runs as its base type — including
// the run seeding. A preset over `source` must generate (the block table
// resolves extendsType, and the source seeding must resolve it the same way);
// pinned preset params act as defaults the scenario can override.

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createRegistries, runScenario } from '../src/index.js';
import type { PresetDecl } from '../src/registries.js';
import type { Scenario } from '@praxis/schema';
import { scenarioSchema } from '@praxis/schema';

function parseScenario(yaml: string): Scenario {
  return scenarioSchema.parse(parse(yaml)) as Scenario;
}

const SCENARIO = `
apiVersion: praxis/v1
kind: Level
metadata:
  id: preset-src
  track: runtime
  title: "Preset source"
  mode: concurrency
  difficulty: 1
  version: 1
blocks:
  - { id: src, type: lab/api-gateway, x: 0, y: 0, params: { rate: 1000, taskCount: 5 } }
  - { id: out, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: out, port: in } }
objective:
  - { kind: metric, metric: { metric: completed_tasks, comparator: ">=", threshold: 5 } }
until: 100000000
`;

/** § 8 preset over `source` with a pinned `pattern` the scenario omits. */
const PRESETS = new Map<string, PresetDecl>([
  [
    'lab/api-gateway',
    { extendsType: 'source', params: { pattern: { default: 'constant' }, burstSize: { default: 10 } } },
  ],
]);

describe('§ 8 preset-over-source runs as a source', () => {
  it('preset source is seeded at t=0 and generates through the run', () => {
    const { primitives, metrics, evaluators } = createRegistries();
    const r = runScenario(
      { runId: 'preset-src', scenario: parseScenario(SCENARIO), params: {}, seed: 12345, until: 'completion', presets: PRESETS },
      primitives,
      metrics,
      evaluators,
    );
    expect(r.status).toBe('completed');
    expect(r.metrics.completed_tasks).toBe(5);
    expect(r.objectives.every((o) => o.satisfied)).toBe(true);
  });
});
