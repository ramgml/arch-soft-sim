# Praxis — Simulation Engine Specification

**Status:** normative, Phase 0.
**Scope:** the simulation core of the Praxis platform. Together with [data-model.md](data-model.md) (scenario schema, block catalog, profiles) this document contains everything required to implement the engine without making new design decisions.

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY** in this document are to be interpreted as described in RFC 2119.

Time literals use the unit `µs` (integer microseconds). Related documents: [architecture.md](architecture.md) — platform architecture; [data-model.md](data-model.md) — scenario schema and block catalog; [levels.md](levels.md) — level content; [glossary.md](glossary.md) — terminology mapping.

---

## 1. Terminology

Fixed vocabulary. These terms and no synonyms are used across all Praxis documents, code identifiers, metrics and UI strings.

- **virtual time** — discrete simulation time, an integer number of microseconds (`µs`). The only clock inside a run.
- **execution unit** — the smallest worker abstraction inside a `worker-pool` block; processes at most one task at a time. A language profile renames it (goroutine / Thread / Task), the semantics do not change.
- **run** — one execution of a scenario: a triple (scenario snapshot, parameter overrides, `seed`) evaluated by the engine, producing an event log and metrics.
- **scenario** — a directed graph of blocks and edges plus parameters, objectives and optional faults; see [data-model.md](data-model.md).
- **block** — a node of the scenario graph; an instance of one block type from the core catalog of 20 types (extensions register more, § 9).
- **edge** — a directed connection between a source block port and a target block port, with propagation `delay` in `µs` (default 0).
- **objective** — a victory criterion evaluated at the end of a run; see Metrics engine and [data-model.md](data-model.md) (§ Parameters & objectives).
- **language profile** — a UI-level mapping of abstraction ids to per-language terms and hints. A profile MUST NOT change engine semantics in any way.
- **wave** — the maximal sequence of events sharing the same `time` value and executed consecutively.
- **task** — the single entity that flows through the graph; see § 8.
- **event log** — the total ordered sequence of log events of a run, identified by `seq`; the input for playback, Gantt and wait-for graph views.
- **registry** — an engine-level extension point: `PrimitiveRegistry`, `MetricRegistry`, `ObjectiveEvaluatorRegistry` (§ 9).

---

## 2. Virtual time & scheduler

- **VT-1** — virtual time is an integer number of `µs`, represented by a plain JS `number`. The safe-integer range (±2⁵³−1 ≈ 9·10¹⁵ `µs` ≈ 285 years) is sufficient; the engine MUST NOT use floats or fractional `µs`.
- **VT-2** — the wall clock of the runtime MUST NOT enter the model: no `Date.now()`, no `performance.now()`, no timeouts. Real time appears only in the UI playback layer and in transport throttling (§ 8), never in simulation results.
- **SCH-1** — a run has exactly one scheduler: a single binary **min-heap** with key `(time, seq)`.
- **SCH-2** — `seq` is a monotonically increasing event sequence number assigned at schedule time. Events with equal `time` are executed in scheduling order (**FIFO**).
- **SCH-3** — an event handler MAY schedule new events, including with the same `time`; such events receive a larger `seq` and are executed **later in the current wave** (they cannot starve the wave: `seq` is finite per wave).
- **SCH-4** — the run loop: pop the minimal event, advance virtual time to its `time` (virtual time never decreases), execute its handler. An empty heap or a reached `until` bound ends the run (§ 6).
- **SCH-5** — scheduling an event in the past (time < current virtual time) MUST be rejected as an engine invariant violation; handlers schedule at `>= now`.

---

## 3. Determinism contract

- **DET-1** — a run is the triple **(scenario snapshot, parameter overrides, `seed`)**. The same triple MUST produce an identical event log and identical final metrics on any machine, at any time. Fault injection (`faults`) is part of the scenario snapshot and therefore deterministic. A level `toggles` choice ([data-model.md](data-model.md) § Level toggles) resolves to a snapshot **before** the run starts — the run triple carries the applied variant like any other scenario snapshot, so replay is unaffected.
- **DET-2** — all randomness comes from **one PCG32 PRNG** per run, seeded by `seed`. The order of value draws MUST equal the order of handler execution. Derived draws (fixed order, fixed formulas):
  - `u32()` — raw 32-bit draw;
  - `unit()` = `u32() / 2³²` — uniform in `[0, 1)`;
  - `uniform(a, b)` = `a + (b − a) · unit()`;
  - `exponential(mean)` = `−ln(1 − unit()) · mean`;
  - `bimodal(mean, spread)` — `uniform(mean − spread, mean)` with probability 0.5, else `uniform(mean, mean + spread)`.
