// Content loader tests — § 1 layout, § 12 manifests, § 8 pack pipeline
// (namespace, atomic rejection, dependency order, id resolution).

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { ContentFile, loadContent } from '../src/content.js';
import { CORE_PALETTES, CORE_TERMS } from '../src/catalog.js';
import { trackSchema } from '../src/manifests.js';
import { validateScenario } from '../src/validate.js';

const FIX = join(import.meta.dirname, 'fixtures');

function fixtureFiles(root: string, prefix = ''): ContentFile[] {
  const files: ContentFile[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.(?:ya?ml|m?js)$/.test(entry.name)) continue;
    const full = join(entry.parentPath, entry.name);
    const rel = full.slice(root.length + 1).replaceAll('\\', '/');
    files.push({ path: rel, text: readFileSync(full, 'utf8') });
  }
  void prefix;
  return files;
}

/** Minimal valid levels for the 17 core level ids referenced by the § 12 track manifests. */
function coreLevels(): ContentFile[] {
  const byTrack: Record<string, { track: string; modes: string[]; levels: string[] }> = {
    runtime: { track: 'runtime', modes: ['concurrency', 'async', 'queues'], levels: ['sequential-processing', 'worker-pool', 'races-and-locks', 'queues-backpressure', 'event-loop', 'deadlock-starvation', 'timeouts-retries-dlq'] },
    'system-design': { track: 'system-design', modes: ['system'], levels: ['load-balancing', 'caching', 'sharding-replication', 'cascading-failure', 'consistency-cap'] },
    architecture: { track: 'architecture', modes: ['ddd', 'clean'], levels: ['bounded-contexts', 'aggregates-invariants', 'ports-adapters', 'dependency-rule', 'anti-corruption-layer'] },
  };
  const files: ContentFile[] = [];
  for (const t of Object.values(byTrack)) {
    for (const [i, id] of t.levels.entries()) {
      files.push({
        path: `levels/${id}.yaml`,
        text: stringify({
          apiVersion: 'praxis/v1',
          kind: 'Level',
          metadata: { id, track: t.track, title: id, mode: t.modes[i % t.modes.length], difficulty: 1, version: 1 },
          blocks: [
            { id: 'src', type: 'source', x: 0, y: 0 },
            { id: 'out', type: 'sink', x: 10, y: 0 },
          ],
          edges: [{ id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'out', port: 'in' } }],
          objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
          until: 1000000,
        }),
      });
    }
  }
  return files;
}

function coreProfiles(): ContentFile[] {
  return ['go', 'java', 'python', 'rust'].map((lang) => ({
    path: `profiles/${lang}.yaml`,
    text: stringify({
      profile: lang,
      locale: 'en',
      terms: Object.fromEntries(CORE_TERMS.map((k) => [k, { term: k, hint: `${lang} ${k}` }])),
    }),
  }));
}

describe('core content (§ 1)', () => {
  it('loads § 12 core tracks, palettes, levels and profiles with zero findings', () => {
    const files = [
      ...fixtureFiles(join(FIX, 'content', 'tracks')).map((f) => ({ ...f, path: `tracks/${f.path}` })),
      ...fixtureFiles(join(FIX, 'content', 'palettes')).map((f) => ({ ...f, path: `palettes/${f.path}` })),
      ...coreLevels(),
      ...coreProfiles(),
    ];
    const { findings, content } = loadContent(files);
    expect(findings).toEqual([]);
    expect(content?.tracks.size).toBe(3);
    expect(content?.palettes.size).toBe(3);
    expect(content?.levels.size).toBe(17);
    expect(content?.profiles.size).toBe(4);
    expect(content?.ctx.tracks.get('runtime')?.modes).toEqual(['concurrency', 'async', 'queues']);
    // § 6 rule 5 unified: core tracks carry allowedTypes from their palette union
    expect(content?.ctx.tracks.get('runtime')?.allowedTypes).toContain('source');
  });

  it('rejects a core profile missing one of the 18 terms (§ 9)', () => {
    const profile = { profile: 'go', locale: 'en', terms: Object.fromEntries(CORE_TERMS.slice(1).map((k) => [k, { term: k, hint: 'h' }])) };
    const files = [{ path: 'profiles/go.yaml', text: stringify(profile) }];
    const { findings } = loadContent(files);
    expect(findings.some((f) => f.message.includes('execution-unit'))).toBe(true);
  });

  it('rejects a core track referencing an unknown palette (§ 12 field rules)', () => {
    const files = [
      {
        path: 'tracks/runtime.yaml',
        text: stringify({
          apiVersion: 'praxis/v1',
          kind: 'Track',
          metadata: { id: 'runtime', title: 'Concurrency & Async', version: 1, requiresEngine: '>=1' },
          palettes: ['nope'],
          modes: ['concurrency', 'async', 'queues'],
          levels: ['sequential-processing'],
          terms: [],
          metrics: [],
          visualizers: [],
        }),
      },
      ...coreLevels(),
      ...coreProfiles(),
    ];
    const { findings } = loadContent(files);
    expect(findings.some((f) => f.rule === 'track-resolvable' && f.message.includes('unknown palette "nope"'))).toBe(true);
  });

  it('every real content level validates against its track palette union (§ 6 rule 5, continuity)', () => {
    const root = join(import.meta.dirname, '../../../content');
    const files: ContentFile[] = [{ path: 'blocks.yaml', text: readFileSync(join(root, 'blocks.yaml'), 'utf8') }];
    for (const dir of ['tracks', 'palettes', 'levels', 'profiles']) {
      for (const f of readdirSync(join(root, dir)).sort()) {
        files.push({ path: `${dir}/${f}`, text: readFileSync(join(root, dir, f), 'utf8') });
      }
    }
    const { findings, content } = loadContent(files);
    expect(findings).toEqual([]);
    for (const [id, level] of content!.levels) {
      if (level.kind !== 'Level') continue;
      const res = validateScenario(level, content!.ctx);
      const typeFindings = res.filter((f) => f.rule === 'block-type-allowed');
      expect(typeFindings, `level ${id} outside its track palette`).toEqual([]);
    }
  });

  it('content/palettes/*.yaml mirror the catalog CORE_PALETTES (generated mirror of § 12)', () => {
    const root = join(import.meta.dirname, '../../../content/palettes');
    for (const [trackId, expected] of Object.entries(CORE_PALETTES)) {
      const doc = parse(readFileSync(join(root, `${trackId}.yaml`), 'utf8')) as { blocks: string[] };
      expect(doc.blocks, `palette ${trackId}`).toEqual(expected);
    }
  });
});

