// S-track content contract (Task 19 DoD) — the machine-checkable set-compares
// that pin content/ to the normative docs (AGENTS.md rule 4 chain for the
// system-design track). All of this runs in CI via `pnpm -r run test`:
//   - every yaml file under content/ passes the zod validator (loadContent);
//   - `levels:` of the system-design Track manifest == the S1–S5 table of levels.md;
//   - `terms:` of the manifest == the system-design rows of the glossary matrix;
//   - every S1–S5 win criterion is expressed through engine § 5.2 metric names
//     (or the data-model § 7 check rules);
//   - S-track levels stay inside the mode palette (data-model § 6).

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CORE_CHECK_RULE_IDS, MODE_CATEGORIES, blockDecl } from '../src/catalog.js';
import { ContentFile, loadContent } from '../src/content.js';
import { Scenario } from '../src/scenario.js';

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
const manifest = parse(readFileSync(join(CONTENT, 'tracks', 'system-design.yaml'), 'utf8')) as {
  metadata: { id: string };
  modes: string[];
  levels: string[];
  terms: string[];
};

// ---- normative docs --------------------------------------------------------

const levelsMd = readFileSync(join(REPO, 'docs', 'levels.md'), 'utf8');
const glossaryMd = readFileSync(join(REPO, 'docs', 'glossary.md'), 'utf8');
const dataModel = readFileSync(join(REPO, 'docs', 'data-model.md'), 'utf8');
const engineMd = readFileSync(join(REPO, 'docs', 'simulation-engine.md'), 'utf8');

