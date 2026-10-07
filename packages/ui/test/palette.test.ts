// Track-aware palette (data-model § 6 rule 5, § 12): the palette of a level is
// the union of its track's palettes from the loaded CONTENT — core palettes
// plus the palettes of any loaded packs the track references, pack tracks use
// their own manifests through the same mechanism. The sandbox is unchanged:
// mode → categories (§ 2/§ 6) plus the union of the loaded packs' palettes.
import { describe, expect, it } from 'vitest';
import { CORE_BLOCKS, CORE_BLOCK_IDS, CORE_MODES, MODE_CATEGORIES } from '@praxis/schema';
import type { LoadedContent, SandboxScenario } from '@praxis/schema';
import { CONTENT } from '../src/content';
import { sandboxPaletteTypes, trackPaletteTypes, workspacePaletteTypes } from '../src/palette';
import { emptySandbox } from '../src/sandbox';

/** Expected union computed straight from the loaded manifests — independent of src/palette. */
function manifestUnion(content: LoadedContent, trackId: string): string[] {
  const ids = content.tracks.get(trackId)?.palettes ?? [];
  return [...new Set(ids.flatMap((id) => content.palettes.get(id)?.blocks ?? []))];
}

describe('track-aware palette', () => {
  it('the system-design level palette equals its track union — nothing outside it', () => {
    const union = manifestUnion(CONTENT, 'system-design');
    expect(union).toContain('circuit-breaker');
    for (const levelId of CONTENT.tracks.get('system-design')!.levels) {
      const level = CONTENT.levels.get(levelId)!;
      const palette = workspacePaletteTypes(level);
      // DoD: the composition EQUALS the union, so it contains nothing outside it
      expect(palette).toEqual(union);
      expect(palette.every((type) => union.includes(type))).toBe(true);
      expect(palette).not.toContain('mutex'); // runtime-only type
      expect(palette).not.toContain('domain-event'); // architecture-only type
    }
  });

  it('every loaded level palette equals its track union (core and pack tracks alike)', () => {
    for (const [id, level] of CONTENT.levels) {
      if (level.kind !== 'Level') continue;
      expect(workspacePaletteTypes(level), id).toEqual(manifestUnion(CONTENT, level.metadata.track));
    }
  });

  it('pack tracks resolve through their own manifests (agent-lab)', () => {
    const union = manifestUnion(CONTENT, 'agent-lab/agents-track');
    expect(union).toContain('agent-lab/langchain-agent');
    expect(trackPaletteTypes('agent-lab/agents-track')).toEqual(union);
    expect(workspacePaletteTypes(CONTENT.levels.get('agent-lab/agent-basics')!)).toEqual(union);
  });

  it('a track pulling core + pack palettes gets their union in palette order', () => {
    const content = {
      tracks: new Map([
        ['demo/demo-track', {
          id: 'demo/demo-track', modes: ['concurrency'], palettes: ['runtime', 'demo/p'],
          levels: [], metrics: [], terms: [], visualizers: [],
        }],
      ]),
      palettes: new Map([
        ['runtime', { metadata: { id: 'runtime', title: 'runtime', version: 1, requiresEngine: '>=1' }, blocks: ['mutex', 'queue'] }],
        ['demo/p', { metadata: { id: 'demo/p', title: 'demo', version: 1, requiresEngine: '>=1' }, blocks: ['queue', 'demo/agent'] }],
      ]),
      ctx: { tracks: new Map(), blockTypes: new Map() },
    } as unknown as LoadedContent;
    expect(trackPaletteTypes('demo/demo-track', content)).toEqual(['mutex', 'queue', 'demo/agent']);
  });

  it('sandbox palette is unchanged: mode → categories core blocks + loaded pack palettes', () => {
    // the loaded packs' palettes (§ 8 namespaced ids), straight from the registry
    const packUnion = [...CONTENT.palettes.entries()]
      .filter(([id]) => id.includes('/'))
      .flatMap(([, p]) => p.blocks);
    expect(packUnion.length).toBeGreaterThan(0); // the bundled packs ship palettes
    for (const mode of CORE_MODES) {
      const palette = sandboxPaletteTypes(mode);
      // the core part is exactly the pre-track-aware mode → categories filter
      const core = CORE_BLOCKS.filter((b) => MODE_CATEGORIES[mode]!.includes(b.category)).map((b) => b.id);
      expect(palette.filter((type) => CORE_BLOCK_IDS[type]), mode).toEqual(core);
      // everything else is the union of the loaded packs' palettes
      const extra = palette.filter((type) => !CORE_BLOCK_IDS[type]);
      expect(extra, mode).toEqual([...new Set(packUnion.filter((type) => !CORE_BLOCK_IDS[type]))]);
    }
  });

  it('shared snapshots: a Level follows its track, a sandbox snapshot keeps the sandbox palette', () => {
    const level = CONTENT.levels.get('load-balancing')!;
    expect(workspacePaletteTypes(level)).toEqual(manifestUnion(CONTENT, 'system-design'));
    const sandbox: SandboxScenario = emptySandbox();
    sandbox.metadata.mode = 'system';
    expect(workspacePaletteTypes(sandbox)).toEqual(sandboxPaletteTypes('system'));
  });

  it('a level whose track is gone falls back to the sandbox rule', () => {
    const level = structuredClone(CONTENT.levels.get('load-balancing')!);
    level.metadata.track = 'gone/pack-track';
    expect(workspacePaletteTypes(level)).toEqual(sandboxPaletteTypes(level.metadata.mode));
  });
});
