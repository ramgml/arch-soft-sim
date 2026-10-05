/**
 * Round-trip tests: load(dump(load(file))) = structurally identical.
 * Property: parsing a valid YAML scenario and re-serializing produces
 * the same structure.
 */
import { describe, it, expect } from 'vitest';
import * as yaml from 'js-yaml';
import { ScenarioSchema } from '../src/schema/scenario.js';
import { dumpScenario, structuralEqual } from '../src/dump.js';
import type { Scenario } from '../src/schema/scenario.js';

// ─── Worked example from § 10 ───────────────────────────────────────────────

const WORKED_EXAMPLE_YAML = `
apiVersion: praxis/v1
kind: Level
metadata:
  id: worker-pool
  track: runtime
  title: "Worker pool"
  titleRu: "Пул воркеров"
  mode: concurrency
  difficulty: 2
  version: 1

blocks:
  - id: src
    type: source
    label: "Task source"
    x: 80
    y: 160
    params: { rate: 150, pattern: constant, burstSize: 10, taskCount: 1000 }
  - id: q
    type: queue
    label: "Ingress queue"
    x: 320
    y: 160
    params: { capacity: 256, overflow: block }
  - id: pool
    type: worker-pool
    label: "Workers"
    x: 560
    y: 160
    params: { workers: "\$workers", dist: constant, mean: "\$mean", spread: 0 }
  - id: out
    type: sink
    label: "Done"
    x: 800
    y: 160
    params: {}

edges:
  - id: e1
    from: { block: src, port: out }
    to: { block: q, port: in }
    delay: 0
  - id: e2
    from: { block: q, port: out }
    to: { block: pool, port: in }
    delay: 0
  - id: e3
    from: { block: pool, port: out }
    to: { block: out, port: in }
    delay: 0

parameters:
  - id: workers
    label: "Workers"
    type: int
    min: 1
    max: 32
    default: 4
    step: 1
  - id: mean
    label: "Service time, µs"
    type: int
    min: 10000
    max: 500000
    default: 100000
    step: 5000

objective:
  - kind: metric
    metric: { metric: completed_tasks, comparator: ">=", threshold: 1000 }
  - kind: metric
    metric: { metric: throughput, comparator: ">=", threshold: 100 }

until: 10000000
seed: 12345
`;

// ─── Additional test scenarios ───────────────────────────────────────────────

const SANDBOX_YAML = `
apiVersion: praxis/v1
kind: SandboxScenario
metadata:
  id: my-sandbox
  title: "My Sandbox"
  mode: concurrency
  difficulty: 1
  version: 1
blocks:
  - id: src
    type: source
    x: 0
    y: 0
    params: { rate: 10, pattern: constant, taskCount: 100 }
  - id: pool
    type: worker-pool
    x: 200
    y: 0
    params: { workers: 4, dist: constant, mean: 100000, spread: 0 }
  - id: out
    type: sink
    x: 400
    y: 0
    params: {}
edges:
  - id: e1
    from: { block: src, port: out }
    to: { block: pool, port: in }
    delay: 0
  - id: e2
    from: { block: pool, port: out }
    to: { block: out, port: in }
    delay: 0
parameters: []
objective: []
`;

const CHECK_OBJECTIVE_YAML = `
apiVersion: praxis/v1
kind: Level
metadata:
  id: test-check
  track: architecture
  title: "Test check"
  mode: clean
  difficulty: 1
  version: 1
blocks:
  - id: a
    type: adapter
    x: 0
    y: 0
    params: { name: myadapter, direction: driving }
  - id: p
    type: port
    x: 200
    y: 0
    params: { name: myport }
  - id: svc
    type: service
    x: 400
    y: 0
    params: {}
edges:
  - id: e1
    from: { block: a, port: out }
    to: { block: p, port: in }
    delay: 0
  - id: e2
    from: { block: p, port: out }
    to: { block: svc, port: in }
    delay: 0
parameters: []
objective:
  - kind: check
    rule: dependency-rule
`;

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('Round-trip: load → dump → load', () => {
  const testCases = [
    { name: 'worked example (§ 10)', yaml: WORKED_EXAMPLE_YAML },
    { name: 'sandbox scenario', yaml: SANDBOX_YAML },
    { name: 'check objective', yaml: CHECK_OBJECTIVE_YAML },
  ];

  for (const tc of testCases) {
    it(`${tc.name}: structural identity`, () => {
      // Step 1: parse
      const parsed = yaml.load(tc.yaml);
      const result1 = ScenarioSchema.safeParse(parsed);
      expect(result1.success).toBe(true);
      if (!result1.success) return;

      // Step 2: dump
      const dumped = dumpScenario(result1.data);

      // Step 3: parse again
      const result2 = ScenarioSchema.safeParse(dumped);
      expect(result2.success).toBe(true);
      if (!result2.success) return;

      // Step 4: structural equality
      expect(structuralEqual(result1.data, result2.data)).toBe(true);
    });
  }

  it('dumped object is JSON-serializable', () => {
    const parsed = yaml.load(WORKED_EXAMPLE_YAML);
    const result = ScenarioSchema.parse(parsed);
    const dumped = dumpScenario(result);

    // Should not throw
    const json = JSON.stringify(dumped);
    const reparsed = JSON.parse(json);
    expect(structuralEqual(dumped, reparsed)).toBe(true);
  });

  it('structuralEqual detects differences', () => {
    const a = { x: 1, y: [1, 2, 3] };
    const b = { x: 1, y: [1, 2, 4] };
    expect(structuralEqual(a, b)).toBe(false);
  });

  it('structuralEqual handles nested objects', () => {
    const a = { a: { b: { c: 1 } }, d: [1, { e: 2 }] };
    const b = { a: { b: { c: 1 } }, d: [1, { e: 2 }] };
    expect(structuralEqual(a, b)).toBe(true);
  });
});