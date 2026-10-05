/**
 * CI contour tests — the three jobs of .sourcecraft/ci.yaml must be green on
 * the current tree and must go red on broken input (task DoD):
 *   1. content YAML validated against the schemas derived from data-model.md;
 *   2. relative doc links resolve;
 *   3. fenced ```yaml blocks in the docs parse.
 * Plus: the derived schemas in content/schemas/ stay in sync with the spec.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  ROOT,
  extractSpecTables,
  parseParamSpec,
  parseSpecNumber,
  renderSchemas,
  checkSpecExamples,
  classifyDocument,
  selectValidator,
} from '../scripts/gen-schemas.js';
import { loadValidators, validateContentDocs } from '../scripts/validate-content.js';
import { checkLinks, collectLinks } from '../scripts/check-links.js';
import { yamlLint, lintYamlBlocks } from '../scripts/yaml-lint.js';

describe('derived schemas (data-model.md → content/schemas)', () => {
  it('parses the frozen contract sets out of the spec tables', () => {
    const t = extractSpecTables();
    expect(t.blocks).toHaveLength(20);
    expect(t.coreMetrics).toHaveLength(17);
    expect(t.checkRules).toEqual(['dependency-rule', 'context-isolation']);
    expect(t.coreTerms).toHaveLength(18);
    expect(t.coreModes).toEqual(['concurrency', 'async', 'queues', 'system', 'ddd', 'clean']);
    expect(t.faultActions).toHaveLength(6);
    expect(t.trackIds.sort()).toEqual(['architecture', 'runtime', 'system-design']);
    expect(t.ports).toEqual(['in', 'out', 'fail', 'miss', 'dlq']);
  });

  it('reads block param ranges and defaults from the § 3 notation', () => {
    expect(parseParamSpec('taskCount: int 0..10⁷ = 1000')).toEqual({
      name: 'taskCount',
      spec: { type: 'int', range: [0, 10_000_000], default: 1000 },
    });
    expect(parseSpecNumber('10⁶')).toBe(1_000_000);
    const enumSpec = parseParamSpec('overflow: block|drop-new|drop-tail|fail = block');
    expect(enumSpec.spec.values).toEqual(['block', 'drop-new', 'drop-tail', 'fail']);
    const us = parseParamSpec('holdTime: int µs = 50000');
    expect(us.spec).toEqual({ type: 'int', unit: 'µs', default: 50000 });
  });

  it('committed schemas are byte-identical to a fresh derivation (no drift)', () => {
    for (const { file, json } of renderSchemas()) {
      const committed = fs.readFileSync(path.join(ROOT, 'content/schemas', file), 'utf-8');
      expect(committed, `content/schemas/${file} is stale — run: npm run gen-schemas`).toBe(json);
    }
  });

  it('every praxis/v1 example in the docs validates against the derived schemas', () => {
    expect(checkSpecExamples()).toEqual([]);
  });
});

describe('job 1: content YAML validation (Ajv)', () => {
  it('all content/** YAML validate against content/schemas', () => {
    const { findings, checked } = validateContentDocs();
    expect(findings).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(6);
  });

  it('a structurally broken scenario fails the derived schema', () => {
    const broken = {
      apiVersion: 'praxis/v1',
      kind: 'Level',
      metadata: {
        id: 'broken-level',
        track: 'runtime',
        title: 'Broken',
        mode: 'concurrency',
        difficulty: 9, // out of 1..5
        version: 1,
      },
      blocks: [],
      edges: [],
    };
    expect(classifyDocument(broken)).toBe('scenario');
    const { ajv, validators } = loadValidators();
    const validate = selectValidator(ajv, validators, 'scenario', broken);
    expect(validate(broken)).toBe(false);
  });

  it('the sandbox variant rejects a track field (§ 2 / § 11)', () => {
    const sandbox = {
      apiVersion: 'praxis/v1',
      kind: 'SandboxScenario',
      metadata: {
        id: 'sandbox',
        track: 'runtime', // MUST NOT be present for SandboxScenario
        title: 'Sandbox',
        mode: 'concurrency',
        difficulty: 1,
        version: 1,
      },
      blocks: [],
      edges: [],
    };
    const { ajv, validators } = loadValidators();
    const validate = selectValidator(ajv, validators, 'scenario', sandbox);
    expect(validate(sandbox)).toBe(false);
  });

  it('unknown block types and undeclared fields are rejected', () => {
    const palette = {
      apiVersion: 'praxis/v1',
      kind: 'Palette',
      metadata: { id: 'p', title: 'P', version: 1, bogus: true },
      blocks: ['not-a-core-block'],
    };
    const { ajv, validators } = loadValidators();
    const validate = selectValidator(ajv, validators, 'palette', palette);
    expect(validate(palette)).toBe(false);
  });
});

describe('job 2: link check', () => {
  it('every relative link in the docs resolves', () => {
    const { findings, checked } = checkLinks();
    expect(findings).toEqual([]);
    expect(checked).toBeGreaterThan(50);
  });

  it('a broken relative link is reported; absolute URLs and anchors are skipped', () => {
    const refs = collectLinks(
      'see [a](docs/nope.md) and [b](https://example.com) and [c](#anchor) and [d](CONTRIBUTING.md)'
    );
    expect(refs.map((r) => r.target)).toEqual(['docs/nope.md', 'CONTRIBUTING.md']);
  });
});

describe('job 3: yaml-lint', () => {
  it('all fenced yaml blocks in the docs parse', () => {
    const { findings, checked } = yamlLint();
    expect(findings).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(15);
  });

  it('a broken yaml block is reported with its position', () => {
    const { findings, blocks } = lintYamlBlocks('test.md', '# t\n```yaml\na: [1\n```\n');
    expect(blocks).toBe(1);
    expect(findings).toHaveLength(1);
    expect(findings[0].file).toBe('test.md');
    expect(findings[0].line).toBe(2);
  });
});