/** S1–S5 rows of the levels.md progression table: `| S1 | `id` | mode | objective | concept | trap |`. */
function sTableRows(): { n: number; id: string; mode: string; objective: string }[] {
  const start = levelsMd.indexOf('### Track 2');
  const section = levelsMd.slice(start, levelsMd.indexOf('### Track 3', start));
  return [...section.matchAll(/^\| S(\d+) \| (.*) \|$/gm)].map((m) => {
    const cells = m[2]!.split(' | ').map((c) => c.trim());
    return { n: Number(m[1]), id: cells[0]!.replace(/`/g, ''), mode: cells[1]!, objective: cells[2]! };
  });
}

/** Term ids of the glossary Concept matrix "### System design track" section. */
function glossarySystemTerms(): string[] {
  const start = glossaryMd.indexOf('### System design track');
  const section = glossaryMd.slice(start, glossaryMd.indexOf('###', start + 10));
  return [...section.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]!);
}

/** Metric ids of the engine § 5.2 core metric table. */
function engineMetricIds(): string[] {
  const start = engineMd.indexOf('### 5.2 Core metric list');
  const section = engineMd.slice(start, engineMd.indexOf('### 5.3', start));
  return [...section.matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((m) => m[1]!);
}

/** The `system-design` core Track manifest of data-model § 12. */
function specSystemDesignManifest(): { metadata: { id: string }; modes: string[]; levels: string[]; terms: string[] } {
  const tracks = [...dataModel.matchAll(/```yaml\n([\s\S]*?)```/g)]
    .map((m) => m[1]!)
    .filter((t) => /^kind: Track/m.test(t))
    .map((t) => parse(t) as { metadata: { id: string }; modes: string[]; levels: string[]; terms: string[] });
  return tracks.find((t) => t.metadata.id === 'system-design')!;
}

/** The mode → allowed block categories table of data-model § 6 rule 6. */
function specModeCategories(): Map<string, string[]> {
  const start = dataModel.indexOf('| mode | allowed categories |');
  const table = dataModel.slice(start, dataModel.indexOf('\n\n', start));
  const rows = new Map<string, string[]>();
  for (const line of table.split('\n').slice(2)) {
    const [mode, cats] = line.split('|').slice(1, 3);
    if (mode && cats) rows.set(mode.trim().replace(/`/g, ''), cats.split(',').map((c) => c.trim()));
  }
  return rows;
}

function sameSet(actual: readonly string[], expected: readonly string[]): void {
  expect(actual.filter((x) => !expected.includes(x))).toEqual([]);
  expect(expected.filter((x) => !actual.includes(x))).toEqual([]);
}

const sRows = sTableRows();

// ---- DoD: zod validation of content/ ---------------------------------------

describe('content/ zod validation (DoD)', () => {
  it('every yaml file in content/ loads through the zod validator with zero findings', () => {
    expect(loaded.findings).toEqual([]);
    expect(loaded.content).toBeDefined();
  });

  it('the whole S-track is present: 5 levels and the system-design manifest', () => {
    expect(manifest.metadata.id).toBe('system-design');
    expect(manifest.modes).toEqual(['system']);
    expect(manifest.levels).toHaveLength(5);
    for (const id of manifest.levels) expect(levels.has(id), `level ${id}`).toBe(true);
  });
});

// ---- DoD: manifest ↔ docs set-compare (AGENTS.md rule 4) --------------------

describe('system-design Track manifest ↔ docs set-compare (DoD, AGENTS rule 4)', () => {
  it('`levels:` == the S1–S5 level ids of the levels.md table (same set, same order)', () => {
    expect(sRows.map((r) => r.n)).toEqual([1, 2, 3, 4, 5]);
    sameSet(manifest.levels, sRows.map((r) => r.id));
    expect(manifest.levels).toEqual(sRows.map((r) => r.id));
  });

  it('`terms:` == the system-design rows of the glossary Concept matrix', () => {
    const terms = glossarySystemTerms();
    expect(terms.length).toBe(1);
    sameSet(manifest.terms, terms);
  });

  it('the content manifest matches the data-model § 12 core Track manifest', () => {
    const spec = specSystemDesignManifest();
    expect(manifest.levels).toEqual(spec.levels);
    expect(manifest.terms).toEqual(spec.terms);
    expect(manifest.modes).toEqual(spec.modes);
  });

  it('every manifest level resolves to a scenario in content/levels/', () => {
    for (const id of manifest.levels) expect(levels.has(id), `level ${id}`).toBe(true);
  });
});

// ---- DoD: win criteria use engine § 5.2 metric names ------------------------

describe('S1–S5 win criteria vs engine § 5.2 (DoD, set-compare)', () => {
  const engineMetrics = engineMetricIds();

  it('all objective metric names are engine § 5.2 names; check rules are § 7 core rules', () => {
    const used: string[] = [];
    for (const row of sRows) {
      const scenario = levels.get(row.id);
      expect(scenario, `level ${row.id} in content/`).toBeDefined();
      for (const item of scenario!.objective) {
        if (item.kind === 'metric') used.push(item.metric.metric);
        else expect(Object.keys(CORE_CHECK_RULE_IDS), `check rule of ${row.id}`).toContain(item.rule);
      }
    }
    expect(used.length).toBeGreaterThan(0);
    sameSet(used.filter((m) => !engineMetrics.includes(m)), []);
  });

  it('the metrics named in each levels.md win criterion appear in the level objective', () => {
    for (const row of sRows) {
      const scenario = levels.get(row.id)!;
      const used = scenario.objective.flatMap((i) => (i.kind === 'metric' ? [i.metric.metric] : []));
      const named = [...row.objective.matchAll(/`([a-z0-9_]+)`/g)]
        .map((m) => m[1]!)
        .filter((token) => engineMetrics.includes(token));
      expect(named.length, `win metrics named for ${row.id}`).toBeGreaterThan(0);
      for (const metric of named) expect(used, `objective of ${row.id}`).toContain(metric);
    }
  });

  it('every level objective is non-empty and its mode matches the progression table', () => {
    for (const row of sRows) {
      const scenario = levels.get(row.id)!;
      expect(scenario.objective.length, `objective of ${row.id}`).toBeGreaterThan(0);
      expect(scenario.metadata.mode).toBe(row.mode);
      expect('track' in scenario.metadata && scenario.metadata.track).toBe('system-design');
    }
  });

  it('consistency-cap picks the contract via `when`-conditioned objectives (levels.md § S5)', () => {
    const scenario = levels.get('consistency-cap')!;
    const whens = scenario.objective.map((i) => i.when).filter((w) => w !== undefined);
    expect(whens.length).toBe(scenario.objective.length);
    for (const w of whens) expect(w!.param).toBe('strat');
  });
});

// ---- mode palette (data-model § 6) -----------------------------------------

describe('S-track mode palette (data-model § 6 rule 6)', () => {
  it('MODE_CATEGORIES for `system` matches the § 6 table', () => {
    const spec = specModeCategories();
    sameSet([...(MODE_CATEGORIES.system ?? [])], spec.get('system') ?? []);
  });

  it('every S1–S5 block type sits inside its mode palette', () => {
    for (const row of sRows) {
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
