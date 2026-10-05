/**
 * CI validation test — reads all ```yaml blocks from docs and validates them.
 * This is the machine-checkable DoD requirement.
 */
import { describe, it, expect } from 'vitest';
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

const ROOT = path.resolve(import.meta.dirname, '..');

const DOC_FILES = [
  'README.md',
  'README.ru.md',
  'CONTRIBUTING.md',
  'AGENTS.md',
  'CONTEXT.md',
];

// Add docs/*.md
const docsDir = path.join(ROOT, 'docs');
if (fs.existsSync(docsDir)) {
  for (const f of fs.readdirSync(docsDir)) {
    if (f.endsWith('.md')) {
      DOC_FILES.push(`docs/${f}`);
    }
  }
}

function extractYamlBlocks(filePath: string): Array<{ block: string; line: number }> {
  const content = fs.readFileSync(path.join(ROOT, filePath), 'utf-8');
  const blocks: Array<{ block: string; line: number }> = [];
  const regex = /```yaml\n(.*?)```/gs;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const upToMatch = content.slice(0, match.index);
    const line = upToMatch.split('\n').length;
    blocks.push({ block: match[1], line });
  }
  return blocks;
}

function detectSchema(raw: unknown): { name: string; schema: any } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;

  if (obj.apiVersion !== 'praxis/v1') {
    if ('profile' in obj && 'terms' in obj) {
      return { name: 'Profile', schema: ProfileSchema };
    }
    return null;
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

describe('CI: doc YAML validation', () => {
  const existingFiles = DOC_FILES.filter((f) => fs.existsSync(path.join(ROOT, f)));

  for (const file of existingFiles) {
    it(`${file}: all praxis/v1 YAML blocks parse and validate`, () => {
      const blocks = extractYamlBlocks(file);
      const failures: string[] = [];

      for (const { block, line } of blocks) {
        // YAML parse
        let parsed: unknown;
        try {
          parsed = yaml.load(block);
        } catch (err: any) {
          failures.push(`line ${line}: YAML parse error: ${err.message}`);
          continue;
        }

        if (typeof parsed !== 'object' || parsed === null) continue;

        // Schema detection
        const schemaInfo = detectSchema(parsed);
        if (!schemaInfo) continue;

        // Zod validation
        const result = schemaInfo.schema.safeParse(parsed);
        if (!result.success) {
          const errorMessages = result.error.issues.map(
            (issue: any) => `${issue.path.join('.')}: ${issue.message}`
          );
          failures.push(`line ${line} (${schemaInfo.name}): ${errorMessages.join('; ')}`);
        }
      }

      expect(failures).toEqual([]);
    });
  }
});