# Praxis — Levels

**Status:** normative content, Phase 0. 18 levels; thresholds are fixed design targets here — post-playtesting tuning is Phase 1 work, not a doc change.
Block and port ids come from [data-model.md](data-model.md) § Block catalog; core level win criteria use the 17 core metric ids of [simulation-engine.md](simulation-engine.md) § Metrics engine or the core check rules `dependency-rule` / `context-isolation` of [data-model.md](data-model.md) § Check rules; levels of new tracks MAY additionally use namespaced pack metrics/rules ([data-model.md](data-model.md) § Track and Palette schema). All durations are `µs`.

---

## 1. How to read a level

Each level definition fixes:

- **Topology** — blocks and edges already on the canvas at start; the player edits parameters and topology inside the mode's palette.
- **Win criteria** — objective items (all must hold): metric thresholds and/or check rules.
- **Failure effect** — the modeled behavior the player must observe and explain; the engine supplies the raw events (see event types, engine § 8.2).

Every level belongs to exactly one track; the three core tracks are independent (no gates between them) and share one engine, one canvas and one sandbox. Numbering is per-track (`R` / `S` / `A`). Tracks are not hard-coded: new ones are created from entity palettes and Track manifests ([data-model.md](data-model.md) § Track and Palette schema).

Each level introduces **one new concept and one new trap** inside its track.

---

## 2. Progression table

### Track 1 — Concurrency & Async (R1–R7; modes `concurrency`, `async`, `queues`)

| # | id | mode | objective | new concept | trap |
|---|---|---|---|---|---|
| R1 | `sequential-processing` | concurrency | `completed_tasks` == 1000, `latency_p95` ≤ 60000000 | one execution unit | latency grows linearly with load |
| R2 | `worker-pool` | concurrency | 1000 tasks within `until` = 10000000, `throughput` ≥ 100 | pool, parallelism | workers added beyond the bottleneck give nothing |
| R3 | `races-and-locks` | concurrency | `invariant_violations` == 0 (counter driven to 1000: a lost update = one violation), `completed_tasks` == 1000 | mutex, critical section | lost update vs contention cost of over-locking |
| R4 | `queues-backpressure` | queues | at burst ×5: `drop_rate` == 0, `queue_depth` ≤ capacity | bounded queue, backpressure | drop-tail loses messages; an unbounded queue hides the problem in latency |
| R5 | `event-loop` | async | `event_loop_lag` ≤ 50000 at 200 rps | event loop, cooperative multitasking | one blocking task stalls everything |
| R6 | `deadlock-starvation` | concurrency | run completes (status `completed`, not `deadlock`) within 60000000, `latency_p99` ≤ 5000000 | lock ordering, wait-for graph | AB-BA deadlock; an unfair lock starves low priority |
| R7 | `timeouts-retries-dlq` | queues | at 10% backend errors (≈100 of 1000): `drop_rate` == 0, `dlq_count` ≥ 95 | timeout, backoff, DLQ | retry storm: ×3 load on the backend |

### Track 2 — System Design (S1–S5; mode `system`)

| # | id | mode | objective | new concept | trap |
|---|---|---|---|---|---|
| S1 | `load-balancing` | system | 500 rps: `latency_p95` ≤ 300000 across 4 heterogeneous backends | balancing strategies | round-robin ignores backend speed → hot spot |
| S2 | `caching` | system | `cache_hit_ratio` ≥ 0.8, `latency_p95` ≤ 100000, `staleness` ≤ ttl | cache, TTL, invalidation | stale reads after writes; invalidation race |
| S3 | `sharding-replication` | system | `throughput` ≥ 3000; after losing 1 replica: `invariant_violations` == 0 | shard key, replication factor | hot shard under zipf; async replication loses records at failover |
| S4 | `cascading-failure` | system | during a 30000000 dependency outage: `error_rate` ≤ 0.05, `utilization` ≤ 0.95 (pool not exhausted) | circuit breaker, bulkhead | cascade through pool exhaustion; retry amplification |
| S5 | `consistency-cap` | system | partition 20000000; goal = the chosen contract: linearizable → `staleness` == 0 (availability drops), eventual → `availability` ≥ 0.99 with `staleness` ≤ 5000000 | quorum, eventual consistency | lost update on an async replica |

### Track 3 — Architecture (A1–A5; modes `ddd`, `clean`)

