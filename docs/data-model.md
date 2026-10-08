# Praxis — Data Model, Block Catalog, Language Profiles

**Status:** normative, Phase 0.
**Scope:** the declarative content layer of Praxis — scenario schema, the core catalog of 20 block types, port conventions, parameters and objectives, language profiles, validation, check rules, extension packs, entity palettes and track manifests (§ 12); Phase 4 adds the community entities ([community-backend.md](community-backend.md) § Community entities). This document is the **single source of ids** for [levels.md](levels.md) and [glossary.md](glossary.md); metric names come from [simulation-engine.md](simulation-engine.md) § Metrics engine.

The key words **MUST**, **MUST NOT**, **SHOULD**, **MAY** are per RFC 2119. Time literals use the unit `µs` (integer microseconds).

---

## 1. Content layout

Target repository layout for content (Phase 1):

```text
content/
  blocks.yaml              # block catalog (generated mirror of § 3 tables)
  tracks/{runtime,system-design,architecture}.yaml  # core Track manifests (§ 12)
  palettes/{runtime,system-design,architecture}.yaml  # core entity palettes (§ 12)
  levels/*.yaml            # R1–R7, S1–S5, A1–A5 + sandbox, one file per level
  profiles/{go,java,python,rust}.yaml
  packs/<packId>/          # extension packs (§ 8)
  schemas/*.schema.json    # appear at implementation time, derived from the tables below
```

`schemas/*.schema.json` do not exist in Phase 0: the normative tables in this document **are** the schemas; JSON Schema files are derived from them during Phase 1.

---

## 2. Scenario schema

Exact fields of a scenario file (`praxis/v1`):

```yaml
apiVersion: praxis/v1
kind: Level                    # Level | SandboxScenario
metadata:
  id: worker-pool              # kebab-case
  track: runtime               # core: runtime | system-design | architecture; pack: <packId>/<trackId>
  title: "Worker pool"         # en
  titleRu: "Пул воркеров"      # optional ru
  mode: concurrency            # core: concurrency | async | queues | system | ddd | clean; new tracks: a mode declared in their Track manifest (e.g. agent-lab/agent-loop)
  difficulty: 2                # 1..5
  version: 1
blocks:                        # block instances; id unique within the scenario
  - id: src
    type: source
    label: "Tasks"             # optional
    x: 80                      # canvas coordinates
    y: 160
    params: {}                 # see § 3 catalog; values may bind to parameters via "$<paramId>"
edges:                         # id unique within the scenario
  - id: e1
    from: { block: src, port: out }
    to: { block: q, port: in }
    delay: 0                   # µs, default 0
parameters:                    # exposed in the Inspector
  - id: workers
    label: "Workers"
    labelRu: "Воркеры"         # optional ru
    type: int                  # int | float | bool | enum
    min: 1                     # for int/float
    max: 32
    default: 4
    step: 1                    # for int/float
    enum: []                   # for enum
objective:                     # ALL items must hold; see § 5
  - kind: metric               # metric | check
    when: { param: strat, value: sync }   # optional condition: item applies only then
    metric: { metric: latency_p95, comparator: "<=", threshold: 60000000, window: 10000000 }
seed: 12345                    # optional; a level MAY fix the seed for reproducibility
until: 10000000                # optional µs bound | "completion" (default); see engine § 6.1
deadline: 60000000             # optional µs; REQUIRED when until: "completion"
faults:                        # optional; deterministic fault injection (engine § 6.2)
  - at: 20000000               # µs of virtual time when the fault fires
    action: replica-down       # partition-start | partition-end | replica-down | replica-up | service-down | service-up
    target: db-1               # block id
    params: { shard: 0, replica: 1 }
toggles:                       # optional, kind: Level only; named variants — § Level toggles
  - id: in-memory
    title: "InMemoryAdapter"
    blocks:
      - { id: db-1, type: queue, params: { capacity: 64, overflow: block } }
    removeEdges: [e1]
```

Field rules:

- `metadata.id` — kebab-case, unique across levels; `difficulty` — 1..5.
- `metadata.track` — REQUIRED for `kind: Level`; MUST NOT be present for `kind: SandboxScenario` (the sandbox is shared across all tracks). An **open** id: one of the three core track ids or `<packId>/<trackId>` from a loaded Track manifest (§ 12); an unresolvable id → the scenario is `invalid`.
- `metadata.mode` — one of the six core modes; for levels of new tracks — a mode declared in their Track manifest (§ 12).
- `blocks[].id` — unique in the scenario; `type` — a core catalog id (§ 3) or a namespaced pack id `<packId>/<type>` (§ 8, § 12).
- `blocks[]` declaration order is significant for `bounded-context` grouping — the rule the `context-isolation` check (§ 7) and the event-storming workflow (§ 11) share: every block except `bounded-context` markers belongs to the nearest `bounded-context` with a string `params.name` declared **before** it; markers are never members; blocks declared before the first named context belong to no context.
- `edges[].delay` — integer `µs`, default 0.
- `parameters[].type` — `int | float | bool | enum`; `min/max/step` for numeric, `enum` for enum; `default` required. `label` (en) and `labelRu` (optional ru) are the Inspector captions of the row — the active UI locale picks one (missing `labelRu` falls back to `label`, the `titleRu` precedent).
- `objective` — a list; **all items must hold** for the objective to be satisfied. Item keys: `kind` (required), `when?`, `metric?` (`kind: metric`), `rule?`/`params?` (`kind: check`). Comparators live inside `metric`: `comparator: "<=" | ">=" | "=="`; `window` optional (`µs`). For `kind: check`: `rule` — a core rule (`dependency-rule` / `context-isolation`, § 7) or a namespaced pack rule `<packId>/<ruleId>` (§ 7), `params` optional.
- `when` — the item applies only if parameter `param` equals `value` (used for player-chosen contracts, e.g. [levels.md](levels.md) `consistency-cap` (S12)).
- `until` / `deadline` / `faults` — see [simulation-engine.md](simulation-engine.md) § 6; all three are part of the scenario snapshot and therefore deterministic.
- `toggles` — `kind: Level` only (MUST NOT be present for `kind: SandboxScenario`); named variants of the level — see § Level toggles. `toggles[].id` — kebab-case, unique among the level's toggles.

