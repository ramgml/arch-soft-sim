// Shareable-URL codec (architecture § 6 DoD): round-trip tests over the
// payload triple (scenario snapshot + params + seed) — unicode text, an empty
// sandbox and a scenario with a fault — plus compactness and decode failures.

import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SHARE_VERSION_PREFIX, decodeShare, encodeShare } from '../src/share.js';
import type { SharePayload } from '../src/share.js';
import type { LevelScenario, SandboxScenario, Scenario } from '../src/scenario.js';

const emptySandbox: SandboxScenario = {
  apiVersion: 'praxis/v1',
  kind: 'SandboxScenario',
  metadata: { id: 'sandbox', title: 'Sandbox', titleRu: 'Песочница', mode: 'concurrency', difficulty: 1, version: 1 },
  blocks: [],
  edges: [],
  parameters: [],
  objective: [],
  faults: [],
};

/** Unicode everywhere the schema allows it: titles, labels, param names/values. */
const unicodeSandbox: SandboxScenario = {
  apiVersion: 'praxis/v1',
  kind: 'SandboxScenario',
  metadata: {
    id: 'sandbox',
    title: 'Ёлка 🎄 и «кавычки»',
    titleRu: 'Ёлка 🎄 и «кавычки»',
    mode: 'ddd',
    difficulty: 1,
    version: 1,
  },
  blocks: [
    { id: 'source-1', type: 'source', x: 0, y: 0, params: {} },
    { id: 'domain-event-2', type: 'domain-event', x: 120, y: 0, params: { name: 'Событие-Ω 🚀' }, label: 'Метка-Ω' },
    { id: 'sink-3', type: 'sink', x: 240, y: 0, params: {} },
  ],
  edges: [
    { id: 'e1', from: { block: 'source-1', port: 'out' }, to: { block: 'domain-event-2', port: 'in' }, delay: 0 },
    { id: 'e2', from: { block: 'domain-event-2', port: 'out' }, to: { block: 'sink-3', port: 'in' }, delay: 0 },
  ],
  parameters: [
    { id: 'words', label: 'Слова 🎈', type: 'enum', enum: ['раз', 'два-три', 'ёлка-🎄'], default: 'два-три' },
    { id: 'runs', label: 'Runs', type: 'int', min: 1, max: 32, default: 4 },
  ],
  objective: [],
  faults: [],
};

const levelWithFault: LevelScenario = {
  apiVersion: 'praxis/v1',
  kind: 'Level',
  metadata: { id: 'fault-demo', track: 'system-design', title: 'Fault demo', mode: 'system', difficulty: 3, version: 1 },
  blocks: [
    { id: 'source-1', type: 'source', x: 0, y: 0, params: {} },
    { id: 'circuit-breaker-2', type: 'circuit-breaker', x: 120, y: 0, params: {} },
    { id: 'service-3', type: 'service', x: 240, y: 0, params: { latency: 100000 } },
    { id: 'sink-4', type: 'sink', x: 360, y: 0, params: {} },
  ],
  edges: [
    { id: 'e1', from: { block: 'source-1', port: 'out' }, to: { block: 'circuit-breaker-2', port: 'in' }, delay: 0 },
    { id: 'e2', from: { block: 'circuit-breaker-2', port: 'out' }, to: { block: 'service-3', port: 'in' }, delay: 5 },
    { id: 'e3', from: { block: 'service-3', port: 'out' }, to: { block: 'sink-4', port: 'in' }, delay: 0 },
  ],
  parameters: [{ id: 'rate', label: 'Rate', type: 'float', min: 0.5, max: 4, default: 1, step: 0.5 }],
  objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 100 } }],
  until: 10000000,
  seed: 777,
  toggles: [],
  faults: [{ at: 1000000, action: 'service-down', target: 'service-3' }],
};

/** A fragment built outside the encoder (for tamper/failure fixtures). */
function rawFragment(json: string): string {
  return SHARE_VERSION_PREFIX + deflateRawSync(Buffer.from(json, 'utf8')).toString('base64url');
}

const roundTrips = (name: string, scenario: Scenario, params: Record<string, number | boolean | string>, seed: number): void => {
  it(`round-trips ${name}`, async () => {
    const payload: SharePayload = { scenario, params, seed };
    const enc = await encodeShare(payload);
    expect(enc.ok).toBe(true);
    expect(enc.errors).toEqual([]);
    const fragment = enc.fragment!;
    expect(fragment.startsWith(SHARE_VERSION_PREFIX)).toBe(true);
    // URL-safe ASCII only — the fragment survives any transport untouched
    expect(fragment).toMatch(/^[A-Za-z0-9._-]+$/);
    const res = await decodeShare(fragment);
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.payload).toEqual({ scenario, params, seed });
  });
};

