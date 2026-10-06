[English] | [Русский](README.ru.md)

# Praxis

**Practice without code.**

Praxis is a web platform where developers learn to design concurrent and distributed systems through visual modeling — without writing code, with language-profile switching. You assemble a system from blocks on a canvas, tune it with sliders and switches, run a deterministic simulation, and watch the consequences: backpressure, deadlocks, cascading failures. It is not a game "about programming" — it is a trainer for intuition about how systems behave.

## Problem

Developers study concurrency, asynchrony, queues, system design, DDD and architectural patterns in fragments:

- Books give theory but no feel for the system.
- Courses are tied to a specific language and teach syntax, not thinking.
- Real production is a bad teacher: mistakes are expensive, feedback is slow.
- Terminology differs across languages (goroutine vs thread vs task), creating the false impression that these are different concepts.
- Tools are scattered: one simulator for queues, another for DDD, a third for system design.

The result: a developer knows the words but not the cause-and-effect links between decisions and system behavior.

## Solution

A single web simulation platform where you:

1. Assemble a system from abstract blocks on a visual canvas.
2. Configure parameters with sliders and switches — no code.
3. Run the simulation and watch the behavior unfold.
4. See metrics and animations: where the jam is, who blocks whom, what breaks under load.
5. Switch the language profile: the same abstraction is called goroutine in Go, Thread in Java, Task in Python and Rust.
6. Progress through one of three focused tracks — Concurrency & Async, System Design, Architecture — or design freely in the sandbox.

## Learning tracks

The curriculum is three independent core tracks — start with any of them; all share one engine, one canvas and one sandbox:

1. **Concurrency & Async** (7 levels, R1–R7, modes `concurrency`/`async`/`queues`): execution units, locks and races, queues and backpressure, event loop, timeouts/retries/DLQ, deadlocks.
2. **System Design** (5 levels, S1–S5, mode `system`): load balancing, caching, sharding & replication, cascading failures, consistency & CAP.
3. **Architecture** (5 levels, A1–A5, modes `ddd`/`clean`): bounded contexts and domain events, aggregates and invariants, ports & adapters, dependency rule, anti-corruption layer.

Tracks are created, not hard-coded: a new track starts with a new palette of entities and its own vocabulary — e.g. an AI-agents track (agent/tool/graph blocks, LangChain, LangGraph, CrewAI).

## Key principles

1. **Language independence through abstractions.** Neutral concepts come first: execution unit, channel, event, port, aggregate. A language is a "profile" that changes only labels and hints.
2. **No-code by default.** Everything is done with the mouse: drag-and-drop, sliders, switches. Code can be inspected but never needs to be written.
3. **Honest simulation.** The model reproduces real effects: backpressure, starvation, deadlocks, event-loop lag, cascading failures.
4. **Feedback through consequences.** You see not "right/wrong" but what exactly broke and why.
5. **Progression from simple to complex.** Each level introduces one new concept and one new trap, inside its track — runtime and architecture topics never interleave.
6. **A bridge to reality.** After a level — optional pseudocode and equivalents in different languages.
7. **Extensible by design.** New blocks, levels, profiles, metrics — and entire learning tracks — are created without patching the core: a new track begins with a new palette of entities (e.g. AI agents: agent/tool/graph blocks with LangChain, LangGraph, CrewAI vocabulary), distributed as declarative extension packs and a plugin API.

## How it works

1. You pick a learning track and a level — or the sandbox.
2. You see the canvas with a partially assembled system and the level's goal.
3. You drag blocks, connect them, tune parameters.
4. You run the simulation.
5. You watch the animation and metrics, and find the problem.
6. You fix the scheme, re-run, compare.
7. You reach the goal — and get the debrief: what the bottleneck was, which concepts were involved, how it looks in different languages.
8. You move to the next level.

## What makes it different

| Existing solution | Limitation | Praxis |
|---|---|---|
| Threaded Paws, Parallel Islands | Only concurrency, one language | All topics, language-independent |
| System Design Sim | Only system design | Plus concurrency, DDD, architecture |
| DDD Cards, Event Storming | A workshop, no simulation | Live simulation with metrics |
| Clean-Architecture-Visualizer | Only code visualization | Modeling without code |
| Courses and books | Passive learning | Active learning through consequences |
| Single mixed curriculum | topics blur together | three focused tracks — plus new tracks authored from new entity palettes |
| Closed simulators and courses | Functionality cannot be extended | Extensible architecture: ExtensionPack + plugin API |