### Level toggles

`toggles` — **named variants** of a `kind: Level` scenario: pre-authored swaps of block bindings and wiring that the player flips **before the run**. The motivating case is [levels.md](levels.md) `ports-adapters` (A3) — swapping `PostgresAdapter` for `InMemoryAdapter` without editing domain blocks. A toggle is a **patch over the level snapshot as authored** (the *base* snapshot); applying it yields an **alternative snapshot** — a complete scenario in its own right, not a runtime mode.

Patch lists (applied to the base snapshot; ids absent from every list are never touched):

1. `blocks` — block upserts by `id`. For a block of the base snapshot the listed fields are replaced: `type` — the block-type swap; `label`; `params` — the **whole** `params` map is replaced, not merged; fields not listed keep their authored values. An upsert with a **new** `id` appends a block and then MUST declare `type`, `x`, `y` (§ 6 rule 7). Canvas geometry (`x`, `y`) of existing blocks is never patched — the layout is stable across variants.
2. `edges` — edge upserts by `id`, same shape as the scenario's `edges` (§ 2): an edge of the base snapshot is replaced **in place** (declaration order preserved), a new `id` is appended in `edges` order.
3. `removeEdges` — the listed edges are dropped.
4. `removeBlocks` — the listed blocks are dropped; edges that touched a dropped block MUST be removed (`removeEdges`) or retargeted (`edges`) by the same patch — a variant with a dangling edge is invalid (§ 6 rule 7).

Semantics (normative):

- **Named** — `id` kebab-case, unique among the level's toggles; `title`/`titleRu` are the variant's UI labels.
- **Only the listed entries change** — a block/edge id absent from the patch is byte-identical in the variant: the swap touches exactly what it names. Applying **materializes** the snapshot: the variant carries `toggles: []` (variants are named only in the base document), making it a complete standalone `praxis/v1` document — exportable, shareable and replayable like any other scenario snapshot.
- **Idempotent** — applying a toggle to its own variant changes nothing: `apply(apply(base, t), t) = apply(base, t)`. Toggles are mutually exclusive alternatives over the base snapshot, not cumulative patches.
- **Deterministic** — a toggle names an alternative scenario **snapshot**, so the determinism contract ([simulation-engine.md](simulation-engine.md) § Determinism contract) is untouched. The player picks a variant **before the run** (the control is disabled once a run starts); from run start the triple is (scenario snapshot, parameter overrides, `seed`) over the **applied** snapshot, so every variant keeps the replay guarantee — the same variant + params + `seed` replays identically (DET-1/DET-4).
- **Shared fields** — `metadata`, `parameters`, `objective`, `seed`, `until`, `deadline`, `faults` belong to the level and are never patched: `$param` bindings and `faults[].target` ids stay valid across variants (a block that is a fault target therefore MUST NOT be removed — the variant would violate § 6).
- **Validation** — the base document and every variant snapshot MUST pass § 6 Validation in full; since the variant carries no `toggles`, rule 7 applies to the base document only. The editor validator checks the base and each variant on load.

Complete example (shipped as [levels.md](levels.md) `ports-adapters` (A3), `content/levels/ports-adapters.yaml`): the base snapshot wires the domain side to a `PostgresAdapter` over a `database` — the wiring calls outward, so `dependency-rule` lists the edges; the variant `in-memory` swaps in a **different** `adapter` block (`InMemoryAdapter`) **in front of the same `port`** — the dependency turns inward (`adapter` → `port`) — and the `database` leaves with the old binding. The domain-side blocks (`src`, `repo`, `snk`) are untouched:

```yaml
apiVersion: praxis/v1
kind: Level
metadata: { id: ports-adapters, track: architecture, title: 'Ports and adapters', titleRu: 'Порты и адаптеры', mode: clean, difficulty: 4, version: 1 }
blocks:
  - { id: src, type: source, label: 'Use cases', x: 80, y: 200, params: { rate: 200, pattern: constant, burstSize: 1, taskCount: 1000 } }
  - { id: repo, type: port, label: OrdersRepo, x: 320, y: 200, params: { name: OrdersRepo } }
  - { id: pg, type: adapter, label: PostgresAdapter, x: 560, y: 200, params: { name: PostgresAdapter, direction: driven } }
  - { id: db, type: database, label: Postgres, x: 800, y: 200, params: { shards: 1, replicas: 1, replication: async, serviceTime: 50000 } }
  - { id: snk, type: sink, label: Done, x: 1040, y: 200, params: {} }
edges:
  - { id: e1, from: { block: src, port: out }, to: { block: repo, port: in }, delay: 0 }
  - { id: e2, from: { block: repo, port: out }, to: { block: pg, port: in }, delay: 0 }
  - { id: e3, from: { block: pg, port: out }, to: { block: db, port: in }, delay: 0 }
  - { id: e4, from: { block: db, port: out }, to: { block: snk, port: in }, delay: 0 }
parameters: []
objective:
  - { kind: check, rule: dependency-rule }
  - { kind: metric, metric: { metric: invariant_violations, comparator: '==', threshold: 0 } }
toggles:                       # named variants — § Level toggles
  - id: in-memory
    title: 'InMemoryAdapter'
    titleRu: 'InMemoryAdapter (в памяти)'
    blocks:                    # a NEW adapter block: same port, different adapter
      - id: mem
        type: adapter
        label: 'InMemoryAdapter'
        x: 560
        y: 200
        params: { name: InMemoryAdapter, direction: driven }
    edges:                     # rewired: the dependency turns inward
      - { id: e1, from: { block: src, port: out }, to: { block: mem, port: in }, delay: 0 }
      - { id: e2, from: { block: mem, port: out }, to: { block: repo, port: in }, delay: 0 }
      - { id: e3, from: { block: repo, port: out }, to: { block: snk, port: in }, delay: 0 }
    removeBlocks: [pg, db]     # the old binding and its database leave
    removeEdges: [e4]
seed: 12345
```

