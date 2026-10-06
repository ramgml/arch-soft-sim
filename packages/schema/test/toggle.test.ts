// Level toggles — data-model § 2 «Level toggles» (P3 DoD):
//   - the schema test pins the toggle example of the updated data-model;
//   - the swap changes ONLY the listed blocks/edges and is idempotent;
//   - both variants (base + applied) pass § 6 validation;
//   - rule 7: patch targets anchor to the base snapshot, lists are disjoint,
//     a broken variant is reported under `toggles[i]`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { extractYamlBlocks } from '../src/docs-yaml.js';
import { loadScenarioText, validate } from '../src/load.js';
import { coreContext } from '../src/validate.js';
import { applyToggle } from '../src/toggle.js';
import type { LevelScenario, LevelToggle, Scenario, ToggleBlockUpsert } from '../src/scenario.js';

const REPO = join(import.meta.dirname, '../../..');
const markdown = readFileSync(join(REPO, 'docs', 'data-model.md'), 'utf8');

// ---- the pinned example (§ Level toggles) -----------------------------------

const exampleYaml = extractYamlBlocks('data-model.md', markdown).find((b) => /ports-adapters/.test(b.yaml))!.yaml;
const loaded = loadScenarioText(exampleYaml, coreContext());
const base = loaded.scenario as LevelScenario;
const toggle = base.toggles.find((t) => t.id === 'in-memory')!;

describe('toggle example of data-model § Level toggles (DoD: pinned)', () => {
  it('parses and passes § 6 validation against the core tracks with zero findings', () => {
    expect(loaded.errors).toEqual([]);
    expect(loaded.warnings).toEqual([]);
    expect(base.metadata.id).toBe('ports-adapters');
  });

  it('the `in-memory` toggle has exactly this shape', () => {
    expect(toggle).toEqual({
      id: 'in-memory',
      title: 'InMemoryAdapter',
      titleRu: 'InMemoryAdapter (в памяти)',
      blocks: [
        {
          id: 'mem',
          type: 'adapter',
          label: 'InMemoryAdapter',
          x: 560,
          y: 200,
          params: { name: 'InMemoryAdapter', direction: 'driven' },
        },
      ],
      edges: [
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'mem', port: 'in' }, delay: 0 },
        { id: 'e2', from: { block: 'mem', port: 'out' }, to: { block: 'repo', port: 'in' }, delay: 0 },
        { id: 'e3', from: { block: 'repo', port: 'out' }, to: { block: 'snk', port: 'in' }, delay: 0 },
      ],
      removeBlocks: ['pg', 'db'],
      removeEdges: ['e4'],
    });
  });

  it('the shipped content level is the example (docs ↔ content stay in sync)', () => {
    const contentYaml = readFileSync(join(REPO, 'content', 'levels', 'ports-adapters.yaml'), 'utf8');
    expect(parse(contentYaml)).toStrictEqual(parse(exampleYaml));
  });
});

