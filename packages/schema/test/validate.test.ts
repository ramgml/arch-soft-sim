// Graph validation tests — data-model § 6 rules, § 4 port arity, § 5 bindings,
// and the non-invalidating cycle warning.

import { describe, expect, it } from 'vitest';
import { loadScenarioText } from '../src/load.js';
import type { Scenario } from '../src/scenario.js';
import { coreContext, validateScenario, TrackInfo, ValidationContext } from '../src/validate.js';

// small builder: parse a fixture into a typed scenario or fail loudly
function level(yaml: string): Scenario {
  const res = loadScenarioText(yaml);
  if (!res.scenario) throw new Error(`fixture invalid: ${JSON.stringify(res.errors)}`);
  return res.scenario;
}

const MINIMAL = `
apiVersion: praxis/v1
kind: Level
metadata: { id: t, track: runtime, title: "T", mode: concurrency, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0 }
  - { id: out, type: sink, x: 10, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: out, port: in } }
objective:
  - { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }
until: 1000000
`;

function rules(findings: { rule: string }[]): string[] {
  return findings.map((f) => f.rule);
}

describe('§ 6 rule 1 — unique ids', () => {
  it('flags duplicate block ids', () => {
    const src = MINIMAL.replace('- { id: out, type: sink, x: 10, y: 0 }', '- { id: src, type: sink, x: 10, y: 0 }');
    const res = loadScenarioText(src);
    expect(rules(res.errors)).toContain('id-uniqueness');
  });
});

describe('§ 6 rule 2 — edges', () => {
  it('flags a broken port', () => {
    const src = MINIMAL.replace('port: out }, to: { block: out', 'port: fail }, to: { block: out');
    const res = loadScenarioText(src);
    expect(rules(res.errors)).toContain('edge-endpoints');
    expect(res.errors.find((f) => f.rule === 'edge-endpoints')?.path).toBe('edges[0].from.port');
  });

  it('flags an edge to a nonexistent block', () => {
    const src = MINIMAL.replace('to: { block: out, port: in }', 'to: { block: ghost, port: in }');
    expect(rules(loadScenarioText(src).errors)).toContain('edge-endpoints');
  });

  it('flags a target port that is not "in" (§ 4)', () => {
    const src = MINIMAL.replace('to: { block: out, port: in }', 'to: { block: out, port: fail }');
    expect(rules(loadScenarioText(src).errors)).toContain('edge-endpoints');
  });
});