The main difference: a single environment where the same abstractions work across all modes, and language profiles remove the terminology barrier.

## Documentation

- [AGENTS.md](AGENTS.md) - working rules for AI agents in this repo.
- [CONTRIBUTING.md](CONTRIBUTING.md) - branching model, PR policy, commit and tagging conventions.
- [docs/architecture.md](docs/architecture.md) — platform architecture: layers, modules, tech stack, extensibility, roadmap.
- [docs/simulation-engine.md](docs/simulation-engine.md) — normative specification of the simulation core: virtual time, determinism, primitives, metrics.
- [docs/data-model.md](docs/data-model.md) — scenario schema, the core catalog of 20 blocks, entity palettes and track manifests, language profiles, extension packs.
- [docs/community-backend.md](docs/community-backend.md) — the normative community backend contract (Phase 4): HTTP API, published scenario/level entities, anonymous device identity, moderation, limits.
- [docs/pack-authoring.md](docs/pack-authoring.md) — the pack authoring guide: the npm package template, semver (`requiresEngine` / `requiresPack`), visualizers, local verification without a CDN.
- [docs/levels.md](docs/levels.md) — the 18 levels across three core learning tracks: progression, win criteria, traps.
- [docs/glossary.md](docs/glossary.md) — the terminology translator: 18 abstractions across Go, Java, Python, Rust.

## Roadmap

1. **Phase 1 — Core:** engine, canvas, inspector; modes `concurrency`, `async`, `queues`; the full Concurrency & Async track (R1–R7).
2. **Phase 2 — System design:** mode `system`, fault injection; System Design track (S1–S5); language profiles; glossary.
3. **Phase 3 — Architecture:** modes `ddd`, `clean`; event storming; dependency-rule validator; Architecture track (A1–A5).
4. **Phase 4 — Community:** sandbox with sharing, user levels, ratings — user levels and new tracks with new entity palettes (distributed as extension packs); the community backend is contracted in [docs/community-backend.md](docs/community-backend.md).

## Status

**Phase 3 — Architecture: done.** Modes `ddd` and `clean`, event storming, the dependency-rule validator and the Architecture track (A1–A5) are in. With them the roadmap's phases 1–3 are complete: the deterministic engine core, the schema/content loader and the web app (canvas, inspector, run playback) exist, and all three core tracks — Concurrency & Async (R1–R7), System Design (S1–S5) and Architecture (A1–A5) — are playable end-to-end in the browser with golden-replay guarantees: every level opens, the simulation runs, and the win criterion is reachable by the player (check rules `dependency-rule` / `context-isolation`, metric `invariant_violations`). Language profiles (Go/Java/Python/Rust), the interactive glossary, fault injection and the open sandbox round it out.

**Phase 4 — Community: done.** The first real extension pack is in: `content/packs/agent-lab` (LangChain / LangGraph / CrewAI) ships three BlockPresets over existing catalog types (`langchain-agent`, `langgraph-flow`, `crewai-crew` — no new primitives), the `agent-lab/ai-agents` palette, the `agent-lab/agents-track` track with four levels, and a language profile of agent terms. It proves the [data-model](docs/data-model.md) § 8 pack pipeline end-to-end on content: the pack track shows up in the Library and its levels play to their win criteria in the browser. The normative backend contract is in place too — [docs/community-backend.md](docs/community-backend.md): publish/list/get of scenarios and levels, ratings and progress over HTTP, the published run being the reproducible triple snapshot + params + seed, anonymous device tokens, moderation by hiding, size limits.

All of it ships: sandbox sharing by reproducible link (snapshot + params + seed, bit-for-bit replay) and YAML import, runtime ExtensionPack import from files (atomic rejection, persisted), the community backend MVP with the Community library and publish from the sandbox, ratings and progress sync, and packs distributed as npm packages with UI visualizers loaded as ESM chunks (`<packId>/<vizId>`). With that the roadmap's phases 1–4 are complete.

License: TBD.
