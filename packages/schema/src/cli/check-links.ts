#!/usr/bin/env -S npx tsx
// CI entry: `pnpm -F @praxis/schema run check-links` — exits 1 on any finding.
import { readdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkLinks } from '../link-check.js';

const repoRoot = new URL('../../../../', import.meta.url).pathname;
const docFiles = readdirSync(join(repoRoot, 'docs'))
  .filter((f) => f.endsWith('.md'))
  .map((f) => join(repoRoot, 'docs', f));
const files = [...docFiles, join(repoRoot, 'README.md'), join(repoRoot, 'README.ru.md')];

const { filesChecked, linksChecked, refsChecked, findings } = checkLinks(files, (f) => readFileSync(f, 'utf8'));
for (const f of findings) {
  console.error(`${f.file}: [${f.target}] ${f.reason}`);
}
console.error(`links: ${filesChecked} files, ${linksChecked} links, ${refsChecked} § refs, ${findings.length} findings`);
process.exit(findings.length === 0 ? 0 : 1);
