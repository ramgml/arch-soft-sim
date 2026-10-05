// Core registration set — the 20 core primitives (data-model § 3 / engine § 4),
// the 17 core metrics (§ 5.2) and the two core objective evaluators (§ 5).
// Registration, never hardcoding: the core knows only registries (§ 9) — the
// run loop dispatches exclusively through them.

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
