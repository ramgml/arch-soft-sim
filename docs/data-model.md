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
- `parameters[].type` — `int | float | bool | enum`; `min/max/step` for numeric, `enum` for enum; `default` required.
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

Every type and every param declared in the table below carries two documentation fields: `doc` — 1–2 sentences of English (for a type: purpose, typical use, port semantics; for a param: meaning + unit, e.g. `tasks/s`, `µs`) — and `docRu` — its Russian mirror, 1:1 in meaning. The strings live in the `doc`/`docRu` columns of the table below (types) and of the param documentation table at the end of this section (params); the fields are UI strings only (palette tooltips, Inspector hints) and change no engine semantics, ids, ranges or defaults. `content/blocks.yaml` mirrors `doc`/`docRu` of every type and param and is validated against the catalog on load. A preset (§ 8) inherits the `doc`/`docRu` of the type it builds on.

| id | category | ports | params | doc | docRu |
|---|---|---|---|---|---|
| `source` | concurrency | `out` | `rate: float 0.1..100000 tasks/s = 10`, `pattern: constant\|poisson\|burst\|ramp = constant`, `burstSize: int 1..10000 = 10`, `taskCount: int 0..10⁷ = 1000`, `key: string = ""`, `writeShare: float 0..1 = 0`, `blockingShare: float 0..1 = 0`, `blockingUs: int 1..10⁷ µs = 1000000` | Generates task traffic into the graph and stamps task meta (`key`, `write`, `blockingUs`). Place it at the left edge of the scenario: its single `out` port feeds the first processing block, and downstream backpressure stalls generation. | Генерирует поток задач в граф и проставляет meta задач (`key`, `write`, `blockingUs`). Размещается на левом краю сценария: единственный порт `out` питает первый блок обработки, а backpressure снизу останавливает генерацию. |
| `sink` | concurrency | `in` | — | Terminal consumer: takes a task off the graph, records its latency from `createdAt` to now and completes it. Every pipeline ends in a sink; the `in` port merges all incoming edges. | Терминальный потребитель: снимает задачу с графа, фиксирует её задержку от `createdAt` до текущего момента и завершает её. Каждый конвейер заканчивается sink; порт `in` сливает все входящие рёбра. |
| `worker-pool` | concurrency | `in`, `out`, `fail` | `workers: int 1..1024 = 4`, `dist: constant\|uniform\|exponential\|bimodal = constant`, `mean: int µs = 100000`, `spread: int µs = 0` | A pool of `workers` execution units, each handling one task at a time — the standard way to add parallelism before a queue or a service. Finished tasks leave on `out`, tasks whose service failed go to `fail` (0..1 edge). | Пул из `workers` единиц выполнения, каждая обрабатывает по одной задаче за раз — стандартный способ добавить параллелизм перед очередью или сервисом. Завершённые задачи уходят на `out`, задачи со сбоем обслуживания — на `fail` (0..1 ребро). |
| `queue` | queues | `in`, `out` | `capacity: int 0..1000000 = 64`, `overflow: block\|drop-new\|drop-tail\|fail = block` | Bounded FIFO buffer — the block where `queue_depth` and `drop_rate` live. Put it before a worker pool or service to absorb bursts; `overflow` decides what happens when the buffer is full. | Ограниченный FIFO-буфер — блок, где живут `queue_depth` и `drop_rate`. Ставится перед пулом воркеров или сервисом, чтобы поглощать всплески; `overflow` определяет поведение при переполнении. |
| `channel` | concurrency | `in`, `out` | `capacity: int 0..1000000 = 0` | Rendezvous or buffered channel between two stages that never drops tasks. With `capacity = 0` sender and receiver meet at the same instant; a buffered channel behaves like a queue with `overflow: block`. | Канал (rendezvous или буферизованный) между двумя стадиями, который никогда не теряет задачи. При `capacity = 0` отправитель и получатель встречаются в один момент; буферизованный канал ведёт себя как очередь с `overflow: block`. |
| `mutex` | concurrency | `in`, `out` | `holdTime: int µs = 50000`, `fairness: fifo\|priority = fifo` | Exclusive lock: a task acquires it, holds for `holdTime` µs and releases — use it to serialize access to a shared record. Waiters are served by `fairness`, multiple `out` edges keep crossed AB-BA streams on their own paths, and a wait cycle ends the run with status `deadlock`. | Эксклюзивная блокировка: задача захватывает её, удерживает `holdTime` µs и отпускает — используется для сериализации доступа к общей записи. Ожидающие обслуживаются по `fairness`, несколько рёбер `out` сохраняют маршруты скрещённых AB-BA потоков, а цикл ожидания завершает запуск статусом `deadlock`. |
| `event-loop` | async | `in`, `out` | `sliceLimit: int µs = 4000`, `lagWarning: int µs = 50000` | A single-threaded loop running tasks in slices of `sliceLimit` µs — the model of asyncio- and Node-style concurrency. A blocking synchronous call (`meta.blockingUs`) stalls the whole loop, and the stall shows in `event_loop_lag`. | Однопоточный цикл, выполняющий задачи слайсами по `sliceLimit` µs — модель асинхронности в стиле asyncio и Node. Блокирующий синхронный вызов (`meta.blockingUs`) останавливает весь цикл, и простой виден по `event_loop_lag`. |
| `timeout-retry` | queues | `in`, `out`, `dlq` | `timeout: int µs = 200000`, `retries: int 0..20 = 3`, `backoff: fixed\|exponential = exponential`, `backoffBase: int µs = 50000`, `jitter: float 0..1 = 0.2` | Wraps a downstream call with a deadline and retries: a call that misses `timeout` µs is re-attempted with backoff, and tasks with exhausted retries leave via `dlq`. Wrap a `service` or `database` edge whose failures should not propagate. | Оборачивает вызов снизу дедлайном и повторами: вызов, не уложившийся в `timeout` µs, повторяется с backoff, а задачи с исчерпанными повторами уходят через `dlq`. Оборачивается ребро к `service` или `database`, чьи сбои не должны распространяться. |
| `load-balancer` | system | `in`, `out` | `strategy: round-robin\|random\|least-connections\|ewma = round-robin` | Spreads tasks over N backend edges: `out` fans out to ≥ 2 edges and each task goes to exactly one backend. Put it before heterogeneous services or queues and compare how strategies change queue depth and latency. | Распределяет задачи по N рёбрам бэкендов: `out` разветвляется на ≥ 2 рёбер и каждая задача попадает ровно одному бэкенду. Ставится перед разнородными сервисами или очередями; сравнение стратегий показывает влияние на глубину очередей и задержки. |
| `rate-limiter` | queues | `in`, `out` | `rps: float 0.1..1000000 = 100`, `burst: int 1..1000000 = 20`, `strategy: token-bucket = token-bucket` | Token bucket admission control: passes `rps` tasks per second with bursts up to `burst`, excess tasks wait — the limiter never drops. Use it to model client-side throttling or an API quota. | Ограничитель на основе token bucket: пропускает `rps` задач в секунду с пачками до `burst`, избыточные задачи ждут — ограничитель никогда не сбрасывает. Моделирует троттлинг на клиенте или квоту API. |
| `cache` | system | `in`, `out`, `miss` | `capacity: int 1..10⁶ = 1024`, `ttl: int µs = 30000000`, `hitLatency: int µs = 1000`, `missLatency: int µs = 100000`, `invalidation: ttl\|explicit = ttl` | Bounded key-value cache in front of an origin, usually a `database`: hits answer on `out` after `hitLatency`, misses route to `miss` and answer when the origin returns. Writes pass through to the origin, and `ttl` or `explicit` control invalidation — `staleness` and `cache_hit_ratio` live here. | Ограниченный кэш ключ-значение перед источником, обычно `database`: попадания отвечают на `out` через `hitLatency`, промахи уходят на `miss` и отвечают по возврату из источника. Записи проходят к источнику, инвалидация управляется `ttl` или `explicit` — здесь живут `staleness` и `cache_hit_ratio`. |
| `database` | system | `in`, `out`, `fail` | `shards: int 1..1024 = 4`, `replicas: int 1..5 = 2`, `replication: sync\|async = async`, `serviceTime: int µs = 50000`, `keyDistribution: uniform\|zipf = uniform` | Sharded replicated record store — the system-design stand-in for a real database. Reads and writes take `serviceTime` µs, `replication` decides when a write is acknowledged — that is what `lost-write` violations and `staleness` are measured against. Operations on an unavailable shard or replica leave on `fail`. | Шардированное реплицированное хранилище записей — замена настоящей базы данных в системном дизайне. Чтение и запись занимают `serviceTime` µs, `replication` определяет момент подтверждения записи — отсюда берутся нарушения `lost-write` и метрика `staleness`. Операции с недоступным шардом или репликой уходят на `fail`. |
| `circuit-breaker` | system | `in`, `out`, `fail` | `errorRateThreshold: float 0..1 = 0.5`, `window: int µs = 10000000`, `cooldown: int µs = 5000000`, `halfOpenProbes: int 1..100 = 3` | Wraps an unreliable dependency: trips on the trailing error rate, fails fast while open and probes the dependency through `half-open`. Place it on the edge to a `service` or `database`; failed-fast tasks leave on `fail` without reaching the dependency. | Оборачивает ненадёжную зависимость: разрывает цепь вызовов по скользящей доле ошибок, быстро отвечает отказом в открытом состоянии и проверяет зависимость через `half-open`. Ставится на ребре к `service` или `database`; быстро отклонённые задачи уходят на `fail`, не доходя до зависимости. |
| `service` | system | `in`, `out`, `fail` | `latency: int µs = 200000`, `errorRate: float 0..1 = 0.01`, `dist: constant\|exponential = exponential` | External dependency with a latency distribution and an error rate — the classic upstream whose unreliability a level is about. Successful responses leave on `out` and failures on `fail`; a `service-down` fault makes every call fail. | Внешняя зависимость с распределением задержки и долей ошибок — классический upstream, ненадёжность которого и исследует уровень. Успешные ответы уходят на `out`, сбои — на `fail`; отказ `service-down` роняет каждый вызов. |
| `bounded-context` | ddd | — | `name: string = "context"` | Groups domain blocks into a bounded context — the unit the `context-isolation` check reasons about. It has no ports: place it among the blocks it names, and cross-context traffic must go through `domain-event` or `port`. | Группирует доменные блоки в ограниченный контекст — единицу, о которой рассуждает проверка `context-isolation`. Портов нет: размещается среди объединяемых блоков, а трафик между контекстами обязан проходить через `domain-event` или `port`. |
| `aggregate` | ddd | `in`, `out` | `optimistic: bool = true`, `maxRetries: int 0..20 = 3` | Serializes record writes through one consistency boundary with optimistic locking — the way to keep an invariant while updates race. Conflicts retry up to `maxRetries`, a commit stamps `meta.writeApplied`, and exhausted retries leave on `fail`. | Сериализует записи через единую границу консистентности с оптимистической блокировкой — способ сохранить инвариант при гонках обновлений. Конфликты повторяются до `maxRetries`, коммит ставит метку `meta.writeApplied`, исчерпанные повторы уходят на `fail`. |
| `domain-event` | ddd | `in`, `out` | `name: string = "event"` | Routes a domain event between bounded contexts — the legal cross-context path. Tasks pass through unchanged but marked `kind: domain-event`, and the same task may carry `meta.invalidate` to a `cache`. | Маршрутизирует доменное событие между ограниченными контекстами — легальный межконтекстный путь. Задачи проходят без изменений, но с меткой `kind: domain-event`; та же задача может нести `meta.invalidate` для кэша. |
| `port` | clean | `in`, `out` | `name: string = "port"` | A consumer-owned contract — the seam a domain block depends on instead of a concrete technology. `dependency-rule` requires edges to run `adapter` → `port` → domain, and the block forwards tasks unchanged. | Контракт, принадлежащий потребителю, — шов, на который доменный блок опирается вместо конкретной технологии. Проверка `dependency-rule` требует направления `adapter` → `port` → домен; блок пропускает задачи без изменений. |
| `adapter` | clean | `in`, `out` | `name: string = "adapter"`, `direction: driving\|driven = driving` | Implements a `port` on some technology — database, message bus or another service. `direction: driving` initiates use cases, `driven` serves them, and `dependency-rule` allows only `adapter` → `port` edges. | Реализует `port` на некоторой технологии — база данных, шина сообщений или другой сервис. `direction: driving` инициирует use case, `driven` обслуживает их; проверка `dependency-rule` разрешает только рёбра `adapter` → `port`. |
| `layer` | clean | `in`, `out` | `name: string = "layer"`, `level: int 0..9 = 0` | Marks a clean-architecture layer with its `level`: a layer may depend only on lower levels (`dependency-rule`). The block is transparent to tasks and forwards them unchanged. | Помечает слой чистой архитектуры его уровнем `level`: слой может зависеть только от более низких уровней (`dependency-rule`). Блок прозрачен для задач и пропускает их без изменений. |