- **DET-3** — forbidden inside a run: wall clock, `Math.random`, `Date`, `performance`, any I/O; iteration in hash order. Collections MUST be iterated in declared/insertion order; arrays in declared order. (JS `Map`/`Set` iterate in insertion order and are allowed.)
- **DET-4** — replay: because of DET-1, a run can be replayed and shared: URL = scenario snapshot + params + seed (see [architecture.md](architecture.md), § Determinism & sharing).
- **DET-5** — the event log `seq` values and final metrics are part of the contract: two conforming implementations given the same triple MUST agree on them.

---

## 4. Primitive semantics

Semantics per block type. Block ids, ports and parameter names are literals from the core catalog in [data-model.md](data-model.md) § Block catalog — exactly these 20 **core** types exist; new domains MAY register additional namespaced types `<packId>/<type>` via `PrimitiveRegistry` (§ 9) with the same task semantics (§ 8.1). All `µs` parameters are integers.

### 4.1 `source`

- Generates tasks on a schedule; each task is a record `{id, createdAt, kind, meta}` (§ 8.1) with creation time = virtual time of generation.
- Patterns (`pattern`): `constant` — one task every `1e6 / rate` `µs`; `poisson` — exponential inter-arrival `exponential(1e6 / rate)`; `burst` — `burstSize` tasks simultaneously, then idle until the next burst tick (`1e6 / rate` between burst starts); `ramp` — rate grows linearly from `rate/2` to `rate` over the run.
- Generation stops after `taskCount` tasks. A `source` MUST NOT be dropped by backpressure itself: if its egress cannot accept a task (see `queue` overflow `block`), the next generation event waits (the pending task holds the source; arrival times shift — this is the modeled backpressure effect).
- Meta stamping: `key` ≠ "" puts `meta.key` on every task (a shared record, e.g. the counter of `races-and-locks`); `writeShare` marks the task `meta.write` with that probability; `blockingShare`/`blockingUs` stamp `meta.blockingUs` — the modeled synchronous call that occupies an `event-loop` for its full duration (§ 4.7). Draw order is scenario-fixed (DET-2): `writeShare` draw, then `blockingShare` draw.

### 4.2 `sink`

- Consumes a task, records its latency (`createdAt → now`) into the latency histogram, emits `task-completed`.

### 4.3 `worker-pool`

- `workers` execution units; each processes **at most one task at a time**.
- Service time distributions (`dist`): `constant` (`mean`), `uniform` (`uniform(mean − spread, mean + spread)`), `exponential` (`exponential(mean)`), `bimodal` (`bimodal(mean, spread)`).
- Speedup ≈ `min(N, source parallelism)`; tasks beyond the busy units accumulate in the pool's ingress (its `in` port merge queue). All units draw service times from the run PRNG in execution order.
- The `fail` port routes tasks whose service failed (only when composed with faulted downstreams); unconnected `fail` → terminal `failed`.

### 4.4 `queue`

- Bounded FIFO buffer, `capacity` slots. Arrival order across multiple producers = `(time, seq)` of arrival events.
- Overflow policies (`overflow`), when the buffer is full:
  - `block` — **backpressure**: the producer task waits (state `waiting`) until a slot frees; no loss;
  - `drop-new` — the arriving task is rejected: terminal `dropped`, `drop_rate` counts it;
  - `drop-tail` — the longest-waiting queued task (head of the buffer, next to dequeue) is evicted: terminal `dropped`; the arriving task is enqueued;
  - `fail` — the arriving task ends terminal `failed` (counts into `error_rate`, not `drop_rate`).
- `dropped` tasks arise **only** from this block's overflow policy (invariant; § 8.1).

### 4.5 `channel`

- `capacity = 0` — **rendezvous**: a send waits (state `waiting`) until a receiver is ready at the same instant; value and wake-up happen in one wave.
- `capacity > 0` — buffered channel: behaves as `queue` with overflow `block` (full channel = backpressure). Channels never drop.

