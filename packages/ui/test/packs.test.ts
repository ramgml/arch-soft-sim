// ExtensionPack persistence & re-registration (DoD: "unit: persistence и
// повторная регистрация") — the UI-side § 8 seam around the schema loader:
// import classifies uploaded documents, registers atomically (any finding →
// nothing registered), persists to localStorage (praxis.sandbox.v1 precedent)
// and re-registers on the next page load. Removal persists too.
//
// YAML docs below are written as JSON — YAML is a JSON superset, so the loader
// parses them unchanged and the test stays dependency-free.

import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { ContentFile, PackDocument } from '@praxis/schema';
import {
  PACKS_KEY,
  documentsOf,
  emptyPacksState,
  effectiveFiles,
  importPack,
  readPacksState,
  rebuildRegistry,
  restoreInstalledPacks,
  uninstallPack,
  writePacksState,
} from '../src/packs';
import type { StorageLike } from '../src/packs';
import { BASE_FILES } from '../src/content';

const yaml = (doc: unknown): string => JSON.stringify(doc, null, 2);

const manifestDoc = (id: string): string =>
  yaml({
    apiVersion: 'praxis/v1',
    kind: 'ExtensionPack',
    metadata: { id, title: `Pack ${id}`, version: 1, requiresEngine: '>=1', requiresPack: [] },
    provides: { palettes: ['palettes/palette.yaml'], tracks: ['tracks/track.yaml'], levels: ['levels/level.yaml'] },
  });

const paletteDoc = (id = 'palette', blocks: string[] = ['source', 'sink']): string =>
  yaml({
    apiVersion: 'praxis/v1',
    kind: 'Palette',
    metadata: { id, title: 'Palette', version: 1, requiresEngine: '>=1' },
    blocks,
  });

const trackDoc = (packId: string): string =>
  yaml({
    apiVersion: 'praxis/v1',
    kind: 'Track',
    metadata: { id: `${packId}/track`, title: 'Unit track', version: 1, requiresEngine: '>=1' },
    palettes: [`${packId}/palette`],
    modes: ['concurrency'],
    levels: [`${packId}/level`],
    metrics: [],
    terms: [],
    visualizers: [],
  });

const levelDoc = (packId: string, blockType = 'source'): string =>
  yaml({
    apiVersion: 'praxis/v1',
    kind: 'Level',
    metadata: { id: 'level', track: `${packId}/track`, title: 'Unit level', mode: 'concurrency', difficulty: 1, version: 1 },
    blocks: [
      { id: 'src', type: blockType, x: 0, y: 0 },
      { id: 'out', type: 'sink', x: 1, y: 0 },
    ],
    edges: [{ id: 'e1', from: { block: 'src', port: 'out' }, to: { block: 'out', port: 'in' } }],
    objective: [{ kind: 'metric', metric: { metric: 'completed_tasks', comparator: '>=', threshold: 1 } }],
    until: 1000000,
  });

/** A pack as uploaded documents — the Library file picker / drag-and-drop input. */
function packDocs(packId: string, overrides: Partial<Record<'manifest' | 'palette' | 'track' | 'level', string>> = {}): PackDocument[] {
  return [
    { name: 'pack.yaml', text: overrides.manifest ?? manifestDoc(packId) },
    { name: 'palette.yaml', text: overrides.palette ?? paletteDoc() },
    { name: 'track.yaml', text: overrides.track ?? trackDoc(packId) },
    { name: 'level.yaml', text: overrides.level ?? levelDoc(packId) },
  ];
}

/** The same pack as bundled `content/packs/<packId>/…` files. */
function packAsBase(packId: string): ContentFile[] {
  return packDocs(packId).map((d) => ({ path: `packs/${packId}/${d.name}`, text: d.text }));
}

