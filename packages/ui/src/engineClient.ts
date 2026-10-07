// Main-thread engine client — owns the module Worker and routes FromEngine
// messages to handlers (§ 8.3 run protocol). Worker-level failures (a dead
// worker, a module load error) surface via `Worker.onerror` and are routed to
// the same `error` handler as the worker's own `run:error` report — without it
// a crashed run would leave the store stuck at "running" until a reload.
import type { RunConfig } from '@praxis/engine';
import type { FromEngine } from '@praxis/engine/worker';
import type { EngineErrorMessage, WorkerMessage } from './engine/engine-worker';

export type BatchMsg = Extract<FromEngine, { type: 'metrics:batch' }>;
export type EventsMsg = Extract<FromEngine, { type: 'log:events' }>;
export type EndMsg = Extract<FromEngine, { type: 'run:end' }>;
export type ErrorMsg = EngineErrorMessage;

/** Handlers receive the full § 8.3 message — including `runId`; the protocol
 *  carries it so the store can drop messages of any run but the active one
 *  (see the engine message routing in store.ts). Do not strip it here. */
export interface EngineHandlers {
  batch: (m: BatchMsg) => void;
  events: (m: EventsMsg) => void;
  end: (m: EndMsg) => void;
  /** the engine failed mid-run (thrown primitive) or the worker died */
  error: (m: ErrorMsg) => void;
}

class EngineClient {
  private worker: Worker | null = null;
  private handlers: EngineHandlers | null = null;
  /** the run the worker is (or was last) serving — the runId `onerror` reports */
  private lastRunId = '';

  on(handlers: EngineHandlers): void {
    this.handlers = handlers;
  }

  private ensure(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./engine/engine-worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
        const m = e.data;
        const h = this.handlers;
        if (!h) return;
        if (m.type === 'metrics:batch') h.batch(m);
        else if (m.type === 'log:events') h.events(m);
        else if (m.type === 'run:end') h.end(m);
        else if (m.type === 'run:error') h.error(m);
      };
      // worker script/module failure or an error escaping the worker — report
      // it against the run in flight instead of leaving the UI "running"
      this.worker.onerror = (e: ErrorEvent) => {
        this.handlers?.error({ type: 'run:error', runId: this.lastRunId, error: e.message || 'worker error' });
      };
    }
    return this.worker;
  }

  run(config: RunConfig): void {
    this.lastRunId = config.runId;
    this.ensure().postMessage({ type: 'run:start', payload: config });
  }

  /** Cancel the run in flight (§ 8.3): the engine is synchronous inside its
   *  worker, so the only cancellation is terminating the worker — the next
   *  run() spawns a fresh one. */
  stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

export const engine = new EngineClient();
