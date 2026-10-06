// agent-lab extension-pack contract (P4 DoD) — the machine-checkable pins of
// the first real ExtensionPack over the § 8 load pipeline, all against the
// REAL content/ tree:
//   - the pack loads end-to-end with zero findings (topo, atomic, namespaced);
//   - contract rule 4: palette `agent-lab/ai-agents` ⊆ core 20 ∪ agent-lab/*;
//   - § 8 presets (langchain-agent / langgraph-flow / crewai-crew) build on
//     EXISTING catalog types — no new primitives in a declarative pack;
//   - § 12 Track `agent-lab/agents-track`: palettes/modes/levels/terms resolve,
//     modes come from the § 6 allowed-mode table;
//   - § 8 `provides.visualizers` ships one UI ESM chunk (engine § 9): the
//     `agent-lab/graph-view` view loads from the pack files;
//   - every pack level is kind: Level with metadata.track = agent-lab/agents-track
//     and passes the § 6 validator against the loaded context;
//   - § 9 profile covers the track terms and speaks the LangChain / LangGraph /
//     CrewAI vocabulary (architecture.md § 5, AGENTS.md).

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORE_BLOCK_IDS, CORE_MODES } from '../src/catalog.js';
import { ContentFile, loadContent } from '../src/content.js';
import { validateScenario } from '../src/validate.js';

const REPO = join(import.meta.dirname, '../../..');
const CONTENT = join(REPO, 'content');
const PACK = 'agent-lab';
const PALETTE = 'agent-lab/ai-agents';
const TRACK = 'agent-lab/agents-track';

function contentFiles(): ContentFile[] {
  const files: ContentFile[] = [];
  for (const entry of readdirSync(CONTENT, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.(?:ya?ml|m?js)$/.test(entry.name)) continue;
    const full = join(entry.parentPath, entry.name);
    files.push({ path: full.slice(CONTENT.length + 1).replaceAll('\\', '/'), text: readFileSync(full, 'utf8') });
  }
  return files;
}

const { findings, content } = loadContent(contentFiles());
const pack = content?.packs.get(PACK);
const palette = content?.palettes.get(PALETTE);
const track = content?.tracks.get(TRACK);

describe(`extension pack ${PACK} (§ 8 load pipeline, real content/)`, () => {
  it('loads the whole content/ tree — core plus pack — with zero findings', () => {
    expect(findings).toEqual([]);
    expect(content).toBeDefined();
    expect(pack).toBeDefined();
  });

  it('declares requiresEngine ">=1" and no pack dependencies', () => {
    expect(pack!.metadata.requiresEngine).toBe('>=1');
    expect(pack!.metadata.requiresPack).toEqual([]);
  });

  it('palette blocks ⊆ core 20 ∪ agent-lab/* (AGENTS.md contract rule 4)', () => {
    expect(palette, `palette ${PALETTE} loaded`).toBeDefined();
    for (const id of palette!.blocks) {
      expect(
        Boolean(CORE_BLOCK_IDS[id]) || id.startsWith(`${PACK}/`),
        `palette block "${id}" is neither a core § 3 type nor ${PACK}/*`,
      ).toBe(true);
    }
  });

  it('§ 8 presets build on existing catalog types — no new primitives', () => {
    expect(pack!.provides.primitives ?? []).toEqual([]);
    // the global invariant is enforced at load (block-type-allowed: every
    // preset base must resolve in the § 3 catalog — see the zero-findings
    // test above); the exact inventory stays pinned per pack — agent-lab
    // ships the three
    const presets = [...(content?.ctx.blockTypes ?? new Map())]
      .filter(([id, d]) => d.extendsType !== undefined && id.startsWith(`${PACK}/`))
      .map(([id, d]) => ({ id, base: d.extendsType! }))
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(presets).toEqual([
      { id: `${PACK}/crewai-crew`, base: 'worker-pool' },
      { id: `${PACK}/langchain-agent`, base: 'worker-pool' },
      { id: `${PACK}/langgraph-flow`, base: 'event-loop' },
    ]);
  });

  it(`Track ${TRACK} (§ 12): palettes, § 6 modes, levels, terms`, () => {
    expect(track).toBeDefined();
    expect(track!.palettes).toEqual([PALETTE]);
    for (const mode of track!.modes) expect(CORE_MODES, `mode "${mode}" from the § 6 table`).toContain(mode);
    expect(track!.metrics).toEqual([]);
    expect(track!.visualizers).toEqual(['agent-lab/graph-view']);
    expect(track!.levels.length).toBeGreaterThanOrEqual(3);
    expect(track!.levels.length).toBeLessThanOrEqual(5);
  });

  it('provides.visualizers ships one UI ESM chunk registered as agent-lab/graph-view (engine § 9)', () => {
    expect(pack!.provides.visualizers).toEqual(['ui/graph-view.js']);
    const chunk = content!.visualizers.get(`${PACK}/graph-view`);
    expect(chunk, `visualizer ${PACK}/graph-view loaded from the pack files`).toBeDefined();
    expect(chunk!.text).toContain('export default');
  });

  it('every track level is kind: Level on agent-lab/agents-track and validates clean (§ 6)', () => {
    for (const id of track!.levels) {
      const level = content!.levels.get(id);
      expect(level, `level ${id} loaded under its global id`).toBeDefined();
      if (!level || level.kind !== 'Level') continue;
      expect(level.metadata.track).toBe(TRACK);
      expect(track!.modes).toContain(level.metadata.mode);
      const errors = validateScenario(level, content!.ctx).filter((f) => f.severity === 'error');
      expect(errors, `level ${id}`).toEqual([]);
    }
  });

  it('level block types stay inside the palette union (§ 6 rule 5)', () => {
    const allowed = content!.ctx.tracks.get(TRACK)!.allowedTypes!;
    for (const id of track!.levels) {
      for (const b of content!.levels.get(id)!.blocks) {
        expect(allowed.has(b.type), `block "${b.id}" type "${b.type}" outside the ${PALETTE} union`).toBe(true);
      }
    }
  });

  it('§ 9 profile covers the track terms in the LangChain / LangGraph / CrewAI vocabulary', () => {
    const profile = content!.profiles.get(`packs/${PACK}/profiles/python-ai.yaml`);
    expect(profile).toBeDefined();
    for (const term of track!.terms) {
      expect(profile!.terms[term], `profile term "${term}"`).toBeDefined();
    }
    const allTerms = Object.values(profile!.terms).map((t) => t.term).join(' ');
    for (const name of ['LangChain', 'LangGraph', 'CrewAI']) {
      expect(allTerms, `vocabulary ${name}`).toContain(name);
    }
  });
});
