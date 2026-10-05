// Per-level hint box text — "how to win" lines derived from docs/levels.md
// win criteria / failure effects. Sandbox has none.
export const LEVEL_HINTS: Record<string, string> = {
  'sequential-processing':
    'One worker: keep utilization below 1 — make rate × mean < 1 (e.g. 5 tasks/s at 100 µs·10⁵ service). All 1000 tasks then complete with p95 ≤ 60 s.',
  'worker-pool':
    'Parallelism beats the queue: raise `workers` (16+) so the pool drains 1000 tasks within the 10 s bound at throughput ≥ 100/s.',
  'races-and-locks':
    'Concurrent read-modify-write loses updates (invariant_violations > 0). Serialize counter updates: insert a `mutex` between the pool and the database so all 1000 increments land.',
  'queues-backpressure':
    'Bursts ×5 overflow a drop-tail queue. Switch `overflow` to `block` (and size `capacity` ≥ 64) so nothing is dropped: drop_rate == 0.',
  'event-loop':
    'Blocking sync calls stall the loop. Set `blocking-share` to 0 so event_loop_lag stays ≤ 50 ms at 200 rps.',
  'deadlock-starvation':
    'The two streams take the mutexes in opposite orders (AB-BA deadlock). Rewire stream B to cross them in the SAME order as A (pool-b → mutex-a → mutex-b → snk-b); the run must complete (not deadlock) with p99 ≤ 5 ms.',
  'timeouts-retries-dlq':
    'The backend fails ~10% of calls. Keep the retry loop wired (svc fail → timeout-retry in) so drop_rate == 0, and make sure exhausted tasks dead-letter: dlq_count ≥ 95.',
};
