// A-track content contract (Task 27 DoD) — the machine-checkable set-compares
// that pin content/ to the normative docs (AGENTS.md rule 4 chain for the
// architecture track). All of this runs in CI via `pnpm -r run test`:
//   - every yaml file under content/ passes the zod validator (loadContent) and
//     the A1–A5 scenarios pass the § 6 scenario validator with zero findings;
//   - `levels:` of the architecture Track manifest == the A1–A5 table of levels.md;
//   - `terms:` of the manifest == the architecture rows of the glossary matrix;
//   - every A1–A5 win criterion is expressed through engine § 5.2 metric names
//     (or the data-model § 7 check rules) and the named ones appear in the level
//     objective;
//   - every block type of the A1–A5 levels is one of the core 20 (§ 3) and the
//     levels stay inside the mode palette (data-model § 6);
//   - the track → allowed `mode` values table is byte-identical in data-model § 6
//     and architecture.md § 3.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CORE_BLOCK_IDS, CORE_CHECK_RULE_IDS, CORE_METRICS, MODE_CATEGORIES, blockDecl } from '../src/catalog.js';
import { ContentFile, loadContent } from '../src/content.js';
import { Scenario } from '../src/scenario.js';
import { coreContext, validateScenario } from '../src/validate.js';

const REPO = join(import.meta.dirname, '../../..');
const CONTENT = join(REPO, 'content');

// ---- content/ tree ---------------------------------------------------------

function contentFiles(): ContentFile[] {
  const files: ContentFile[] = [];
  for (const entry of readdirSync(CONTENT, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.(?:ya?ml|m?js)$/.test(entry.name)) continue;
    const full = join(entry.parentPath, entry.name);
    files.push({ path: full.slice(CONTENT.length + 1).replaceAll('\\', '/'), text: readFileSync(full, 'utf8') });
  }
  return files;
}

const files = contentFiles();
const loaded = loadContent(files);
const levels = loaded.content?.levels ?? new Map<string, Scenario>();
const manifest = parse(readFileSync(join(CONTENT, 'tracks', 'architecture.yaml'), 'utf8')) as {
  metadata: { id: string };
  modes: string[];
  levels: string[];
  terms: string[];
};

// ---- normative docs --------------------------------------------------------

const levelsMd = readFileSync(join(REPO, 'docs', 'levels.md'), 'utf8');
const glossaryMd = readFileSync(join(REPO, 'docs', 'glossary.md'), 'utf8');
const dataModel = readFileSync(join(REPO, 'docs', 'data-model.md'), 'utf8');
const architectureMd = readFileSync(join(REPO, 'docs', 'architecture.md'), 'utf8');
const engineMd = readFileSync(join(REPO, 'docs', 'simulation-engine.md'), 'utf8');