### 4.6 `mutex`

- Exclusive ownership. A task acquires the mutex, holds it for `holdTime` `µs`, releases. Wait queue policy (`fairness`): `fifo` — strict arrival order; `priority` — highest `meta.priority` first, ties by `seq`.
- **Starvation**: a task waiting longer than `10 × holdTime` MUST be flagged: the engine emits a second `task-waiting` log event for it with `data: {starved: true, waited: <µs>}`.
- **Multi-`out` routing**: a mutex MAY declare multiple `out` edges (shared-lock topologies, level `deadlock-starvation`). Ownership and forwarding are independent: acquiring forwards the task immediately, while the lock stays held for `holdTime` µs. `in` and `out` edges are **paired by declaration order**: a task that arrived by the k-th `in` edge leaves by the k-th `out` edge (the last one if k exceeds the out-degree). Each stream thus returns along its own path, and two streams can cross the same locks in opposite orders (AB-BA, levels R6) without violating the port conventions of [data-model.md](data-model.md) § 4. The pairing is static graph data — deterministic by construction (DET-2).
- **Deadlock detection**: waits form a wait-for graph: task T₁ → task T₂ if T₁ waits for a resource (mutex, rendezvous counterpart) whose progress depends on T₂. After every transition into `waiting`, the engine checks whether the new wait closes a cycle. A cycle → the run ends immediately with status `deadlock` and diagnostics (§ 7, § 8.4). Detection is exact (discrete events), not timeout-based.

### 4.7 `event-loop`

- A single execution unit processing its task queue in **slices**: a task runs up to `sliceLimit` `µs`, then yields; between slices pending events are processed FIFO.
- A synchronous downstream call initiated by a task running on the loop (e.g. `service` latency, synchronous `mutex` hold) is **not preemptible**: the loop is occupied for the full call. This is the modeled "blocking task stops everything".
- **Heartbeats**: the loop schedules a zero-delay heartbeat event at every slice boundary; `event_loop_lag` = execution time − scheduled time of heartbeats (§ 5). If lag exceeds `lagWarning` `µs`, the engine emits a `task-waiting` event on the heartbeat's pseudo-task with `data: {lagWarning: true}`.

### 4.8 `timeout-retry`

- Wraps a call: if the downstream does not respond within `timeout` `µs`, the attempt fails.
- `retries` re-attempts (total attempts = `retries + 1`). Backoff (`backoff`): `fixed` — `backoffBase` `µs` between attempts; `exponential` — `backoffBase · 2^attempt` `µs` (attempt is 0-based). Jitter (`jitter`, fraction): final delay = `delay · (1 + jitter · (2·unit() − 1))`, drawn from the run PRNG in execution order — this is the only randomness source of the policy (DET-2), which is what makes replay exact.
- Exhausted retries → the task is routed to the `dlq` port → terminal `dead-lettered`. Unconnected `dlq` → terminal `failed`. Each re-attempt increments `retries`.

### 4.9 `load-balancer`

- Strategies (`strategy`): `round-robin` — cycle over backends in edge declaration order; `random` — `unit()`-weighted pick; `least-connections` — backend with fewest in-flight tasks, ties by declaration order; `ewma` — exponentially weighted moving average of observed per-backend latency (factor 0.5), lowest wins, ties by declaration order.
- The `out` port fans out to N edges (≥ 2 required); **each task is routed to exactly one backend**; every backend has its own ingress (own queue) behind the balancer.

### 4.10 `rate-limiter`

- Token bucket: refill `rps` tokens/s of virtual time, bucket size `burst`. A task consumes one token; if the bucket is empty the task **waits** (state `waiting`) until a token is available. The limiter never drops — drops belong exclusively to `queue` overflow (§ 4.4).

### 4.11 `cache`