describe('the swap (DoD)', () => {
  const variant = applyToggle(base, toggle);

  it('changes ONLY the listed blocks/edges — the domain side is byte-identical', () => {
    for (const id of ['src', 'repo', 'snk']) {
      expect(variant.blocks.find((b) => b.id === id), id).toStrictEqual(base.blocks.find((b) => b.id === id));
    }
    // listed changes: the adapter moves in front of the port, the database leaves
    expect(base.blocks.find((b) => b.id === 'pg')).toBeDefined();
    expect(variant.blocks.find((b) => b.id === 'pg')).toBeUndefined();
    expect(variant.blocks.find((b) => b.id === 'db')).toBeUndefined();
    expect(variant.blocks.find((b) => b.id === 'mem')).toStrictEqual({
      id: 'mem',
      type: 'adapter',
      label: 'InMemoryAdapter',
      x: 560,
      y: 200,
      params: { name: 'InMemoryAdapter', direction: 'driven' },
    });
    // edge upserts replace in place: declaration order preserved; e4 is removed
    expect(variant.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(variant.edges.find((e) => e.id === 'e1')?.to.block).toBe('mem');
    expect(variant.edges.find((e) => e.id === 'e2')?.from.block).toBe('mem');
    // the base snapshot is never mutated
    expect(base.blocks.find((b) => b.id === 'pg')).toBeDefined();
    expect(base.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4']);
  });

  it('is idempotent: applying the toggle to its own variant changes nothing', () => {
    expect(applyToggle(variant, toggle)).toStrictEqual(variant);
  });

  it('both variants pass § 6 validation (base and applied)', () => {
    expect(validate(base, coreContext()).errors).toEqual([]);
    expect(validate(variant, coreContext()).errors).toEqual([]);
    expect(validate(variant, coreContext()).warnings).toEqual([]);
  });

  it('the variant is a standalone snapshot: empty toggles, shared level fields', () => {
    expect(variant.toggles).toEqual([]);
    expect(variant.parameters).toStrictEqual(base.parameters);
    expect(variant.objective).toStrictEqual(base.objective);
    expect(variant.faults).toStrictEqual(base.faults);
    expect(variant.metadata).toStrictEqual(base.metadata);
  });
});

// ---- patch semantics on a synthetic level ------------------------------------

const tiny = (): LevelScenario => ({
  apiVersion: 'praxis/v1',
  kind: 'Level',
  metadata: { id: 'tiny', track: 'runtime', title: 'Tiny', mode: 'concurrency', difficulty: 1, version: 1 },
  blocks: [
    { id: 'src', type: 'source', x: 0, y: 0, params: { rate: 10, pattern: 'constant', burstSize: 10, taskCount: 100, key: '', writeShare: 0, blockingShare: 0, blockingUs: 1000000 } },
    { id: 'q', type: 'queue', x: 100, y: 0, params: { capacity: 64, overflow: 'block' } },
    { id: 'snk', type: 'sink', x: 200, y: 0, params: {} },
  ],
  edges: [
    { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'q', port: 'in' }, delay: 0 },
    { id: 'e2', from: { block: 'q', port: 'out' }, to: { block: 'snk', port: 'in' }, delay: 0 },
  ],
  parameters: [],
  objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
  until: 1000000,
  faults: [],
  toggles: [],
});

/** Ids that differ between two snapshots (missing, added or changed). */
function changedIds(a: Scenario, b: Scenario): string[] {
  const ids = new Set<string>();
  const cmp = (xs: { id: string }[], ys: { id: string }[]): void => {
    for (const x of xs) {
      const y = ys.find((v) => v.id === x.id);
      if (!y || JSON.stringify(y) !== JSON.stringify(x)) ids.add(x.id);
    }
    for (const y of ys) if (!xs.some((x) => x.id === y.id)) ids.add(y.id);
  };
  cmp(a.blocks, b.blocks);
  cmp(a.edges, b.edges);
  return [...ids].sort();
}

describe('patch semantics (§ Level toggles)', () => {
  it('`params` replaces the block params wholesale — it does not merge', () => {
    const t: LevelToggle = {
      id: 'swap', title: 'Swap',
      blocks: [{ id: 'q', type: 'channel', params: { capacity: 0 } }],
      edges: [], removeBlocks: [], removeEdges: [],
    };
    const variant = applyToggle(tiny(), t);
    expect(variant.blocks.find((b) => b.id === 'q')).toStrictEqual({ id: 'q', type: 'channel', x: 100, y: 0, params: { capacity: 0 } });
  });

  it('the swap touches only the listed blocks/edges', () => {
    const t: LevelToggle = {
      id: 'swap', title: 'Swap',
      blocks: [{ id: 'q', label: 'Swapped' }],
      edges: [{ id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'snk', port: 'in' }, delay: 0 }],
      removeBlocks: [], removeEdges: ['e2'],
    };
    expect(changedIds(tiny(), applyToggle(tiny(), t))).toEqual(['e1', 'e2', 'q']);
  });

  it('removals and upserts are idempotent and edge upserts append in order', () => {
    const t: LevelToggle = {
      id: 'swap', title: 'Swap',
      blocks: [],
      edges: [
        { id: 'e3', from: { block: 'q', port: 'out' }, to: { block: 'snk', port: 'in' }, delay: 5 },
        { id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'snk', port: 'in' }, delay: 0 },
      ],
      removeBlocks: ['q'], removeEdges: ['e2'],
    };
    const once = applyToggle(tiny(), t);
    expect(once.edges.map((e) => e.id)).toEqual(['e1', 'e3']);
    expect(once.blocks.map((b) => b.id)).toEqual(['src', 'snk']);
    expect(applyToggle(once, t)).toStrictEqual(once);
  });

  it('a block upsert may keep position and params and swap the type only', () => {
    const p: ToggleBlockUpsert = { id: 'q', type: 'channel' };
    const t: LevelToggle = { id: 't', title: 'T', blocks: [p], edges: [], removeBlocks: [], removeEdges: [] };
    const variant = applyToggle(tiny(), t);
    expect(variant.blocks.find((b) => b.id === 'q')).toStrictEqual({ id: 'q', type: 'channel', x: 100, y: 0, params: { capacity: 64, overflow: 'block' } });
    expect(applyToggle(variant, t)).toStrictEqual(variant);
  });
});

