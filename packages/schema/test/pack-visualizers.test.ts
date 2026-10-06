// § 8 `provides.visualizers` — UI ESM chunks (engine § 9) as pack files:
//   - the chunk loads into `content.visualizers` under `<packId>/<vizId>`;
//   - a declared chunk missing from the pack rejects it atomically (§ 8);
//   - a code file the manifest does not declare is an unexpected file (§ 8);
//   - uploaded chunks map onto their declared path by name (§ 8 classifier);
//   - Track `visualizers` resolve to `<packId>/<vizId>` (§ 12).

import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { classifyPackDocuments, loadContent, visualizerIdOf } from '../src/content.js';
import type { ContentFile } from '../src/content.js';
import { Finding } from '../src/errors.js';

const VIZ_SOURCE = 'export default { mount(host) { host.textContent = "ok"; } };';

const manifestDoc = (id: string, visualizers: string[] = []): string =>
  stringify({
    apiVersion: 'praxis/v1',
    kind: 'ExtensionPack',
    metadata: { id, title: id, version: 1, requiresEngine: '>=1', requiresPack: [] },
    provides: {
      palettes: ['palettes/palette.yaml'],
      tracks: ['tracks/track.yaml'],
      levels: ['levels/level.yaml'],
      visualizers,
    },
  });

const paletteDoc = stringify({
  apiVersion: 'praxis/v1',
  kind: 'Palette',
  metadata: { id: 'palette', title: 'Palette', version: 1, requiresEngine: '>=1' },
  blocks: ['source', 'sink'],
});

const trackDoc = (packId: string, visualizers: string[] = []): string =>
  stringify({
    apiVersion: 'praxis/v1',
    kind: 'Track',
    metadata: { id: `${packId}/track`, title: 'Unit track', version: 1, requiresEngine: '>=1' },
    palettes: [`${packId}/palette`],
    modes: ['concurrency'],
    levels: [`${packId}/level`],
    metrics: [],
    terms: [],
    visualizers,
  });

const levelDoc = stringify({
  apiVersion: 'praxis/v1',
  kind: 'Level',
  metadata: { id: 'level', track: 'unit-pack/track', title: 'Unit level', mode: 'concurrency', difficulty: 1, version: 1 },
  blocks: [
    { id: 'src', type: 'source', x: 0, y: 0 },
    { id: 'out', type: 'sink', x: 1, y: 0 },
  ],
  edges: [{ id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'out', port: 'in' } }],
  objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
  until: 1000000,
});

function packFiles(packId: string, visualizers: string[], extra: ContentFile[] = [], trackVisualizers: string[] = []): ContentFile[] {
  return [
    { path: `packs/${packId}/pack.yaml`, text: manifestDoc(packId, visualizers) },
    { path: `packs/${packId}/palettes/palette.yaml`, text: paletteDoc },
    { path: `packs/${packId}/tracks/track.yaml`, text: trackDoc(packId, trackVisualizers) },
    { path: `packs/${packId}/levels/level.yaml`, text: levelDoc },
    ...extra,
  ];
}

const errors = (findings: readonly Finding[]): Finding[] => findings.filter((f) => f.severity === 'error');

describe('visualizerIdOf (§ 8 namespace rules)', () => {
  it('derives `<packId>/<vizId>` from the chunk file stem', () => {
    expect(visualizerIdOf('ui/graph-view.js')).toBe('graph-view');
    expect(visualizerIdOf('view.mjs')).toBe('view');
    expect(visualizerIdOf('a/b/agent-flow.v1.mjs')).toBe('agent-flow.v1');
  });
});

describe('loadContent with provides.visualizers (engine § 9)', () => {
  it('registers the chunk under `<packId>/<vizId>` and resolves Track references', () => {
    const files = packFiles('unit-pack', ['ui/graph-view.js'], [{ path: 'packs/unit-pack/ui/graph-view.js', text: VIZ_SOURCE }], ['unit-pack/graph-view']);
    const { findings, content } = loadContent(files);
    expect(findings).toEqual([]);
    const chunk = content!.visualizers.get('unit-pack/graph-view');
    expect(chunk?.path).toBe('packs/unit-pack/ui/graph-view.js');
    expect(chunk?.text).toBe(VIZ_SOURCE);
  });

  it('rejects the pack atomically when a declared chunk is missing', () => {
    const { findings, content } = loadContent(packFiles('unit-pack', ['ui/graph-view.js']));
    expect(content).toBeUndefined();
    expect(errors(findings).map((f) => f.message)).toEqual([
      expect.stringContaining('declared visualizer "ui/graph-view.js" has no file in the pack'),
    ]);
  });

  it('rejects a declared visualizer that is not a .js/.mjs chunk', () => {
    const files = packFiles('unit-pack', ['ui/graph-view.txt'], [{ path: 'packs/unit-pack/ui/graph-view.txt', text: VIZ_SOURCE }]);
    const { findings, content } = loadContent(files);
    expect(content).toBeUndefined();
    expect(errors(findings).map((f) => f.message)).toEqual([
      expect.stringContaining('is not a .js/.mjs UI ESM chunk'),
    ]);
  });

  it('rejects two chunk files claiming one vizId', () => {
    const files = packFiles(
      'unit-pack',
      ['ui/graph-view.js', 'viz/graph-view.mjs'],
      [
        { path: 'packs/unit-pack/ui/graph-view.js', text: VIZ_SOURCE },
        { path: 'packs/unit-pack/viz/graph-view.mjs', text: VIZ_SOURCE },
      ],
    );
    const { findings, content } = loadContent(files);
    expect(content).toBeUndefined();
    expect(errors(findings).map((f) => f.rule)).toContain('id-uniqueness');
  });

  it('rejects a Track referencing an unresolvable visualizer (§ 12)', () => {
    const files = packFiles('unit-pack', [], [], ['unit-pack/graph-view']);
    const { findings, content } = loadContent(files);
    expect(content).toBeUndefined();
    expect(errors(findings).map((f) => f.rule)).toContain('track-resolvable');
  });
});

describe('classifyPackDocuments with UI ESM chunks (§ 8 runtime import)', () => {
  it('maps an uploaded chunk onto its declared path by file name', () => {
    const res = classifyPackDocuments([
      { name: 'pack.yaml', text: manifestDoc('unit-pack', ['ui/graph-view.js']) },
      { name: 'palette.yaml', text: paletteDoc },
      { name: 'track.yaml', text: trackDoc('unit-pack', ['unit-pack/graph-view']) },
      { name: 'level.yaml', text: levelDoc },
      { name: 'graph-view.js', text: VIZ_SOURCE },
    ]);
    expect(res.findings).toEqual([]);
    expect(res.files.find((f) => f.text === VIZ_SOURCE)?.path).toBe('ui/graph-view.js');
  });

  it('rejects a code file the manifest does not declare', () => {
    const res = classifyPackDocuments([
      { name: 'pack.yaml', text: manifestDoc('unit-pack', ['ui/graph-view.js']) },
      { name: 'graph-view.js', text: VIZ_SOURCE },
      { name: 'sneaky.js', text: 'export default {};' },
    ]);
    expect(errors(res.findings).map((f) => f.path)).toEqual(['sneaky.js']);
    expect(res.files.find((f) => f.path === 'sneaky.js')).toBeUndefined();
  });
});
