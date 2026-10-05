#!/usr/bin/env tsx
/**
 * check-links — every relative markdown link in README.md, README.ru.md,
 * CONTRIBUTING.md, AGENTS.md, CONTEXT.md and docs/*.md must resolve to an
 * existing file. Covers the `](docs/…)` / `](README…)` links between the docs
 * and the in-directory `](data-model.md)`-style links inside docs/.
 *
 * Absolute URLs (http:, https:, mailto:, …) and pure `#anchor` targets are out
 * of scope; `#fragments` on file targets are stripped before resolution.
 *
 * Usage: tsx scripts/check-links.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOC_FILES, ROOT } from './gen-schemas.js';

export interface LinkRef {
  line: number;
  target: string;
}

export interface LinkFinding {
  file: string;
  line: number;
  target: string;
}

/** Extract relative link targets from a markdown document (with line numbers). */
export function collectLinks(text: string): LinkRef[] {
  const refs: LinkRef[] = [];
  const regex = /\[[^\]]*\]\(([^)\s]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const target = match[1];
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // absolute URL / scheme
    if (target.startsWith('#')) continue; // same-document anchor
    const line = text.slice(0, match.index).split('\n').length;
    refs.push({ line, target });
  }
  return refs;
}

export function checkLinks(): { findings: LinkFinding[]; checked: number } {
  const findings: LinkFinding[] = [];
  let checked = 0;

  for (const file of DOC_FILES) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf-8');
    for (const { line, target } of collectLinks(text)) {
      checked++;
      const clean = decodeURIComponent(target.replace(/#.*$/, ''));
      const resolved = path.resolve(ROOT, path.dirname(file), clean);
      if (!fs.existsSync(resolved)) {
        findings.push({ file, line, target });
      }
    }
  }
  return { findings, checked };
}

function main(): number {
  const { findings, checked } = checkLinks();
  if (findings.length === 0) {
    console.log(`✅ links: ${checked} relative link(s) across ${DOC_FILES.length} document(s) resolve`);
    return 0;
  }
  console.error(`❌ links: ${findings.length} of ${checked} relative link(s) do not resolve:\n`);
  for (const f of findings) {
    console.error(`  ${f.file}:${f.line} → (${f.target})`);
  }
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) process.exit(main());