The **core** catalog is closed; new types arrive through the plugin API ([simulation-engine.md](simulation-engine.md) § 9 — registration, not core patch) or as presets (§ 8), then group into palettes and tracks (§ 12).

### Param documentation

`doc`/`docRu` of every param declared in the `params` column above — the complete core param set:

| block · param | doc | docRu |
|---|---|---|
| `source` · `rate` | Task arrival rate, tasks/s. | Скорость прихода задач, tasks/s. |
| `source` · `pattern` | Inter-arrival pattern: `constant`, `poisson`, `burst` or `ramp`. | Закон интервалов между задачами: `constant`, `poisson`, `burst` или `ramp`. |
| `source` · `burstSize` | Tasks generated per burst tick (`burst` pattern), tasks. | Число задач за один такт пачки (шаблон `burst`), задач. |
| `source` · `taskCount` | Total tasks generated before the source stops, tasks. | Всего задач, после которых источник останавливается, задач. |
| `source` · `key` | Record key stamped as `meta.key` on every task; empty string — no stamp. | Ключ записи, проставляемый как `meta.key` каждой задаче; пустая строка — без метки. |
| `source` · `writeShare` | Share of tasks marked `meta.write` (read/write mix), 0..1. | Доля задач с меткой `meta.write` (смесь чтений и записей), 0..1. |
| `source` · `blockingShare` | Share of tasks stamped `meta.blockingUs` with a synchronous call, 0..1. | Доля задач с меткой `meta.blockingUs` о синхронном вызове, 0..1. |
| `source` · `blockingUs` | Duration of the stamped synchronous call, µs. | Длительность проставляемого синхронного вызова, µs. |
| `worker-pool` · `workers` | Execution units in the pool, units. | Единиц выполнения в пуле, шт. |
| `worker-pool` · `dist` | Service-time distribution: `constant`, `uniform`, `exponential` or `bimodal`. | Распределение времени обслуживания: `constant`, `uniform`, `exponential` или `bimodal`. |
| `worker-pool` · `mean` | Mean service time per task, µs. | Среднее время обслуживания задачи, µs. |
| `worker-pool` · `spread` | Spread around the mean for `uniform` and `bimodal`, µs. | Разброс вокруг среднего для `uniform` и `bimodal`, µs. |
| `queue` · `capacity` | Buffer capacity, tasks. | Ёмкость буфера, задач. |
| `queue` · `overflow` | Policy when full: `block` (backpressure), `drop-new`, `drop-tail` or `fail`. | Политика при переполнении: `block` (backpressure), `drop-new`, `drop-tail` или `fail`. |
| `channel` · `capacity` | Buffer slots: 0 — rendezvous, above 0 — buffered with backpressure when full, tasks. | Слотов буфера: 0 — rendezvous, больше 0 — буфер с backpressure при заполнении, задач. |
| `mutex` · `holdTime` | Time the lock is held per task, µs. | Время удержания блокировки одной задачей, µs. |
| `mutex` · `fairness` | Wait-queue order: `fifo` — by arrival, `priority` — highest `meta.priority` first. | Порядок очереди ожидания: `fifo` — по приходу, `priority` — сначала с большим `meta.priority`. |
| `event-loop` · `sliceLimit` | Max time a task runs before yielding, µs. | Максимальное время выполнения задачи перед уступкой, µs. |
| `event-loop` · `lagWarning` | Event-loop lag threshold for the warning event, µs. | Порог задержки цикла для события предупреждения, µs. |
| `timeout-retry` · `timeout` | Deadline of one attempt, µs. | Дедлайн одной попытки, µs. |
| `timeout-retry` · `retries` | Re-attempts after the first try; total attempts = `retries` + 1, count. | Повторов после первой попытки; всего попыток = `retries` + 1, шт. |
| `timeout-retry` · `backoff` | Delay schedule between attempts: `fixed` or `exponential`. | Закон пауз между попытками: `fixed` или `exponential`. |
| `timeout-retry` · `backoffBase` | Base delay between attempts — constant for `fixed`, doubling per attempt for `exponential`, µs. | Базовая пауза между попытками — постоянная для `fixed`, удваивается с каждой попыткой для `exponential`, µs. |
| `timeout-retry` · `jitter` | Random jitter fraction added to the backoff delay, 0..1. | Доля случайного джиттера, добавляемая к паузе backoff, 0..1. |
| `load-balancer` · `strategy` | Routing strategy: `round-robin`, `random`, `least-connections` or `ewma`. | Стратегия маршрутизации: `round-robin`, `random`, `least-connections` или `ewma`. |
| `rate-limiter` · `rps` | Sustained token refill rate, tasks/s. | Постоянная скорость пополнения токенов, tasks/s. |
| `rate-limiter` · `burst` | Bucket size — the allowed burst, tasks. | Размер бакета — допустимая пачка, задач. |
| `rate-limiter` · `strategy` | Algorithm; the core catalog defines `token-bucket` only. | Алгоритм; ядро каталога определяет только `token-bucket`. |
| `cache` · `capacity` | Max cached entries, records. | Максимум записей в кэше, шт. |
| `cache` · `ttl` | Entry lifetime before silent expiry, µs. | Время жизни записи до тихого истечения, µs. |
| `cache` · `hitLatency` | Answer delay on a cache hit, µs. | Задержка ответа при попадании в кэш, µs. |
| `cache` · `missLatency` | Answer delay on a miss after the origin returns, µs. | Задержка ответа при промахе после возврата из источника, µs. |
| `cache` · `invalidation` | Expiry policy: `ttl` — by age, `explicit` — by a `domain-event`. | Политика инвалидации: `ttl` — по возрасту, `explicit` — по доменному событию. |
| `database` · `shards` | Key partitions, shards. | Партиций по ключу, шардов. |
| `database` · `replicas` | Replicas per shard, units. | Реплик на шард, шт. |
| `database` · `replication` | Write acknowledgement: `sync` — after all live replicas apply, `async` — the leader acks first. | Подтверждение записи: `sync` — после применения всеми живыми репликами, `async` — лидер подтверждает сразу. |
| `database` · `serviceTime` | Time of one read or write operation, µs. | Время одной операции чтения или записи, µs. |
| `database` · `keyDistribution` | Key spread over shards: `uniform` or `zipf` (hot shards). | Распределение ключей по шардам: `uniform` или `zipf` (горячие шарды). |
| `circuit-breaker` · `errorRateThreshold` | Trailing error rate that trips the breaker open, 0..1. | Скользящая доля ошибок, разрывающая цепь, 0..1. |
| `circuit-breaker` · `window` | Trailing window the error rate is computed over, µs. | Скользящее окно, по которому считается доля ошибок, µs. |
| `circuit-breaker` · `cooldown` | Time the breaker stays open before `half-open`, µs. | Время открытого состояния до `half-open`, µs. |
| `circuit-breaker` · `halfOpenProbes` | Probe tasks let through in `half-open` before closing, count. | Пробных задач, пропускаемых в `half-open` перед закрытием, шт. |
| `service` · `latency` | Response latency — `exponential` mean or `constant` value, µs. | Задержка ответа — среднее `exponential` или константа `constant`, µs. |
| `service` · `errorRate` | Probability a call fails, 0..1. | Вероятность сбоя вызова, 0..1. |
| `service` · `dist` | Latency distribution: `constant` or `exponential`. | Распределение задержки: `constant` или `exponential`. |
| `bounded-context` · `name` | Context name shown on the canvas and in check reports, text. | Имя контекста на холсте и в отчётах проверок, текст. |
| `aggregate` · `optimistic` | Locking mode: `true` — optimistic version checks, `false` — pessimistic internal mutex. | Режим блокировок: `true` — оптимистическая проверка версий, `false` — пессимистическая внутренняя блокировка. |
| `aggregate` · `maxRetries` | Version-conflict retries before giving up, count. | Повторов при конфликте версий до отказа, шт. |
| `domain-event` · `name` | Event name shown on the canvas, text. | Имя события на холсте, текст. |
| `port` · `name` | Port name shown on the canvas, text. | Имя порта на холсте, текст. |
| `adapter` · `name` | Adapter name shown on the canvas, text. | Имя адаптера на холсте, текст. |
| `adapter` · `direction` | Role: `driving` — initiates use cases, `driven` — serves them. | Роль: `driving` — инициирует use case, `driven` — обслуживает их. |
| `layer` · `name` | Layer name shown on the canvas, text. | Имя слоя на холсте, текст. |
| `layer` · `level` | Layer height: an edge may only point to a smaller level, 0..9. | Высота слоя: ребро может указывать только на меньший уровень, 0..9. |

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
- `parameters[]` are rendered in the Inspector in declaration order; `type`, `min/max/step`, `enum` drive the controls.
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
| `runtime` | `concurrency`, `async`, `queues` | mode → categories table (below) |
| `system-design` | `system` | mode → categories table |
| `architecture` | `ddd`, `clean` | mode → categories table |