function memoryStorage(initial?: Record<string, string>): StorageLike {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

describe('pack persistence (localStorage, praxis.sandbox.v1 precedent)', () => {
  it('round-trips installed packs and tombstones through write → read', () => {
    const storage = memoryStorage();
    const state = {
      installed: [{ packId: 'unit-pack', files: [{ path: 'packs/unit-pack/pack.yaml', text: 'x' }] }],
      removed: ['agent-lab'],
    };
    writePacksState(storage, state);
    expect(readPacksState(storage)).toEqual(state);
  });

  it('degrades a corrupted payload to an empty state', () => {
    expect(readPacksState(memoryStorage({ [PACKS_KEY]: '{not json' }))).toEqual(emptyPacksState());
    expect(readPacksState(memoryStorage({ [PACKS_KEY]: '{"installed": 7}' }))).toEqual(emptyPacksState());
    expect(readPacksState(null)).toEqual(emptyPacksState());
  });
});

describe('importPack (§ 8 atomic refusal)', () => {
  it('registers a valid pack and keeps state + content in sync', () => {
    const res = importPack(packDocs('unit-pack'), [], emptyPacksState(), new Set());
    expect(res.ok).toBe(true);
    expect(res.state.installed.map((p) => p.packId)).toEqual(['unit-pack']);
    expect(res.content?.packs.has('unit-pack')).toBe(true);
    expect(res.content?.tracks.has('unit-pack/track')).toBe(true);
    expect(res.content?.levels.has('unit-pack/level')).toBe(true);
  });

  it('rejects broken YAML — readable finding, nothing registered', () => {
    const res = importPack(
      [...packDocs('unit-pack'), { name: 'broken.yaml', text: 'kind: [Level' }],
      [],
      emptyPacksState(),
      new Set(),
    );
    expect(res.ok).toBe(false);
    expect(res.findings.some((f) => f.rule === 'yaml' && f.path === 'broken.yaml')).toBe(true);
    expect(res.state).toEqual(emptyPacksState());
    expect(res.content).toBeUndefined();
  });

  it('rejects a palette block type that does not resolve (§ 12)', () => {
    const res = importPack(
      packDocs('unit-pack', { palette: paletteDoc('palette', ['no-such-type']) }),
      [],
      emptyPacksState(),
      new Set(),
    );
    expect(res.ok).toBe(false);
    expect(res.findings.some((f) => f.rule === 'block-type-allowed')).toBe(true);
    expect(res.state).toEqual(emptyPacksState());
    expect(res.content).toBeUndefined();
  });

  it('rejects a level with an unknown block type (§ 6 over pack files)', () => {
    const res = importPack(
      packDocs('unit-pack', { level: levelDoc('unit-pack', 'no-such-type') }),
      [],
      emptyPacksState(),
      new Set(),
    );
    expect(res.ok).toBe(false);
    expect(res.findings.some((f) => f.rule === 'block-type-allowed')).toBe(true);
    expect(res.state).toEqual(emptyPacksState());
    expect(res.content).toBeUndefined();
  });

  it('rejects an id conflict — a loaded pack cannot be displaced (§ 8)', () => {
    const res = importPack(packDocs('unit-pack'), [], emptyPacksState(), new Set(['unit-pack']));
    expect(res.ok).toBe(false);
    expect(res.findings.some((f) => f.rule === 'id-uniqueness' && f.message.includes('unit-pack'))).toBe(true);
    expect(res.state).toEqual(emptyPacksState());
    expect(res.content).toBeUndefined();
  });

  it('imports a pack whose bundled copy was removed (tombstone in state)', () => {
    const state = { installed: [], removed: ['unit-pack'] };
    const res = importPack(packDocs('unit-pack'), packAsBase('unit-pack'), state, new Set());
    expect(res.ok).toBe(true);
    // the tombstone stays: it keeps the BUNDLED files out, the install wins
    expect(res.state.removed).toEqual(['unit-pack']);
    expect(res.state.installed.map((p) => p.packId)).toEqual(['unit-pack']);
    expect(res.content?.packs.size).toBe(1);
  });
});

describe('persistence → re-registration (повторная регистрация)', () => {
  it('re-registers an installed pack from persisted state on the next load', () => {
    const storage = memoryStorage();
    const imported = importPack(packDocs('unit-pack'), [], emptyPacksState(), new Set());
    writePacksState(storage, imported.state);

    // next page load: state is read back and the registry rebuilt from it
    const restored = readPacksState(storage);
    const res = rebuildRegistry([], restored);
    expect(res.content?.packs.has('unit-pack')).toBe(true);
    expect(res.content?.levels.has('unit-pack/level')).toBe(true);

    // …and the composition the rebuild uses keeps both sides in sync
    expect(effectiveFiles([], restored).map((f) => f.path)).toContain('packs/unit-pack/pack.yaml');
  });

  it('re-registers against the real bundled content/ tree on the next load', () => {
    const storage = memoryStorage();
    const imported = importPack(packDocs('unit-pack'), BASE_FILES, emptyPacksState(), new Set());
    expect(imported.ok).toBe(true);
    writePacksState(storage, imported.state);

    const findings = restoreInstalledPacks(storage);
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('drops a persisted pack that no longer loads (self-healing, § 8 per-pack rejection)', () => {
    const storage = memoryStorage({
      [PACKS_KEY]: JSON.stringify({
        installed: [{ packId: 'broken-pack', files: [{ path: 'packs/broken-pack/pack.yaml', text: 'kind: [ExtensionPack' }] }],
        removed: [],
      }),
    });
    const findings = restoreInstalledPacks(storage);
    expect(findings.some((f) => f.rule === 'yaml')).toBe(true);
    expect(readPacksState(storage).installed).toEqual([]);
  });
});

describe('uninstallPack (§ 8 removal persists)', () => {
  it('removes an installed pack and the registry with it', () => {
    const imported = importPack(packDocs('unit-pack'), [], emptyPacksState(), new Set());
    const res = uninstallPack('unit-pack', [], imported.state);
    expect(res.ok).toBe(true);
    expect(res.state.installed).toEqual([]);
    expect(res.content?.packs.has('unit-pack')).toBe(false);
    expect(res.content?.levels.size).toBe(0);
  });

  it('tombstones a bundled pack so it stays out after reload', () => {
    const res = uninstallPack('unit-pack', packAsBase('unit-pack'), emptyPacksState());
    expect(res.ok).toBe(true);
    expect(res.state.removed).toEqual(['unit-pack']);
    expect(res.content?.packs.has('unit-pack')).toBe(false);

    // next load: the tombstone keeps the bundled copy out
    const restored = rebuildRegistry(packAsBase('unit-pack'), res.state);
    expect(restored.content?.packs.has('unit-pack')).toBe(false);
    expect(effectiveFiles(packAsBase('unit-pack'), res.state)).toEqual([]);
  });
});

describe('documentsOf (uploads → pack documents, npm tarball seam)', () => {
  const file = (name: string, text: string) => ({
    name,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  });

  it('passes loose files through unchanged', async () => {
    const docs = await documentsOf([file('pack.yaml', 'apiVersion: praxis/v1')]);
    expect(docs).toEqual([{ name: 'pack.yaml', text: 'apiVersion: praxis/v1' }]);
  });

  it('unpacks an .tgz npm pack tarball into the same document list', async () => {
    // minimal ustar + gzip: one YAML document inside the npm `package/` root
    const enc = new TextEncoder();
    const text = 'apiVersion: praxis/v1';
    const data = enc.encode(text);
    const header = new Uint8Array(512);
    header.set(enc.encode('package/pack.yaml'));
    header.set(enc.encode(data.length.toString(8).padStart(11, '0') + '\0'), 124);
    header[156] = '0'.charCodeAt(0);
    header.set(enc.encode('ustar\0'), 257);
    const pad = new Uint8Array((512 - (data.length % 512)) % 512);
    const tar = new Uint8Array(512 + data.length + pad.length + 1024);
    tar.set(header, 0);
    tar.set(data, 512);
    tar.set(pad, 512 + data.length);
    const docs = await documentsOf([
      {
        name: 'praxis-pack-acme-lab-1.0.0.tgz',
        text: async () => '',
        arrayBuffer: async () => new Blob([gzipSync(tar)]).arrayBuffer(),
      },
    ]);
    expect(docs).toEqual([{ name: 'pack.yaml', text }]);
  });
});
