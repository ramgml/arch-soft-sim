// A-track golden replay + authored-state pins (Task 27 DoD): every Architecture
// level (A1–A5) runs twice with the same seed → byte-identical serialized event
// log, identical metrics and status. The same runs pin the authored trap of each
// level (levels.md § Architecture track) and prove every win criterion is
// reachable: mutating the graph to the documented fix — including the A3 level
// toggle (PostgresAdapter ↔ InMemoryAdapter on the same port) — satisfies all
// objectives.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadContent } from '@praxis/schema';
import type { Scenario } from '@praxis/schema';
import { createRegistries, runScenario } from '../src/index.js';

const CONTENT_ROOT = join(import.meta.dirname, '../../../content');

function loadCore() {
  const files = [{ path: 'blocks.yaml', text: readFileSync(join(CONTENT_ROOT, 'blocks.yaml'), 'utf8') }];
  for (const t of readdirSync(join(CONTENT_ROOT, 'tracks')).sort()) {
    files.push({ path: `tracks/${t}`, text: readFileSync(join(CONTENT_ROOT, 'tracks', t), 'utf8') });
  }
  for (const p of readdirSync(join(CONTENT_ROOT, 'palettes')).sort()) {
    files.push({ path: `palettes/${p}`, text: readFileSync(join(CONTENT_ROOT, 'palettes', p), 'utf8') });
  }
  for (const f of readdirSync(join(CONTENT_ROOT, 'levels')).sort()) {
    files.push({ path: `levels/${f}`, text: readFileSync(join(CONTENT_ROOT, 'levels', f), 'utf8') });
  }
  const { findings, content } = loadContent(files);
  expect(findings, JSON.stringify(findings)).toEqual([]);
  return content!;
}

const { primitives, metrics, evaluators } = createRegistries();
const content = loadCore();

const A_TRACK_LEVELS = [
  'bounded-contexts',
  'aggregates-invariants',
  'ports-adapters',
  'dependency-rule',
  'anti-corruption-layer',
] as const;

function runLevel(id: string, scenarioOverride?: Scenario) {
  const scenario = scenarioOverride ?? content.levels.get(id);
  expect(scenario, `level ${id} in content/`).toBeDefined();
  const params: Record<string, number | boolean | string> = {};
  for (const p of scenario!.parameters) params[p.id] = p.default;
  return runScenario(
    {
      runId: `areplay-${id}`,
      scenario: scenario!,
      params,
      seed: scenario!.seed ?? 12345,
      until: scenario!.until ?? 'completion',
      deadline: scenario!.deadline,
    },
    primitives,
    metrics,
    evaluators,
  );
}

function cloneOf(id: string): Scenario {
  return structuredClone(content.levels.get(id)!);
}

describe('A-track golden replay — same seed reproduces the run byte-for-byte', () => {
  for (const id of A_TRACK_LEVELS) {
    it(`${id}: two runs → identical log:events, metrics and status`, () => {
      const first = runLevel(id);
      const second = runLevel(id);
      expect(first.status).toBe('completed');
      expect(first.objectives.length).toBeGreaterThan(0);
      expect(second.log.serialize()).toBe(first.log.serialize());
      expect(second.metrics).toEqual(first.metrics);
      expect(second.status).toBe(first.status);
    }, 60_000);
  }
});

describe('authored state shows the documented trap (levels.md § A1–A5)', () => {
  it('A1: one shared-kernel context — minContexts = 3 fails', () => {
    const r = runLevel('bounded-contexts');
    expect(r.objectives).toHaveLength(1);
    expect(r.objectives[0]!.kind).toBe('check');
    expect(r.objectives[0]!.satisfied).toBe(false);
    expect(r.objectives[0]!.value).toBe(1); // 1 context < minContexts 3
  }, 30_000);

  it('A2: edits bypassing the aggregate boundary lose updates on the order total', () => {
    const r = runLevel('aggregates-invariants');
    expect(r.metrics.invariant_violations).toBeGreaterThan(0);
    expect(r.objectives[0]!.satisfied).toBe(false);
  }, 30_000);

  it('A3: dependency-rule lists the two edges that point against the inward direction', () => {
    const r = runLevel('ports-adapters');
    const check = r.objectives[0]!;
    expect(check.kind).toBe('check');
    expect(check.satisfied).toBe(false);
    expect(check.value).toBe(2);
    expect((check.details ?? []).map((d) => d.edgeId).sort()).toEqual(['e1', 'e2']);
  }, 30_000);

  it('A4: dependency-rule lists exactly the three deliberately wrong edges', () => {
    const r = runLevel('dependency-rule');
    const check = r.objectives[0]!;
    expect(check.satisfied).toBe(false);
    expect(check.value).toBe(3);
    // e7 ord → dto (domain → port), e8 dto → fw (port → adapter), e3 svc → model (level 2 → 3)
    expect((check.details ?? []).map((d) => d.edgeId).sort()).toEqual(['e3', 'e7', 'e8']);
  }, 30_000);

  it('A5: context-isolation lists the direct context connection that bypasses the published language', () => {
    const r = runLevel('anti-corruption-layer');
    const check = r.objectives[0]!;
    expect(check.satisfied).toBe(false);
    expect(check.value).toBe(1);
    expect((check.details ?? []).map((d) => d.edgeId)).toEqual(['e5']);
  }, 30_000);
});