describe('pack pipeline (§ 8)', () => {
  it('loads the agent-lab pack from § 12: namespace, palette union, id resolution', () => {
    const files = [
      ...fixtureFiles(join(FIX, 'content', 'tracks')).map((f) => ({ ...f, path: `tracks/${f.path}` })),
      ...fixtureFiles(join(FIX, 'content', 'palettes')).map((f) => ({ ...f, path: `palettes/${f.path}` })),
      ...coreLevels(),
      ...fixtureFiles(join(FIX, 'content', 'packs')).map((f) => ({ ...f, path: `packs/${f.path}` })),
    ];
    const { findings, content } = loadContent(files);
    expect(findings).toEqual([]);
    expect(content?.packs.get('agent-lab')?.metadata.id).toBe('agent-lab');
    expect(content?.tracks.get('agent-lab/ai-agents')?.modes).toEqual(['agent-lab/agent-loop']);
    expect(content?.levels.get('agent-lab/agent-basics')).toBeDefined();
    // pack block types registered: presets with decls, primitives opaque
    expect(content?.ctx.blockTypes.get('agent-lab/tiny-queue')?.params.capacity).toMatchObject({ min: 16, max: 16 });
    expect(content?.ctx.blockTypes.get('agent-lab/agent')?.opaque).toBe(true);
    // track palette union gates level types
    expect(content?.ctx.tracks.get('agent-lab/ai-agents')?.allowedTypes).toContain('agent-lab/agent');
  });

  it('rejects atomically: duplicate pack palette id kills the pack', () => {
    const { findings, content } = loadContent(fixtureFiles(join(FIX, 'content-bad')).map((f) => ({ ...f, path: `packs/${f.path}` })));
    expect(findings.length).toBeGreaterThan(0);
    expect(content).toBeUndefined();
  });

  it('rejects cyclic requiresPack (§ 8)', () => {
    const files: ContentFile[] = [
      { path: 'packs/loop-a/pack.yaml', text: readFileSync(join(FIX, 'content-bad', 'packs/loop-a/pack.yaml'), 'utf8') },
      { path: 'packs/loop-b/pack.yaml', text: readFileSync(join(FIX, 'content-bad', 'packs/loop-b/pack.yaml'), 'utf8') },
    ];
    const { findings } = loadContent(files);
    expect(findings.some((f) => f.message.includes('cyclic'))).toBe(true);
  });
});

describe('Track description pair (§ 12 metadata; same-locale track subtitle)', () => {
  const base = {
    apiVersion: 'praxis/v1',
    kind: 'Track',
    metadata: { id: 'demo', title: 'Demo', version: 1, requiresEngine: '>=1' },
    palettes: ['runtime'],
    modes: ['concurrency'],
    levels: [],
    metrics: [],
    terms: [],
    visualizers: [],
  } as const;

  it('accepts description + descriptionRu and preserves both halves', () => {
    const res = trackSchema.safeParse({
      ...base,
      metadata: { ...base.metadata, description: 'Demo track', descriptionRu: 'Демо-трек' },
    });
    expect(res.success).toBe(true);
    expect(res.success && res.data.metadata.description).toBe('Demo track');
    expect(res.success && res.data.metadata.descriptionRu).toBe('Демо-трек');
  });

  it('a track without descriptions parses — no subtitle beats a foreign-locale one', () => {
    expect(trackSchema.safeParse(base).success).toBe(true);
  });

  it('rejects an empty description half (never render an empty caption)', () => {
    expect(trackSchema.safeParse({ ...base, metadata: { ...base.metadata, description: '' } }).success).toBe(false);
  });
});
