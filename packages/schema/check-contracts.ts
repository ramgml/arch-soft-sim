// Contract set-compare (AGENTS.md rule 4): the § 12 core Track manifests in
// docs/data-model.md must equal the levels.md track tables and the glossary
// matrix split. Run: pnpm -F @praxis/schema exec tsx check-contracts.ts
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url).pathname; // packages/schema → repo root
const dataModel = readFileSync(`${root}docs/data-model.md`, 'utf8');
const levels = readFileSync(`${root}docs/levels.md`, 'utf8');
const glossary = readFileSync(`${root}docs/glossary.md`, 'utf8');

type Fail = { check: string; detail: string };
const fails: Fail[] = [];
const fail = (check: string, detail: string): void => fails.push({ check, detail });

// --- core Track manifests from data-model § 12 (fenced yaml with kind: Track)
const trackBlocks = [...dataModel.matchAll(/```yaml\n([\s\S]*?)```/g)]
  .map((m) => m[1])
  .filter((t) => /^kind: Track/m.test(t));
const manifests = trackBlocks.map((t) => parse(t) as {
  metadata: { id: string };
  levels?: string[];
  terms?: string[];
  modes?: string[];
});
const byId = new Map(manifests.map((m) => [m.metadata.id, m]));
for (const id of ['runtime', 'system-design', 'architecture']) {
  if (!byId.has(id)) fail('manifests-present', `core Track manifest "${id}" missing from data-model § 12`);
}
if (fails.length) {
  for (const f of fails) console.error(`FAIL [${f.check}] ${f.detail}`);
  process.exit(1);
}

// --- levels.md § 2 progression tables → level ids per track
function sectionIds(sectionTitle: string): { ids: string[]; next: boolean } {
  const start = levels.indexOf(sectionTitle);
  if (start < 0) fail('levels-section', `${sectionTitle} not found`);
  const next = levels.indexOf('### Track', start + 10);
  const section = levels.slice(start, next < 0 ? undefined : next);
  const ids = [...section.matchAll(/^\| [RSA]\d+ \| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
  return { ids, next: true };
}
const levelIds: Record<string, string[]> = {
  runtime: sectionIds('### Track 1 — Concurrency & Async').ids,
  'system-design': sectionIds('### Track 2 — System Design').ids,
  architecture: sectionIds('### Track 3 — Architecture').ids,
};

// --- glossary § 2 matrix split → term ids per track
function glossaryTerms(sectionTitle: string): string[] {
  const start = glossary.indexOf(sectionTitle);
  if (start < 0) {
    fail('glossary-section', `${sectionTitle} not found`);
    return [];
  }
  const next = glossary.indexOf('###', start + 10);
  const section = glossary.slice(start, next < 0 ? undefined : next);
  return [...section.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
}
const termIds: Record<string, string[]> = {
  runtime: glossaryTerms('### Runtime track'),
  'system-design': glossaryTerms('### System design track'),
  architecture: glossaryTerms('### Architecture track'),
};

for (const id of ['runtime', 'system-design', 'architecture'] as const) {
  const m = byId.get(id)!;
  const mLevels = m.levels ?? [];
  const mTerms = m.terms ?? [];
  const diff = (what: string, a: string[], b: string[]): void => {
    const onlyA = a.filter((x) => !b.includes(x));
    const onlyB = b.filter((x) => !a.includes(x));
    if (onlyA.length || onlyB.length) fail(`${id}:${what}`, `manifest [${a.join(',')}] vs other [${b.join(',')}] (only-manifest: ${onlyA}; only-other: ${onlyB})`);
  };
  diff('levels', mLevels, levelIds[id]);
  diff('terms', mTerms, termIds[id]);
  // rule 4 split 11/1/6
  const expectedTerms: Record<string, number> = { runtime: 11, 'system-design': 1, architecture: 6 };
  if (mTerms.length !== expectedTerms[id]) fail(`${id}:terms-split`, `${mTerms.length} terms, expected ${expectedTerms[id]} (11/1/6)`);
}

// --- track → allowed mode values tables byte-identical: data-model § 6 vs architecture § 3
const extractTable = (text: string, header: string): string => {
  const i = text.indexOf(header);
  if (i < 0) return '';
  return text.slice(i, text.indexOf('\n\n', i)).trim();
};
const tableHeader = '| track | allowed `mode` values | block types |';
const dmTable = extractTable(dataModel, tableHeader);
const archTable = extractTable(readFileSync(`${root}docs/architecture.md`, 'utf8'), tableHeader);
if (dmTable === '' || archTable === '') fail('mode-table', 'track→mode table missing from one of the docs');
else if (dmTable !== archTable) fail('mode-table', 'data-model § 6 and architecture § 3 track→mode tables differ');

// --- palette blocks ⊆ core 20 ∪ pack ids: enforced by loadContent against
// CORE_BLOCKS at load time; content/blocks.yaml is the mirror that pins it.

console.log(fails.length === 0 ? 'contract sets: OK (levels/terms/mode tables)' : 'contract sets: FAIL');
if (fails.length) {
  for (const f of fails) console.error(`FAIL [${f.check}] ${f.detail}`);
  process.exit(1);
}
