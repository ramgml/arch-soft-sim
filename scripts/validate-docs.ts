#!/usr/bin/env tsx
/**
 * CI validation script — reads all ```yaml blocks from docs/*.md, README.md,
 * README.ru.md and validates them:
 *   1. yaml.safe_load (syntax)
 *   2. Zod schema validation (structure)
 *
 * Exits 0 on success, 1 on any failure.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import {
  ScenarioSchema,
  PaletteSchema,
  TrackSchema,
  ExtensionPackSchema,
  BlockPresetSchema,
  ProfileSchema,
} from '../src/index.js';

// ─── Find all markdown files ────────────────────────────────────────────────

const ROOT = path.resolve(import.meta.dirname, '..');
const DOC_FILES = [
  'README.md',
  'README.ru.md',
  'CONTRIBUTING.md',
  'AGENTS.md',
  'CONTEXT.md',
];

// Add all docs/*.md
const docsDir = path.join(ROOT, 'docs');
if (fs.existsSync(docsDir)) {
  for (const f of fs.readdirSync(docsDir)) {
    if (f.endsWith('.md')) {
      DOC_FILES.push(`docs/${f}`);
    }
  }
}

// ─── Extract YAML blocks ────────────────────────────────────────────────────

function extractYamlBlocks(filePath: string): Array<{ block: string; line: number }> {
  const content = fs.readFileSync(path.join(ROOT, filePath), 'utf-8');
  const blocks: Array<{ block: string; line: number }> = [];
  const regex = /```yaml\n(.*?)```/gs;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    // Calculate line number
    const upToMatch = content.slice(0, match.index);
    const line = upToMatch.split('\n').length;
    blocks.push({ block: match[1], line });
  }
  return blocks;
}

// ─── Detect kind and find appropriate schema ────────────────────────────────

function detectSchema(raw: unknown): { name: string; schema: any } | null {
  if (typeof raw !== 'object' || raw === null) return null;

  const obj = raw as Record<string, unknown>;

  // Check apiVersion
  if (obj.apiVersion !== 'praxis/v1') {
    // Profile has no apiVersion
    if ('profile' in obj && 'terms' in obj) {
      return { name: 'Profile', schema: ProfileSchema };
    }
    return null; // Not a praxis document
  }

  switch (obj.kind) {
    case 'Level':
    case 'SandboxScenario':
      return { name: 'Scenario', schema: ScenarioSchema };
    case 'Palette':
      return { name: 'Palette', schema: PaletteSchema };
    case 'Track':
      return { name: 'Track', schema: TrackSchema };
    case 'ExtensionPack':
      return { name: 'ExtensionPack', schema: ExtensionPackSchema };
    case 'BlockPreset':
      return { name: 'BlockPreset', schema: BlockPresetSchema };
    default:
      return null;
  }
}

// ─── Main ───────────────────────────────────────────────────────────────────

let totalBlocks = 0;
let totalErrors = 0;
const failures: Array<{ file: string; line: number; errors: string[] }> = [];

for (const file of DOC_FILES) {
  const filePath = path.join(ROOT, file);
  if (!fs.existsSync(filePath)) continue;

  const blocks = extractYamlBlocks(file);
  for (const { block, line } of blocks) {
    totalBlocks++;

    // Step 1: YAML parse
    let parsed: unknown;
    try {
      parsed = yaml.load(block);
    } catch (err: any) {
      totalErrors++;
      failures.push({
        file,
        line,
        errors: [`YAML parse error: ${err.message}`],
      });
      continue;
    }

    // Skip non-document blocks (simple lists, plain scalars, etc.)
    if (typeof parsed !== 'object' || parsed === null) continue;

    // Step 2: Schema detection
    const schemaInfo = detectSchema(parsed);
    if (!schemaInfo) continue; // Not a praxis document (e.g., mermaid, text blocks)

    // Step 3: Zod validation
    const result = schemaInfo.schema.safeParse(parsed);
    if (!result.success) {
      totalErrors++;
      const errorMessages = result.error.issues.map(
        (issue: any) => `${issue.path.join('.')}: ${issue.message}`
      );
      failures.push({
        file,
        line,
        errors: errorMessages,
      });
    }
  }
}

// ─── Report ──────────────────────────────────────────────────────────────────

console.log(`\n═══ Praxis doc YAML validation ═══`);
console.log(`Files scanned: ${DOC_FILES.filter((f) => fs.existsSync(path.join(ROOT, f))).length}`);
console.log(`YAML blocks found: ${totalBlocks}`);

if (failures.length === 0) {
  console.log(`✅ All praxis/v1 documents valid.\n`);
  process.exit(0);
} else {
  console.log(`\n❌ ${totalErrors} validation error(s) in ${failures.length} block(s):\n`);
  for (const { file, line, errors } of failures) {
    console.log(`  📄 ${file}:${line}`);
    for (const err of errors) {
      console.log(`     → ${err}`);
    }
    console.log();
  }
  process.exit(1);
}