- Bounded map, `capacity` entries, per-entry `ttl` `µs`.
- Hit → respond after `hitLatency` `µs` (`cache-hit`); miss → route to the `miss` port, respond after `missLatency` `µs` on return (`cache-miss`).
- **Write-through**: a write (stamped `meta.write`, § 4.1, or marked `kind: write`, § 4.15) that is not yet applied at the origin is never served from the cache and is not a lookup — it routes to the `miss` port toward the origin exactly like a miss, and its key entry is inserted/refreshed on return. The response of a write the origin already applied (a task carrying `meta.writeApplied`, § 4.12/§ 4.15 — e.g. one that reached the origin over a bypass edge) is served the same way: entry inserted/refreshed, respond after `missLatency` `µs`. Write-throughs are not counted in `cache_hit_ratio` (no `cache-hit`/`cache-miss` events); the origin write moves the record's last write time, so `staleness` of later hits is measured against the new write.
- Invalidation (`invalidation`): `ttl` — entries expire silently at `ttl` age; `explicit` — a `domain-event` task carrying `meta.invalidate: <key>` evicts the entry at arrival (domain-triggered invalidation).
- `staleness` of a served hit = `serve_time − last write time of that record at the origin` (§ 5.3).

### 4.12 `database`

- `shards` partitions by record key; distribution (`keyDistribution`): `uniform` — hash of key modulo shards; `zipf` — Zipf(1.0) over shard indexes drawn from the run PRNG.
- `replicas` per shard; replication (`replication`): `sync` — a write is acknowledged after all live replicas of the shard apply it; `async` — acknowledged after the leader applies; replicas apply later (replication lag is simulated as scheduled events, visible in the log). Only `async` writes are lost when a replica goes down before applying them — each loss counts `invariant_violations` (`lost-write`, § 6.2); `sync` replication removes the losses (the write is acknowledged only after every live replica applied it).
- Service time `serviceTime` `µs` per operation (read or write), drawn per `dist` rules of § 4.3 when composed with a worker-pool; the block itself applies `serviceTime` deterministically.
- **Write conflicts**: a write carries the base version it read; if the record version moved, the engine counts `invariant_violations` (lost update) and applies the write last-writer-wins — the effect stays visible. A committed write is stamped `meta.writeApplied` on the task — the response contract a `cache` uses to tell the origin's response from a fresh write (§ 4.11).
- The `fail` port routes operations that hit an unavailable shard/replica; unconnected `fail` → terminal `failed`.

### 4.13 `circuit-breaker`

- States `closed | open | half-open`. In `closed`, the error rate over the trailing `window` `µs` ≥ `errorRateThreshold` → `open` (`breaker-open`): all tasks fail fast (terminal `failed`, does not reach the dependency).
- After `cooldown` `µs` → `half-open` (`breaker-half-open`): exactly `halfOpenProbes` probe tasks are let through; any probe failure → `open` again; all probes succeed → `closed` (`breaker-close`).
- Bulkhead is not a parameter of this block: it is modeled by composition — a `worker-pool` in front of the dependency bounds its concurrency.

### 4.14 `service`

- External dependency: responds after a latency drawn from `dist` around `latency` `µs` (`exponential` mean `latency`, `constant` exactly `latency`); fails with probability `errorRate` (draw from run PRNG) → routes to `fail`.
- `service-down` fault (§ 6.2): all calls fail until `service-up`.

### 4.15 Structural blocks

- `bounded-context` — groups blocks; no ports; marks tasks passing through as `kind: domain-event`. Participates in the `context-isolation` check ([data-model.md](data-model.md) § Check rules).
- `aggregate` — serializes record writes with **optimistic locking**: read version → apply → commit; on version conflict, retry with exponential backoff drawn from the run PRNG (`backoffBase` 50000 `µs`), up to `maxRetries`; exhausted → `fail`. Marks writing tasks `kind: write` and stamps `meta.writeApplied` on commit (§ 4.12). `optimistic: false` — serializes via an internal mutex (pessimistic; kills throughput — see [levels.md](levels.md) A14 `aggregates-invariants`).
- `domain-event` — routes a domain event between contexts (legal cross-context path); marks the task `kind: domain-event`.
- `port`, `adapter` (`direction: driving | driven`), `layer` (`level`) — structural markers validated by the `dependency-rule` check. They forward tasks unchanged (transparent latency `delay` of edges only).

---

## 5. Metrics engine

### 5.1 Accumulation

