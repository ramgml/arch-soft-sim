/**
 * Validator tests — data-model § 6 validation rules.
 */
import { describe, it, expect } from 'vitest';
import { validateScenario } from '../src/validator.js';
import type { Scenario } from '../src/schema/scenario.js';

// ─── Helper: minimal valid scenario ─────────────────────────────────────────

function makeScenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    apiVersion: 'praxis/v1',
    kind: 'Level',
    metadata: {
      id: 'test-level',
      track: 'runtime',
      title: 'Test',
      mode: 'concurrency',
      difficulty: 1,
      version: 1,
    },
    blocks: [
      { id: 'src', type: 'source', x: 0, y: 0, params: { rate: 10, pattern: 'constant', taskCount: 100 } },
      { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
    ],
    edges: [
      { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
    ],
    parameters: [],
    objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 100 } }],
    ...overrides,
  };
}

// ─── Rule 1: Unique ids ─────────────────────────────────────────────────────

describe('Rule 1: unique ids', () => {
  it('passes with unique block ids', () => {
    const errors = validateScenario(makeScenario());
    const blockErrors = errors.filter((e) => e.rule === 'unique-block-id');
    expect(blockErrors).toHaveLength(0);
  });

  it('fails with duplicate block ids', () => {
    const s = makeScenario({
      blocks: [
        { id: 'dup', type: 'source', x: 0, y: 0, params: {} },
        { id: 'dup', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'unique-block-id')).toBe(true);
  });

  it('fails with duplicate edge ids', () => {
    const s = makeScenario({
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'unique-edge-id')).toBe(true);
  });
});

// ─── Rule 2: Edge references + port declarations ────────────────────────────

describe('Rule 2: edge references and ports', () => {
  it('fails when edge references non-existent source block', () => {
    const s = makeScenario({
      edges: [
        { id: 'e1', from: { block: 'nonexistent', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'edge-block-exists')).toBe(true);
  });

  it('fails when edge references non-existent target block', () => {
    const s = makeScenario({
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'nonexistent', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'edge-block-exists')).toBe(true);
  });

  it('fails when port is not declared on block type', () => {
    // source has only 'out', not 'fail'
    const s = makeScenario({
      edges: [
        { id: 'e1', from: { block: 'src', port: 'fail' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'port-declared')).toBe(true);
  });

  it('fails when target port is not "in"', () => {
    const s = makeScenario({
      blocks: [
        { id: 'src', type: 'source', x: 0, y: 0, params: {} },
        { id: 'q', type: 'queue', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'q', port: 'out' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'target-port-in')).toBe(true);
  });
});

// ─── Rule 2 (arity): out port exactly 1 (except load-balancer) ──────────────

describe('Rule 2: port arity', () => {
  it('fails when non-load-balancer out has >1 edges', () => {
    const s = makeScenario({
      blocks: [
        { id: 'src', type: 'source', x: 0, y: 0, params: {} },
        { id: 's1', type: 'sink', x: 100, y: 0, params: {} },
        { id: 's2', type: 'sink', x: 100, y: 100, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 's1', port: 'in' }, delay: 0 },
        { id: 'e2', from: { block: 'src', port: 'out' }, to: { block: 's2', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'port-arity-out')).toBe(true);
  });

  it('allows load-balancer out with ≥2 edges', () => {
    const s = makeScenario({
      blocks: [
        { id: 'src', type: 'source', x: 0, y: 0, params: {} },
        { id: 'lb', type: 'load-balancer', x: 100, y: 0, params: {} },
        { id: 's1', type: 'sink', x: 200, y: 0, params: {} },
        { id: 's2', type: 'sink', x: 200, y: 100, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'lb', port: 'in' }, delay: 0 },
        { id: 'e2', from: { block: 'lb', port: 'out' }, to: { block: 's1', port: 'in' }, delay: 0 },
        { id: 'e3', from: { block: 'lb', port: 'out' }, to: { block: 's2', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'port-arity-out')).toHaveLength(0);
  });

  it('fails when fail port has >1 edges', () => {
    const s = makeScenario({
      blocks: [
        { id: 'src', type: 'source', x: 0, y: 0, params: {} },
        { id: 'pool', type: 'worker-pool', x: 100, y: 0, params: {} },
        { id: 's1', type: 'sink', x: 200, y: 0, params: {} },
        { id: 's2', type: 'sink', x: 200, y: 100, params: {} },
        { id: 's3', type: 'sink', x: 200, y: 200, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'pool', port: 'in' }, delay: 0 },
        { id: 'e2', from: { block: 'pool', port: 'out' }, to: { block: 's1', port: 'in' }, delay: 0 },
        { id: 'e3', from: { block: 'pool', port: 'fail' }, to: { block: 's2', port: 'in' }, delay: 0 },
        { id: 'e4', from: { block: 'pool', port: 'fail' }, to: { block: 's3', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'port-arity-fail')).toBe(true);
  });
});

// ─── Rule 3: Param ranges ───────────────────────────────────────────────────

describe('Rule 3: param ranges', () => {
  it('fails when param value is out of range', () => {
    const s = makeScenario({
      blocks: [
        { id: 'src', type: 'source', x: 0, y: 0, params: { rate: 999999, pattern: 'constant', taskCount: 100 } },
        { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'param-range')).toBe(true);
  });

  it('fails when enum value is not in allowed set', () => {
    const s = makeScenario({
      blocks: [
        { id: 'src', type: 'source', x: 0, y: 0, params: { rate: 10, pattern: 'invalid-pattern', taskCount: 100 } },
        { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'param-range')).toBe(true);
  });

  it('resolves $param bindings and checks ranges', () => {
    const s = makeScenario({
      blocks: [
        { id: 'pool', type: 'worker-pool', x: 0, y: 0, params: { workers: '$w', dist: 'constant', mean: 100000, spread: 0 } },
        { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'pool', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
      parameters: [
        { id: 'w', label: 'Workers', type: 'int', min: 1, max: 32, default: 4, step: 1 },
      ],
      objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
    });
    const errors = validateScenario(s);
    // $w resolves to 4, which is in [1, 1024] — should be fine
    expect(errors.filter((e) => e.rule === 'param-range')).toHaveLength(0);
  });

  it('fails when $param binding resolves to out-of-range value', () => {
    const s = makeScenario({
      blocks: [
        { id: 'pool', type: 'worker-pool', x: 0, y: 0, params: { workers: '$w', dist: 'constant', mean: 100000, spread: 0 } },
        { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'pool', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
      parameters: [
        { id: 'w', label: 'Workers', type: 'int', min: 1, max: 2000, default: 2000, step: 1 },
      ],
      objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
    });
    const errors = validateScenario(s);
    // $w resolves to 2000, which exceeds worker-pool workers max (1024)
    expect(errors.some((e) => e.rule === 'param-range' && e.message.includes('outside range'))).toBe(true);
  });

  it('fails when parameter min > max', () => {
    const s = makeScenario({
      parameters: [
        { id: 'bad', label: 'Bad', type: 'int', min: 100, max: 10, default: 50, step: 1 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'param-range' && e.message.includes('min'))).toBe(true);
  });
});

// ─── Rule 4: Level requires objective ───────────────────────────────────────

describe('Rule 4: level objective', () => {
  it('fails when Level has empty objective', () => {
    const s = makeScenario({ objective: [] });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'level-objective-required')).toBe(true);
  });

  it('passes when SandboxScenario has empty objective', () => {
    const s = makeScenario({ kind: 'SandboxScenario', objective: [] });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'level-objective-required')).toBe(false);
  });
});

// ─── Rule 5: Track validation ───────────────────────────────────────────────

describe('Rule 5: track validation', () => {
  it('fails when Level has no track', () => {
    const s = makeScenario();
    delete (s.metadata as any).track;
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'level-track-required')).toBe(true);
  });

  it('fails when mode is not in track modes', () => {
    const s = makeScenario({ metadata: { ...makeScenario().metadata, mode: 'ddd' } });
    const errors = validateScenario(s);
    // ddd is not in runtime's modes [concurrency, async, queues]
    expect(errors.some((e) => e.rule === 'track-mode')).toBe(true);
  });

  it('passes when mode is in track modes', () => {
    const s = makeScenario({ metadata: { ...makeScenario().metadata, mode: 'async' } });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'track-mode')).toHaveLength(0);
  });

  it('passes when track is system-design with mode system', () => {
    const s = makeScenario({
      metadata: { ...makeScenario().metadata, track: 'system-design', mode: 'system' },
    });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'track-mode')).toHaveLength(0);
  });
});

// ─── Rule 6: Mode → allowed block categories ────────────────────────────────

describe('Rule 6: mode → allowed block categories', () => {
  it('passes with concurrency blocks in concurrency mode', () => {
    const s = makeScenario();
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'block-type-allowed')).toHaveLength(0);
  });

  it('fails when using async block in concurrency mode', () => {
    const s = makeScenario({
      blocks: [
        { id: 'el', type: 'event-loop', x: 0, y: 0, params: {} },
        { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'el', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'block-type-allowed')).toBe(true);
  });

  it('allows async blocks in async mode', () => {
    const s = makeScenario({
      metadata: { ...makeScenario().metadata, mode: 'async' },
      blocks: [
        { id: 'el', type: 'event-loop', x: 0, y: 0, params: {} },
        { id: 'sink', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'el', port: 'out' }, to: { block: 'sink', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'block-type-allowed')).toHaveLength(0);
  });

  it('allows all blocks in ddd mode', () => {
    const s = makeScenario({
      metadata: { ...makeScenario().metadata, track: 'architecture', mode: 'ddd' },
      blocks: [
        { id: 'bc', type: 'bounded-context', x: 0, y: 0, params: { name: 'orders' } },
      ],
      edges: [],
    });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'block-type-allowed')).toHaveLength(0);
  });
});

// ─── Faults validation ──────────────────────────────────────────────────────

describe('Faults validation', () => {
  it('fails when fault target block does not exist', () => {
    const s = makeScenario({
      faults: [
        { at: 1000, action: 'replica-down', target: 'nonexistent' },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'fault-target-exists')).toBe(true);
  });

  it('passes when fault target block exists', () => {
    const s = makeScenario({
      faults: [
        { at: 1000, action: 'replica-down', target: 'src' },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'fault-target-exists')).toHaveLength(0);
  });
});

// ─── Objective validation ───────────────────────────────────────────────────

describe('Objective validation', () => {
  it('fails with unknown metric id', () => {
    const s = makeScenario({
      objective: [
        { kind: 'metric', metric: { metric: 'nonexistent_metric', comparator: '>=', threshold: 0 } },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'objective-metric-id')).toBe(true);
  });

  it('passes with namespaced metric id', () => {
    const s = makeScenario({
      objective: [
        { kind: 'metric', metric: { metric: 'agent-lab/token-cost', comparator: '>=', threshold: 0 } },
      ],
    });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'objective-metric-id')).toHaveLength(0);
  });

  it('fails with unknown check rule', () => {
    const s = makeScenario({
      objective: [{ kind: 'check', rule: 'nonexistent-rule' }],
    });
    const errors = validateScenario(s);
    expect(errors.some((e) => e.rule === 'objective-check-rule')).toBe(true);
  });

  it('passes with core check rule', () => {
    const s = makeScenario({
      objective: [{ kind: 'check', rule: 'dependency-rule' }],
    });
    const errors = validateScenario(s);
    expect(errors.filter((e) => e.rule === 'objective-check-rule')).toHaveLength(0);
  });
});

// ─── Error format: {path, rule} ─────────────────────────────────────────────

describe('Error format', () => {
  it('all errors have path and rule fields', () => {
    const s = makeScenario({
      blocks: [
        { id: 'dup', type: 'source', x: 0, y: 0, params: {} },
        { id: 'dup', type: 'sink', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'dup', port: 'out' }, to: { block: 'dup', port: 'in' }, delay: 0 },
      ],
    });
    const errors = validateScenario(s);
    for (const err of errors) {
      expect(err).toHaveProperty('path');
      expect(err).toHaveProperty('rule');
      expect(err).toHaveProperty('message');
      expect(typeof err.path).toBe('string');
      expect(typeof err.rule).toBe('string');
      expect(typeof err.message).toBe('string');
    }
  });
});