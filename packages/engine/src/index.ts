// Engine entry — registers the 20 core primitives (§ 4) and re-exports the
// run API. Registration, never hardcoding: the core knows only registries (§ 9).

import { MetricRegistry, ObjectiveEvaluatorRegistry, PrimitiveRegistry } from './registries.js';
import { registerAllMetrics } from './metrics.js';
import { registerObjectiveEvaluators } from './objectives.js';
import { channel, mutex, sink, source, workerPool } from './primitives/concurrency.js';
import { queue, rateLimiter, timeoutRetry } from './primitives/queues.js';
import { circuitBreaker, cache, database, eventLoop, loadBalancer, service } from './primitives/system.js';
import { adapter, aggregate, boundedContext, domainEvent, layer, port } from './primitives/structural.js';

export function createRegistries(): {
  primitives: PrimitiveRegistry;
  metrics: MetricRegistry;
  evaluators: ObjectiveEvaluatorRegistry;
} {
  const primitives = new PrimitiveRegistry();
  for (const p of [source, sink, workerPool, channel, mutex, queue, timeoutRetry, rateLimiter, eventLoop, loadBalancer, cache, database, circuitBreaker, service, boundedContext, aggregate, domainEvent, port, adapter, layer]) {
    primitives.register(p.typeId, p);
  }
  const metrics = registerAllMetrics(new MetricRegistry());
  const evaluators = registerObjectiveEvaluators(new ObjectiveEvaluatorRegistry());
  return { primitives, metrics, evaluators };
}

export { runScenario } from './run.js';
export type { RunConfig, RunResult, RunStatus, ObjectiveResult, DeadlockDiagnostics } from './run.js';
export { EventLog, CORE_EVENT_TYPES } from './events.js';
export type { LogEvent } from './events.js';
export type { Task, TaskKind, TaskState } from './task.js';
export { createRng } from './rng.js';
export type { Rng } from './rng.js';
export { scanForNondeterminism } from './registries.js';
export type { ObjectiveCheckDetail, ObjectiveEvalResult } from './registries.js';
export { createMetricsState } from './metrics.js';