| # | id | mode | objective | new concept | trap |
|---|---|---|---|---|---|
| A1 | `bounded-contexts` | ddd | check `context-isolation` with `maxCrossCallsPerUseCase` = 2 and `minContexts` = 3 over 20 e-commerce domain events | domain events, bounded context | shared-kernel sprawl, chatty contexts |
| A2 | `aggregates-invariants` | ddd | at 50 concurrent order edits: `invariant_violations` == 0 | aggregate boundary, optimistic locking | an invariant crossing the aggregate boundary; a pessimistic lock kills throughput |
| A3 | `ports-adapters` | clean | swapping `PostgresAdapter` for `InMemoryAdapter` without editing domain blocks (level toggle); check `dependency-rule`, `invariant_violations` == 0 | port/adapter, dependency inversion | the domain depends on infrastructure |
| A4 | `dependency-rule` | clean | check `dependency-rule`: 0 violations across 5 layers | dependency direction, layers | a framework import in the domain; a DTO leaking inward |
| A5 | `anti-corruption-layer` | ddd | Orders↔Payments integration at 200 rps: `invariant_violations` == 0 (totals converge, no double charge), check `context-isolation` | ACL, published language | upstream model leakage; double charge on retry |

### Shared: Sandbox

The `sandbox` has no number and is shared by all three tracks — see § 4.

---

## 3. Level details

**Track 1 — Concurrency & Async (R1–R7)**

### R1. `sequential-processing` — Sequential processing

**Topology:** `source` (pattern `constant`, `taskCount` 1000, `rate` exposed) → `worker-pool` (`workers` = 1, `mean` exposed) → `sink`.
**Win:** `completed_tasks` == 1000 and `latency_p95` ≤ 60000000.
**Failure effect:** as `rate` approaches `1e6 / mean`, the queue in front of the single execution unit grows without bound and `latency_p95` climbs linearly — the pipeline is exactly as fast as its one unit.

### R2. `worker-pool` — Worker pool

**Topology:** `source` (`taskCount` 1000) → `queue` → `worker-pool` → `sink`; a `database` (`serviceTime` 200000) sits after the pool; exposed parameters: `workers`, source `rate`, pool `mean`.
**Win:** 1000 tasks completed within `until` = 10000000 and `throughput` ≥ 100.
**Failure effect:** raising `workers` beyond the downstream bottleneck (the `database`) changes nothing: `queue_depth` in front of the database grows, `latency_p95` does not improve — parallelism was added in the wrong place. Worked example of this topology: [data-model.md](data-model.md) § Worked example.

### R3. `races-and-locks` — Races and locks

**Topology:** `source` (`taskCount` 1000) → `worker-pool` (`workers` = 8) → `mutex` (optional at start — absent) → `database` executing read-modify-write on one counter record → `sink`.
**Win:** the counter is driven to 1000: `completed_tasks` == 1000 and `invariant_violations` == 0 (each lost update — two operations reading the same version — is one violation, engine § 4.12).
**Failure effect:** without the mutex, concurrent increments lose updates and the final counter is below 1000, with `invariant_violations` > 0; wrapping the whole pipeline in the mutex instead of the critical section serializes everything — throughput collapses to R1.

### R4. `queues-backpressure` — Queues and backpressure

**Topology:** `source` (pattern `burst`, base rate with `burstSize` ×5 spikes) → `queue` (`overflow` = `drop-tail` at start, `capacity` exposed) → `worker-pool` → `sink`.
**Win:** under burst ×5 load: `drop_rate` == 0 and `queue_depth` ≤ capacity (the player must switch `overflow` to `block` and size `capacity`).
**Failure effect:** with `drop-tail`, spikes silently destroy messages (`drop_rate` > 0); with a huge `capacity` and `block`, nothing is lost but `queue_depth` and latency explode — the problem was hidden, not solved.

### R5. `event-loop` — Event loop

**Topology:** `source` (200 rps) → `event-loop` → `sink`; 1% of tasks carry a synchronous call to a `service` (`latency` = 1000000) executed on the loop.
**Win:** `event_loop_lag` ≤ 50000 at 200 rps.
**Failure effect:** the synchronous call occupies the loop for its full duration (engine § 4.7): heartbeats pile up, `event_loop_lag` spikes above `lagWarning` and every task's latency grows — one blocking task stalls the whole loop. The fix routes blocking work through a `worker-pool` off the loop.

### R6. `deadlock-starvation` — Deadlock and starvation

