// Engine Web Worker entry — serves one run per `run:start` (§ 8.3).
// Host: post to self; now() = performance.now() (wall clock is transport-only, VT-2).
// A failing primitive (e.g. a pack block, data-model § 8) throws inside the
// synchronous serveRun — the worker must NOT die silently and leave the UI
// stuck at "running": the failure is reported as `run:error` and the client
// resets the run state (RunControls shows the localized message).
import { serveRun } from '@praxis/engine/worker';
import type { FromEngine, ToEngine } from '@praxis/engine/worker';

/** § 8.3 extension: the worker-side failure report (thrown engine error or a
 *  dead worker surfaced via `Worker.onerror` on the client side). Carries the
 *  runId of the run that failed so the store can route it like any message. */
export type EngineErrorMessage = { type: 'run:error'; runId: string; error: string };

/** Everything the engine worker may post — the protocol plus its failure report. */
export type WorkerMessage = FromEngine | EngineErrorMessage;

const host = {
  post: (message: WorkerMessage) => (self as unknown as Worker).postMessage(message),
  now: () => performance.now(),
};

self.onmessage = (e: MessageEvent<ToEngine>) => {
  if (e.data?.type !== 'run:start') return;
  try {
    serveRun(e.data.payload, host);
  } catch (err) {
    (self as unknown as Worker).postMessage({
      type: 'run:error',
      runId: e.data.payload.runId,
      error: err instanceof Error ? err.message : String(err),
    } satisfies EngineErrorMessage);
  }
};
