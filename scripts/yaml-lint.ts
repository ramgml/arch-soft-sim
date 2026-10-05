#!/usr/bin/env tsx
/**
 * yaml-lint — every fenced ```yaml block in README.md, README.ru.md,
 * CONTRIBUTING.md, AGENTS.md, CONTEXT.md and docs/*.md must parse as YAML.
 * Guards the spec's examples against regressions (CONTRIBUTING.md «CI»).
 *
 * Structural validation of the praxis/v1 examples goes further: the schema
 * generator checks them against the derived schemas (gen-schemas --check).
 *
 * Usage: tsx scripts/yaml-lint.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { pathToFileURL } from 'node:url';
import { DOC_FILES, ROOT } from './gen-schemas.js';

export interface YamlLintFinding {
  file: string;
  line: number;
  error: string;
}

export function lintYamlBlocks(file: string, text: string): { findings: YamlLintFinding[]; blocks: number } {
  const findings: YamlLintFinding[] = [];
  const blocks: Array<{ block: string; line: number }> = [];
  const regex = /```yaml\n(.*?)```/gs;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const line = text.slice(0, match.index).split('\n').length;
    blocks.push({ block: match[1], line });
  }
  for (const { block, line } of blocks) {
    try {
      yaml.load(block);
    } catch (err) {
      findings.push({ file, line, error: (err as Error).message });
    }
  }
  return { findings, blocks: blocks.length };
}

export function yamlLint(): { findings: YamlLintFinding[]; checked: number } {
  const findings: YamlLintFinding[] = [];
  let checked = 0;
  for (const file of DOC_FILES) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf-8');
    const { findings: fileFindings, blocks } = lintYamlBlocks(file, text);
    checked += blocks;
    findings.push(...fileFindings);
  }
  return { findings, checked };
}

function main(): number {
  const { findings, checked } = yamlLint();
  if (findings.length === 0) {
    console.log(`✅ yaml-lint: ${checked} fenced yaml block(s) parse`);
    return 0;
  }
  console.error(`❌ yaml-lint: ${findings.length} of ${checked} fenced yaml block(s) do not parse:\n`);
  for (const f of findings) {
    console.error(`  ${f.file}:${f.line}`);
    for (const line of f.error.split('\n')) console.error(`    → ${line}`);
    console.error();
  }
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) process.exit(main());
