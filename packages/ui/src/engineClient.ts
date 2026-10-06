// Main-thread engine client — owns the module Worker and routes FromEngine
// messages to handlers (§ 8.3 run protocol).
import type { RunConfig } from '@praxis/engine';
import type { FromEngine } from '@praxis/engine/worker';

export type BatchMsg = Extract<FromEngine, { type: 'metrics:batch' }>;
export type EventsMsg = Extract<FromEngine, { type: 'log:events' }>;
export type EndMsg = Extract<FromEngine, { type: 'run:end' }>;

/** Handlers receive the full § 8.3 message — including `runId`; the protocol
 *  carries it so the store can drop messages of any run but the active one
 *  (see the engine message routing in store.ts). Do not strip it here. */
export interface EngineHandlers {
  batch: (m: BatchMsg) => void;
  events: (m: EventsMsg) => void;
  end: (m: EndMsg) => void;
}

class EngineClient {
  private worker: Worker | null = null;
  private handlers: EngineHandlers | null = null;

  on(handlers: EngineHandlers): void {
    this.handlers = handlers;
  }

  private ensure(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./engine/engine-worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<FromEngine>) => {
        const m = e.data;
        const h = this.handlers;
        if (!h) return;
        if (m.type === 'metrics:batch') h.batch(m);
        else if (m.type === 'log:events') h.events(m);
        else if (m.type === 'run:end') h.end(m);
      };
    }
    return this.worker;
  }

  run(config: RunConfig): void {
    this.ensure().postMessage({ type: 'run:start', payload: config });
  }
}

export const engine = new EngineClient();