---

## 3. Block catalog

Core catalog: **exactly 20 core types**. New domains define additional types (`<packId>/<type>`) via the plugin API (`PrimitiveRegistry`, [simulation-engine.md](simulation-engine.md) § 9) or as presets (§ 8), then group them into palettes (§ 12) — nothing else. Ports: `in` — task ingress, `out` — successful egress, `fail` — error path, `miss` — cache miss, `dlq` — dead-letter. Params are `name: type range = default` (µs are integers). Semantics: [simulation-engine.md](simulation-engine.md) § 4.

UI hints: each catalog block and param additionally carries a learner-facing `doc`/`docRu` text pair (EN + RU, the `titleRu` precedent) — a parallel description channel for palette tooltips and the Inspector. The pairs are authored once in the parametric layer (`packages/schema/src/catalog.ts`, the `Hint` pairs on `BlockDecl`/`ParamDecl`); there is no second authoring place. The block-level pair is mirrored verbatim into `content/blocks.yaml` and is re-validated on content load: `doc` and `docRu` travel together (either both, or neither), both must be non-empty, and the mirror must match the catalog pair exactly — any divergence rejects the content. Hints never extend the model: ids, ports, param names/ranges/defaults below are the contract, and a hint that contradicts this table is a bug in the hint, not in the table.

| id | category | ports | params |
|---|---|---|---|
| `source` | concurrency | `out` | `rate: float 0.1..100000 tasks/s = 10`, `pattern: constant\|poisson\|burst\|ramp = constant`, `burstSize: int 1..10000 = 10`, `taskCount: int 0..10⁷ = 1000`, `key: string = ""`, `writeShare: float 0..1 = 0`, `blockingShare: float 0..1 = 0`, `blockingUs: int 1..10⁷ µs = 1000000` |
| `sink` | concurrency | `in` | — |
| `worker-pool` | concurrency | `in`, `out`, `fail` | `workers: int 1..1024 = 4`, `dist: constant\|uniform\|exponential\|bimodal = constant`, `mean: int µs = 100000`, `spread: int µs = 0` |
| `queue` | queues | `in`, `out` | `capacity: int 0..1000000 = 64`, `overflow: block\|drop-new\|drop-tail\|fail = block` |
| `channel` | concurrency | `in`, `out` | `capacity: int 0..1000000 = 0` |
| `mutex` | concurrency | `in`, `out` | `holdTime: int µs = 50000`, `fairness: fifo\|priority = fifo` |
| `event-loop` | async | `in`, `out` | `sliceLimit: int µs = 4000`, `lagWarning: int µs = 50000` |
| `timeout-retry` | queues | `in`, `out`, `dlq` | `timeout: int µs = 200000`, `retries: int 0..20 = 3`, `backoff: fixed\|exponential = exponential`, `backoffBase: int µs = 50000`, `jitter: float 0..1 = 0.2` |
| `load-balancer` | system | `in`, `out` | `strategy: round-robin\|random\|least-connections\|ewma = round-robin` |
| `rate-limiter` | queues | `in`, `out` | `rps: float 0.1..1000000 = 100`, `burst: int 1..1000000 = 20`, `strategy: token-bucket = token-bucket` |
| `cache` | system | `in`, `out`, `miss` | `capacity: int 1..10⁶ = 1024`, `ttl: int µs = 30000000`, `hitLatency: int µs = 1000`, `missLatency: int µs = 100000`, `invalidation: ttl\|explicit = ttl` |
| `database` | system | `in`, `out`, `fail` | `shards: int 1..1024 = 4`, `replicas: int 1..5 = 2`, `replication: sync\|async = async`, `serviceTime: int µs = 50000`, `keyDistribution: uniform\|zipf = uniform` |
| `circuit-breaker` | system | `in`, `out`, `fail` | `errorRateThreshold: float 0..1 = 0.5`, `window: int µs = 10000000`, `cooldown: int µs = 5000000`, `halfOpenProbes: int 1..100 = 3` |
| `service` | system | `in`, `out`, `fail` | `latency: int µs = 200000`, `errorRate: float 0..1 = 0.01`, `dist: constant\|exponential = exponential` |
| `bounded-context` | ddd | — | `name: string = "context"` |
| `aggregate` | ddd | `in`, `out` | `optimistic: bool = true`, `maxRetries: int 0..20 = 3` |
| `domain-event` | ddd | `in`, `out` | `name: string = "event"` |
| `port` | clean | `in`, `out` | `name: string = "port"` |
| `adapter` | clean | `in`, `out` | `name: string = "adapter"`, `direction: driving\|driven = driving` |
| `layer` | clean | `in`, `out` | `name: string = "layer"`, `level: int 0..9 = 0` |

The **core** catalog is closed; new types arrive through the plugin API ([simulation-engine.md](simulation-engine.md) § 9 — registration, not core patch) or as presets (§ 8), then group into palettes and tracks (§ 12).

---

## 4. Port conventions

