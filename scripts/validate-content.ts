#!/usr/bin/env tsx
/**
 * validate-content — validates every content YAML under `content/**` against
 * the derived JSON Schemas in `content/schemas/` (see scripts/gen-schemas.ts,
 * derived from docs/data-model.md). Any invalid file fails the CI job.
 *
 * Document dispatch (praxis/v1 `kind`, or the apiVersion-less profile format
 * of § 9) is shared with the generator's spec-example check via
 * `classifyDocument`.
 *
 * Usage: tsx scripts/validate-content.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { pathToFileURL } from 'node:url';
import Ajv, { type ValidateFunction } from 'ajv';
import { classifyDocument, selectValidator, ROOT } from './gen-schemas.js';

const CONTENT_DIR = 'content';
const SCHEMA_DIR = 'content/schemas';

export interface ContentFinding {
  file: string;
  schema: string | null;
  errors: string[];
}

function collectYamlFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'schemas') out.push(...collectYamlFiles(full));
    } else if (/\.ya?ml$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

export function loadValidators(): { ajv: Ajv; validators: Map<string, ValidateFunction> } {
  const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
  const validators = new Map<string, ValidateFunction>();
  const schemaDir = path.join(ROOT, SCHEMA_DIR);
  for (const file of fs.readdirSync(schemaDir).filter((f) => f.endsWith('.schema.json')).sort()) {
    const schema = JSON.parse(fs.readFileSync(path.join(schemaDir, file), 'utf-8'));
    const name = file.replace(/\.schema\.json$/, '');
    validators.set(name, ajv.compile(schema));
  }
  return { ajv, validators };
}

export function validateContentDocs(): { findings: ContentFinding[]; checked: number } {
  const { ajv, validators } = loadValidators();
  const findings: ContentFinding[] = [];
  let checked = 0;

  const contentDir = path.join(ROOT, CONTENT_DIR);
  if (!fs.existsSync(contentDir)) return { findings, checked };

  for (const full of collectYamlFiles(contentDir)) {
    const file = path.relative(ROOT, full);
    checked++;

    let parsed: unknown;
    try {
      parsed = yaml.load(fs.readFileSync(full, 'utf-8'));
    } catch (err) {
      findings.push({ file, schema: null, errors: [`YAML parse error: ${(err as Error).message}`] });
      continue;
    }

    const name = classifyDocument(parsed);
    if (!name) {
      findings.push({
        file,
        schema: null,
        errors: ['unrecognized content document (expected praxis/v1 kind or a § 9 profile)'],
      });
      continue;
    }

    if (!validators.has(name)) {
      findings.push({ file, schema: null, errors: [`no derived schema '${name}' in ${SCHEMA_DIR}`] });
      continue;
    }
    const validate = selectValidator(ajv, validators, name, parsed);
    if (!validate(parsed)) {
      findings.push({
        file,
        schema: `${name}.schema.json`,
        errors: (validate.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message}`),
      });
    }
  }
  return { findings, checked };
}

function main(): number {
  const { findings, checked } = validateContentDocs();
  if (findings.length === 0) {
    console.log(`✅ content: ${checked} YAML file(s) valid against ${SCHEMA_DIR}/*.schema.json`);
    return 0;
  }
  console.error(`❌ content: ${findings.length} of ${checked} file(s) invalid:\n`);
  for (const f of findings) {
    console.error(`  ${f.file}${f.schema ? ` → ${f.schema}` : ''}`);
    for (const e of f.errors) console.error(`    → ${e}`);
    console.error();
  }
  return 1;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) process.exit(main());