/** A1–A5 rows of the levels.md progression table: `| A1 | `id` | mode | objective | concept | trap |`. */
function aTableRows(): { n: number; id: string; mode: string; objective: string }[] {
  const start = levelsMd.indexOf('### Track 3');
  const section = levelsMd.slice(start, levelsMd.indexOf('### Shared: Sandbox', start));
  return [...section.matchAll(/^\| A(\d+) \| (.*) \|$/gm)].map((m) => {
    const cells = m[2]!.split(' | ').map((c) => c.trim());
    return { n: Number(m[1]), id: cells[0]!.replace(/`/g, ''), mode: cells[1]!, objective: cells[2]! };
  });
}

/** Term ids of the glossary Concept matrix "### Architecture track" section. */
function glossaryArchitectureTerms(): string[] {
  const start = glossaryMd.indexOf('### Architecture track');
  const section = glossaryMd.slice(start, glossaryMd.indexOf('###', start + 10));
  return [...section.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]!);
}

/** Metric ids of the engine § 5.2 core metric table. */
function engineMetricIds(): string[] {
  const start = engineMd.indexOf('### 5.2 Core metric list');
  const section = engineMd.slice(start, engineMd.indexOf('### 5.3', start));
  return [...section.matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((m) => m[1]!);
}

/** The `architecture` core Track manifest of data-model § 12. */
function specArchitectureManifest(): { metadata: { id: string }; modes: string[]; levels: string[]; terms: string[] } {
  const tracks = [...dataModel.matchAll(/```yaml\n([\s\S]*?)```/g)]
    .map((m) => m[1]!)
    .filter((t) => /^kind: Track/m.test(t))
    .map((t) => parse(t) as { metadata: { id: string }; modes: string[]; levels: string[]; terms: string[] });
  return tracks.find((t) => t.metadata.id === 'architecture')!;
}

/** The track → allowed `mode` values table (data-model § 6 rule 5). */
function trackModeTable(text: string): string {
  const header = '| track | allowed `mode` values | block types |';
  const start = text.indexOf(header);
  return start < 0 ? '' : text.slice(start, text.indexOf('\n\n', start)).trim();
}

/** The mode → allowed block categories table of data-model § 6 rule 6. */
function specModeCategories(): Map<string, string[]> {
  const start = dataModel.indexOf('| mode | allowed categories |');
  const table = dataModel.slice(start, dataModel.indexOf('\n\n', start));
  const rows = new Map<string, string[]>();
  for (const line of table.split('\n').slice(2)) {
    const [mode, cats] = line.split('|').slice(1, 3);
    if (!mode || !cats) continue;
    // the § 6 table spells the ddd/clean rows as "all six" (= all six categories)
    const list = cats.trim() === 'all six'
      ? ['concurrency', 'queues', 'system', 'async', 'ddd', 'clean']
      : cats.split(',').map((c) => c.trim());
    rows.set(mode.trim().replace(/`/g, ''), list);
  }
  return rows;
}

function sameSet(actual: readonly string[], expected: readonly string[]): void {
  expect(actual.filter((x) => !expected.includes(x))).toEqual([]);
  expect(expected.filter((x) => !actual.includes(x))).toEqual([]);
}

const aRows = aTableRows();

// ---- DoD: parse + validate content/ ---------------------------------------

describe('content/ zod + scenario validation (DoD)', () => {
  it('every yaml file in content/ loads through the zod validator with zero findings', () => {
    expect(loaded.findings).toEqual([]);
    expect(loaded.content).toBeDefined();
  });

  it('the whole A-track is present: 5 levels and the architecture manifest', () => {
    expect(manifest.metadata.id).toBe('architecture');
    expect(manifest.modes).toEqual(['ddd', 'clean']);
    expect(manifest.levels).toHaveLength(5);
    for (const id of manifest.levels) expect(levels.has(id), `level ${id}`).toBe(true);
    expect(loaded.content?.tracks.get('architecture')).toBeDefined();
  });

  it('all five A1–A5 scenarios pass the § 6 validator with zero findings', () => {
    const ctx = coreContext();
    for (const row of aRows) {
      const scenario = levels.get(row.id);
      expect(scenario, `level ${row.id} in content/`).toBeDefined();
      expect(validateScenario(scenario!, ctx), `validity of ${row.id}`).toEqual([]);
    }
  });
});

// ---- DoD: manifest ↔ docs set-compare (AGENTS.md rule 4) --------------------

describe('architecture Track manifest ↔ docs set-compare (DoD, AGENTS rule 4)', () => {
  it('`levels:` == the A1–A5 level ids of the levels.md table (same set, same order)', () => {
    expect(aRows.map((r) => r.n)).toEqual([1, 2, 3, 4, 5]);
    sameSet(manifest.levels, aRows.map((r) => r.id));
    expect(manifest.levels).toEqual(aRows.map((r) => r.id));
  });

  it('`terms:` == the architecture rows of the glossary Concept matrix', () => {
    const terms = glossaryArchitectureTerms();
    expect(terms.length).toBe(6);
    sameSet(manifest.terms, terms);
  });

  it('the content manifest matches the data-model § 12 core Track manifest', () => {
    const spec = specArchitectureManifest();
    expect(manifest.levels).toEqual(spec.levels);
    expect(manifest.terms).toEqual(spec.terms);
    expect(manifest.modes).toEqual(spec.modes);
  });

  it('every manifest level resolves to a scenario in content/levels/', () => {
    for (const id of manifest.levels) expect(levels.has(id), `level ${id}`).toBe(true);
  });
});

// ---- DoD: win criteria use engine § 5.2 metric names / § 7 rules -----------

describe('A1–A5 win criteria vs engine § 5.2 and data-model § 7 (DoD, set-compare)', () => {
  const engineMetrics = engineMetricIds();

  it('the § 5.2 table parses to the 17 core metric ids', () => {
    sameSet(engineMetrics, CORE_METRICS);
  });

  it('all objective metric names are engine § 5.2 names; check rules are § 7 core rules', () => {
    const usedMetrics: string[] = [];
    const usedRules: string[] = [];
    for (const row of aRows) {
      const scenario = levels.get(row.id)!;
      for (const item of scenario.objective) {
        if (item.kind === 'metric') usedMetrics.push(item.metric.metric);
        else usedRules.push(item.rule);
      }
    }
    expect(usedMetrics.length + usedRules.length).toBeGreaterThan(0);
    sameSet(usedMetrics.filter((m) => !engineMetrics.includes(m)), []);
    sameSet(usedRules.filter((r) => !Object.keys(CORE_CHECK_RULE_IDS).includes(r)), []);
  });

  it('the metrics and check rules named in each levels.md win criterion appear in the level objective', () => {
    for (const row of aRows) {
      const scenario = levels.get(row.id)!;
      const usedMetrics = scenario.objective.flatMap((i) => (i.kind === 'metric' ? [i.metric.metric] : []));
      const usedRules = scenario.objective.flatMap((i) => (i.kind === 'check' ? [i.rule] : []));
      const named = [...row.objective.matchAll(/`([a-z0-9_-]+)`/g)].map((m) => m[1]!);
      const namedMetrics = named.filter((token) => engineMetrics.includes(token));
      const namedRules = named.filter((token) => Object.keys(CORE_CHECK_RULE_IDS).includes(token));
      expect(namedMetrics.length + namedRules.length, `win vocabulary named for ${row.id}`).toBeGreaterThan(0);
      for (const metric of namedMetrics) expect(usedMetrics, `objective of ${row.id}`).toContain(metric);
      for (const rule of namedRules) expect(usedRules, `objective of ${row.id}`).toContain(rule);
    }
  });

  it('every level objective is non-empty and its mode matches the progression table', () => {
    for (const row of aRows) {
      const scenario = levels.get(row.id)!;
      expect(scenario.objective.length, `objective of ${row.id}`).toBeGreaterThan(0);
      expect(scenario.metadata.mode).toBe(row.mode);
      expect('track' in scenario.metadata && scenario.metadata.track).toBe('architecture');
    }
  });
});

// ---- DoD: blocks ⊆ core 20 + mode palette (data-model § 6) -----------------

describe('A-track blocks ⊆ core 20 and inside the mode palette (data-model § 6)', () => {
  it('every block type of the A1–A5 levels is one of the core 20 catalog types', () => {
    for (const row of aRows) {
      for (const block of levels.get(row.id)!.blocks) {
        expect(CORE_BLOCK_IDS[block.type], `block ${block.id} (${block.type}) of ${row.id}`).toBe(true);
      }
    }
  });

  it('MODE_CATEGORIES for the A-track modes matches the § 6 table', () => {
    const spec = specModeCategories();
    for (const mode of manifest.modes) {
      sameSet([...(MODE_CATEGORIES[mode] ?? [])], spec.get(mode) ?? []);
    }
  });

  it('every A1–A5 block type sits inside its mode palette', () => {
    for (const row of aRows) {
      const scenario = levels.get(row.id)!;
      const allowed = new Set(MODE_CATEGORIES[scenario.metadata.mode] ?? []);
      for (const block of scenario.blocks) {
        const decl = blockDecl(block.type);
        expect(decl, `type ${block.type} of ${row.id}`).toBeDefined();
        expect(allowed.has(decl!.category), `block ${block.id} (${block.type}) of ${row.id}`).toBe(true);
      }
    }
  });
});

// ---- DoD: track → mode tables byte-identical (data-model § 6 ↔ § 3) --------

describe('track → allowed `mode` values table byte-identical (DoD)', () => {
  it('the table reads the same in data-model § 6 and architecture.md § 3', () => {
    const dm = trackModeTable(dataModel);
    const arch = trackModeTable(architectureMd);
    expect(dm.length, 'track → mode table present in data-model').toBeGreaterThan(0);
    expect(arch.length, 'track → mode table present in architecture.md').toBeGreaterThan(0);
    expect(arch).toBe(dm);
  });
});