- Metrics are **event-driven accumulators**: each log event updates the affected accumulators; no polling, no sampling of state.
- Latency (and any distribution metric) is accumulated into a **log-linear histogram** (logarithmic buckets, linear sub-buckets) with **relative percentile error ≤ 5%**; `latency_p50 / p95 / p99` are read from the histogram. Counters, mean and max are computed **exactly**.

### 5.2 Core metric list

**Core** metric list (17) — exactly these 17 metric ids exist (literals used by objectives and UI); new domains register metrics via `MetricRegistry` with ids `<packId>/<metricId>` (§ 9), which appear in `metrics:batch` under those ids:

| id | definition | window aggregation |
|---|---|---|
| `throughput` | completed tasks per second of virtual time | rate over window |
| `completed_tasks` | number of tasks in state `completed` | count |
| `latency_p50` | 50th percentile of task latency (`createdAt → completed`) | histogram over window |
| `latency_p95` | 95th percentile, as above | histogram over window |
| `latency_p99` | 99th percentile, as above | histogram over window |
| `queue_depth` | peak total occupancy of all `queue`/`channel` buffers | max over window |
| `drop_rate` | `dropped / created` tasks | share over window |
| `error_rate` | `failed / (completed + failed)` **operations** | share over window |
| `dlq_count` | tasks in state `dead-lettered` | count |
| `event_loop_lag` | scheduling lateness of zero-delay event-loop heartbeats | max over window |
| `utilization` | busy time / (execution units × window length) | share over window |
| `retries` | re-attempts by `timeout-retry` and `aggregate` optimistic retry | count |
| `cache_hit_ratio` | hits / (hits + misses) | share over window |
| `staleness` | max over served reads of (read time − latest write incorporated by the serving component) | max over window |
| `availability` | source requests reaching `completed` / requests reaching any terminal state (**request** level, unlike `error_rate`) | share over window |
| `invariant_violations` | counter of invariant violations: lost update, lost record (async failover), double charge, totals mismatch — all counted here | count |
| `cost` | Σ per-block coefficient × active time (linear resource × time model; per-type coefficients ship with the engine, exact values are Phase 1 tuning) | linear over window |

### 5.3 Windows

- An objective item MAY set `window` (`µs`): a trailing window ending at run end. Absent `window` → aggregate over the whole run. Window semantics per metric are in the table above.

---

## 6. Run lifecycle & playback

### 6.1 Stages

`build → validate → run → event log + metrics → playback`

```mermaid
flowchart LR
    A[build] --> B{validate}
    B -- "violations" --> X["status: invalid<br/>+ violation list"]
    B -- ok --> C["run: scheduler loop"]
    C -- "until / deadline reached" --> S1["status: deadline"]
    C -- "wait-for cycle" --> S2["status: deadlock<br/>+ diagnostics"]
    C -- "no tasks in flight" --> S3["status: completed"]
    S1 --> D["event log + final metrics"]
    S2 --> D
    S3 --> D
    D --> E[playback]
```

- **build** — instantiate blocks/edges from the snapshot; register faults as scheduled events.
- **validate** — schema and graph validation ([data-model.md](data-model.md) § Validation rules); violations → the run ends with status `invalid` and the violation list before the scheduler starts.
- **run** — the scheduler loop of § 2. Run config: `{runId, scenarioSnapshot, params, seed, until, deadline?}` where `until` is either an integer `µs` bound (→ status `deadline` when reached, unless objectives already decided) or the literal `"completion"` (→ run until no tasks are in flight); `"completion"` runs MUST set `deadline` as an upper bound. Scenario fields `until`/`deadline` ([data-model.md](data-model.md)) default to `"completion"` and 3 600 000 000 `µs`.
- **event log + metrics** — the log grows during `run`; a final `metrics:batch` (simTime = end time) precedes `run:end` (§ 8.3).
- **playback** — the UI reads the event log and animates it on the screen timeline with a speed multiplier 0.25×–16×, pause and step-by-event. **The engine does not know about real time**; playback is a pure consumer of the log.

### 6.2 Faults

- `faults` from the scenario snapshot fire as ordinary scheduled events at their `at` time: `partition-start` / `partition-end` (database replicas split into a majority group — indexes `[0, ⌊n/2⌋+1)` — and an isolated minority; the minority serves stale reads under `async` replication and rejects reads/writes under `sync`), `replica-down` / `replica-up` (a down replica stops applying; `async` writes acked by the leader but not applied by the surviving replicas at failover are **lost** — each loss emits `invariant-violation` and increments the counter: this is a modeled effect, not a bug; `sync` replication removes the losses — the write is acknowledged only after every live replica applied it (§ 4.12)), `service-down` / `service-up` (§ 4.14).

