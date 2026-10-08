// Scenario schema — docs/data-model.md § 2 (Level), § 11 (SandboxScenario),
// § 2 § Level toggles (named variants), § 5 (parameters & objectives),
// engine § 6 (until/deadline/faults).
// Shape-only rules live here (types, literals, exact fields); cross-field and
// graph rules live in validate.ts (data-model § 6) so error codes stay per § 6.

import { z } from 'zod';
import { CORE_MODES, KEBAB_RE, METRIC_COMPARATORS, PACK_QUALIFIED_RE, PARAM_BINDING_RE } from './catalog.js';

const kebab = z.string().regex(KEBAB_RE, 'kebab-case id expected');
/** Track id: one of the three core tracks or `<packId>/<trackId>` (§ 2 metadata.track). */
const trackId = z.string().refine((s) => KEBAB_RE.test(s) || PACK_QUALIFIED_RE.test(s), 'core track id or <packId>/<trackId> expected');
/** Block type: core catalog id or namespaced pack primitive/preset (§ 2 blocks[].type). */
const blockType = z.string().refine((s) => KEBAB_RE.test(s) || PACK_QUALIFIED_RE.test(s), 'core block id or <packId>/<type> expected');
/** Mode: one of the six core modes or a mode declared by a pack Track manifest (§ 2 metadata.mode). */
const modeId = z.string().refine((s) => CORE_MODES.includes(s) || PACK_QUALIFIED_RE.test(s), 'core mode or <packId>/<modeId> expected');

/** Literal block param value or `$<paramId>` binding (§ 5). Catalog param names are mixed kebab/camel (`rate`, `taskCount`). */
const blockParamValue = z.union([z.number(), z.boolean(), z.string()]);
const blockParams = z.record(z.string().min(1), blockParamValue);

/** § 4: ports are a closed set; an edge connects a source port to a target `in` port. */
const portName = z.enum(['in', 'out', 'fail', 'miss', 'dlq']);
const portRef = z.strictObject({ block: kebab, port: portName });

const edge = z.strictObject({
  id: kebab,
  from: portRef,
  to: portRef,
  delay: z.number().int().min(0).default(0),
});

// ---- § 5 parameters ---------------------------------------------------------

/** `parameters[]` items rendered in the Inspector (§ 5). `label`/`labelRu` are
 *  the en/ru captions of the row (the titleRu precedent — the active UI locale
 *  picks one, a missing `labelRu` falls back to `label`). */
export const scenarioParam = z.strictObject({
  id: kebab,
  label: z.string().min(1),
  labelRu: z.string().min(1).optional(),
  type: z.enum(['int', 'float', 'bool', 'enum']),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  enum: z.array(z.string().min(1)).optional(),
  default: z.union([z.number(), z.boolean(), z.string()]),
}).superRefine((param, ctx) => {
  const add = (message: string, path: string[]) => ctx.addIssue({ code: 'custom', message, path });
  const numeric = param.type === 'int' || param.type === 'float';
  if (param.type === 'bool') {
    for (const field of ['min', 'max', 'step', 'enum'] as const) {
      if (param[field] !== undefined) add(`field "${field}" is only valid for int/float/enum parameters`, [field]);
    }
    if (typeof param.default !== 'boolean') add('default of a bool parameter must be a boolean', ['default']);
    return;
  }
  if (param.type === 'enum') {
    if (!param.enum || param.enum.length === 0) add('enum parameter requires a non-empty "enum" list', ['enum']);
    else if (typeof param.default !== 'string' || !param.enum.includes(param.default)) {
      add('default must be one of the enum values', ['default']);
    }
    for (const field of ['min', 'max', 'step'] as const) {
      if (param[field] !== undefined) add(`field "${field}" is only valid for int/float parameters`, [field]);
    }
    return;
  }
  if (param.type === 'int') {
    for (const field of ['min', 'max', 'step'] as const) {
      if (param[field] !== undefined && !Number.isInteger(param[field])) add(`${field} of an int parameter must be an integer`, [field]);
    }
  }
  if (!numeric) return;
  if (param.type === 'int' && !Number.isInteger(param.default)) add('default of an int parameter must be an integer', ['default']);
  if (param.min !== undefined && param.max !== undefined && param.min > param.max) add('min must be <= max', ['min']);
  const dflt = param.default;
  if (typeof dflt === 'number') {
    if (param.min !== undefined && dflt < param.min) add('default below min', ['default']);
    if (param.max !== undefined && dflt > param.max) add('default above max', ['max']);
  }
});

// ---- § 2 objective ----------------------------------------------------------

/** `when` — the item applies only if parameter `param` equals `value` (§ 2). */
const objectiveWhen = z.strictObject({ param: kebab, value: blockParamValue });

const metricObjective = z.strictObject({
  kind: z.literal('metric'),
  when: objectiveWhen.optional(),
  metric: z.strictObject({
    metric: z.string().min(1),
    comparator: z.enum(METRIC_COMPARATORS as [string, ...string[]]),
    threshold: z.number(),
    window: z.number().int().positive().optional(),
  }),
});

