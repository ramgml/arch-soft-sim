// Docs guard — T404 DoD: every fenced ```yaml block in docs/*.md, README.md,
// README.ru.md must pass not only a YAML parse but the matching zod schema.
// Classification: `kind:`-documents against their manifest/scenario schema,
// `profile:`-documents against the language profile schema. Community kinds
// (PublishedItem/Rating/HttpApi) validate against the community-backend
// contract schemas (community.ts).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { httpApiSchema, publishedItemSchema, ratingSchema } from './community.js';
import { blockPresetSchema, extensionPackSchema, languageProfileSchema, paletteSchema, trackSchema } from './manifests.js';
import { Finding, finding } from './errors.js';
import { loadProfileText } from './load.js';
import { levelSchema, sandboxScenarioSchema } from './scenario.js';

export interface DocsYamlBlock {
  file: string;
  index: number;
  /** 1-based line of the fence in the markdown file. */
  line: number;
  yaml: string;
}

const FENCE = /^[ \t]*```yaml[ \t]*$/;

/** Extracts fenced yaml blocks from markdown text (T402 yaml-lint shares this walk). */
export function extractYamlBlocks(file: string, markdown: string): DocsYamlBlock[] {
  const blocks: DocsYamlBlock[] = [];
  const lines = markdown.split('\n');
  let open: { start: number; body: string[] } | undefined;
  for (const [i, text] of lines.entries()) {
    if (open) {
      if (/^[ \t]*```[ \t]*$/.test(text)) {
        blocks.push({ file, index: blocks.length, line: open.start + 1, yaml: open.body.join('\n') });
        open = undefined;
      } else {
        open.body.push(text);
      }
      continue;
    }
    if (FENCE.test(text)) open = { start: i, body: [] };
  }
  return blocks;
}

/** Docs examples show excerpts (e.g. a profile with 2 of 18 terms), so profile
 *  key completeness is NOT enforced here — only structure. Core content loading
 *  (content loader) enforces the full 18. */
export function validateDocsYamlBlock(block: DocsYamlBlock): Finding[] {
  const at = (path: string): string => `${block.file}:${block.line} ${path}`;
  const head = block.yaml.slice(0, 200);
  const isProfile = /^[ \t]*profile:[ \t]/m.test(head);
  const kindMatch = head.match(/^[ \t]*kind:[ \t]*([A-Za-z]+)/m);

  if (isProfile) {
    const res = loadProfileText(block.yaml, []);
    return res.errors.concat(res.warnings).map((f) => ({ ...f, path: at(f.path) }));
  }
  if (!kindMatch) {
    return [finding(at('$'), 'schema', 'fenced yaml block without kind/profile is not a Praxis document')];
  }
  switch (kindMatch[1]) {
    case 'Level':
    case 'SandboxScenario':
    case 'Palette':
    case 'Track':
    case 'ExtensionPack':
    case 'BlockPreset':
    case 'PublishedItem':
    case 'Rating':
    case 'HttpApi': {
      // DoD scope: docs blocks pass the zod schema (structure). Cross-reference
      // rules (§ 6/§ 12) need loaded registries and run in the content loader
      // and unit tests instead — spec examples include excerpts (§ 2).
      const { doc, error } = safeParseOnly(block);
      if (error) return [error];
      const schema = {
        Level: levelSchema,
        SandboxScenario: sandboxScenarioSchema,
        Palette: paletteSchema,
        Track: trackSchema,
        ExtensionPack: extensionPackSchema,
        BlockPreset: blockPresetSchema,
        PublishedItem: publishedItemSchema,
        Rating: ratingSchema,
        HttpApi: httpApiSchema,
      }[kindMatch[1]]!;
      const parsed = schema.safeParse(doc);
      return parsed.success ? [] : parsed.error.issues.map((i) => finding(at(i.path.join('.') || '$'), 'schema', i.message));
    }
    default:
      return [finding(at('$'), 'schema', `unknown kind "${kindMatch[1]}"`)];
  }
}

interface ParseOutcome {
  doc?: unknown;
  error?: Finding;
}

function safeParseOnly(block: DocsYamlBlock): ParseOutcome {
  // manifest schemas report per-issue zod errors; parse first so yaml-level
  // failures surface with a `yaml` rule instead of a zod flood
  try {
    return { doc: parse(block.yaml) };
  } catch (e) {
    return { error: finding(`${block.file}:${block.line} $`, 'yaml', e instanceof Error ? e.message : String(e)) };
  }
}

export interface DocsYamlReport {
  blocksChecked: number;
  findings: Finding[];
}

/** Validates every fenced yaml block of every markdown file under `docs/` + README pairs. */
export function validateDocsYaml(repoRoot: string): DocsYamlReport {
  const docFiles = readdirSync(join(repoRoot, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(repoRoot, 'docs', f));
  const files = [...docFiles, join(repoRoot, 'README.md'), join(repoRoot, 'README.ru.md')];
  const findings: Finding[] = [];
  let blocksChecked = 0;
  for (const file of files) {
    for (const block of extractYamlBlocks(file, readFileSync(file, 'utf8'))) {
      blocksChecked++;
      findings.push(...validateDocsYamlBlock(block));
    }
  }
  return { blocksChecked, findings };
}
