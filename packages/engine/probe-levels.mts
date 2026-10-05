// Throwaway probe: load core content, run R1–R7 (initial + fix) through the engine.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadContent, Scenario } from '@praxis/schema';
import { createRegistries, runScenario } from '@praxis/engine';

const root = new URL('../../content/', import.meta.url).pathname;
const files = [];
for (const rel of ['blocks.yaml', 'tracks/runtime.yaml']) {
  files.push({ path: rel, text: readFileSync(join(root, rel), 'utf8') });
}
for (const f of readdirSync(join(root, 'levels')).sort()) {
  files.push({ path: `levels/${f}`, text: readFileSync(join(root, 'levels', f), 'utf8') });
}
const { findings, content } = loadContent(files);
if (findings.length) {
  console.log('FINDINGS:', JSON.stringify(findings, null, 2));
}
if (!content) throw new Error('content failed to load');

const { primitives, metrics, evaluators } = createRegistries();

function toRaw(s: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
}

function run(id, params) {
  const scenario = content.levels.get(id);
  if (!scenario) throw new Error(`level ${id} missing; have: ${[...content.levels.keys()].join(', ')}`);
  const p = {};
  for (const param of scenario.parameters ?? []) p[param.id] = params?.[param.id] ?? param.default;
  const t0 = Date.now();
  const res = runScenario(
    {
      runId: `probe-${id}`,
      scenario,
      params: p,
      seed: scenario.seed ?? 12345,
      until: scenario.until ?? 'completion',
      deadline: scenario.deadline,
    },
    primitives, metrics, evaluators,
  );
  const ms = Date.now() - t0;
  const shown = Object.fromEntries(Object.entries(res.metrics).filter(([, v]) => v !== 0));
  console.log(`\n== ${id} [${ms}ms] status=${res.status} params=${JSON.stringify(p)}`);
  console.log('   metrics:', JSON.stringify(shown));
  console.log('   objectives:', res.objectives.map((o) => `${o.kind}:${o.satisfied ? 'WIN' : 'lose'}(${o.value})`).join(' '));
  if (res.status === 'deadlock') console.log('   deadlock:', JSON.stringify(res.diagnostics?.deadlock));
  return res;
}

const want = ['sequential-processing', 'worker-pool', 'races-and-locks', 'queues-backpressure', 'event-loop', 'deadlock-starvation', 'timeouts-retries-dlq'];
console.log('levels loaded:', [...content.levels.keys()].join(', '));
for (const id of want) run(id);

console.log('\n---- FIX RUNS ----');
run('sequential-processing', { rate: 5 });
run('worker-pool', { workers: 16 });
run('queues-backpressure', { overflow: 'block' });
run('event-loop', { 'blocking-share': 0 });

function runVariant(id: string, label: string, mutate: (s: Scenario) => void, params?: Record<string, number>) {
  const base = content.levels.get(id)!;
  const scenario = structuredClone(toRaw(base));
  mutate(scenario as Scenario);
  const p: Record<string, number> = {};
  for (const param of scenario.parameters ?? []) p[param.id] = params?.[param.id] ?? param.default;
  const res = runScenario(
    { runId: `probe-${id}-${label}`, scenario, params: p, seed: scenario.seed ?? 12345, until: scenario.until ?? 'completion', deadline: scenario.deadline },
    primitives, metrics, evaluators,
  );
  const shown = Object.fromEntries(Object.entries(res.metrics).filter(([, v]) => v !== 0));
  console.log(`\n== ${id} [${label}] status=${res.status}`);
  console.log('   metrics:', JSON.stringify(shown));
  console.log('   objectives:', res.objectives.map((o) => `${o.kind}:${o.satisfied ? 'WIN' : 'lose'}(${o.value})`).join(' '));
  if (res.status === 'deadlock') console.log('   deadlock:', JSON.stringify(res.diagnostics?.deadlock));
}

// R3 fix: player adds a mutex between the pool and the counter database
runVariant('races-and-locks', 'with-mutex', (s) => {
  s.blocks.push({ id: 'mx', type: 'mutex', x: 480, y: 200, params: { holdTime: 50000, fairness: 'fifo' } });
  const e2 = s.edges.findIndex((e) => e.id === 'e2')!;
  s.edges.splice(e2, 1, { id: 'e2a', from: { block: 'pool', port: 'out' }, to: { block: 'mx', port: 'in' }, delay: 0 }, { id: 'e2b', from: { block: 'mx', port: 'out' }, to: { block: 'db', port: 'in' }, delay: 0 });
});

// R6 fix: stream B rewired to the same lock order A->B
runVariant('deadlock-starvation', 'ordered-locks', (s) => {
  const drop = new Set(['eb2', 'eb3', 'eb4']);
  s.edges = s.edges.filter((e) => !drop.has(e.id));
  s.edges.push(
    { id: 'eb2', from: { block: 'pool-b', port: 'out' }, to: { block: 'mutex-a', port: 'in' }, delay: 0 },
    { id: 'eb3', from: { block: 'mutex-a', port: 'out' }, to: { block: 'mutex-b', port: 'in' }, delay: 0 },
    { id: 'eb4', from: { block: 'mutex-b', port: 'out' }, to: { block: 'snk-b', port: 'in' }, delay: 0 },
  );
});