---

## 7. Failure and edge semantics

- Task errors are counted (`error_rate`); drops are counted separately (`drop_rate`) — a drop is never an error and vice versa.
- Deadlock (§ 4.6) ends the run with status `deadlock`; diagnostics contain the wait-for graph (edges `waiter → holder` with block ids) and the participating task ids. The engine MUST NOT resolve or avoid the deadlock — showing it is the point.
- An invalid scenario is rejected **before** the scheduler starts, with the full violation list (status `invalid`).
- A task in `waiting` whose wake-up counterpart disappears (e.g. isolated by partition) wakes with a failure at `partition-end` or timeout if one wraps it; otherwise it waits until the run ends (status `deadline`) — the stuck task is visible in the wait-for graph.

---

## 8. Task model & run protocol

### 8.1 Task entity

- One task entity flows through the graph: `{id, createdAt, kind: request | domain-event | write, meta}`.
- Kind marking: tasks passing through `bounded-context` or `domain-event` blocks are marked `domain-event`; tasks performing a write through an `aggregate` are marked `write`; everything else is `request`. Existing markers are not overwritten (`domain-event` wins over `write`).
- Lifecycle (closed list of states): `created → queued → running → waiting ⇄ (queued | running)`. Terminal states — exactly one per task, mutually exclusive: `completed | failed | dropped | dead-lettered`. `dropped` arises **only** from `queue` overflow policy; `dead-lettered` **only** via a `dlq` port.
- Every state transition MUST be fixed by a log event — the same events feed animation, Gantt and the wait-for graph.

### 8.2 Log event types (closed **core** list)

`task-created, task-enqueued, task-dequeued, task-started, task-completed, task-failed, task-dropped, task-waiting, lock-acquired, lock-released, breaker-open, breaker-half-open, breaker-close, cache-hit, cache-miss, replica-down, partition-start, partition-end, invariant-violation`

### 8.3 Messages (Web Worker protocol, engine ↔ UI)

```text
run:start     {runId, scenarioSnapshot, params, seed, until, deadline?}
metrics:batch {runId, simTime, metrics: {<metricId>: value}}        // throttled to 10 Hz wall time
log:events    {runId, events: [{seq, time, type, taskId?, blockId?, edgeId?, data?}]}
run:end       {runId, status: completed | deadline | deadlock | invalid,
               diagnostics?, objectives: [{kind, satisfied, value, details?}]}
```

- Throttling of `metrics:batch` is **transport only**: it MUST NOT affect the event log or final metrics; the final authoritative metrics batch precedes `run:end`.
- `run:end.diagnostics` carries: violation list (`invalid`), wait-for graph + participants (`deadlock`), reached bound (`deadline`).
- `run:end.objectives[].details` (optional, `check` items only) — the violating edges of the rule as `[{edgeId, from, to}]` (`from`/`to` are block ids): the "list of violating edges" the check rules promise ([data-model.md](data-model.md) § Check rules). The core rules always report `details` (empty list = no violating edges); for `context-isolation` only direct cross-context edges are edge-level — over-limit cross-context paths and a `minContexts` shortfall have no edge representation and are counted in `value` only. `metric` items never carry `details`; pack rules MAY omit it.

### 8.4 Answers the protocol must make obvious

- Two events with the same `time` → FIFO by `seq` (SCH-2/SCH-3).
- `queue` with `overflow: block` stops the source by holding the producer task in `waiting` (§ 4.1, § 4.4).
- Randomness of `timeout-retry` (jitter, backoff decisions) comes only from the run PRNG in handler execution order → replay reproduces every draw (DET-2).
- Deadlock diagnostics = wait-for graph + participants (§ 7).

---

## 9. Extension seams

- The core knows only **registries**, never concrete blocks or metrics:
  - `PrimitiveRegistry` — semantics of block types (all of § 4 is registered, nothing is hardcoded);
  - `MetricRegistry` — metric accumulators (all of § 5.2 is registered);
  - `ObjectiveEvaluatorRegistry` — objective evaluation (metric windows and `check` rules).
