// Golden replay (mc-14 DoD): for every core R-track level, a second run with
// the same seed produces a byte-identical serialized event log. Any
// divergence — draw order, heap ordering, hidden wall-clock/Map nondeterminism
// — fails the suite. `EventLog.serialize()` is the byte-exact format.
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
  expect(scenario, `level ${id} in content/`).toBeDefined();
  const params: Record<string, number | boolean | string> = {};
  for (const p of scenario?.parameters ?? []) params[p.id] = p.default;
  return runScenario(
    {
      runId: `replay-${id}`,
      scenario: scenario!,
      params,
      seed: scenario?.seed ?? 12345,
      until: scenario?.until ?? 'completion',
      deadline: scenario?.deadline,
    },
    primitives,
    metrics,
    evaluators,
  );
}

const R_TRACK_LEVELS = [
  'sequential-processing',
  'worker-pool',
  'races-and-locks',
  'queues-backpressure',
  'event-loop',
  'deadlock-starvation',
  'timeouts-retries-dlq',
];

describe('golden replay — same seed reproduces the run byte-for-byte', () => {
  for (const id of R_TRACK_LEVELS) {
    it(`${id}: two runs → identical log:events`, () => {
      const first = runLevel(id);
      const second = runLevel(id);
      expect(second.log.serialize()).toBe(first.log.serialize());
      expect(second.metrics).toEqual(first.metrics);
      expect(second.status).toBe(first.status);
    });
  }

  it('a different seed changes at least one draw-driven log (sanity of the comparison)', () => {
    // the event-loop draws per-task service times — a seed change must move them
    const scenario = content.levels.get('event-loop')!;
    const a = runScenario({ runId: 'seed-a', scenario, params: { 'blocking-share': 0 }, seed: 7, until: scenario.until ?? 'completion', deadline: scenario.deadline }, primitives, metrics, evaluators);
    const b = runScenario({ runId: 'seed-a', scenario, params: { 'blocking-share': 0 }, seed: 8, until: scenario.until ?? 'completion', deadline: scenario.deadline }, primitives, metrics, evaluators);
    expect(b.log.serialize()).not.toBe(a.log.serialize());
  });
});

describe('connected dlq — dead-lettered tasks reach the DLQ sink and dlq_count', () => {
  it('timeouts-retries-dlq: dlq_count ≥ 95 with the dlq wired to a second sink', () => {
    const r = runLevel('timeouts-retries-dlq');
    expect(r.status).toBe('completed');
    expect(r.metrics.dlq_count).toBeGreaterThanOrEqual(95);
    expect(r.metrics.drop_rate).toBe(0);
    const deadLetters = r.log.all().filter((e) => e.type === 'task-failed' && e.data?.reason === 'dead-letter');
    expect(deadLetters.length).toBe(r.metrics.dlq_count);
  });
});
