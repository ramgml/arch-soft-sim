#!/usr/bin/env -S npx tsx
// CI entry: `pnpm -F @praxis/schema run check-links` — every relative markdown
// link in README.md, README.ru.md, CONTRIBUTING.md and docs/*.md must resolve
// to an existing file (docs/…, README…, ./… and plain relative targets;
// anchors are not checked, external http(s)/mailto links are skipped).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const MARKDOWN_LINK = /\[[^\]]*\]\(([^)]+)\)/g;

/** Files covered by the link check, in deterministic order. */
export function checkedMarkdownFiles(repoRoot: string): string[] {
  const docs = readdirSync(join(repoRoot, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => join('docs', f));
  return ['README.md', 'README.ru.md', 'CONTRIBUTING.md', ...docs];
}

/** External URLs and same-document anchors are out of scope. */
export function isCheckableTarget(target: string): boolean {
  const t = target.trim();
  if (t === '' || t.startsWith('#')) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(t);
}

export interface LinkIssue {
  file: string;
  target: string;
  /** Repo-relative path the link resolves to (missing on disk). */
  resolved: string;
}

export interface LinkReport {
  filesChecked: number;
  linksChecked: number;
  issues: LinkIssue[];
}

/** Resolves every relative link against the linking file's directory. */
export function checkLinks(repoRoot: string, files: readonly string[]): LinkReport {
  const issues: LinkIssue[] = [];
  let linksChecked = 0;
  for (const file of files) {
    const abs = resolve(repoRoot, file);
    for (const match of readFileSync(abs, 'utf8').matchAll(MARKDOWN_LINK)) {
      const target = match[1]?.trim();
      if (target === undefined || !isCheckableTarget(target)) continue;
      const pathPart = target.split('#', 1)[0]?.trim() ?? '';
      if (pathPart === '') continue; // same-document anchor
      linksChecked++;
      const resolved = resolve(dirname(abs), pathPart);
      if (!existsSync(resolved) || !statSync(resolved).isFile()) {
        issues.push({ file, target, resolved: relative(repoRoot, resolved) });
      }
    }
  }
  return { filesChecked: files.length, linksChecked, issues };
}

function main(): number {
  const repoRoot = new URL('../../../../', import.meta.url).pathname;
  const report = checkLinks(repoRoot, checkedMarkdownFiles(repoRoot));
  for (const issue of report.issues) {
    console.error(`${issue.file}: broken link '${issue.target}' (missing ${issue.resolved})`);
  }
  console.error(`links: ${report.linksChecked} checked in ${report.filesChecked} files, ${report.issues.length} broken`);
  return report.issues.length === 0 ? 0 : 1;
}

// Run the CLI only when executed directly — importing the module must not exit the process.
const invokedDirectly = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) process.exit(main());
