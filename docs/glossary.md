# Praxis — Glossary / Terminology Translator

**Status:** normative content, Phase 0. The abstraction ids in the matrix are exactly the 18 core `terms` keys required by the language profile schema ([data-model.md](data-model.md) § Language profile schema); new domains add their own namespaced terms (§ Concept matrix, New-domain terms).

---

## 1. Why terminology differs

The same design concept is named differently per language, and the names carry different runtime baggage: a `goroutine` is scheduled by the runtime, a Java `Thread` is an OS thread, a Python `Task` lives on an event loop, a Rust `Task` on a work-stealing runtime. Courses tied to one language teach the name, not the concept — which is why "goroutine vs thread vs task" feels like three different ideas. Praxis fixes the concept (the 18 abstraction ids below) and makes the language a **profile**: labels and hints change, semantics do not.

---

## 2. Concept matrix

Rows = abstraction ids, grouped by track (the split follows the `terms` of the core Track manifests, [data-model.md](data-model.md) § Track and Palette schema). Each cell: term + one-line hint. These rows are the canonical content of `content/profiles/{go,java,python,rust}.yaml`.

### Runtime track (11 abstractions)

| abstraction | Go | Java | Python | Rust |
|---|---|---|---|---|
| `execution-unit` | **goroutine** — lightweight, M:N-scheduled by the runtime | **Thread** — OS thread, expensive to spawn | **Task** (asyncio) — coroutine driven by the event loop | **Task** (tokio) — green task on a work-stealing runtime |
| `queue` | **buffered channel** — bounded, sender blocks when full | **ArrayBlockingQueue** — bounded, optional blocking ops | **queue.Queue** — thread-safe, blocking `put`/`get` | **mpsc::sync_channel** — bounded, blocking `send` |
| `channel` | **channel** — rendezvous when unbuffered | **BlockingQueue** — always buffered | **asyncio.Queue** — buffered, async API | **mpsc::channel** — buffered, async `send` |
| `mutex` | **sync.Mutex** — blocks the OS thread | **synchronized** — monitor lock on the object | **asyncio.Lock** — cooperative, yields to the loop | **Mutex** (std) — blocks the thread |
| `atomic` | **sync/atomic** — `atomic.Int64` CAS ops | **AtomicInteger** — CAS in `java.util.concurrent.atomic` | **GIL-bounded ops** — no user-level atomics; the GIL makes single ops safe, not your sequences | **AtomicU64** (`std::sync::atomic`) — CAS ops |
| `wait-select` | **select** — wait on several channels | **wait/notify** — monitor condition waiting | **await** — wait on any awaitable | **select!** (tokio) — wait on several futures |
| `timeout` | **context.WithTimeout** — deadline propagation | **CompletableFuture.orTimeout** — or `get(timeout)` | **asyncio.wait_for** — wrap any awaitable | **tokio::time::timeout** — wrap any future |
| `backoff-retry` | **loop + `time.Sleep`** — no stdlib helper | **loop + `Thread.sleep`** — Resilience4j is the de-facto helper | **loop + `asyncio.sleep`** — tenacity is the de-facto helper | **loop + `tokio::time::sleep`** — backoff crates |
| `event-loop` | **none** — the runtime scheduler is implicit and not exposed | **none in stdlib** — `EventLoopGroup` (Netty) is de-facto | **asyncio loop** — `asyncio.run()` | **tokio runtime** — `Runtime::new()` |
| `future` | **`<-chan T`** — single-shot receive as a future | **CompletableFuture** — composable, thenable | **asyncio.Future** — awaited result holder | **`std::future::Future`** — poll-based, composable |
| `backpressure` | **buffered channel** — send blocks when full | **`java.util.concurrent.Flow`** — reactive streams `request(n)` | **bounded `queue.Queue`** — `put()` blocks the producer | **bounded channel** — `send` awaits when full |

### System design track (1 abstraction)

The System Design track reuses the runtime vocabulary (queue, backpressure, timeouts) and adds `circuit-breaker` as its own abstraction.

| abstraction | Go | Java | Python | Rust |
|---|---|---|---|---|
| `circuit-breaker` | **none in stdlib** — gobreaker is de-facto | **Resilience4j CircuitBreaker** — de-facto | **none in stdlib** — aiobreaker and similar | **none in stdlib** — tower middleware crates |