describe('§ 4 port arity', () => {
  const TWO_OUT = `
apiVersion: praxis/v1
kind: Level
metadata: { id: two, track: runtime, title: "Two", mode: concurrency, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0 }
  - { id: q, type: queue, x: 5, y: 5 }
  - { id: out, type: sink, x: 10, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: q, port: in } }
  - { id: e2, from: { block: src, port: out }, to: { block: out, port: in } }
  - { id: e3, from: { block: q, port: out }, to: { block: out, port: in } }
objective:
  - { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }
until: 1000000
`;

  it('flags two edges from one "out"', () => {
    const res = loadScenarioText(TWO_OUT);
    expect(rules(res.errors)).toContain('port-arity');
    expect(res.errors.find((f) => f.rule === 'port-arity')?.path).toBe('blocks[0]');
  });

  it('requires the out port to be wired at all', () => {
    const noOut = MINIMAL.replace(/edges:\n  - \{ id: e1[^\n]*\}/, 'edges: []');
    const res = loadScenarioText(noOut);
    expect(rules(res.errors)).toContain('port-arity');
  });

  it('accepts load-balancer fan-out on 2 backends', () => {
    const src = `
apiVersion: praxis/v1
kind: Level
metadata: { id: lb, track: system-design, title: "LB", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: load-balancer, x: 0, y: 0, params: {} }
  - { id: s1, type: service, x: 10, y: 0 }
  - { id: s2, type: service, x: 10, y: 10 }
  - { id: out, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: s1, port: in } }
  - { id: e2, from: { block: src, port: out }, to: { block: s2, port: in } }
  - { id: e3, from: { block: s1, port: out }, to: { block: out, port: in } }
  - { id: e4, from: { block: s2, port: out }, to: { block: out, port: in } }
objective:
  - { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }
until: 1000000
`;
    expect(loadScenarioText(src).errors).toEqual([]);
  });

  it('flags a single backend load-balancer', () => {
    const src = MINIMAL.replace('- { id: src, type: source, x: 0, y: 0 }', '- { id: src, type: load-balancer, x: 0, y: 0 }');
    // load-balancer is outside the runtime palette (§ 6 rule 5) — the arity
    // rule under test needs a context that admits the type first
    const runtime = coreContext().tracks.get('runtime')!;
    const ctx: ValidationContext = {
      tracks: new Map([['runtime', { ...runtime, allowedTypes: new Set([...(runtime.allowedTypes ?? []), 'load-balancer']) }]]),
      blockTypes: new Map(),
    };
    expect(rules(loadScenarioText(src, ctx).errors)).toContain('port-arity');
  });

  it('allows mutex multi-out (§ 4 exception, engine § 4.6 routing)', () => {
    const src = `
apiVersion: praxis/v1
kind: Level
metadata: { id: shared, track: runtime, title: "Shared locks", mode: concurrency, difficulty: 3, version: 1 }
blocks:
  - { id: src-a, type: source, x: 0, y: 0, params: { taskCount: 4 } }
  - { id: src-b, type: source, x: 0, y: 10, params: { taskCount: 4 } }
  - { id: lock-a, type: mutex, x: 10, y: 0, params: { holdTime: 100000 } }
  - { id: lock-b, type: mutex, x: 10, y: 10, params: { holdTime: 100000 } }
  - { id: out-a, type: sink, x: 20, y: 0 }
  - { id: out-b, type: sink, x: 20, y: 10 }
edges:
  - { id: e1, from: { block: src-a, port: out }, to: { block: lock-a, port: in } }
  - { id: e2, from: { block: src-b, port: out }, to: { block: lock-b, port: in } }
  - { id: e3, from: { block: lock-a, port: out }, to: { block: lock-b, port: in } }
  - { id: e4, from: { block: lock-a, port: out }, to: { block: out-b, port: in } }
  - { id: e5, from: { block: lock-b, port: out }, to: { block: lock-a, port: in } }
  - { id: e6, from: { block: lock-b, port: out }, to: { block: out-a, port: in } }
objective:
  - { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }
until: 100000000
`;
    const res = loadScenarioText(src);
    expect(res.errors.filter((f) => f.rule === 'port-arity')).toEqual([]);
  });
});

describe('§ 6 rule 3 — params', () => {
  it('flags a literal outside the catalog range', () => {
    const src = MINIMAL.replace('- { id: src, type: source, x: 0, y: 0 }', '- { id: src, type: source, x: 0, y: 0, params: { rate: 999999 } }');
    const res = loadScenarioText(src);
    expect(rules(res.errors)).toContain('param-range');
    expect(res.errors.find((f) => f.rule === 'param-range')?.path).toBe('blocks[0].params.rate');
  });

  it('flags an unknown catalog param', () => {
    const src = MINIMAL.replace('- { id: src, type: source, x: 0, y: 0 }', '- { id: src, type: source, x: 0, y: 0, params: { rates: 5 } }');
    expect(rules(loadScenarioText(src).errors)).toContain('param-range');
  });

  it('flags a $binding to an undeclared parameter', () => {
    const src = MINIMAL.replace('- { id: src, type: source, x: 0, y: 0 }', '- { id: src, type: source, x: 0, y: 0, params: { rate: "$rate" } }');
    expect(rules(loadScenarioText(src).errors)).toContain('param-binding');
  });

  it('rejects a binding whose parameter range exceeds the catalog range', () => {
    const src = `
apiVersion: praxis/v1
kind: Level
metadata: { id: bind, track: runtime, title: "Bind", mode: concurrency, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0, params: { rate: "$rate" } }
  - { id: out, type: sink, x: 10, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: out, port: in } }
parameters:
  - { id: rate, label: "Rate", type: float, min: 0.01, max: 999999, default: 10 }
objective:
  - { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }
until: 1000000
`;
    const res = loadScenarioText(src);
    expect(rules(res.errors)).toContain('param-binding');
  });
});

