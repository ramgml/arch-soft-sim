// Docs guard test + full § 6 validation of the spec's complete worked example.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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

describe('worked example (§ 10) — full graph validation', () => {
  const markdown = readFileSync(join(REPO, 'docs', 'data-model.md'), 'utf8');
  // two Level examples exist: § 2 illustrates fields with deliberate dangling
  // references (q, db-1, strat); § 10 is the complete valid scenario
  const levelBlocks = extractYamlBlocks('data-model.md', markdown).filter((b) => /^kind:[ \t]*Level/m.test(b.yaml));
  const complete = levelBlocks.filter((b) => loadScenarioText(b.yaml, coreContext()).errors.length === 0);

  it('exactly one complete Level example exists', () => {
    expect(levelBlocks.length).toBe(2);
    expect(complete).toHaveLength(1);
  });

  it('passes § 6 validation against the core tracks with no findings', () => {
    const res = loadScenarioText(complete[0]!.yaml, coreContext());
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.scenario?.metadata.id).toBe('worker-pool');
  });

  it('§ 2 schema fragment is structurally valid (schema-level)', () => {
    const fragment = extractYamlBlocks('data-model.md', markdown)[0]!;
    const findings = validateDocsYamlBlock(fragment);
    expect(findings).toEqual([]);
  });
});
