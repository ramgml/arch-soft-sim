/**
 * @praxis/schema — Zod schemas and validator for praxis/v1 content.
 *
 * Exports:
 *   - Zod schemas: ScenarioSchema, MetadataSchema, BlockSchema, EdgeSchema, etc.
 *   - TypeScript types: Scenario, Block, Edge, Parameter, ObjectiveItem, etc.
 *   - Catalog data: BLOCK_CATALOG, CORE_METRICS, CORE_CHECK_RULES, etc.
 *   - Mode overlays: paletteForMode, modesForTrack, applyModeDefaults, EditorSession
 *   - Validator: validateScenario
 *   - Check rules: checkDependencyRule, checkContextIsolation, runCheckRule
 *   - Loader: loadScenario, loadPalette, loadTrack, loadContentDir
 *   - Dump: dumpScenario, dumpScenarioYaml, structuralEqual
 */

// ─── Schemas (Zod) ──────────────────────────────────────────────────────────

export {
  ScenarioSchema,
  MetadataSchema,
  BlockSchema,
  EdgeSchema,
  EdgeEndpointSchema,
  ParameterSchema,
  ObjectiveItemSchema,
  MetricObjectiveSchema,
  CheckObjectiveSchema,
  WhenSchema,
  FaultSchema,
} from './schema/scenario.js';

export type {
  Scenario,
  Metadata,
  Block,
  Edge,
  EdgeEndpoint,
  Parameter,
  ObjectiveItem,
  Fault,
  ValidationError,
  ValidationResult,
} from './schema/scenario.js';

// ─── Manifest schemas ───────────────────────────────────────────────────────

export {
  PaletteSchema,
  TrackSchema,
  ExtensionPackSchema,
  BlockPresetSchema,
  ProfileSchema,
  ProfileTermSchema,
} from './schema/manifests.js';

export type {
  Palette,
  Track,
  ExtensionPack,
  BlockPreset,
  Profile,
} from './schema/manifests.js';

// ─── Catalog ────────────────────────────────────────────────────────────────

export {
  BLOCK_CATALOG,
  CORE_METRICS,
  CORE_CHECK_RULES,
  CORE_TRACK_IDS,
  CORE_MODES,
  TRACK_MODES,
  MODE_CATEGORIES,
  FAULT_ACTIONS,
  PARAM_TYPES,
  COMPARATORS,
  CORE_PROFILE_TERMS,
  getBlockEntry,
  isBlockTypeId,
  isNamespacedId,
} from './schema/catalog.js';

export type {
  BlockCatalogEntry,
  BlockCategory,
  Port,
  ParamSpec,
  ParamType,
  CoreMetricId,
  CoreCheckRuleId,
  CoreTrackId,
  CoreMode,
} from './schema/catalog.js';

// ─── Mode overlays (architecture § 3, data-model § 6) ───────────────────────

export {
  paletteForMode,
  paletteDefaultsFor,
  defaultParamsFor,
  modesForTrack,
  allowedModesFor,
  resolveBlockParams,
  applyModeDefaults,
} from './mode.js';
export type { PaletteItem, ParamValue, TrackModesSource } from './mode.js';

// ─── Editor session / mode switcher ─────────────────────────────────────────

export { EditorSession } from './session.js';

// ─── Validator ──────────────────────────────────────────────────────────────

export { validateScenario } from './validator.js';
export type { ValidateOptions } from './validator.js';

// ─── Check rules ────────────────────────────────────────────────────────────

export { checkDependencyRule, checkContextIsolation, runCheckRule } from './check-rules.js';
export type { ContextIsolationParams } from './check-rules.js';

// ─── Loader ─────────────────────────────────────────────────────────────────

export {
  loadYaml,
  loadScenario,
  loadPalette,
  loadTrack,
  loadExtensionPack,
  loadBlockPreset,
  loadProfile,
  loadContentDir,
} from './loader.js';
export type { LoadResult, ContentIndex } from './loader.js';

// ─── Dump / round-trip ──────────────────────────────────────────────────────

export { dumpScenario, dumpScenarioYaml, structuralEqual } from './dump.js';