describe('§ 6 rule 4 — objective', () => {
  it('requires a non-empty objective for Level', () => {
    const src = MINIMAL.replace(/objective:\n  - \{ kind[^\n]*\}/, 'objective: []');
    const res = loadScenarioText(src);
    expect(rules(res.errors)).toContain('objective-required');
  });
});

describe('§ 6 rule 5 — track and mode', () => {
  it('flags an unresolvable track', () => {
    const src = MINIMAL.replace('track: runtime', 'track: nope');
    expect(rules(loadScenarioText(src).errors)).toContain('track-resolvable');
  });

  it('flags a mode outside the track modes', () => {
    const src = MINIMAL.replace('mode: concurrency', 'mode: ddd');
    expect(rules(loadScenarioText(src).errors)).toContain('mode-allowed');
  });

  it('flags a block category outside the mode table', () => {
    const src = MINIMAL.replace('- { id: src, type: source, x: 0, y: 0 }', '- { id: src, type: bounded-context, x: 0, y: 0 }');
    expect(rules(loadScenarioText(src).errors)).toContain('block-type-allowed');
  });

  it('accepts ddd blocks in ddd mode (all six categories)', () => {
    const src = `
apiVersion: praxis/v1
kind: Level
metadata: { id: ddd, track: architecture, title: "DDD", mode: ddd, difficulty: 1, version: 1 }
blocks:
  - { id: bctx, type: bounded-context, x: 0, y: 0 }
  - { id: agg, type: aggregate, x: 10, y: 0 }
  - { id: out, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: agg, port: out }, to: { block: out, port: in } }
objective:
  - { kind: metric, metric: { metric: completed_tasks, comparator: ">=", threshold: 1 } }
until: 1000000
`;
    const res = loadScenarioText(src);
    expect(res.errors).toEqual([]);
  });
});

describe('§ 6 — faults', () => {
  it('flags a fault targeting a nonexistent block', () => {
    const src = MINIMAL.replace('until: 1000000', 'faults:\n  - { at: 100, action: replica-down, target: ghost }\nuntil: 1000000');
    expect(rules(loadScenarioText(src).errors)).toContain('fault-target');
  });

  it('accepts a valid fault', () => {
    const src = `
apiVersion: praxis/v1
kind: Level
metadata: { id: failover, track: system-design, title: "Failover", mode: system, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0 }
  - { id: db, type: database, x: 10, y: 0 }
  - { id: out, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: db, port: in } }
  - { id: e2, from: { block: db, port: out }, to: { block: out, port: in } }
faults:
  - { at: 100, action: replica-down, target: db }
objective:
  - { kind: metric, metric: { metric: availability, comparator: ">=", threshold: 0.9 } }
until: 1000000
`;
    expect(loadScenarioText(src).errors).toEqual([]);
  });

  it('rejects a fault action outside the closed list', () => {
    const src = MINIMAL.replace('until: 1000000', 'faults:\n  - { at: 100, action: nuke, target: out }\nuntil: 1000000');
    expect(loadScenarioText(src).errors[0]?.rule).toBe('schema');
  });
});

