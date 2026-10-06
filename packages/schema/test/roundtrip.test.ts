// Round-trip property (T404 DoD): load(dump(load(file))) is structurally
// identical to load(file) — across generated valid scenarios.

import fc from 'fast-check';
import { stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import { dumpScenario } from '../src/dump.js';
import { loadScenarioText } from '../src/load.js';
import { CORE_BLOCKS, blockDecl } from '../src/catalog.js';

// middle blocks of the generated pipeline: no `sink` (endpoints are forced
// source/sink, and a mid-chain sink would violate § 4 out arity); every type
// is inside the runtime track palette (§ 6 rule 5 — the generator emits
// `track: runtime` levels)
const TYPES = ['queue', 'worker-pool', 'service'] as const;

const paramsArb = fc
  .constantFrom(...TYPES)
  .chain((type) => {
    const decl = blockDecl(type)!;
    const names = Object.keys(decl.params);
    if (names.length === 0) return fc.constant({ type, params: {} as Record<string, number | boolean | string> });
    return fc.tuple(...names.map((n) => paramArb(decl.params[n]!))).map((values) => ({
      type,
      params: Object.fromEntries(names.map((n, i) => [n, values[i]!])) as Record<string, number | boolean | string>,
    }));
  });

function paramArb(decl: { type: string; min?: number; max?: number; values?: readonly string[]; default: number | boolean | string }): fc.Arbitrary<number | boolean | string> {
  switch (decl.type) {
    case 'enum':
      return fc.constantFrom(...decl.values!);
    case 'bool':
      return fc.boolean();
    case 'float': {
      const lo = Math.fround(decl.min ?? 0);
      const hi = Math.fround(Math.max(decl.max ?? lo + 1000, lo + 1));
      return fc.float({ min: lo, max: hi, noNaN: true }).map((v) => Number(v.toFixed(4)));
    }
    default: {
      const lo = decl.min ?? 1;
      const hi = Math.min(Math.max(decl.max ?? lo + 100000, lo + 1), 2_000_000_000);
      return fc.integer({ min: lo, max: hi });
    }
  }
}

const scenarioArb: fc.Arbitrary<unknown> = fc
  .tuple(
    fc.constantFrom('concurrency', 'async', 'queues'), // track: runtime
    fc.integer({ min: 1, max: 5 }),
    fc.array(paramsArb, { minLength: 2, maxLength: 5 }),
    fc.integer({ min: 0, max: 0xffffff }),
  )
  .map(([mode, difficulty, blocks, seed]) => {
    const chain = blocks.map((b, i) => ({ id: `b${i}`, type: b.type as string, x: i * 100, y: 0, params: b.params as Record<string, number | boolean | string> }));
    // force ends of the chain to source → … → sink so § 4 arity holds; forced
    // endpoints must not keep the other type's params
    chain[0] = { ...chain[0]!, type: 'source', params: {} };
    chain[chain.length - 1] = { ...chain[chain.length - 1]!, type: 'sink', params: {} };
    const edges = chain.slice(0, -1).map((b, i) => ({ id: `e${i}`, from: { block: b.id, port: 'out' }, to: { block: chain[i + 1]!.id, port: 'in' } }));
    return {
      apiVersion: 'praxis/v1',
      kind: 'Level',
      metadata: { id: 'gen', track: 'runtime', title: 'Generated', mode, difficulty, version: 1 },
      blocks: chain,
      edges,
      parameters: [],
      objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
      seed,
      until: 10_000_000,
    };
  });

describe('round-trip (DoD)', () => {
  // 60 fast-check runs × double parse+validate; the default 5 s per-test
  // timeout flakes on loaded runners, so give the property generous headroom
  it('load(dump(load(yaml))) is structurally identical to load(yaml)', () => {
    const prop = fc.property(scenarioArb, (scenario) => {
      const first = loadScenarioText(stringify(scenario));
      expect(first.errors).toEqual([]);
      expect(first.scenario).toBeDefined();
      const second = loadScenarioText(dumpScenario(first.scenario!));
      expect(second.errors).toEqual([]);
      expect(second.scenario).toStrictEqual(first.scenario);
    });
    expect(() => fc.assert(prop, { numRuns: 60 })).not.toThrow();
  }, 30_000);
});

// catalog sanity: 20 blocks, per AGENTS rule 3
describe('catalog', () => {
  it('exposes exactly the 20 core block types', () => {
    expect(CORE_BLOCKS).toHaveLength(20);
  });
});
