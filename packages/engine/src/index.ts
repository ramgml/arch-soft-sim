// @praxis/engine — deterministic simulation core (Praxis Phase 1).
// Pure TS: no DOM, no wall clock inside a run (VT-2). See
// docs/simulation-engine.md for the normative semantics.

export { createRegistries } from './core.js';
export { runScenario } from './run.js';
export type { RunConfig, RunResult, RunStatus, RunOptions, ObjectiveResult, DeadlockDiagnostics } from './run.js';
export { EventLog, CORE_EVENT_TYPES } from './events.js';
export type { LogEvent, CoreEventType } from './events.js';
export type { Task, TaskKind, TaskState, TerminalState } from './task.js';
export { createRng } from './rng.js';
export type { Rng } from './rng.js';
export {
  PrimitiveRegistry,
  MetricRegistry,
  ObjectiveEvaluatorRegistry,
  scanForNondeterminism,
} from './registries.js';
export type {
  RegisteredPrimitive,
  PrimitiveCtx,
  PrimitiveState,
  RunEvent,
  CtxServices,
  RecordStore,
  MetricAccumulator,
  MetricEnv,
  ObjectiveEvaluator,
  ObjectiveEnv,
  ObjectiveItemView,
  ObjectiveValue,
  PresetDecl,
} from './registries.js';
export { createMetricsState, recordEvent, registerAllMetrics } from './metrics.js';
export type { MetricsState } from './metrics.js';
export { registerObjectiveEvaluators } from './objectives.js';
export { serveRun, METRICS_BATCH_INTERVAL_MS } from './worker.js';
export type { EngineHost, FromEngine, ToEngine } from './worker.js';
