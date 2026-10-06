// Docs guard test + full § 6 validation of the spec's complete worked example.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORE_BLOCKS } from '../src/catalog.js';
import { loadContent } from '../src/content.js';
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

describe('catalog doc fields (data-model § 3)', () => {
  it('every core block and every declared param carries non-empty doc + docRu (1:1 EN/RU)', () => {
    for (const b of CORE_BLOCKS) {
      expect((b.doc ?? '').length, `${b.id}.doc`).toBeGreaterThan(0);
      expect((b.docRu ?? '').length, `${b.id}.docRu`).toBeGreaterThan(0);
      expect(b.docRu, `${b.id}.docRu`).not.toBe(b.doc);
      for (const [name, p] of Object.entries(b.params)) {
        expect((p.doc ?? '').length, `${b.id}.${name}.doc`).toBeGreaterThan(0);
        expect((p.docRu ?? '').length, `${b.id}.${name}.docRu`).toBeGreaterThan(0);
        expect(p.docRu, `${b.id}.${name}.docRu`).not.toBe(p.doc);
      }
    }
  });

  it('content/blocks.yaml mirrors doc/docRu of the § 3 catalog (mirror validation green)', () => {
    const text = readFileSync(join(REPO, 'content', 'blocks.yaml'), 'utf8');
    const { findings, content } = loadContent([{ path: 'blocks.yaml', text }]);
    expect(findings).toEqual([]);
    expect(content).toBeDefined();
  });
});
