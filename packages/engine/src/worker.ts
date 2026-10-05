// § 8.3 — Web Worker protocol entry. Transport throttling of metrics:batch
// (10 Hz wall time) lives HERE, not in the engine: it MUST NOT affect the
// event log or the final authoritative metrics batch (§ 6.1, § 8.3).
// The engine is synchronous; interim batches are produced by an onProgress
// observer and throttled by wall time — the same triple still replays
// bit-for-bit (VT-2: real time only in transport throttling).

import { RunConfig, RunResult, runScenario } from './run.js';
import { createRegistries } from './core.js';

export type ToEngine = { type: 'run:start'; payload: RunConfig };
export type FromEngine =
  | { type: 'metrics:batch'; runId: string; simTime: number; metrics: Record<string, number> }
  | { type: 'log:events'; runId: string; events: unknown[] }
  | { type: 'run:end'; runId: string; status: string; diagnostics?: unknown; objectives: unknown[] };

export interface EngineHost {
  post(message: FromEngine): void;
  /** wall clock — transport throttling only (VT-2) */
  now(): number;
}

export const METRICS_BATCH_INTERVAL_MS = 100; // 10 Hz

/** Serves one run:start synchronously; interim metrics batches are throttled
 *  to 10 Hz wall time, the final authoritative batch precedes run:end. */
export function serveRun(config: RunConfig, host: EngineHost): RunResult {
  const { primitives, metrics, evaluators } = createRegistries();
  let lastFlush = host.now();

  const result = runScenario(config, primitives, metrics, evaluators, {
    onProgress: (simTime, metricsSnapshot) => {
      const t = host.now();
      if (t - lastFlush >= METRICS_BATCH_INTERVAL_MS) {
        lastFlush = t;
        host.post({ type: 'metrics:batch', runId: config.runId, simTime, metrics: metricsSnapshot });
      }
    },
  });

  // the final authoritative metrics batch (simTime = end time) precedes run:end
  host.post({ type: 'metrics:batch', runId: result.runId, simTime: result.simTime, metrics: result.metrics });
  host.post({ type: 'log:events', runId: result.runId, events: result.log.all() as unknown[] });
  host.post({
    type: 'run:end',
    runId: result.runId,
    status: result.status,
    diagnostics: result.diagnostics,
    objectives: result.objectives,
  });
  return result;
}