// ---- rule 7 (data-model § 6) -------------------------------------------------

const toggleWith = (patch: Partial<LevelToggle>): LevelScenario => ({
  ...tiny(),
  toggles: [{ id: 't', title: 'T', blocks: [], edges: [], removeBlocks: [], removeEdges: [], ...patch }],
});

describe('rule 7 — toggle validation (§ 6)', () => {
  it('rejects an empty toggle at the schema level', () => {
    const src = exampleYaml.replace(/toggles:[\s\S]*$/, 'toggles:\n  - id: noop\n    title: "No-op"\n');
    const res = loadScenarioText(src, coreContext());
    expect(res.errors.some((f) => f.rule === 'schema' && f.message.includes('at least one block or edge'))).toBe(true);
  });

  it('rejects patch targets that are not in the base snapshot', () => {
    const res = validate(toggleWith({
      blocks: [{ id: 'ghost', type: 'channel' }],
      removeBlocks: ['ghost-b'],
      removeEdges: ['ghost-e'],
    }), coreContext());
    const targets = res.errors.filter((f) => f.rule === 'toggle-target');
    expect(targets.map((f) => f.message)).toEqual([
      'block upsert "ghost" of toggle "t" is a new block and MUST declare type, x, y (§ Level toggles)',
      'toggle "t" removes unknown block "ghost-b"',
      'toggle "t" removes unknown edge "ghost-e"',
    ]);
  });

  it('requires type/x/y on a new block upsert', () => {
    const res = validate(toggleWith({ blocks: [{ id: 'fresh', x: 0, y: 0 }] }), coreContext());
    expect(res.errors.some((f) => f.rule === 'toggle-target' && f.message.includes('type, x, y'))).toBe(true);
  });

  it('rejects a patch that both changes and removes the same id', () => {
    const res = validate(toggleWith({ blocks: [{ id: 'q', label: 'Q' }], removeBlocks: ['q'] }), coreContext());
    expect(res.errors.some((f) => f.rule === 'toggle-target' && f.message.includes('both patches and removes'))).toBe(true);
  });

  it('rejects duplicate toggle ids', () => {
    const t: LevelToggle = { id: 't', title: 'T', blocks: [{ id: 'q', label: 'Q' }], edges: [], removeBlocks: [], removeEdges: [] };
    expect(validate({ ...tiny(), toggles: [t, t] }, coreContext()).errors.some((f) => f.rule === 'id-uniqueness' && f.path === 'toggles[1]')).toBe(true);
  });

  it('reports a variant that violates rules 1–6 under `toggles[i]`', () => {
    // dropping the database without touching its edges leaves dangling edges in the variant
    const scenario: Scenario = { ...base, toggles: [{ ...toggle, blocks: [], edges: [], removeBlocks: ['db'], removeEdges: [] }] };
    const res = validate(scenario, coreContext());
    expect(res.errors.some((f) => f.path.startsWith('toggles[0].') && f.rule === 'edge-endpoints')).toBe(true);
  });

  it('a SandboxScenario MUST NOT carry toggles (§ 2)', () => {
    const src = exampleYaml.replace('kind: Level', 'kind: SandboxScenario').replace('  track: architecture\n', '');
    const res = loadScenarioText(src, coreContext());
    expect(res.errors.some((f) => f.message.includes('toggles'))).toBe(true);
  });
});
