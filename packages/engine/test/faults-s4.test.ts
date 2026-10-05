// mc-18 DoD — fault injection changes the S4 (cascading-failure) outcome at an
// unchanged seed, deterministically: two runs — baseline and injected — are
// byte-identical reruns of themselves, and the baseline vs injected logs
// diverge exactly from the fault moment (prefix byte-equal, first difference
// at/after the fault's `at`).
//
// S4 topology per docs/levels.md § S4: source → worker-pool (bulkhead) →
// circuit-breaker → service (the dependency) → sink; faults service-down at T,
// service-up at T + 30 000 000 µs. With the breaker misconfigured away the
// pool burns units on dead calls; with the breaker present it opens, fails
// fast, and closes after recovery — the injected log carries breaker events
// the baseline never emits.

import { describe, expect, it } from 'vitest';
import { loadScenarioText } from '@praxis/schema';
import type { Scenario } from '@praxis/schema';
import { createRegistries, runScenario } from '../src/index.js';
import type { LogEvent } from '../src/events.js';
import type { RunResult } from '../src/run.js';

const T_DOWN = 5_000_000; // service-down at 5 s of virtual time
const T_UP = T_DOWN + 30_000_000; // normative 30 s outage window (levels.md § S4)

function s4(faults: string): Scenario {
  const loaded = loadScenarioText(`
apiVersion: praxis/v1
kind: SandboxScenario
metadata: { id: cascading-failure, title: "S4", mode: system, difficulty: 4, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: 200, pattern: constant, burstSize: 1, taskCount: 8000 } }
  - { id: pool, type: worker-pool, x: 10, y: 0, params: { workers: 2, dist: constant, mean: 5000, spread: 0 } }
  - { id: brk, type: circuit-breaker, x: 20, y: 0, params: { errorRateThreshold: 0.5, window: 10000000, cooldown: 5000000, halfOpenProbes: 2 } }
  - { id: svc, type: service, x: 30, y: 0, params: { latency: 1000, errorRate: 0, dist: constant } }
  - { id: snk, type: sink, x: 40, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: pool, port: in } }
  - { id: e2, from: { block: pool, port: out }, to: { block: brk, port: in } }
  - { id: e3, from: { block: brk, port: out }, to: { block: svc, port: in } }
  - { id: e4, from: { block: svc, port: out }, to: { block: snk, port: in } }
until: 400000000
faults: ${faults}
`);
  if (!loaded.scenario || loaded.errors.length > 0) throw new Error(`invalid S4 fixture: ${JSON.stringify(loaded.errors)}`);
  return loaded.scenario as Scenario;
}

const SEED = 12345;

function runS4(faults: string): RunResult {
  const { primitives, metrics, evaluators } = createRegistries();
  return runScenario(
    { runId: 's4-faults', scenario: s4(faults), params: {}, seed: SEED, until: 400_000_000 },
    primitives,
    metrics,
    evaluators,
  );
}

/** Index of the first byte-difference between two serialized logs, or -1. */
function firstDivergence(a: readonly LogEvent[], b: readonly LogEvent[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return i;
  }
  return a.length === b.length ? -1 : n;
}

describe('S4 cascading failure — fault injection (mc-18 DoD)', () => {
  const baseline = runS4('[]');
  const injected = runS4(`[{ at: ${T_DOWN}, action: service-down, target: svc }, { at: ${T_UP}, action: service-up, target: svc }]`);

  it('baseline and injected runs are each byte-identical on rerun (same seed)', () => {
    expect(runS4('[]').log.serialize()).toBe(baseline.log.serialize());
    expect(runS4(`[{ at: ${T_DOWN}, action: service-down, target: svc }, { at: ${T_UP}, action: service-up, target: svc }]`).log.serialize()).toBe(
      injected.log.serialize(),
    );
  }, 30_000); // two full S4 reruns — wall-clock heavy on slow machines

  it('logs diverge exactly from the fault moment — byte-equal prefix, first diff at/after T', () => {
    const a = baseline.log.all();
    const b = injected.log.all();
    expect(a.length).toBeGreaterThan(0);
    const k = firstDivergence(a, b);
    expect(k).toBeGreaterThanOrEqual(0); // the fault must change the log at all
    if (k > 0) {
      // everything before the fault is unaffected: the prefix is byte-identical
      expect(baseline.log.serialize().split('\n').slice(0, k)).toEqual(
        injected.log.serialize().split('\n').slice(0, k),
      );
    }
    // the first difference happens at/after the fault fires, never before
    expect(a[k]!.time).toBeGreaterThanOrEqual(T_DOWN);
    expect(b[k]!.time).toBeGreaterThanOrEqual(T_DOWN);
  });

  it('the injected run changes the outcome: breaker opens and error_rate rises, baseline stays clean', () => {
    const kinds = (r: RunResult) => r.log.all().map((e) => e.type);
    expect(kinds(baseline)).not.toContain('breaker-open');
    expect(kinds(injected)).toContain('breaker-open');
    expect(kinds(injected)).toContain('breaker-close'); // recovery after service-up
    const baseRate = baseline.metrics.error_rate ?? Number.NaN;
    const injectedRate = injected.metrics.error_rate ?? Number.NaN;
    expect(injectedRate).toBeGreaterThan(baseRate);
    expect(baseRate).toBe(0);
  });
});