- Adding a block, a metric or an objective kind = registration, not a core patch.
- Extension packs MAY emit their own log event types; the `type` MUST then be `<packId>/<eventId>`. Core views (playback, Gantt, wait-for graph) ignore unknown types; domain visualizers consume them. Task states (§ 8.1) and the core event types stay closed — new entities MUST reuse the task lifecycle; this is a documented model limitation (new task states would be an engine-spec revision, not a plugin).
- The core is domain-agnostic: the 20-block catalog and the 17-metric list are the **core content**, not engine limits. A new domain — e.g. an AI-agents track with agent/tool/graph entities — is **created**, not plugged: define the entity types (new primitives via `PrimitiveRegistry` with `onEvent(state, event, ctx)`, or declarative presets over core primitives), group them into palettes, then author the track ([data-model.md](data-model.md) § Track and Palette schema). The engine never learns palettes or tracks — it only sees registered types; palettes and tracks are content validated above the engine.
- **Code extension contract** (plugin API): a registered extension implements `onEvent(state, event, ctx)` where `ctx = {schedule, rng, emit}`; `schedule(time, payload)` puts an event on the run scheduler (SCH-5 applies); `rng` is the run PRNG of DET-2 — no other randomness source exists; `emit` appends to the event log. Extension `state` is extension-local.
- **Registration contracts**: `PrimitiveRegistry.register(typeId, {ports, params, onEvent})` — `ports` follow the § 4 conventions; `params` declares validation ranges that scenario validation applies exactly like catalog ranges ([data-model.md](data-model.md) § 6, rule 3). `MetricRegistry.register(metricId, accumulator)` — the accumulator is a pure fold `(state, event) → state` fed events in event order (DET-2 applies); a declarative aggregate is an `expr` over registered metric ids at the same `simTime` with combinators `sum | diff | ratio | min | max` (the set MAY grow).
- **Pack check rules**: the primary form is declarative — data predicates over the graph, interpreted by one validator engine both in the editor (synchronously, on every graph change) and at run end; rules with code semantics (`ObjectiveEvaluatorRegistry`) evaluate **only at run end**, in the Worker ([data-model.md](data-model.md) § Check rules).
- **Visualizers** are a UI-side extension point: an ExtensionPack ships them as UI ESM chunks (`provides.visualizers`), loaded by dynamic `import()` and registered against the event log under `<packId>/<vizId>`; core views ignore unknown event types (§ 8.2).
- An extension MUST NOT read the wall clock and MUST NOT touch the DOM; extension code runs in the **same Web Worker** as the core.
- Extensions MUST preserve determinism (DET-1..DET-5): an extension with nondeterministic sources (static scan for `Math.random`, `Date`, `performance`, `fetch`, `window`, `document`, `setTimeout`, `setInterval`, `queueMicrotask`, `Atomics.wait`, `SharedArrayBuffer`, `localStorage`, `indexedDB`, `XMLHttpRequest` at load) is **rejected at load time**. All time flow MUST go through `ctx.schedule` — asynchronous work is allowed only as scheduled events.
- **Declarative packs** (ExtensionPack, [data-model.md](data-model.md) § Extension packs) require no code and cover block presets, levels, language profiles and metric aggregates (a derived metric = pure function of other metric values at the same `simTime` — deterministic by construction).
- A stricter isolation mechanism for code extensions (e.g. WASM modules or SES compartments instead of JS in the Worker) MAY replace the loading mechanism later without changing this contract.

---

## 10. Fidelity limits

This is a teaching model, not a runtime. Honest limits:

- **GIL is modeled simplistically**: the Python language profile changes hints and defaults, not engine semantics; no bytecode-level interleaving.
- **Network** is an edge parameter: constant propagation `delay` in `µs`; no bandwidth, jitter sources beyond PRNG draws, or packet loss model.
- **No** memory models, CPU caches, GC pauses, OS scheduling, NUMA; execution units are idealized.
- **Single virtual clock**: no distributed physical clocks, no clock skew (logical time only); partitions are topology facts, not time facts.
- Numbers are exact integers; no floating-point drift inside virtual time (DET-1).
