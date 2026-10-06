// Runtime pack import (§ 8) — the two browser-reuse seams of the loader:
//   - classifyPackDocuments: uploaded documents → § 1 pack layout by `kind`;
//   - loadPacks against ALREADY-LOADED content: one more pack registers on top
//     of the registry (re-registration of a persisted pack), and "a loaded pack
//     cannot be displaced: on an id conflict the newly loaded pack is rejected
//     (loaded content wins)".

import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { ContentFile, classifyPackDocuments, loadContent, loadPacks } from '../src/content.js';
import { Finding } from '../src/errors.js';

const manifestDoc = (id: string): string =>
  stringify({
    apiVersion: 'praxis/v1',
    kind: 'ExtensionPack',
    metadata: { id, title: id, version: 1, requiresEngine: '>=1', requiresPack: [] },
    provides: { palettes: ['palettes/palette.yaml'], tracks: ['tracks/track.yaml'], levels: ['levels/level.yaml'] },
  });

const paletteDoc = (id: string): string =>
  stringify({
    apiVersion: 'praxis/v1',
    kind: 'Palette',
    metadata: { id, title: id, version: 1, requiresEngine: '>=1' },
    blocks: ['source', 'sink'],
  });

const trackDoc = (packId: string, id = 'track'): string =>
  stringify({
    apiVersion: 'praxis/v1',
    kind: 'Track',
    metadata: { id: `${packId}/${id}`, title: 'Unit track', version: 1, requiresEngine: '>=1' },
    palettes: [`${packId}/palette`],
    modes: ['concurrency'],
    levels: [`${packId}/level`],
    metrics: [],
    terms: [],
    visualizers: [],
  });

const levelDoc = (id = 'level', track = 'unit-pack/track', blockType = 'source'): string =>
  stringify({
    apiVersion: 'praxis/v1',
    kind: 'Level',
    metadata: { id, track, title: 'Unit level', mode: 'concurrency', difficulty: 1, version: 1 },
    blocks: [
      { id: 'src', type: blockType, x: 0, y: 0 },
      { id: 'out', type: 'sink', x: 1, y: 0 },
    ],
    edges: [{ id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'out', port: 'in' } }],
    objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
    until: 1000000,
  });

/** One pack as `packs/<packId>/…` files — the shape loadPacks/loadContent consume. */
function packFiles(packId: string, overrides: Partial<Record<'manifest' | 'palette' | 'track' | 'level', string>> = {}): ContentFile[] {
  return [
    { path: `packs/${packId}/pack.yaml`, text: overrides.manifest ?? manifestDoc(packId) },
    { path: `packs/${packId}/palettes/palette.yaml`, text: overrides.palette ?? paletteDoc('palette') },
    { path: `packs/${packId}/tracks/track.yaml`, text: overrides.track ?? trackDoc(packId) },
    { path: `packs/${packId}/levels/level.yaml`, text: overrides.level ?? levelDoc() },
  ];
}

const errors = (findings: readonly Finding[]): Finding[] => findings.filter((f) => f.severity === 'error');