Core tracks resolve block types through the mode → categories table (rule 6); levels of new tracks — through the union of `palettes` from their Track manifest (§ 12).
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
  version: 1
  requiresEngine: ">=1"
palettes:                        # ≥ 1 palette ids; REQUIRED for tracks outside core
  - agent-lab/llm-entities
  - agent-lab/agent-workflow
modes: [agent-lab/agent-loop]    # modes that levels of the track MAY declare
levels: [agent-lab/agent-basics] # levels belonging to the track
metrics: [agent-lab/token-cost]  # metrics the track adds (MetricRegistry or aggregates)
terms: [agent-lab/agent, agent-lab/tool, agent-lab/graph, agent-lab/crew]  # profile term keys
visualizers: [agent-lab/graph-view]  # UI-side view ids
```

Field rules: `palettes` — the union of the palettes is the set of block types allowed in the track's levels; for **core tracks the field is omitted** — their sets are derived from the mode → categories table (§ 6); this is the only special case of the model, fixed here. `modes` / `levels` / `metrics` / `terms` / `visualizers` — ids resolvable in loaded content/registries; any unresolvable id → the track is rejected by validation (the same rule as for packs, § 8).

### Core tracks

The three core Track manifests (`palettes` is omitted — per the rule above; the `terms` lists are the source of the glossary split, [glossary.md](glossary.md) § Concept matrix):

```yaml
# content/tracks/runtime.yaml
apiVersion: praxis/v1
kind: Track
metadata: { id: runtime, title: "Concurrency & Async", titleRu: "Многопоточность и асинхронность", version: 1, requiresEngine: ">=1" }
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
metadata: { id: system-design, title: "System Design", titleRu: "Системный дизайн", version: 1, requiresEngine: ">=1" }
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
metadata: { id: architecture, title: "Architecture", titleRu: "Архитектура", version: 1, requiresEngine: ">=1" }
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
