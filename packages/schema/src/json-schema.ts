// JSON Schema derivation — T402. The schemas in content/schemas/ are DERIVED
// from the zod schemas (which transcribe docs/data-model.md § 2/§ 8/§ 9/§ 12),
// never hand-written: `pnpm run gen-schemas` regenerates them deterministically
// and the generated files are committed, so schema drift fails `git diff`.
// Cross-field refinements (§ 6 rules) are not expressible in JSON Schema —
// they stay in validate.ts and the content loader.

import { toJSONSchema, ZodType } from 'zod';
import { scenarioSchema } from './scenario.js';
import {
  blockPresetSchema,
  extensionPackSchema,
  languageProfileSchema,
  paletteSchema,
  trackSchema,
} from './manifests.js';

/** One derived schema file, committed to `content/schemas/<file>`. */
export interface DerivedSchema {
  file: string;
  schema: ZodType;
}

/** Derivation list is ordered — output is byte-identical across runs. */
export const DERIVED_SCHEMAS: readonly DerivedSchema[] = [
  { file: 'scenario.schema.json', schema: scenarioSchema },
  { file: 'palette.schema.json', schema: paletteSchema },
  { file: 'track.schema.json', schema: trackSchema },
  { file: 'extension-pack.schema.json', schema: extensionPackSchema },
  { file: 'block-preset.schema.json', schema: blockPresetSchema },
  { file: 'profile.schema.json', schema: languageProfileSchema },
];

/** Renders one schema as stable JSON: 2-space indent, trailing newline. */
export function renderJsonSchema(schema: ZodType): string {
  const json = toJSONSchema(schema, { io: 'input', reused: 'ref', target: 'draft-7' });
  return JSON.stringify(json, null, 2) + '\n';
}

/** Renders every derived schema; gen-schemas writes these to content/schemas/. */
export function renderDerivedSchemas(): { file: string; json: string }[] {
  return DERIVED_SCHEMAS.map(({ file, schema }) => ({ file, json: renderJsonSchema(schema) }));
}