**Topology:** two streams: `source` A → `worker-pool` → `mutex` A → `mutex` B → `sink`; `source` B (low `meta.priority`) → `worker-pool` → `mutex` B → `mutex` A → `sink`.
**Win:** the run ends with status `completed` (not `deadlock`) within `deadline` = 60000000 and `latency_p99` ≤ 5000000 (config: `until: completion`, `deadline: 60000000`).
**Failure effect:** the original ordering deadlocks (AB-BA): the run ends `deadlock`, diagnostics show the wait-for cycle and participants (engine § 4.6). With `fairness: priority` and wrong priorities, stream B waits past the starvation threshold (flagged `starved`) — an unfair lock starves the low-priority stream.

### R7. `timeouts-retries-dlq` — Timeouts, retries, DLQ

**Topology:** `source` (`taskCount` 1000) → `timeout-retry` (`timeout` = 200000, `retries` = 3) → `service` (`errorRate` = 0.1, error responses arrive after the timeout) → `sink`; `timeout-retry` `dlq` → a second `sink`.
**Win:** at ≈100 backend failures out of 1000: `drop_rate` == 0 and `dlq_count` ≥ 95.
**Failure effect:** because failing responses exceed the timeout, every attempt burns `timeout`: retries multiply backend traffic ×3 (visible as `retries` and backend `utilization`), and exhausted tasks land in the DLQ — the queue that saves the run also exposes the amplification.

**Track 2 — System Design (S1–S5)**

### S1. `load-balancing` — Load balancing

**Topology:** `source` (500 rps) → `load-balancer` → 4 × `service` with `latency` 10000 / 50000 / 100000 / 200000 → `sink`; each backend has its own ingress.
**Win:** at 500 rps: `latency_p95` ≤ 300000.
**Failure effect:** `round-robin` treats unequal backends equally: slow ones build queues (hot spot), `latency_p95` is dictated by the slowest; `least-connections` / `ewma` converge to equal in-flight load and the percentile recovers.

### S2. `caching` — Caching

**Topology:** `source` → `cache` (`hitLatency` 1000, `missLatency` 100000) → `sink`; `cache` `miss` → `database` → back into `cache`; 20% of tasks are writes (`meta.write`); `invalidation` = `ttl` at start.
**Win:** `cache_hit_ratio` ≥ 0.8, `latency_p95` ≤ 100000, `staleness` ≤ ttl.
**Failure effect:** `staleness` is measured against the record's last write at the origin (engine § 4.11) — a write stream that never reaches the origin leaves every served entry stale: `staleness` blows the ttl budget while `cache_hit_ratio` still looks healthy. Write-through prevents it — writes routed through the `cache` commit at the origin and refresh the entry. The `invalidation` lever still trades off: `ttl` expires entries silently at `ttl` age; `explicit` (write emits a `domain-event` with `meta.invalidate`) closes the stale window deterministically but exposes the invalidation race: an invalidation arriving mid-miss re-caches stale data.

### S3. `sharding-replication` — Sharding and replication

**Topology:** `source` (3000 rps target) → `database` (`shards` = 4, `replicas` = 2, `keyDistribution` exposed, `replication` = `async` at start) → `sink`; fault: `replica-down` at a fixed `at` after steady state.
**Win:** `throughput` ≥ 3000 in steady state; after losing 1 replica: `invariant_violations` == 0.
**Failure effect:** under `zipf`, one shard takes the majority of keys — its queue grows while others idle (hot shard); with `replication: async`, writes acked by the leader but not applied by the surviving replica at failover are lost (`invariant-violation` events, engine § 6.2); `sync` replication removes the losses and costs latency.

### S4. `cascading-failure` — Cascading failure

**Topology:** `source` → `worker-pool` (bulkhead) → `circuit-breaker` → `service` (the dependency) → `sink`; faults: `service-down` at T, `service-up` at T + 30000000.
**Win:** during the outage: `error_rate` ≤ 0.05 and `utilization` ≤ 0.95 (the pool is not exhausted).
**Failure effect:** without the breaker, every call burns a pool unit for the full timeout — the pool exhausts, the whole pipeline stalls (cascade), and retry amplification multiplies the load; with correct `errorRateThreshold` / `cooldown` / `halfOpenProbes`, the breaker opens, fails fast, probes recover the dependency (`breaker-open` → `breaker-half-open` → `breaker-close` in the log).

### S5. `consistency-cap` — Consistency and CAP

**Topology:** `source` (writes+reads) → `database` (`replicas` = 3, `replication` bound to a player parameter `strat` = `sync | async`) → `sink`; faults: `partition-start` at T, `partition-end` at T + 20000000 (majority keeps serving, minority isolated — engine § 6.2).
**Win (player-chosen contract, `when`-conditioned objectives):** `strat: sync` (linearizable) → `staleness` == 0 (availability drops while the minority is isolated); `strat: async` (eventual) → `availability` ≥ 0.99 and `staleness` ≤ 5000000.
**Failure effect:** the naive `async` setup loses an update on an isolated replica that kept accepting writes (`invariant_violations` > 0 on resync) — the price of availability is a consistency window; `sync` pays with rejected operations during the partition.

