/**
 * Zod schemas for praxis/v1 scenario documents (data-model § 2, § 5, § 11).
 */
import { z } from 'zod';
import {
  CORE_METRICS,
  CORE_CHECK_RULES,
  CORE_TRACK_IDS,
  CORE_MODES,
  FAULT_ACTIONS,
  PARAM_TYPES,
  COMPARATORS,
  getBlockEntry,
  isBlockTypeId,
  type BlockCatalogEntry,
} from './catalog.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

const kebabCase = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be kebab-case');

/** Metadata.id: kebab-case or namespaced <packId>/<id> */
const entityId = z.string().refine(
  (v) => /^[a-z][a-z0-9-]*$/.test(v) || /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(v),
  { message: 'must be kebab-case or namespaced <packId>/<id>' }
);

// ─── Metadata ───────────────────────────────────────────────────────────────

export const MetadataSchema = z.object({
  id: kebabCase,
  track: z.string().optional(),
  title: z.string(),
  titleRu: z.string().optional(),
  mode: z.string(),
  difficulty: z.number().int().min(1).max(5),
  version: z.number().int().positive(),
});

export type Metadata = z.infer<typeof MetadataSchema>;

// ─── Block params (loose — values can be literal or $binding) ──────────────

const paramValue = z.union([z.number(), z.boolean(), z.string()]);

// ─── Block instance ─────────────────────────────────────────────────────────

export const BlockSchema = z.object({
  id: kebabCase,
  type: z.string(),
  label: z.string().optional(),
  x: z.number(),
  y: z.number(),
  params: z.record(paramValue).default({}),
});

export type Block = z.infer<typeof BlockSchema>;

// ─── Edge endpoint ──────────────────────────────────────────────────────────

export const EdgeEndpointSchema = z.object({
  block: z.string(),
  port: z.string(),
});

export type EdgeEndpoint = z.infer<typeof EdgeEndpointSchema>;

// ─── Edge ───────────────────────────────────────────────────────────────────

export const EdgeSchema = z.object({
  id: kebabCase,
  from: EdgeEndpointSchema,
  to: EdgeEndpointSchema,
  delay: z.number().int().nonnegative().default(0),
});

export type Edge = z.infer<typeof EdgeSchema>;

// ─── Parameter ──────────────────────────────────────────────────────────────

export const ParameterSchema = z.object({
  id: kebabCase,
  label: z.string(),
  type: z.enum(PARAM_TYPES),
  min: z.number().optional(),
  max: z.number().optional(),
  default: z.union([z.number(), z.boolean(), z.string(), z.array(z.string())]),
  step: z.number().positive().optional(),
  enum: z.array(z.string()).optional(),
});

export type Parameter = z.infer<typeof ParameterSchema>;

// ─── Objective: when condition ───────────────────────────────────────────────

export const WhenSchema = z.object({
  param: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
});

// ─── Objective: metric item ──────────────────────────────────────────────────

export const MetricObjectiveSchema = z.object({
  metric: z.string(),
  comparator: z.enum(COMPARATORS),
  threshold: z.number(),
  window: z.number().int().nonnegative().optional(),
});

// ─── Objective: check item ───────────────────────────────────────────────────

export const CheckObjectiveSchema = z.object({
  rule: z.string(),
  params: z.record(z.unknown()).optional(),
});

// ─── Objective item ──────────────────────────────────────────────────────────

export const ObjectiveItemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('metric'),
    when: WhenSchema.optional(),
    metric: MetricObjectiveSchema,
  }),
  z.object({
    kind: z.literal('check'),
    when: WhenSchema.optional(),
    rule: z.string(),
    params: z.record(z.unknown()).optional(),
  }),
]);

export type ObjectiveItem = z.infer<typeof ObjectiveItemSchema>;

// ─── Fault ───────────────────────────────────────────────────────────────────

export const FaultSchema = z.object({
  at: z.number().int().nonnegative(),
  action: z.enum(FAULT_ACTIONS),
  target: z.string(),
  params: z.record(z.unknown()).optional(),
});

export type Fault = z.infer<typeof FaultSchema>;

// ─── Scenario (Level or SandboxScenario) ────────────────────────────────────

export const ScenarioSchema = z.object({
  apiVersion: z.literal('praxis/v1'),
  kind: z.enum(['Level', 'SandboxScenario']),
  metadata: MetadataSchema,
  blocks: z.array(BlockSchema),
  edges: z.array(EdgeSchema),
  parameters: z.array(ParameterSchema).default([]),
  objective: z.array(ObjectiveItemSchema).default([]),
  seed: z.number().int().nonnegative().optional(),
  until: z.union([z.number().int().nonnegative(), z.literal('completion')]).optional(),
  deadline: z.number().int().nonnegative().optional(),
  faults: z.array(FaultSchema).optional(),
});

export type Scenario = z.infer<typeof ScenarioSchema>;

// ─── Validation result ──────────────────────────────────────────────────────

export interface ValidationError {
  path: string;
  rule: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}