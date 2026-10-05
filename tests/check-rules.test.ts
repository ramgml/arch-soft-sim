/**
 * Check rules tests — dependency-rule and context-isolation (data-model § 7).
 */
import { describe, it, expect } from 'vitest';
import { checkDependencyRule, checkContextIsolation } from '../src/check-rules.js';
import type { Scenario } from '../src/schema/scenario.js';

// ─── Helper ─────────────────────────────────────────────────────────────────

function makeScenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    apiVersion: 'praxis/v1',
    kind: 'Level',
    metadata: {
      id: 'test',
      track: 'architecture',
      title: 'Test',
      mode: 'clean',
      difficulty: 1,
      version: 1,
    },
    blocks: [],
    edges: [],
    parameters: [],
    objective: [{ kind: 'check', rule: 'dependency-rule' }],
    ...overrides,
  };
}

// ─── dependency-rule ────────────────────────────────────────────────────────

describe('dependency-rule', () => {
  it('passes with valid adapter → port → domain edges', () => {
    const s = makeScenario({
      blocks: [
        { id: 'a', type: 'adapter', x: 0, y: 0, params: {} },
        { id: 'p', type: 'port', x: 100, y: 0, params: {} },
        { id: 'svc', type: 'service', x: 200, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'a', port: 'out' }, to: { block: 'p', port: 'in' }, delay: 0 },
        { id: 'e2', from: { block: 'p', port: 'out' }, to: { block: 'svc', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkDependencyRule(s);
    expect(errors).toHaveLength(0);
  });

  it('fails when domain depends on port', () => {
    const s = makeScenario({
      blocks: [
        { id: 'svc', type: 'service', x: 0, y: 0, params: {} },
        { id: 'p', type: 'port', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'svc', port: 'out' }, to: { block: 'p', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkDependencyRule(s);
    expect(errors.some((e) => e.rule === 'dependency-rule')).toBe(true);
    expect(errors[0].message).toContain('domain block');
  });

  it('fails when port depends on adapter', () => {
    const s = makeScenario({
      blocks: [
        { id: 'p', type: 'port', x: 0, y: 0, params: {} },
        { id: 'a', type: 'adapter', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'p', port: 'out' }, to: { block: 'a', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkDependencyRule(s);
    expect(errors.some((e) => e.rule === 'dependency-rule')).toBe(true);
    expect(errors[0].message).toContain('port');
    expect(errors[0].message).toContain('adapter');
  });

  it('layer level check: passes with inward dependency', () => {
    const s = makeScenario({
      blocks: [
        { id: 'l1', type: 'layer', x: 0, y: 0, params: { level: 2 } },
        { id: 'l0', type: 'layer', x: 100, y: 0, params: { level: 1 } },
      ],
      edges: [
        { id: 'e1', from: { block: 'l1', port: 'out' }, to: { block: 'l0', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkDependencyRule(s);
    expect(errors).toHaveLength(0);
  });

  it('layer level check: fails with outward dependency', () => {
    const s = makeScenario({
      blocks: [
        { id: 'l0', type: 'layer', x: 0, y: 0, params: { level: 1 } },
        { id: 'l1', type: 'layer', x: 100, y: 0, params: { level: 2 } },
      ],
      edges: [
        { id: 'e1', from: { block: 'l0', port: 'out' }, to: { block: 'l1', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkDependencyRule(s);
    expect(errors.some((e) => e.rule === 'dependency-rule')).toBe(true);
    expect(errors[0].message).toContain('level');
  });

  it('layer level check: fails with same-level dependency', () => {
    const s = makeScenario({
      blocks: [
        { id: 'l1', type: 'layer', x: 0, y: 0, params: { level: 3 } },
        { id: 'l2', type: 'layer', x: 100, y: 0, params: { level: 3 } },
      ],
      edges: [
        { id: 'e1', from: { block: 'l1', port: 'out' }, to: { block: 'l2', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkDependencyRule(s);
    expect(errors.some((e) => e.rule === 'dependency-rule')).toBe(true);
  });

  it('returns errors with path and rule fields', () => {
    const s = makeScenario({
      blocks: [
        { id: 'svc', type: 'service', x: 0, y: 0, params: {} },
        { id: 'p', type: 'port', x: 100, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'svc', port: 'out' }, to: { block: 'p', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkDependencyRule(s);
    for (const err of errors) {
      expect(err).toHaveProperty('path');
      expect(err).toHaveProperty('rule');
      expect(err).toHaveProperty('message');
    }
  });
});

// ─── context-isolation ──────────────────────────────────────────────────────

describe('context-isolation', () => {
  it('passes with no cross-context edges', () => {
    const s = makeScenario({
      blocks: [
        { id: 'ctx1', type: 'bounded-context', x: 0, y: 0, params: { name: 'orders' } },
        { id: 'agg1', type: 'aggregate', x: 100, y: 0, params: {} },
        { id: 'ctx2', type: 'bounded-context', x: 200, y: 0, params: { name: 'payments' } },
      ],
      edges: [
        { id: 'e1', from: { block: 'ctx1', port: 'out' }, to: { block: 'agg1', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkContextIsolation(s);
    expect(errors).toHaveLength(0);
  });

  it('fails with direct cross-context edge', () => {
    const s = makeScenario({
      blocks: [
        { id: 'ctx1', type: 'bounded-context', x: 0, y: 0, params: { name: 'orders' } },
        { id: 'agg1', type: 'aggregate', x: 0, y: 100, params: {} },
        { id: 'ctx2', type: 'bounded-context', x: 200, y: 0, params: { name: 'payments' } },
        { id: 'agg2', type: 'aggregate', x: 200, y: 100, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'ctx1', port: 'out' }, to: { block: 'agg1', port: 'in' }, delay: 0 },
        { id: 'e2', from: { block: 'ctx2', port: 'out' }, to: { block: 'agg2', port: 'in' }, delay: 0 },
        // Direct cross-context edge (violation)
        { id: 'e3', from: { block: 'agg1', port: 'out' }, to: { block: 'agg2', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkContextIsolation(s);
    expect(errors.some((e) => e.rule === 'context-isolation')).toBe(true);
  });

  it('allows cross-context via domain-event', () => {
    const s = makeScenario({
      blocks: [
        { id: 'ctx1', type: 'bounded-context', x: 0, y: 0, params: { name: 'orders' } },
        { id: 'agg1', type: 'aggregate', x: 0, y: 100, params: {} },
        { id: 'de', type: 'domain-event', x: 100, y: 100, params: {} },
        { id: 'ctx2', type: 'bounded-context', x: 200, y: 0, params: { name: 'payments' } },
        { id: 'agg2', type: 'aggregate', x: 200, y: 100, params: {} },
      ],
      edges: [
        { id: 'e1', from: { block: 'ctx1', port: 'out' }, to: { block: 'agg1', port: 'in' }, delay: 0 },
        { id: 'e2', from: { block: 'agg1', port: 'out' }, to: { block: 'de', port: 'in' }, delay: 0 },
        { id: 'e3', from: { block: 'de', port: 'out' }, to: { block: 'agg2', port: 'in' }, delay: 0 },
        { id: 'e4', from: { block: 'ctx2', port: 'out' }, to: { block: 'agg2', port: 'in' }, delay: 0 },
      ],
    });
    const errors = checkContextIsolation(s);
    expect(errors.filter((e) => e.rule === 'context-isolation')).toHaveLength(0);
  });

  it('checks minContexts', () => {
    const s = makeScenario({
      blocks: [
        { id: 'svc', type: 'service', x: 0, y: 0, params: {} },
      ],
      edges: [],
    });
    const errors = checkContextIsolation(s, { minContexts: 2 });
    expect(errors.some((e) => e.rule === 'context-isolation-min-contexts')).toBe(true);
  });

  it('passes minContexts when enough contexts exist', () => {
    const s = makeScenario({
      blocks: [
        { id: 'ctx1', type: 'bounded-context', x: 0, y: 0, params: {} },
        { id: 'ctx2', type: 'bounded-context', x: 100, y: 0, params: {} },
      ],
      edges: [],
    });
    const errors = checkContextIsolation(s, { minContexts: 2 });
    expect(errors.filter((e) => e.rule === 'context-isolation-min-contexts')).toHaveLength(0);
  });
});