- `in` — task ingress; accepts any number of incoming edges (merge order = `(time, seq)` of arrival).
- `out` — successful egress. For every block except `load-balancer` and `mutex`: exactly one outgoing edge. For `load-balancer`: ≥ 2 edges, **fan-out on N edges** — each task is routed to exactly one backend by `strategy`. For `mutex`: MAY declare multiple `out` edges (shared-lock topologies, e.g. crossed lock ordering in level `deadlock-starvation`); the `in` and `out` edges are **paired by declaration order** — a task that entered by the k-th `in` edge leaves by the k-th `out` edge (the last one if k exceeds the out-degree). This returns each stream along its own path and lets two streams cross the same locks in opposite orders (AB-BA, levels R6) without violating the port conventions.
- `fail` — error path; 0..1 outgoing edge; unconnected `fail` → terminal `failed`.
- `miss` — cache miss path (`cache` only); 0..1 outgoing edge; unconnected `miss` → terminal `failed`.
- `dlq` — dead-letter path (`timeout-retry` only); 0..1 outgoing edge; unconnected `dlq` → terminal `failed`.
- An edge connects a source port to a target `in` port; both endpoints MUST declare the port (§ 6).

---

## 5. Parameters & objectives

- A block param value MAY be the string `"$<paramId>"` — a live binding to a scenario parameter; otherwise it is a literal. Bindings are resolved from `parameters` before validation of ranges.
- `parameters[]` are rendered in the Inspector in declaration order; `type`, `min/max/step`, `enum` drive the controls, and the row caption is `label` (en) / `labelRu` (optional ru) under the active UI locale.
- `objective` — ALL items must hold ([simulation-engine.md](simulation-engine.md) § 5, § 8.3 reports `objectives: [{kind, satisfied, value, details?}]`, where a `check` item's `details` lists its violating edges `[{edgeId, from, to}]`). Metric items reference core metric ids (17) or namespaced pack metrics `<packId>/<metricId>` ([simulation-engine.md](simulation-engine.md) § 5.2); check items reference the core rules `dependency-rule` / `context-isolation` or namespaced pack rules `<packId>/<ruleId>` registered via `ObjectiveEvaluatorRegistry` (§ 7). No other objective forms exist.

---

## 6. Validation rules

A scenario is valid iff all of the following hold (violations reported as a list; run ends `invalid`, engine § 6.1):

1. `blocks[].id` unique; `edges[].id` unique.
2. Every edge references existing blocks and **declared ports** of their types; port arity per § 4.
3. Every `params` value within catalog ranges (§ 3), after `$param` resolution; parameter values within their own `min/max`.
4. `kind: Level` requires a non-empty `objective`.
5. `kind: Level` requires a resolvable `metadata.track` (§ 2); `metadata.mode` MUST be one of the track's `modes` (§ 12); `blocks[].type` MUST be in the track's allowed block types:

| track | allowed `mode` values | block types |
|---|---|---|
| `runtime` | `concurrency`, `async`, `queues` | union of the track's palettes (§ 12) |
| `system-design` | `system` | union of the track's palettes (§ 12) |
| `architecture` | `ddd`, `clean` | union of the track's palettes (§ 12) |

Every track — core and pack alike — resolves its allowed block types through the union of the `palettes` of its Track manifest (§ 12); the mode → categories table (rule 6) stays the sandbox validation allow-list and the coarse engine invariant.
6. Mode → allowed block categories:

| mode | allowed categories |
|---|---|
| `concurrency` | concurrency, queues, system |
| `async` | concurrency, queues, system, async |
| `queues` | concurrency, queues, system |
| `system` | concurrency, queues, system |
| `ddd` | all six |
| `clean` | all six |

Rationale: `system` blocks (database, service, cache) are the shared "world" every mode models against; modes are overlays on one engine ([architecture.md](architecture.md) § Simulation modes), the table is the coarse validation allow-list. Sandbox scenarios validate `blocks[].type` against the core mode → categories table (rule 6) **plus** the union of `palettes` of all loaded packs (§ 8, § 12); a type whose pack is not loaded → `invalid`. `faults[].action` ∈ closed list (§ 2); `faults[].target` references an existing block.
7. `toggles` (§ Level toggles): `toggles[].id` unique; every `blocks[].id`, `removeBlocks[]` and `removeEdges[]` entry references an id of the base snapshot; a block id appears in at most one of `blocks`/`removeBlocks` and an edge id in at most one of `edges`/`removeEdges`; a block upsert with a new `id` declares `type`, `x`, `y`; a toggle changes at least one block or edge; every variant snapshot (base + patch, materialized with an empty `toggles` list) satisfies rules 1–6 itself.

---

## 7. Check rules

Core rules for `objective` items with `kind: check` (semantics: static graph checks, evaluated by the editor validator on every graph change **and** at run end for objectives; a violated rule does not invalidate the scenario — it fails the objective and lists the offending edges):

- **`dependency-rule`** — an edge may go only **inward**: `adapter` → `port` → domain blocks; a `layer` with `level = L` may depend only on layers with a smaller `level`. An edge against the direction (e.g. domain → `port`, `port` → `adapter`, edge to a layer with `level ≥ L`) is a violation; the validator returns the list of violating edges. Params: none.
- **`context-isolation`** — direct edges between blocks belonging to different `bounded-context`s are forbidden; the only legal cross-context paths go through `domain-event` / `port`. Params: `maxCrossCallsPerUseCase: int = 2` — the limit of transitive context transitions per use case (a source→sink path crossing more than `maxCrossCallsPerUseCase` context boundaries is a violation; paths enumerated in DFS order of declared edges); `minContexts: int = 0` — minimum number of `bounded-context` blocks required in the graph.

New domains add rules as `<packId>/<ruleId>`. The primary form is **declarative**: the rule is data (predicates over the graph — edge direction, limits of context transitions), and one validator engine interprets it identically in the editor validator (synchronously, on every graph change) and at run end in the Worker. Rules with code semantics register through the `ObjectiveEvaluatorRegistry` ([simulation-engine.md](simulation-engine.md) § 9) and evaluate **only at run end**, in the Worker — a documented limitation: editor-time validation of code rules is deferred to the run.

---

## 8. Extension packs

Declarative extension packs are the primary extension path (~90% of cases) — content without code ([architecture.md](architecture.md) § Extensibility & plugins).

Manifest `content/packs/<packId>/pack.yaml`:

```yaml
apiVersion: praxis/v1
kind: ExtensionPack
metadata:
  id: acme-university          # kebab-case
  title: "ACME University — distributed systems 101"
  version: 1
  requiresEngine: ">=1"
  requiresPack: []
provides:
  presets:                     # optional; file lists
    - presets/tiny-queue.yaml
  levels:
    - levels/rate-limiter-basics.yaml
  profiles:
    - profiles/go-lecturer.yaml
  palettes: []                 # optional; file paths to Palette manifests (§ 12)
  tracks: []                   # optional; file paths to Track manifests (§ 12)
  visualizers: []              # optional; file paths to UI ESM chunks; view ids <packId>/<vizId> (engine § 9)
  metrics: []                  # names of code extensions via plugin API; none here
  primitives: []               # ids of NEW block types via plugin API; none here
```

- Inside a pack live files of the **same scenario/profile schemas** as core content (§ 2, § 9 of this document; profiles per § 9 below).
- **Preset** = an existing block `type` + a fixed set of `params` + its own `label` — **not** a new primitive:

```yaml
# content/packs/acme-university/presets/tiny-queue.yaml
apiVersion: praxis/v1
kind: BlockPreset
metadata:
  id: tiny-queue
  title: "Tiny queue (16)"
block:
  type: queue
  label: "Tiny queue"
  params: { capacity: 16, overflow: drop-tail }
```

- `requiresEngine` — semver range over the engine `apiVersion` major; a pack whose requirements are not met is rejected.
- `requiresPack` — optional list of `{id, version}` semver ranges over other packs; an unmet, unknown or cyclic dependency → the pack is rejected. Local imports are topologically sorted by `requiresPack`; Phase 4 distribution as npm packages (ESM bundle + YAML) moves semver and load order into the ecosystem — no own backend.
- **Load pipeline** (per pack, in topo order): schema validation of all files → namespace check → id resolution against the registries and already-loaded content → `requiresEngine` / `requiresPack` checks → registration of code extensions → validation of Palette/Track manifests (§ 12). Any failure rejects the pack **atomically** — nothing is registered. A loaded pack cannot be displaced: on an id conflict the newly loaded pack is rejected (loaded content wins).
- `primitives` — ids of **new** block types registered through the plugin API ([simulation-engine.md](simulation-engine.md) § 9); in scenarios their `type` is `<packId>/<primitiveId>`. Simple domain entities MAY instead be described as presets over existing types (the mechanism above).
- Levels of a pack are `kind: Level` and MUST carry `metadata.track` (§ 2) — a core track or the pack's own `<packId>/<trackId>`.
- `palettes` / `tracks` — file paths to Palette/Track manifests; those files follow § 12 and pass the same validation as core manifests.

### Namespace rules

- Every id provided by a pack is **`<packId>/<id>`** (e.g. `acme-university/tiny-queue`), for all entity types: primitives `<packId>/<primitiveId>`, palettes `<packId>/<paletteId>`, tracks `<packId>/<trackId>`, metrics `<packId>/<metricId>`, check rules `<packId>/<ruleId>`, profile terms `<packId>/<termId>`, log events `<packId>/<eventId>`, visualizers `<packId>/<vizId>` ([simulation-engine.md](simulation-engine.md) § 9) — plus preset, level and profile ids. Core catalog ids carry no prefix.
- In pack files `metadata.id` is **file-local** (no prefix, e.g. `id: agent-basics`); the loader derives the global `<packId>/<id>`. Cross-references between pack entities use the global form (a Track references `agent-lab/agent-basics`, not `agent-basics`).
- An id conflict with the core or another loaded pack, an unknown `type`, or an invalid manifest → the pack is rejected by validation. Pack files additionally pass the validation rules of § 6.

---

## 9. Language profile schema

A profile changes **only labels and hints**; semantics are identical across profiles (engine § 3).

```yaml
profile: go                     # go | java | python | rust
locale: en                      # UI locale of hints
terms:
  execution-unit: { term: "goroutine", hint: "lightweight, scheduled by the runtime", snippet: "go worker()" }
  queue: { term: "buffered channel", hint: "…", snippet: "ch := make(chan T, n)" }
  # … all 18 keys required
```

**Core** list — exactly 18 core keys (closed); core profiles (`content/profiles/{go,java,python,rust}.yaml`) MUST contain all 18:

`execution-unit, queue, channel, mutex, atomic, wait-select, timeout, backoff-retry, event-loop, future, backpressure, circuit-breaker, aggregate, bounded-context, domain-event, port, adapter, dependency-rule`

Values: `{term: string, hint: string, snippet?: string}`. The canonical mapping table lives in [glossary.md](glossary.md).

New domains add term keys — only in the namespace `<packId>/<termId>`; profiles of new tracks MUST contain the `terms` of their Track manifest (§ 12) and MAY omit core keys. A key missing from the active profile → the UI renders the abstraction id with an empty hint (a render fallback, not a validation error).

---

## 10. Worked example

R2 `worker-pool` — a complete, valid scenario (track `runtime`), per the tables above:

```yaml
apiVersion: praxis/v1
kind: Level
metadata:
  id: worker-pool
  track: runtime
  title: "Worker pool"
  titleRu: "Пул воркеров"
  mode: concurrency
  difficulty: 2
  version: 1

blocks:
  - id: src
    type: source
    label: "Task source"
    x: 80
    y: 160
    params: { rate: 150, pattern: constant, burstSize: 10, taskCount: 1000 }
  - id: q
    type: queue
    label: "Ingress queue"
    x: 320
    y: 160
    params: { capacity: 256, overflow: block }
  - id: pool
    type: worker-pool
    label: "Workers"
    x: 560
    y: 160
    params: { workers: "$workers", dist: constant, mean: "$mean", spread: 0 }
  - id: out
    type: sink
    label: "Done"
    x: 800
    y: 160
    params: {}

edges:
  - id: e1
    from: { block: src, port: out }
    to: { block: q, port: in }
    delay: 0
  - id: e2
    from: { block: q, port: out }
    to: { block: pool, port: in }
    delay: 0
  - id: e3
    from: { block: pool, port: out }
    to: { block: out, port: in }
    delay: 0

parameters:
  - id: workers
    label: "Workers"
    type: int
    min: 1
    max: 32
    default: 4
    step: 1
  - id: mean
    label: "Service time, µs"
    type: int
    min: 10000
    max: 500000
    default: 100000
    step: 5000

objective:
  - kind: metric
    metric: { metric: completed_tasks, comparator: ">=", threshold: 1000 }
  - kind: metric
    metric: { metric: throughput, comparator: ">=", threshold: 100 }

until: 10000000
seed: 12345
```

---

## 11. SandboxScenario

Same format as `Level`, with differences:

- `objective` is authored by the player (the objective editor supports both `kind: metric` and `kind: check`);
- `mode` — any of the six;
- no `track` field — the sandbox is shared across all tracks (§ 2); allowed `blocks[].type` = core mode → categories (§ 6) ∪ the union of `palettes` of all loaded packs;
- `parameters` are not limited by a level preset (the player declares their own);
- `seed` MAY be set by the player; default is random-derived **from the UI**, but once a run starts the seed is fixed and the run is reproducible (engine § 3).
- **Event storming** (architecture.md § 2, Sandbox module): the player rapidly places `domain-event` stickers on the canvas and groups them — into an `aggregate` by an edge `domain-event.out → aggregate.in`, into a `bounded-context` by declaration order (§ 2). The storming result is an ordinary scenario — no extra storming fields exist; the engine needs no changes (placing and wiring are editor operations). `ev-created` and `ev-paid` belong to `Orders` (declared after it), and to no other context:

```yaml
apiVersion: praxis/v1
kind: SandboxScenario
metadata:
  id: orders-storming
  title: "Orders storming"
  titleRu: "Сторминг заказов"
  mode: ddd
  difficulty: 1
  version: 1
blocks:
  - { id: ctx-orders, type: bounded-context, x: 60, y: 120, params: { name: "Orders" } }
  - { id: ev-created, type: domain-event, x: 260, y: 100, params: { name: "OrderCreated" } }
  - { id: ev-paid, type: domain-event, x: 260, y: 200, params: { name: "OrderPaid" } }
  - { id: agg-order, type: aggregate, x: 470, y: 150, params: {} }
  - { id: sink-1, type: sink, x: 660, y: 150, params: {} }
edges:
  - { id: e1, from: { block: ev-created, port: out }, to: { block: agg-order, port: in } }
  - { id: e2, from: { block: ev-paid, port: out }, to: { block: agg-order, port: in } }
  - { id: e3, from: { block: agg-order, port: out }, to: { block: sink-1, port: in } }
parameters: []
objective:
  - kind: check
    rule: context-isolation
    params: { minContexts: 1 }
faults: []
```

---

## 12. Track and Palette schema

The closed lists of this document — 20 blocks (§ 3), 17 metrics (engine § 5.2), 2 check rules (§ 7), 18 profile terms (§ 9) — are the closed **core** set, not an engine limit. A new domain defines its entities in its namespace (§ 8) and groups them into **palettes**; a **track** is authored on top of palettes. Two authoring entities; all field ids below are fixed.

### Palette

A **palette of entities** — a named, reusable set of block types; the base unit of a new domain:

```yaml
apiVersion: praxis/v1
kind: Palette
metadata:
  id: agent-lab/agent-workflow   # core: kebab-case; pack: <packId>/<paletteId>
  title: "Agent workflow entities"
  titleRu: "Сущности workflow агентов"
  version: 1
  requiresEngine: ">=1"
blocks:                          # block types of the palette; core ids from § 3 or <packId>/<primitiveId>
  - source
  - queue
  - timeout-retry
  - agent-lab/graph
  - agent-lab/crew
```

Rules: `blocks` — ≥ 1 id; every id MUST resolve (a core type of § 3, a primitive registered via the plugin API, or a preset of § 8); an unresolvable id → the palette is rejected. A palette MAY mix core and pack types; palettes are reused across tracks.

### Track

A **track** is authored on top of palettes:

```yaml
apiVersion: praxis/v1
kind: Track
metadata:
  id: agent-lab/ai-agents        # kebab-case; core — no prefix, pack — <packId>/<trackId>
  title: "AI Agents"
  titleRu: "ИИ-агенты"
  description: "Agents, tools, graphs and crews — LLM-agent workflows on the core mechanics."
  descriptionRu: "Агенты, инструменты, графы и команды — LLM-агентные поверх механики ядра."
  version: 1
  requiresEngine: ">=1"
palettes:                        # ≥ 1 palette ids; REQUIRED for every track
  - agent-lab/llm-entities
  - agent-lab/agent-workflow
modes: [agent-lab/agent-loop]    # modes that levels of the track MAY declare
levels: [agent-lab/agent-basics] # levels belonging to the track
metrics: [agent-lab/token-cost]  # metrics the track adds (MetricRegistry or aggregates)
terms: [agent-lab/agent, agent-lab/tool, agent-lab/graph, agent-lab/crew]  # profile term keys
visualizers: [agent-lab/graph-view]  # UI-side view ids
```

Field rules: `palettes` — REQUIRED for every track, core and pack alike; the union of the palettes is the set of block types allowed in the track's levels (§ 6 rule 5). Core palettes live in `content/palettes/*.yaml` (`kind: Palette`, id without the pack prefix) and are catalog-mirrored in `packages/schema` (`CORE_PALETTES`) like `blocks.yaml` mirrors § 3. `modes` / `levels` / `metrics` / `terms` / `visualizers` — ids resolvable in loaded content/registries; any unresolvable id → the track is rejected by validation (the same rule as for packs, § 8). `metadata.description` / `metadata.descriptionRu` — the track-card subtitles (en/ru): each half renders ONLY in its own locale, so the card never repeats one language under the other; a track without a half for the active locale simply shows no subtitle.

### Core tracks

The three core Track manifests declare explicit `palettes` like every track (§ 12 field rules; the former core special case is retired); the `terms` lists are the source of the glossary split, [glossary.md](glossary.md) § Concept matrix:

```yaml
# content/tracks/runtime.yaml
apiVersion: praxis/v1
kind: Track
metadata:
  id: runtime
  title: "Concurrency & Async"
  titleRu: "Многопоточность и асинхронность"
  description: "Tasks, queues, locks and event loops — the mechanics of concurrent execution."
  descriptionRu: "Задачи, очереди, блокировки и циклы событий — механика конкурентного выполнения."
  version: 1
  requiresEngine: ">=1"
palettes: [runtime]   # content/palettes/runtime.yaml (§ 12 core palettes)
modes: [concurrency, async, queues]
levels: [sequential-processing, worker-pool, races-and-locks, queues-backpressure, event-loop, deadlock-starvation, timeouts-retries-dlq]
terms: [execution-unit, queue, channel, mutex, atomic, wait-select, timeout, backoff-retry, event-loop, future, backpressure]
metrics: []
visualizers: []
```

```yaml
# content/tracks/system-design.yaml
apiVersion: praxis/v1
kind: Track
metadata:
  id: system-design
  title: "System Design"
  titleRu: "Системный дизайн"
  description: "Load balancing, caching, sharding and failure trade-offs — the system-design toolbox."
  descriptionRu: "Балансировка нагрузки, кеширование, шардирование и компромиссы отказоустойчивости — инструменты системного дизайна."
  version: 1
  requiresEngine: ">=1"
palettes: [system-design]   # content/palettes/system-design.yaml
modes: [system]
levels: [load-balancing, caching, sharding-replication, cascading-failure, consistency-cap]
terms: [circuit-breaker]
metrics: []
visualizers: []
```

```yaml
# content/tracks/architecture.yaml
apiVersion: praxis/v1
kind: Track
metadata:
  id: architecture
  title: "Architecture"
  titleRu: "Архитектура"
  description: "Bounded contexts, aggregates, ports and adapters — the architecture toolbox."
  descriptionRu: "Ограниченные контексты, агрегаты, порты и адаптеры — инструменты архитектуры."
  version: 1
  requiresEngine: ">=1"
palettes: [architecture]   # content/palettes/architecture.yaml
modes: [ddd, clean]
levels: [bounded-contexts, aggregates-invariants, ports-adapters, dependency-rule, anti-corruption-layer]
terms: [aggregate, bounded-context, domain-event, port, adapter, dependency-rule]
metrics: []
visualizers: []
```

### Worked example: creating an AI-agents track (LangChain / LangGraph / CrewAI)

A complete package `agent-lab` — the names in the example are freely renamable, the contents are fixed here. Narrative: (1) define the new entity types — `agent-lab/agent`, `agent-lab/tool-call`, `agent-lab/graph`, `agent-lab/crew` are registered as primitives through the plugin API (`onEvent(state, event, ctx)`, `PrimitiveRegistry`); simple entities can be assembled as declarative presets over core primitives; (2) group the entities into palettes — a new domain palette and a palette reusing core types; (3) author the track on top of the palettes; (4) write levels and a language profile; (5) distribute as an ExtensionPack. Note: term ids (`agent-lab/tool`) and block ids (`agent-lab/tool-call`) are independent namespaces — as in core (`execution-unit` vs `worker-pool`).

`content/packs/agent-lab/pack.yaml`:

```yaml
apiVersion: praxis/v1
kind: ExtensionPack
metadata:
  id: agent-lab
  title: "Agent Lab — AI agents track"
  version: 1
  requiresEngine: ">=1"
  requiresPack: []
provides:
  palettes:
    - palettes/llm-entities.yaml
    - palettes/agent-workflow.yaml
  tracks:
    - tracks/ai-agents.yaml
  visualizers: [ui/graph-view.js]
  primitives: [agent-lab/agent, agent-lab/tool-call, agent-lab/graph, agent-lab/crew]
  metrics: [agent-lab/token-cost, agent-lab/tool-success]
  levels:
    - levels/agent-basics.yaml
  profiles:
    - profiles/python-ai.yaml
  presets: []
```

`content/packs/agent-lab/palettes/llm-entities.yaml` — a new domain palette:

```yaml
apiVersion: praxis/v1
kind: Palette
metadata:
  id: agent-lab/llm-entities
  title: "LLM entities"
  titleRu: "LLM-сущности"
  version: 1
  requiresEngine: ">=1"
blocks: [agent-lab/agent, agent-lab/tool-call]
```

`content/packs/agent-lab/palettes/agent-workflow.yaml` — a palette mixing core types and new ones (semantics per the Palette rules above):

```yaml
apiVersion: praxis/v1
kind: Palette
metadata:
  id: agent-lab/agent-workflow
  title: "Agent workflow entities"
  titleRu: "Сущности workflow агентов"
  version: 1
  requiresEngine: ">=1"
blocks: [source, queue, timeout-retry, agent-lab/graph, agent-lab/crew]
```

`content/packs/agent-lab/tracks/ai-agents.yaml`:

```yaml
apiVersion: praxis/v1
kind: Track
metadata:
  id: agent-lab/ai-agents
  title: "AI Agents"
  titleRu: "ИИ-агенты"
  version: 1
  requiresEngine: ">=1"
palettes: [agent-lab/llm-entities, agent-lab/agent-workflow]
modes: [agent-lab/agent-loop]
levels: [agent-lab/agent-basics]
metrics: [agent-lab/token-cost, agent-lab/tool-success]
terms: [agent-lab/agent, agent-lab/tool, agent-lab/graph, agent-lab/crew]
visualizers: [agent-lab/graph-view]
```

`content/packs/agent-lab/profiles/python-ai.yaml` (no `apiVersion`/`kind` — the profile format of § 9):

```yaml
profile: python
locale: en
terms:
  agent-lab/agent: { term: "AgentExecutor (LangChain) / Node (LangGraph) / Agent (CrewAI)", hint: "an LLM-driven unit that decides and acts", snippet: "Agent(tools=…, llm=…)" }
  agent-lab/tool: { term: "Tool (LangChain) / ToolNode (LangGraph) / Tool (CrewAI)", hint: "a callable capability an agent may invoke", snippet: "@tool\ndef search(q: str) -> str: …" }
  agent-lab/graph: { term: "StateGraph (LangGraph)", hint: "agent workflow as a state machine", snippet: "StateGraph(State)" }
  agent-lab/crew: { term: "Crew (CrewAI)", hint: "a team of agents with roles", snippet: "Crew(agents=[…], tasks=[…])" }
```

Finally, a level fragment of the pack — an ordinary scenario per § 2: `metadata: { id: agent-basics, track: agent-lab/ai-agents, mode: agent-lab/agent-loop, … }`, `blocks: [{id: a1, type: agent-lab/agent, …}]`. The metric `agent-lab/token-cost` is an accumulator in the `MetricRegistry` ([simulation-engine.md](simulation-engine.md) § 9).

---

## 13. Community entities

Phase 4: the entities the community backend persists ([community-backend.md](community-backend.md) § HTTP API) — a publishable scenario/level and its rating. Authors are anonymous devices ([community-backend.md](community-backend.md) § Identification); items carry no personal data; item ids are server-assigned ULIDs.

A **PublishedItem** = **metadata + an ExtensionPack blob (§ Extension packs) + the published run**. The blob (`payload.pack`) is the importable form: a zip of `pack.yaml` and the pack's YAML files that enters a client through the pack pipeline of § Extension packs. The published run (`payload.run`) is the reproducible form: the **triple (scenario snapshot, parameter overrides, `seed`)** of [simulation-engine.md](simulation-engine.md) § Determinism contract — the same triple a shareable URL encodes ([architecture.md](architecture.md) § Determinism & sharing), so a published run reproduces bit-for-bit. The blob MUST contain the snapshot document among its files; the snapshot itself passes the § Validation rules and the pack files the § Extension packs pipeline.

```yaml
apiVersion: praxis/v1
kind: PublishedItem
metadata:
  id: 01JA8ZK9N4T2QW7RXF0M3HVB6C    # ULID, server-assigned
  kind: level                        # scenario | level
  title: "Bounded contexts bootcamp" # en, ≤ 120 chars (community-backend § Limits)
  titleRu: "Мастерская ограниченных контекстов"
  createdAt: 2026-02-14T12:00:00Z    # RFC 3339, server clock
author:
  deviceId: dev_7f3c9a2e4b1d6053     # anonymous (community-backend § Identification)
payload:
  pack:                              # ExtensionPack blob (§ Extension packs) — opaque to the server
    format: praxis/pack+zip          # zip of pack.yaml + the pack's YAML files
    bytes: 18432                     # ≤ 262144 (community-backend § Limits)
    sha256: 3f7a9c21d84b6e0f5a1c93b7d2e8f406a5c1b9d7e3f20418a6b5c4d3e2f10978
    files:                           # pack-relative paths; the blob MUST contain the snapshot below
      - pack.yaml
      - levels/bounded-contexts-bootcamp.yaml
  run:                               # the published run — the triple (simulation-engine § Determinism contract)
    snapshot:                        # the scenario document (§ Scenario schema)
      apiVersion: praxis/v1
      kind: Level
      metadata: { id: bounded-contexts-bootcamp, track: architecture, title: "Bounded contexts bootcamp", mode: ddd, difficulty: 2, version: 1 }
      blocks:
        - { id: evt, type: domain-event, x: 80, y: 120, params: { name: order-placed } }
        - { id: agg, type: aggregate, x: 320, y: 120, params: { name: order } }
      edges:
        - { id: e1, from: { block: evt, port: out }, to: { block: agg, port: in } }
      parameters:
        - { id: rate, label: "Events per second", type: int, min: 1, max: 10, default: 3 }
      objective:
        - { kind: check, rule: context-isolation }
    params: { rate: 5 }              # parameter overrides (§ Parameters & objectives)
    seed: 12345                      # the run seed (simulation-engine § Determinism contract)
moderation:
  hidden: false                      # hiding only (community-backend § Moderation)
```

Field rules:

- `metadata.kind` — `scenario` (the snapshot is `kind: SandboxScenario`) or `level` (the snapshot is `kind: Level`).
- `payload.pack` — the ExtensionPack blob: `format` is fixed `praxis/pack+zip`; `bytes` — the blob size, within the [community-backend.md](community-backend.md) § Limits; `sha256` — the content address of the blob; `files` — the pack-relative paths of the blob's documents.
- `payload.run` — the published run: `snapshot` — the scenario document of § Scenario schema; `params` — parameter overrides of § Parameters & objectives (keys are declared `parameters[].id`); `seed` — the run seed.
- A **Rating** — one device's judgment of one item; at most one per (device, item): re-rating upserts the value. The aggregate (`average`, `count`) is derived by the backend and never authored.

```yaml
apiVersion: praxis/v1
kind: Rating
itemId: 01JA8ZK9N4T2QW7RXF0M3HVB6C  # the rated PublishedItem (ULID)
deviceId: dev_7f3c9a2e4b1d6053       # anonymous author of the rating
value: 4                             # 1..5; one rating per device per item (upsert)
updatedAt: 2026-02-14T12:05:00Z
```
