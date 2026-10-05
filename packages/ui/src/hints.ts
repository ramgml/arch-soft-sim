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
  'load-balancing':
    'Four heterogeneous backends sit behind one balancer, each behind its own queue. At the authored 60 tasks/s even the 80 ms backend keeps up and queue depth stays bounded — raise `rate` and the round-robin hot spot shows up as queue depth and p95 latency (the S1 trap). Try `strategy: least-connections` or more `workers`.',
  'cache-heat':
    'One hot key at 200 reads/s. Cold-start misses pile up on the origin path until the cache heats; after that cache_hit_ratio → 1 and staleness stays under the write gap. Shrink `ttl` to watch the cache go cold and the miss queue fill again.',
  'circuit-breaker-trip':
    'The dependency goes down at 1 s and recovers at 2.5 s. The breaker trips on the failure window, fails fast while open, half-opens on cooldown and closes after three good probes — the trip and the recovery are visible as breaker state in the run inspector.',
  caching:
    'Writes served from the cache never reach the origin, so staleness grows past the ttl budget. Route the write stream to the Origin database (delete the `src-w → cache` edge, wire `src-w → Origin`) so every write commits at the origin: cache_hit_ratio stays ≥ 0.8, p95 ≤ 100000, staleness ≤ ttl. (A shorter `ttl` also bounds staleness — at the cost of the hit ratio.)',
  'sharding-replication':
    'The failover drops replica 1 of shard 0 while the writes keep flowing. Under `zipf` each write draws its shard from the run — writes keep landing on the lost replica and every one is a lost write (invariant_violations > 0). Pin the shard key with `key-distribution: uniform` so the record writes stay off the failed shard: invariant_violations == 0 at throughput ≥ 3000.',
  'cascading-failure':
    'The dependency is down for 30 s; during the outage error_rate ≤ 0.05 and utilization ≤ 0.95 must hold. Size the bulkhead (`workers` ≥ 2) so the pool is not saturated, and shrink the breaker `window` so its trailing error rate actually sees the outage — a 60 s window dilutes it with pre-outage successes, the breaker stays closed, and every call burns a pool unit on the dead dependency.',
  'consistency-cap':
    'Pick the contract with `strat`. sync (linearizable): staleness == 0 — writes reject on the isolated minority during the partition and availability visibly drops. async (eventual): availability ≥ 0.99 with staleness ≤ 5000000 — the request stream survives the split at the price of a consistency window.',
  'bounded-contexts':
    'All 20 flow stickers sit in one shared kernel — `context-isolation` fails `minContexts` = 3. Group them into ≥ 3 bounded contexts and connect the contexts only through `domain-event` / `port` blocks (a use case may cross at most 2 context boundaries).',
  'aggregates-invariants':
    'The legacy edits bypass the Order aggregate and lose updates on the total (invariant_violations > 0). Route EVERY edit through the aggregate boundary so its invariant is protected: invariant_violations == 0.',
  'ports-adapters':
    'The level-start wiring calls outward — `dependency-rule` lists the edges (domain → port, port → adapter). Flip the Variant toggle to `InMemoryAdapter`: the driven adapter moves in front of the same OrdersRepo port, the dependency turns inward and the database leaves with the old binding — 0 violations and invariant_violations == 0, domain blocks untouched.',
  'dependency-rule':
    'Three edges point against the allowed direction (a domain → port call, a port → adapter call, a layer depending upward). Re-route everything inward/downward — `dependency-rule` must report 0 violating edges.',
  'anti-corruption-layer':
    'The ACL feeds the Payments aggregate directly — `context-isolation` lists the edge. Meet the other context through the published language: route the call via the PaymentRequested `domain-event` so invariant_violations == 0 at 200 rps.',
  // agent-lab extension pack (§ 8) — keyed by the global level id
  'agent-lab/agent-basics':
    'One LangChain agent (a single AgentExecutor loop): keep utilization below 1 — rate × agent step time < 1 (10 tasks/s at 100 ms). All 1000 tasks then complete with p95 ≤ 60 s.',
  'agent-lab/graph-flow':
    'Blocking tool calls stall the LangGraph flow (1% × 1e6 µs saturates the loop: lag ≫ 50 ms). Set `blocking-share` to 0 so event_loop_lag stays ≤ 50 ms at 200 rps.',
  'agent-lab/crew-scaling':
    'Three role agents at 100 ms per LLM step cap the crew at 30 tasks/s — the 10 s bound hits first. Cut `step-time` (≤ 25 ms, a faster model tier) so the crew drains all 1000 tasks: throughput ≥ 100/s.',
  'agent-lab/handoff-pipeline':
    'Planner → handoff queue → crew. At the authored rates the single planner (10 steps/s) keeps up and the 200-task budget lands inside the 60 s p95. Raise `rate` past 10 to watch the planner become the bottleneck while the queue (overflow: block) absorbs the burst.',
};