### Architecture track (6 abstractions)

| abstraction | Go | Java | Python | Rust |
|---|---|---|---|---|
| `aggregate` | **struct + repository idiom** — DDD aggregate root by convention | **JPA entity / DDD aggregate root** — boundary by convention | **class + repository idiom** | **struct + trait idiom** |
| `bounded-context` | **package per context** — import boundary | **Maven/Gradle module** — build boundary | **subpackage** — import boundary | **crate/module** — compilation boundary |
| `domain-event` | **struct + event bus** | **record + `ApplicationEventPublisher`** (Spring, de-facto) | **dataclass + event bus** | **enum/struct + channel** |
| `port` | **interface** — consumer-defined | **interface** — consumer-defined | **`abc.ABC`** — consumer-defined | **trait** — consumer-defined |
| `adapter` | **struct implementing the interface** | **class implementing the interface** | **class implementing the ABC** | **struct implementing the trait** |
| `dependency-rule` | **import direction** — checked via the import graph | **ArchUnit rules** — de-facto | **import-linter** — de-facto | **crate/module visibility** |

### New-domain terms

New domains add terms keyed `<packId>/<termId>` — rendered from their own profiles ([data-model.md](data-model.md) § Language profile schema). Term ids and block ids are independent namespaces (as in core: `execution-unit` vs `worker-pool`). Example from the AI-agents worked example ([data-model.md](data-model.md) § Track and Palette schema): `agent-lab/agent` → LangChain `AgentExecutor` / LangGraph `Node` / CrewAI `Agent`.

Hints are deliberately conservative: standard libraries first; de-facto third-party names only where the standard library has nothing (marked "de-facto").

---

## 3. Notes on near-synonyms

- **«канал» ≠ «очередь» ≠ `BlockingQueue`.** A Go channel with `capacity = 0` is a **rendezvous**: a send waits for a receiver — ownership of the value passes hand-to-hand, and closing a channel is a broadcast ("no more values"). A `BlockingQueue` is always a buffer: producers never meet consumers, there is no close-with-drain semantics, and the boundary is capacity, not synchronization. In Praxis: `channel` with `capacity: 0` vs `queue` — different blocks, different semantics, engine § 4.4–4.5.
- **`goroutine` / `Thread` / `Task`.** All are execution units, but cost and scheduling differ by orders of magnitude: goroutines are heap-small and runtime-scheduled; `Thread`s map to OS threads; asyncio Tasks multiplex on one loop and stall on any blocking call (the R5 trap). One abstraction id, three runtime contracts.
- **`select` / `wait/notify` / `await` / `select!`.** All compose waiting, on different primitives: Go selects over channels, Java waits on a monitor condition, Python awaits awaitables, tokio selects over futures. The transferable skill is "wait on the first of many events", not the syntax.
- **`sync.Mutex` / `synchronized` / `asyncio.Lock` / `Mutex`.** Same exclusion, different blocking model: OS-thread blocking vs monitor vs **cooperative** yield to the event loop. An `asyncio.Lock` held across a blocking call stalls the loop — the R5 trap again, seen from the lock side.
- **`Future` vs channel/queue.** A future is a **one-shot** value ("this will resolve once"); a channel/queue is a **stream** (many values, many semantics of closing). Wrapping a one-shot into a channel idiom is common in Go precisely because Go has no first-class future — the hint cell `<-chan T` names that workaround.

---

## 4. How profiles work

- A language profile changes **labels and hints only** — the `term`, `hint`, `snippet` fields of `content/profiles/*.yaml` ([data-model.md](data-model.md) § Language profile schema). Every core profile MUST define all 18 core keys; profiles of new tracks MUST define the `terms` of their Track manifest and MAY omit core keys ([data-model.md](data-model.md) § Track and Palette schema).
- Engine semantics are profile-independent: the same scenario, params and seed produce the same run under any profile — this is the Determinism contract ([simulation-engine.md](simulation-engine.md) § 3). Switching a profile mid-session never changes a run's outcome, only what blocks are called on the canvas.
- Hovering any block shows its abstraction id with equivalents in all four languages — the matrix above is that tooltip's content.