describe('classifyPackDocuments (§ 8 runtime import)', () => {
  it('routes flat uploaded documents onto the § 1 pack layout by kind', () => {
    const res = classifyPackDocuments([
      { name: 'pack.yaml', text: manifestDoc('unit-pack') },
      { name: 'palette.yaml', text: paletteDoc('palette') },
      { name: 'track.yaml', text: trackDoc('unit-pack') },
      { name: 'level.yaml', text: levelDoc() },
    ]);
    expect(res.findings).toEqual([]);
    expect(res.packId).toBe('unit-pack');
    expect(res.files.map((f) => f.path).sort()).toEqual(['levels/level.yaml', 'pack.yaml', 'palettes/palette.yaml', 'tracks/track.yaml']);
  });

  it('reports a YAML document that does not parse', () => {
    const res = classifyPackDocuments([
      { name: 'pack.yaml', text: manifestDoc('unit-pack') },
      { name: 'broken.yaml', text: 'kind: [Level' },
    ]);
    expect(res.findings.some((f) => f.rule === 'yaml' && f.path === 'broken.yaml')).toBe(true);
  });

  it('rejects unrecognized document kinds and a missing manifest', () => {
    const noManifest = classifyPackDocuments([{ name: 'palette.yaml', text: paletteDoc('palette') }]);
    expect(noManifest.packId).toBeNull();
    expect(noManifest.findings.some((f) => f.message.includes('no ExtensionPack manifest'))).toBe(true);

    const junk = classifyPackDocuments([
      { name: 'pack.yaml', text: manifestDoc('unit-pack') },
      { name: 'notes.yaml', text: stringify({ kind: 'SandboxScenario' }) },
    ]);
    expect(junk.findings.some((f) => f.rule === 'schema' && f.path === 'notes.yaml')).toBe(true);
  });

  it('flags two documents that map to the same pack file', () => {
    const res = classifyPackDocuments([
      { name: 'pack.yaml', text: manifestDoc('unit-pack') },
      { name: 'a.yaml', text: paletteDoc('palette') },
      { name: 'b.yaml', text: paletteDoc('palette') },
    ]);
    expect(res.findings.some((f) => f.rule === 'id-uniqueness')).toBe(true);
  });
});

describe('loadPacks against already-loaded content (§ 8)', () => {
  it('registers one more pack on top of the loaded registry (re-registration)', () => {
    const { content } = loadContent([]);
    expect(content).toBeDefined();
    const findings: Finding[] = [];
    loadPacks(content!, packFiles('unit-pack'), findings);
    expect(errors(findings)).toEqual([]);
    expect(content!.packs.has('unit-pack')).toBe(true);
    expect(content!.levels.has('unit-pack/level')).toBe(true);
    expect(content!.tracks.has('unit-pack/track')).toBe(true);
  });

  it('rejects a pack whose ids are already loaded — loaded content wins (§ 8)', () => {
    const { content } = loadContent([]);
    loadPacks(content!, packFiles('unit-pack'), []);
    const before = content!.levels.get('unit-pack/level');
    const findings: Finding[] = [];
    loadPacks(content!, packFiles('unit-pack'), findings);
    expect(errors(findings).some((f) => f.rule === 'id-uniqueness')).toBe(true);
    // nothing displaced, nothing registered twice
    expect(content!.levels.get('unit-pack/level')).toBe(before);
    expect(content!.packs.size).toBe(1);
  });

  it('rejects a new pack claiming an entity id of a loaded pack (§ 8 id conflict)', () => {
    const { content } = loadContent([]);
    loadPacks(content!, packFiles('unit-pack'), []);
    const findings: Finding[] = [];
    // Palette/Track metadata.id may be `<packId>/<id>` (§ 8) — claiming an id
    // already loaded by another pack is exactly the § 8 id conflict.
    loadPacks(content!, packFiles('other-pack', { palette: paletteDoc('unit-pack/palette') }), findings);
    expect(errors(findings).some((f) => f.rule === 'id-uniqueness' && f.message.includes('unit-pack/palette'))).toBe(true);
    expect(content!.packs.has('other-pack')).toBe(false);
    expect(content!.levels.size).toBe(1);
    expect(content!.palettes.size).toBe(1);
  });

  it('resolves requiresPack against already-loaded packs (dependency order)', () => {
    const { content } = loadContent([]);
    loadPacks(content!, packFiles('unit-pack'), []);
    const findings: Finding[] = [];
    const dependent = packFiles('other-pack', {
      manifest: stringify({
        apiVersion: 'praxis/v1',
        kind: 'ExtensionPack',
        metadata: { id: 'other-pack', title: 'other', version: 1, requiresEngine: '>=1', requiresPack: [{ id: 'unit-pack', version: '>=1' }] },
        provides: { levels: ['levels/level.yaml'] },
      }),
      level: levelDoc('level', 'other-pack/track'),
    });
    loadPacks(content!, dependent, findings);
    expect(errors(findings)).toEqual([]);
    expect(content!.packs.has('other-pack')).toBe(true);
  });
});
