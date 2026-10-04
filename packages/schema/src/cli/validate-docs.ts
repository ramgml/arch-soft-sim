#!/usr/bin/env -S npx tsx
// CI entry: `pnpm -F @praxis/schema run validate-docs` — exits 1 on any finding.
import { validateDocsYaml } from '../docs-yaml.js';

const repoRoot = new URL('../../../../', import.meta.url).pathname;
const { blocksChecked, findings } = validateDocsYaml(repoRoot);
for (const f of findings) {
  const pos = f.line !== undefined ? `:${f.line}:${f.col ?? 1}` : '';
  console.error(`${f.path}${pos} [${f.rule}] ${f.message}`);
}
console.error(`docs yaml: ${blocksChecked} blocks checked, ${findings.length} findings`);
process.exit(findings.length === 0 ? 0 : 1);