describe('share codec round-trip (§ 6)', () => {
  roundTrips('unicode scenario text', unicodeSandbox, { words: 'ёлка-🎄', runs: 8 }, 4242);
  roundTrips('an empty sandbox', emptySandbox, {}, 12345);
  roundTrips('a scenario with a fault', levelWithFault, { rate: 2.5 }, 777);

  it('is deterministic: the same payload encodes to the same fragment', async () => {
    const payload: SharePayload = { scenario: levelWithFault, params: { rate: 2.5 }, seed: 777 };
    const a = await encodeShare(payload);
    const b = await encodeShare(payload);
    expect(a.ok).toBe(true);
    expect(a.fragment).toBe(b.fragment);
  });

  it('is compact: compression beats the raw JSON', async () => {
    const payload: SharePayload = { scenario: levelWithFault, params: { rate: 2.5 }, seed: 777 };
    const fragment = (await encodeShare(payload)).fragment!;
    expect(fragment.length).toBeLessThan(JSON.stringify(payload).length);
  });
});

describe('share codec encode refusal (§ 6 DoD: no broken links are ever generated)', () => {
  /** source-1 with no outgoing edge — the mid-edit state share must refuse. */
  const midEdit: SandboxScenario = {
    ...emptySandbox,
    blocks: [{ id: 'source-1', type: 'source', x: 0, y: 0, params: {} }],
    edges: [],
  };

  it('refuses a mid-edit snapshot and reports the findings instead of a fragment', async () => {
    const res = await encodeShare({ scenario: midEdit, params: {}, seed: 1 });
    expect(res.ok).toBe(false);
    expect(res.fragment).toBeUndefined();
    expect(res.errors.some((f) => f.rule === 'port-arity')).toBe(true);
    // the findings are the same ones the far-end decode would have raised
    const decode = await decodeShare(rawFragment(JSON.stringify({ scenario: midEdit, params: {}, seed: 1 })));
    expect(decode.ok).toBe(false);
    expect(decode.errors.some((f) => f.rule === 'port-arity')).toBe(true);
  });

  it('refuses a graph-broken snapshot (unknown edge endpoint)', async () => {
    const broken: SandboxScenario = {
      ...emptySandbox,
      blocks: [{ id: 'source-1', type: 'source', x: 0, y: 0, params: {} }],
      edges: [{ id: 'e1', from: { block: 'source-1', port: 'out' }, to: { block: 'ghost-9', port: 'in' }, delay: 0 }],
    };
    const res = await encodeShare({ scenario: broken, params: {}, seed: 1 });
    expect(res.ok).toBe(false);
    expect(res.fragment).toBeUndefined();
    expect(res.errors.some((f) => f.rule === 'edge-endpoints')).toBe(true);
  });

  it('refuses params that override undeclared parameters', async () => {
    const res = await encodeShare({ scenario: emptySandbox, params: { ghost: 1 }, seed: 1 });
    expect(res.ok).toBe(false);
    expect(res.fragment).toBeUndefined();
    expect(res.errors[0]).toMatchObject({ rule: 'param-binding', path: 'params.ghost' });
  });
});

describe('share codec decode failures (§ 6)', () => {
  it('rejects a foreign version prefix', async () => {
    const res = await decodeShare('s9.aaaa');
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatchObject({ rule: 'share' });
    expect(res.payload).toBeUndefined();
  });

  it('rejects a non-base64url fragment', async () => {
    const res = await decodeShare(`${SHARE_VERSION_PREFIX}опа+опа/`);
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatchObject({ rule: 'share' });
  });

  it('rejects compressed garbage', async () => {
    const res = await decodeShare(`${SHARE_VERSION_PREFIX}bm90LWRlZmxhdGU`);
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatchObject({ rule: 'share' });
  });

  it('reports schema findings for a tampered payload', async () => {
    const res = await decodeShare(rawFragment(JSON.stringify({ scenario: { kind: 'Nope' }, params: {}, seed: 1 })));
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.errors.every((f) => f.rule === 'schema')).toBe(true);
    expect(res.payload).toBeUndefined();
  });

  it('rejects params that override undeclared parameters', async () => {
    const res = await decodeShare(rawFragment(JSON.stringify({ scenario: emptySandbox, params: { ghost: 1 }, seed: 1 })));
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatchObject({ rule: 'param-binding', path: 'params.ghost' });
    expect(res.payload).toBeUndefined();
  });

  it('reports graph-rule findings from the shared snapshot', async () => {
    const broken: SandboxScenario = {
      ...emptySandbox,
      blocks: [{ id: 'source-1', type: 'source', x: 0, y: 0, params: {} }],
      edges: [{ id: 'e1', from: { block: 'source-1', port: 'out' }, to: { block: 'ghost-9', port: 'in' }, delay: 0 }],
    };
    // built outside the encoder (a tampered/trusted-old link) — decode must
    // still refuse it with graph findings
    const res = await decodeShare(rawFragment(JSON.stringify({ scenario: broken, params: {}, seed: 1 })));
    expect(res.ok).toBe(false);
    expect(res.errors.some((f) => f.rule === 'edge-endpoints')).toBe(true);
    expect(res.payload).toBeUndefined();
  });
});
