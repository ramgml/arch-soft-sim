#!/usr/bin/env -S npx tsx
// CI entry: `pnpm -F @praxis/schema run gen-schemas` — regenerates the derived
// JSON Schemas in content/schemas/ from the zod schemas. Output is
// deterministic (byte-identical across runs); files are committed, so a stale
// checkout shows up as a diff.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderDerivedSchemas } from '../json-schema.js';

function main(): number {
  const repoRoot = new URL('../../../../', import.meta.url).pathname;
  const outDir = join(repoRoot, 'content', 'schemas');
  mkdirSync(outDir, { recursive: true });
  for (const { file, json } of renderDerivedSchemas()) {
    writeFileSync(join(outDir, file), json);
    console.log(`content/schemas/${file}`);
  }
  return 0;
}

// Run the CLI only when executed directly — importing the module must not write files.
const invokedDirectly = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) process.exit(main());
