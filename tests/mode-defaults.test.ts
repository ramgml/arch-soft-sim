/**
 * Mode defaults tests — a scenario without explicit `params` gets the mode
 * palette defaults (data-model § 3 catalog via the § 6 mode overlay).
 * One case per each of the three `runtime` modes: concurrency / async / queues.
 */
import { describe, it, expect } from 'vitest';
import { ScenarioSchema, applyModeDefaults, resolveBlockParams } from '../src/index.js';
import type { Scenario } from '../src/index.js';

function makeScenario(mode: string, blocks: Array<Record<string, unknown>>): Scenario {
  return ScenarioSchema.parse({
    apiVersion: 'praxis/v1',
    kind: 'Level',
    metadata: {
      id: 'mode-defaults',
      track: 'runtime',
      title: 'Mode defaults',
      mode,
      difficulty: 1,
      version: 1,
    },
    blocks,
    edges: [],
    parameters: [],
    objective: [
      { kind: 'metric', metric: { metric: 'throughput', comparator: '>=', threshold: 1 } },
    ],
  });
}

describe('mode defaults when params are not explicit', () => {
  it('concurrency: source and mutex get palette defaults', () => {
    const scenario = makeScenario('concurrency', [
      { id: 'src', type: 'source', x: 0, y: 0 },
      { id: 'm', type: 'mutex', x: 100, y: 0 },
    ]);
    const resolved = applyModeDefaults(scenario);

    expect(resolved.blocks[0].params).toEqual({
      rate: 10,
      pattern: 'constant',
      burstSize: 10,
      taskCount: 1000,
    });
    expect(resolved.blocks[1].params).toEqual({ holdTime: 50000, fairness: 'fifo' });
  });

  it('async: event-loop gets palette defaults', () => {
    const scenario = makeScenario('async', [
      { id: 'loop', type: 'event-loop', x: 0, y: 0 },
    ]);
    const resolved = applyModeDefaults(scenario);

    expect(resolved.blocks[0].params).toEqual({ sliceLimit: 4000, lagWarning: 50000 });
  });

  it('queues: queue and timeout-retry get palette defaults', () => {
    const scenario = makeScenario('queues', [
      { id: 'q', type: 'queue', x: 0, y: 0 },
      { id: 'tr', type: 'timeout-retry', x: 100, y: 0 },
    ]);
    const resolved = applyModeDefaults(scenario);

    expect(resolved.blocks[0].params).toEqual({ capacity: 64, overflow: 'block' });
    expect(resolved.blocks[1].params).toEqual({
      timeout: 200000,
      retries: 3,
      backoff: 'exponential',
      backoffBase: 50000,
      jitter: 0.2,
    });
  });

  it('explicit params win over defaults; missing ones are completed', () => {
    const scenario = makeScenario('concurrency', [
      { id: 'pool', type: 'worker-pool', x: 0, y: 0, params: { workers: 8 } },
    ]);
    const resolved = applyModeDefaults(scenario);

    expect(resolved.blocks[0].params).toEqual({
      workers: 8,
      dist: 'constant',
      mean: 100000,
      spread: 0,
    });
  });

  it('never mutates the input scenario', () => {
    const scenario = makeScenario('concurrency', [{ id: 'src', type: 'source', x: 0, y: 0 }]);
    applyModeDefaults(scenario);
    expect(scenario.blocks[0].params).toEqual({});
  });

  it('resolveBlockParams: a type outside the mode palette has no defaults', () => {
    // event-loop (category async) is not in the concurrency palette (§ 6)
    expect(resolveBlockParams('event-loop', 'concurrency')).toEqual({});
  });
});
