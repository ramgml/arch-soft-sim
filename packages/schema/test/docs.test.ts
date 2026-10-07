// Docs guard test + full § 6 validation of the spec's complete worked example.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CORE_BLOCKS } from '../src/catalog.js';
import { extractYamlBlocks, validateDocsYaml, validateDocsYamlBlock } from '../src/docs-yaml.js';
import { loadScenarioText } from '../src/load.js';
import { coreContext } from '../src/validate.js';

const REPO = join(import.meta.dirname, '../../..');

describe('docs yaml guard (DoD)', () => {
  it('every fenced yaml block in docs + README passes its zod schema with 0 findings', () => {
    const report = validateDocsYaml(REPO);
    expect(report.blocksChecked).toBeGreaterThan(10); // data-model.md carries 15
    expect(report.findings).toEqual([]);
  });
});

describe('worked examples — full graph validation', () => {
  const markdown = readFileSync(join(REPO, 'docs', 'data-model.md'), 'utf8');
  // three Level examples exist: § 2 illustrates fields with deliberate dangling
  // references (q, db-1, strat); § Level toggles (ports-adapters) and § 10
  // (worker-pool) are complete valid scenarios
  const levelBlocks = extractYamlBlocks('data-model.md', markdown).filter((b) => /^kind:[ \t]*Level/m.test(b.yaml));
  const complete = levelBlocks.filter((b) => loadScenarioText(b.yaml, coreContext()).errors.length === 0);

  it('exactly two complete Level examples exist (§ Level toggles + § 10)', () => {
    expect(levelBlocks.length).toBe(3);
    expect(complete.map((b) => loadScenarioText(b.yaml, coreContext()).scenario?.metadata.id).sort()).toEqual(['ports-adapters', 'worker-pool']);
  });

  it('complete examples pass § 6 validation against the core tracks with no findings', () => {
    for (const block of complete) {
      const res = loadScenarioText(block.yaml, coreContext());
      expect(res.errors, res.scenario?.metadata.id).toEqual([]);
      expect(res.warnings, res.scenario?.metadata.id).toEqual([]);
    }
  });

  it('§ 2 schema fragment is structurally valid (schema-level)', () => {
    const fragment = extractYamlBlocks('data-model.md', markdown)[0]!;
    const findings = validateDocsYamlBlock(fragment);
    expect(findings).toEqual([]);
  });
});

describe('block-level doc/docRu (§ 3 UI hints)', () => {
  const mirror = parse(readFileSync(join(REPO, 'content', 'blocks.yaml'), 'utf8')) as {
    blocks: { id: string; doc?: string; docRu?: string }[];
  };
  const byId: Record<string, { doc?: string; docRu?: string }> = Object.fromEntries(
    mirror.blocks.map((b) => [b.id, { doc: b.doc, docRu: b.docRu }]),
  );

  it('each of the 20 core blocks has a non-empty doc/docRu pair', () => {
    expect(CORE_BLOCKS).toHaveLength(20);
    for (const decl of CORE_BLOCKS) {
      const entry = byId[decl.id];
      expect(entry, `${decl.id} present in blocks.yaml`).toBeDefined();
      expect(entry?.doc?.trim(), `${decl.id}: doc non-empty`).toBeTruthy();
      expect(entry?.docRu?.trim(), `${decl.id}: docRu non-empty`).toBeTruthy();
    }
  });

  it('mirror pairs are consistent with the frozen catalog pairs (no drift)', () => {
    for (const decl of CORE_BLOCKS) {
      expect(byId[decl.id]?.doc, `${decl.id}: doc`).toBe(decl.doc);
      expect(byId[decl.id]?.docRu, `${decl.id}: docRu`).toBe(decl.docRu);
    }
  });
});