describe('objective references (§ 5)', () => {
  it('flags an unknown metric id', () => {
    const src = MINIMAL.replace('metric: throughput', 'metric: speed');
    expect(rules(loadScenarioText(src).errors)).toContain('param-binding');
  });

  it('flags an unknown check rule', () => {
    const src = MINIMAL.replace(
      '- { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }',
      '- { kind: check, rule: no-rules }',
    );
    expect(rules(loadScenarioText(src).errors)).toContain('param-binding');
  });

  it('accepts the two core check rules and pack-qualified ids', () => {
    const src = MINIMAL.replace(
      '- { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }',
      `- { kind: check, rule: dependency-rule }
  - { kind: check, rule: context-isolation, params: { maxCrossCallsPerUseCase: 3, minContexts: 1 } }
  - { kind: check, rule: acme/relaxed }`,
    );
    expect(loadScenarioText(src).errors).toEqual([]);
  });
});

describe('cycle warning (non-invalidating)', () => {
  it('warns on a mutex cycle without queue/channel but keeps the scenario valid', () => {
    const src = `
apiVersion: praxis/v1
kind: Level
metadata: { id: abba, track: runtime, title: "ABBA", mode: concurrency, difficulty: 3, version: 1 }
blocks:
  - { id: p1, type: worker-pool, x: 0, y: 0 }
  - { id: lock-a, type: mutex, x: 10, y: 0 }
  - { id: lock-b, type: mutex, x: 20, y: 0 }
  - { id: p2, type: worker-pool, x: 0, y: 10 }
edges:
  - { id: e1, from: { block: p1, port: out }, to: { block: lock-a, port: in } }
  - { id: e2, from: { block: lock-a, port: out }, to: { block: lock-b, port: in } }
  - { id: e3, from: { block: lock-b, port: out }, to: { block: lock-a, port: in } }
  - { id: e4, from: { block: p2, port: out }, to: { block: lock-b, port: in } }
objective:
  - { kind: metric, metric: { metric: throughput, comparator: ">=", threshold: 1 } }
until: 1000000
`;
    const res = loadScenarioText(src);
    expect(res.ok).toBe(true);
    expect(res.warnings.map((w) => w.rule)).toContain('cycle-without-buffer');
  });
});

describe('sandbox (§ 11)', () => {
  it('accepts a sandbox without track and any of the six modes', () => {
    const src = MINIMAL.replace('kind: Level', 'kind: SandboxScenario').replace('track: runtime, ', '').replace('mode: concurrency', 'mode: system');
    const res = loadScenarioText(src);
    expect(res.errors).toEqual([]);
  });

  it('allows the empty objective in sandbox', () => {
    const src = MINIMAL.replace('kind: Level', 'kind: SandboxScenario').replace('track: runtime, ', '').replace(/objective:\n  - \{ kind[^\n]*\}/, 'objective: []');
    const res = loadScenarioText(src);
    expect(res.errors).toEqual([]);
  });
});

describe('pack tracks (context)', () => {
  it('resolves pack track modes and palette unions through the context', () => {
    const ctx: ValidationContext = coreContext();
    const allowed = new Set(['source', 'sink', 'acme-bot/agent']);
    ctx.tracks.set('acme-bot/main', { id: 'acme-bot/main', modes: ['acme-bot/loop'], allowedTypes: allowed } satisfies TrackInfo);
    const src = `
apiVersion: praxis/v1
kind: Level
metadata: { id: bot, track: acme-bot/main, title: "Bot", mode: acme-bot/loop, difficulty: 1, version: 1 }
blocks:
  - { id: src, type: source, x: 0, y: 0 }
  - { id: bot, type: acme-bot/agent, x: 10, y: 0 }
  - { id: out, type: sink, x: 20, y: 0 }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: bot, port: in } }
  - { id: e2, from: { block: bot, port: out }, to: { block: out, port: in } }
objective:
  - { kind: metric, metric: { metric: completed_tasks, comparator: ">=", threshold: 1 } }
until: 1000000
`;
    expect(validateScenario(level(src), ctx)).toEqual([]);
  });
});
