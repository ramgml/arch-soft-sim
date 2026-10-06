// R-track content contract (Task 15 DoD) — the machine-checkable set-compares
// that pin content/ to the normative docs (AGENTS.md rule 4 chain for the
// runtime track). All of this runs in CI via `pnpm -r run test`:
//   - every yaml file under content/ passes the zod validator (loadContent);
//   - `levels:` of the runtime Track manifest == the R1–R7 table of levels.md;
//   - `terms:` of the manifest == the 11 runtime rows of the glossary matrix;
//   - every R1–R7 win criterion is expressed through engine § 5.2 metric names
//     (or the data-model § 7 check rules);
//   - R-track levels stay inside the mode palette (data-model § 6);
//   - no stale numbered level references in content/ or docs/.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CORE_CHECK_RULE_IDS, CORE_METRICS, MODE_CATEGORIES, blockDecl } from '../src/catalog.js';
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
const manifest = parse(readFileSync(join(CONTENT, 'tracks', 'runtime.yaml'), 'utf8')) as {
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

/** R1–R7 rows of the levels.md progression table: `| R1 | `id` | mode | objective | concept | trap |`. */
function rTableRows(): { n: number; id: string; mode: string; objective: string }[] {
  const start = levelsMd.indexOf('### Track 1');
  const section = levelsMd.slice(start, levelsMd.indexOf('### Track 2', start));
  return [...section.matchAll(/^\| R(\d+) \| (.*) \|$/gm)].map((m) => {
    const cells = m[2]!.split(' | ').map((c) => c.trim());
    return { n: Number(m[1]), id: cells[0]!.replace(/`/g, ''), mode: cells[1]!, objective: cells[2]! };
  });
}

/** Term ids of the glossary Concept matrix "### Runtime track" section. */
function glossaryRuntimeTerms(): string[] {
  const start = glossaryMd.indexOf('### Runtime track');
  const section = glossaryMd.slice(start, glossaryMd.indexOf('###', start + 10));
  return [...section.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]!);
}

/** Metric ids of the engine § 5.2 core metric table. */
function engineMetricIds(): string[] {
  const start = engineMd.indexOf('### 5.2 Core metric list');
  const section = engineMd.slice(start, engineMd.indexOf('### 5.3', start));
  return [...section.matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((m) => m[1]!);
}

/** The `runtime` core Track manifest of data-model § 12. */
function specRuntimeManifest(): { metadata: { id: string }; modes: string[]; levels: string[]; terms: string[] } {
  const tracks = [...dataModel.matchAll(/```yaml\n([\s\S]*?)```/g)]
    .map((m) => m[1]!)
    .filter((t) => /^kind: Track/m.test(t))
    .map((t) => parse(t) as { metadata: { id: string }; modes: string[]; levels: string[]; terms: string[] });
  return tracks.find((t) => t.metadata.id === 'runtime')!;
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

const rRows = rTableRows();

// ---- DoD: zod validation of content/ ---------------------------------------

describe('content/ zod validation (DoD)', () => {
  it('every yaml file in content/ loads through the zod validator with zero findings', () => {
    expect(files.some((f) => f.path.startsWith('profiles/'))).toBe(true);
    expect(loaded.findings).toEqual([]);
    expect(loaded.content).toBeDefined();
  });

  it('the whole R-track is present: 7 levels, the runtime manifest, 4 core profiles', () => {
    expect(manifest.levels).toHaveLength(7);
    for (const id of manifest.levels) expect(levels.has(id), `level ${id}`).toBe(true);
    expect(loaded.content?.tracks.get('runtime')).toBeDefined();
    // core profiles are the § 9 set under profiles/; packs may add their own (§ 8)
    const coreProfiles = [...(loaded.content?.profiles.keys() ?? [])].filter((p) => p.startsWith('profiles/'));
    expect(coreProfiles.length).toBe(4);
  });
});

// ---- DoD: manifest ↔ docs set-compare (AGENTS.md rule 4) --------------------

describe('runtime Track manifest ↔ docs set-compare (DoD, AGENTS rule 4)', () => {
  it('`levels:` == the R1–R7 level ids of the levels.md table (same set, same order)', () => {
    expect(rRows.map((r) => r.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    sameSet(manifest.levels, rRows.map((r) => r.id));
    expect(manifest.levels).toEqual(rRows.map((r) => r.id));
  });

  it('`terms:` == the 11 runtime rows of the glossary Concept matrix', () => {
    const terms = glossaryRuntimeTerms();
    expect(terms.length).toBe(11);
    sameSet(manifest.terms, terms);
  });

  it('the content manifest matches the data-model § 12 core Track manifest', () => {
    const spec = specRuntimeManifest();
    expect(manifest.levels).toEqual(spec.levels);
    expect(manifest.terms).toEqual(spec.terms);
    expect(manifest.modes).toEqual(spec.modes);
  });

  it('every manifest level resolves to a scenario in content/levels/', () => {
    for (const id of manifest.levels) expect(levels.has(id), `level ${id}`).toBe(true);
  });
});

// ---- DoD: win criteria use engine § 5.2 metric names ------------------------

describe('R1–R7 win criteria vs engine § 5.2 (DoD, set-compare)', () => {
  const engineMetrics = engineMetricIds();

  it('the § 5.2 table parses to the 17 core metric ids', () => {
    sameSet(engineMetrics, CORE_METRICS);
  });

  it('all objective metric names are engine § 5.2 names; check rules are § 7 core rules', () => {
    const used: string[] = [];
    for (const row of rRows) {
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
    for (const row of rRows) {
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
    for (const row of rRows) {
      const scenario = levels.get(row.id)!;
      expect(scenario.objective.length, `objective of ${row.id}`).toBeGreaterThan(0);
      expect(scenario.metadata.mode).toBe(row.mode);
      expect('track' in scenario.metadata && scenario.metadata.track).toBe('runtime');
    }
  });
});

// ---- mode palette (data-model § 6) -----------------------------------------

describe('R-track mode palette (data-model § 6 rule 6)', () => {
  it('MODE_CATEGORIES for the R-track modes matches the § 6 table', () => {
    const spec = specModeCategories();
    for (const mode of manifest.modes) {
      sameSet([...(MODE_CATEGORIES[mode] ?? [])], spec.get(mode) ?? []);
    }
  });

  it('every R1–R7 block type sits inside its mode palette', () => {
    for (const row of rRows) {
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

// ---- DoD: no stale numbered level references -------------------------------

describe('stale numbered level references (DoD)', () => {
  it('content/ and docs/ contain no "level N"-style references', () => {
    const stale = /levels? [0-9]+|уровн[ьяеи]+ [0-9]+/i;
    const offenders: string[] = [];
    for (const file of files) {
      file.text.split('\n').forEach((line, i) => {
        if (stale.test(line)) offenders.push(`${file.path}:${i + 1}: ${line.trim()}`);
      });
    }
    for (const doc of readdirSync(join(REPO, 'docs'))) {
      readFileSync(join(REPO, 'docs', doc), 'utf8').split('\n').forEach((line, i) => {
        if (stale.test(line)) offenders.push(`docs/${doc}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