const checkObjective = z.strictObject({
  kind: z.literal('check'),
  when: objectiveWhen.optional(),
  rule: z.string().min(1),
  params: blockParams.optional(),
});

export const objectiveItem = z.discriminatedUnion('kind', [metricObjective, checkObjective]);

// ---- § 2 faults -------------------------------------------------------------

/** Core fault actions (data-model § 2; engine semantics § 6.2). */
export const FAULT_ACTIONS = [
  'partition-start',
  'partition-end',
  'replica-down',
  'replica-up',
  'service-down',
  'service-up',
] as const;

export type FaultAction = (typeof FAULT_ACTIONS)[number];

const fault = z.strictObject({
  at: z.number().int().min(0),
  action: z.enum(FAULT_ACTIONS),
  target: kebab,
  params: z.record(z.string().min(1), blockParamValue).optional(),
});

// ---- § 2 Level toggles ------------------------------------------------------

/** Block upsert of a toggle patch: `id` matches a base block (patch) or is new
 *  (append — then `type`/`x`/`y` are REQUIRED, § 6 rule 7; zod cannot know, so
 *  the cross-field rule lives in validate.ts). `params` REPLACES the block's
 *  params map wholesale; omitted fields keep their authored values. */
const toggleBlockUpsert = z.strictObject({
  id: kebab,
  type: blockType.optional(),
  label: z.string().min(1).optional(),
  params: blockParams.optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

/** One named variant: a patch over the base snapshot (§ Level toggles).
 *  At least one list must change something — an empty variant is meaningless. */
export const levelToggle = z.strictObject({
  id: kebab,
  title: z.string().min(1),
  titleRu: z.string().min(1).optional(),
  blocks: z.array(toggleBlockUpsert).default([]),
  edges: z.array(edge).default([]),
  removeBlocks: z.array(kebab).default([]),
  removeEdges: z.array(kebab).default([]),
}).superRefine((t, ctx) => {
  if (t.blocks.length + t.edges.length + t.removeBlocks.length + t.removeEdges.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'toggle must change at least one block or edge (§ Level toggles)', path: ['blocks'] });
  }
});

// ---- § 2 / § 11 scenario root ----------------------------------------------

const levelMetadata = z.strictObject({
  id: kebab,
  track: trackId,
  title: z.string().min(1),
  titleRu: z.string().min(1).optional(),
  mode: modeId,
  difficulty: z.number().int().min(1).max(5),
  version: z.number().int().min(1),
});

const sandboxMetadata = levelMetadata.omit({ track: true });

const untilSchema = z.union([z.number().int().positive(), z.literal('completion')]);

function scenarioFields() {
  return {
    apiVersion: z.literal('praxis/v1'),
    metadata: z.object({}),
    blocks: z.array(z.strictObject({
      id: kebab,
      type: blockType,
      label: z.string().min(1).optional(),
      x: z.number(),
      y: z.number(),
      params: blockParams.default({}),
    })),
    edges: z.array(edge).default([]),
    parameters: z.array(scenarioParam).default([]),
    objective: z.array(objectiveItem).default([]),
    seed: z.number().int().min(0).optional(),
    until: untilSchema.optional(),
    deadline: z.number().int().positive().optional(),
    faults: z.array(fault).default([]),
  };
}

/** § 2 — `kind: Level`. `toggles` — named variants (§ Level toggles), Level only. */
export const levelSchema = z.strictObject({
  ...scenarioFields(),
  metadata: levelMetadata,
  kind: z.literal('Level'),
  toggles: z.array(levelToggle).default([]),
});

/** § 11 — `kind: SandboxScenario`: same format, no `track` (the sandbox is shared across tracks). */
export const sandboxScenarioSchema = z.strictObject({
  ...scenarioFields(),
  metadata: sandboxMetadata,
  kind: z.literal('SandboxScenario'),
});

export const scenarioSchema = z.discriminatedUnion('kind', [levelSchema, sandboxScenarioSchema]);

export type LevelScenario = z.infer<typeof levelSchema>;
export type SandboxScenario = z.infer<typeof sandboxScenarioSchema>;
export type Scenario = LevelScenario | SandboxScenario;
export type ScenarioBlock = LevelScenario['blocks'][number];
export type ScenarioEdge = LevelScenario['edges'][number];
export type ScenarioParam = z.infer<typeof scenarioParam>;
export type ObjectiveItem = z.infer<typeof objectiveItem>;
export type ScenarioFault = z.infer<typeof fault>;
export type LevelToggle = z.infer<typeof levelToggle>;
export type ToggleBlockUpsert = z.infer<typeof toggleBlockUpsert>;

/** True when the string is a `$<paramId>` binding (§ 5). */
export function isParamBinding(value: string): boolean {
  return PARAM_BINDING_RE.test(value);
}
