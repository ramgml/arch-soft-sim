// System-mode demo scenarios (Task 17 DoD): the three `mode: system` demos of
// content/levels/ run to a win as authored, keep the scheduler invariants
// (SCH-1…SCH-5 — the SCH-5 monotonic-time gate throws inside runScenario, and
// the log order check below pins SCH-2/SCH-4) and stay deterministic: same
// seed → byte-identical log through the load-balancer, cache, database and
// circuit-breaker primitives.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadContent } from '@praxis/schema';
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

function runLevel(id: string) {
  const scenario = content.levels.get(id);
  expect(scenario, `scenario ${id} in content/levels/`).toBeDefined();
  expect(scenario!.kind).toBe('Level');
  expect(scenario!.metadata.mode).toBe('system');
  const params: Record<string, number | boolean | string> = {};
  for (const p of scenario!.parameters) params[p.id] = p.default;
  return runScenario(
    {
      runId: `system-${id}`,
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

const SYSTEM_DEMOS = ['load-balancing', 'cache-heat', 'circuit-breaker-trip'];

describe('system demo scenarios (Task 17)', () => {
  for (const id of SYSTEM_DEMOS) {
    it(`${id}: wins as authored; same seed → byte-identical log`, () => {
      const first = runLevel(id);
      const second = runLevel(id);
      // DoD: every system scenario runs to completion with its objectives met
      expect(first.status).toBe('completed');
      expect(first.objectives.length).toBeGreaterThan(0);
      expect(first.objectives.every((o) => o.satisfied)).toBe(true);
      // DoD: determinism — byte-identical event log and identical final metrics
      expect(second.log.serialize()).toBe(first.log.serialize());
      expect(second.metrics).toEqual(first.metrics);
      expect(second.status).toBe(first.status);
      // SCH-1…SCH-5: one min-heap, seq assigned at schedule time, virtual time
      // never decreases (SCH-5 would throw; SCH-2/SCH-4 pin the log order here)
      const events = first.log.all();
      for (let i = 1; i < events.length; i++) {
        expect(events[i]!.seq).toBeGreaterThan(events[i - 1]!.seq);
        expect(events[i]!.time).toBeGreaterThanOrEqual(events[i - 1]!.time);
      }
      // the authored demos carry no domain-level invariant violations either
      expect(first.metrics.invariant_violations).toBe(0);
    });
  }

  it('the mode metrics are populated: saturation (utilization) and queue depth', () => {
    for (const id of SYSTEM_DEMOS) {
      const r = runLevel(id);
      expect(r.metrics.utilization, `${id} utilization`).toBeGreaterThan(0);
      expect(r.metrics.queue_depth, `${id} queue_depth`).toBeGreaterThanOrEqual(0);
    }
  });

  it('circuit-breaker-trip: the breaker trips on the outage and recovers', () => {
    const r = runLevel('circuit-breaker-trip');
    const types = r.log.all().map((e) => e.type);
    expect(types).toContain('breaker-open');
    expect(types).toContain('breaker-half-open');
    expect(types).toContain('breaker-close');
    // the trip belongs to the circuit-breaker block — the run-inspector
    // derives its state and trip count from these events
    const open = r.log.all().filter((e) => e.type === 'breaker-open');
    expect(open.length).toBeGreaterThanOrEqual(1);
    expect(open.every((e) => e.blockId === 'brk')).toBe(true);
    // protected: the outage does not take the run down with the dependency
    expect(r.metrics.completed_tasks).toBeGreaterThan(0);
    expect(r.metrics.availability).toBeGreaterThan(0.5);
  });

  it('cache-heat: the cache heats up — hits dominate and staleness stays bounded', () => {
    const r = runLevel('cache-heat');
    expect(r.metrics.cache_hit_ratio).toBeGreaterThan(0.8);
    expect(r.metrics.staleness).toBeLessThan(1_000_000);
  });

  it('load-balancing: the balancer fans out over all four backends', () => {
    const r = runLevel('load-balancing');
    const backends = new Set(
      r.log.all().filter((e) => e.type === 'task-started').map((e) => e.blockId),
    );
    expect([...backends].sort()).toEqual(['b1', 'b2', 'b3', 'b4']);
  });
});