**Track 3 — Architecture (A1–A5)**

### A1. `bounded-contexts` — Bounded contexts

**Topology:** 20 `domain-event` blocks of an e-commerce flow (ordering, payment, shipping, inventory, notifications) pre-placed on the canvas, unconnected; the player groups them into ≥ 3 `bounded-context`s and connects contexts only via `domain-event` / `port`.
**Win:** check `context-isolation` with `maxCrossCallsPerUseCase` = 2 and `minContexts` = 3.
**Failure effect:** the naive layout puts everything in one context or wires cross-context calls directly — the validator lists the violating edges; chatty contexts (more than 2 transitions per use case) show up as the same violation list, making the "shared kernel sprawl" visible.

### A2. `aggregates-invariants` — Aggregates and invariants

**Topology:** `source` (pattern `burst`, `burstSize` = 50 concurrent edits of one order) → `aggregate` (`optimistic` = `true`, `maxRetries` exposed) → `sink`.
**Win:** at 50 concurrent edits: `invariant_violations` == 0.
**Failure effect:** edits that bypass the aggregate boundary (level-start wiring) lose updates on the order total; replacing optimistic locking with a pessimistic `mutex` in front of the aggregate zeroes violations but collapses `throughput` — the invariant is protected at the cost of the critical section.

### A3. `ports-adapters` — Ports and adapters

**Topology:** `source` → `port` (`OrdersRepo`) → `adapter` (`name: PostgresAdapter`, `direction: driven`) → `database` → `sink`; the domain side references only the `port`. Level toggle ([data-model.md](data-model.md) § Level toggles): swap the adapter binding to `InMemoryAdapter` (same `port`, different `adapter` block).
**Win:** after the swap, run passes with check `dependency-rule` (0 violations) and `invariant_violations` == 0; domain blocks untouched.
**Failure effect:** the level-start wiring contains a direct edge from a domain block to the `database` side, bypassing the `port` — `dependency-rule` lists it; after the swap that wiring breaks (the in-memory adapter has no database), showing what "the domain depends on infrastructure" costs.

### A4. `dependency-rule` — Dependency rule

**Topology:** a pre-built 5-`layer` application (`level` 0 UI → 4 domain) with 3 deliberately wrong edges: a framework `adapter` called from the domain layer, a DTO edge crossing inward, an edge from `layer` 2 to `layer` 3.
**Win:** check `dependency-rule` reports 0 violations across the 5 layers (the player re-routes edges: everything points inward/downward).
**Failure effect:** the validator highlights the violating edges on every edit — the "framework import in the domain" and "DTO leaking inward" are visible as edges against the allowed direction before any run.

### A5. `anti-corruption-layer` — Anti-corruption layer

**Topology:** two `bounded-context`s, Orders and Payments, each with its own `aggregate`; integration at 200 rps: Orders → `port` → ACL `adapter` → `domain-event` (published language) → Payments; a `timeout-retry` wraps the call.
**Win:** `invariant_violations` == 0 (order and payment totals converge; no double charge) and check `context-isolation` passes at 200 rps.
**Failure effect:** connecting the contexts directly leaks the upstream model (validator lists the edges); a retried charge without an idempotency key in the ACL produces a double charge — `invariant_violations` counts it, and the Gantt shows the retry that caused it.

---

## 4. Sandbox

`sandbox` — free design, shared across all three tracks:

- The player builds any graph, declares their own `parameters`, and defines the objective themselves (the objective editor supports both `kind: metric` and `kind: check`); `mode` is any of the six; `seed` MAY be set by the player ([data-model.md](data-model.md) § SandboxScenario).
- Before declaring victory, the player walks the **architecture heuristics checklist**:

1. **Is there backpressure?** — where does load wait when the consumer is slower than the producer (`queue` `overflow: block`, `channel`, `rate-limiter`)?
2. **What degrades first?** — which block hits its limit first under growing load (`queue_depth`, `utilization`)?
3. **Where is the blast radius?** — what does one failed dependency take down (`circuit-breaker`, bulkhead, isolation)?
4. **Which invariant is protected?** — what must never be violated (`invariant_violations` == 0), and which mechanism protects it (`aggregate`, `mutex`, `sync` replication)?
5. **What becomes the bottleneck at ×10 load?** — re-run with ×10 source `rate` and find the new limiting block.