describe('win criteria are reachable (fix states, A3 level toggle)', () => {
  it('A1: grouping the events into ≥ 3 contexts with ≤ 2 transitions per use case wins', () => {
    const fixed = cloneOf('bounded-contexts');
    const byId = new Map(fixed.blocks.map((b) => [b.id, b]));
    const events = fixed.blocks.filter((b) => b.type === 'domain-event');
    const context = (id: string, name: string) => ({ id, type: 'bounded-context', x: 0, y: 560, params: { name } });
    fixed.blocks = [
      byId.get('src')!,
      context('bc-ordering', 'Ordering'),
      ...events.slice(0, 4),
      context('bc-payment', 'Payment'),
      ...events.slice(4, 8),
      context('bc-logistics', 'Logistics'),
      ...events.slice(8),
      byId.get('snk')!,
    ];
    const r = runLevel('bounded-contexts', fixed);
    expect(r.objectives.every((o) => o.satisfied)).toBe(true);
  }, 30_000);

  it('A2: routing the bypass through the aggregate zeroes the lost updates', () => {
    const fixed = cloneOf('aggregates-invariants');
    const e3 = fixed.edges.find((e) => e.id === 'e3')!;
    e3.to = { block: 'ag', port: 'in' };
    const r = runLevel('aggregates-invariants', fixed);
    expect(r.metrics.invariant_violations).toBe(0);
    expect(r.objectives.every((o) => o.satisfied)).toBe(true);
  }, 30_000);

  it('A3 (level toggle): the same port binds InMemoryAdapter — domain blocks untouched', () => {
    const fixed = cloneOf('ports-adapters');
    fixed.blocks = [
      ...fixed.blocks,
      { id: 'mem', type: 'adapter', x: 320, y: 360, params: { name: 'InMemoryAdapter', direction: 'driven' } },
    ];
    // the swap: the port binds the in-memory adapter; the domain side is rewired
    // around the binding only (src/db/snk blocks and params untouched)
    fixed.edges = fixed.edges.filter((e) => e.id !== 'e1' && e.id !== 'e2');
    fixed.edges.push(
      { id: 'e5', from: { block: 'src', port: 'out' }, to: { block: 'mem', port: 'in' }, delay: 0 },
      { id: 'e6', from: { block: 'mem', port: 'out' }, to: { block: 'repo', port: 'in' }, delay: 0 },
      { id: 'e7', from: { block: 'repo', port: 'out' }, to: { block: 'snk', port: 'in' }, delay: 0 },
    );
    const r = runLevel('ports-adapters', fixed);
    expect(r.objectives.every((o) => o.satisfied)).toBe(true); // dependency-rule + invariant_violations
  }, 30_000);

  it('A4: re-routing the wrong edges inward/downward leaves 0 violations', () => {
    const fixed = cloneOf('dependency-rule');
    const edge = (id: string) => fixed.edges.find((e) => e.id === id)!;
    edge('e3').to = { block: 'api', port: 'in' }; // svc → api (downward)
    edge('e7').to = { block: 'dom', port: 'in' }; // ord → dom (inward)
    edge('e8').to = { block: 'dom', port: 'in' }; // dto → dom (inward)
    edge('e9').from = { block: 'fw', port: 'out' };
    edge('e9').to = { block: 'dto', port: 'in' }; // fw → dto (adapter → port)
    const r = runLevel('dependency-rule', fixed);
    expect(r.objectives.every((o) => o.satisfied)).toBe(true);
  }, 30_000);

  it('A5: the cross-context call goes through the published-language domain-event', () => {
    const fixed = cloneOf('anti-corruption-layer');
    fixed.edges.find((e) => e.id === 'e5')!.to = { block: 'payment-requested', port: 'in' };
    const r = runLevel('anti-corruption-layer', fixed);
    expect(r.objectives.every((o) => o.satisfied)).toBe(true); // context-isolation + invariant_violations
  }, 30_000);
});
