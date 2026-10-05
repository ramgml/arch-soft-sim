// Engine Web Worker entry — serves one run per `run:start` (§ 8.3).
// Host: post to self; now() = performance.now() (wall clock is transport-only, VT-2).
import { serveRun } from '@praxis/engine/worker';
import type { FromEngine, ToEngine } from '@praxis/engine/worker';

const host = {
  post: (message: FromEngine) => (self as unknown as Worker).postMessage(message),
  now: () => performance.now(),
};

self.onmessage = (e: MessageEvent<ToEngine>) => {
  if (e.data?.type === 'run:start') serveRun(e.data.payload, host);
};
