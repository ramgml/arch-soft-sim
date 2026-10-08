# Praxis — Platform Architecture

**Status:** normative, Phase 0. Platform architecture: layers, modules, tech stack, extensibility, determinism, target repository layout, roadmap.
Engine semantics: [simulation-engine.md](simulation-engine.md); content schemas and ids: [data-model.md](data-model.md); level content: [levels.md](levels.md); terminology: [glossary.md](glossary.md); community backend: [community-backend.md](community-backend.md).

---

## 1. Overview

Praxis is a web platform where developers learn to design concurrent and distributed systems by building block graphs on a canvas, running a deterministic simulation and observing metrics — without writing code. One simulation core serves all six modes; content is organized into learning tracks (core: Concurrency & Async, System Design, Architecture — new ones are authored, not hard-coded); a mode is an overlay that decides which blocks, metrics and visualizers are featured.

```mermaid
flowchart TD
    subgraph UI["UI layer"]
        C[Canvas — PixiJS scene graph] --- I[Inspector]
        C --- M[Metrics panels, animation, Gantt, wait-for graph]
        I --- M
        L[Level library / Sandbox] --- C
    end
    subgraph APP["Application layer"]
        R[Level runner] --- P[Profile switcher]
        P --- PB[Playback controller]
    end
    subgraph CORE["Simulation core — Web Worker"]
        E[Engine: scheduler, primitives] --- EN[Entities &amp; task model]
        EN --- ME[Metrics engine]
    end
    subgraph CONTENT["Declarative content — YAML"]
        B[blocks.yaml] --- LV[levels/*.yaml]
        LV --- PR[profiles/*.yaml]
        PR --- PK[packs/*]
    end
    UI -->|"run:start"| CORE
    CORE -->|"metrics:batch · log:events · run:end"| UI
    APP --> CONTENT
    CORE -->|"registries"| CONTENT
```

The UI never runs simulation code: everything below the Application layer executes in a Web Worker and communicates only via the run protocol (§ 4, [simulation-engine.md](simulation-engine.md) § 8.3).

---

## 2. Module map

Nine modules; the first eight are from the original concept, the ninth is added by this architecture for extensibility:

1. **Canvas** — one shared graph canvas for all modes: blocks, edges, drag-and-drop, wiring, selection.
2. **Simulation modes** — six overlays (`concurrency, async, queues, system, ddd, clean`) over the single core (§ 3).
3. **Language profiles** — profile switcher; renames labels/hints per [glossary.md](glossary.md); zero effect on runs.
4. **Parameter inspector** — fields rendered from the scenario's `parameters` list; live `$param` bindings into block params ([data-model.md](data-model.md) § 2, § 5).
5. **Metrics & visualization** — throughput/latency panels, animated tasks moving along the graph, Gantt, wait-for graph, bottleneck highlighting; all views are projections of the event log.
6. **Level library** — three core track libraries (Runtime R1–R7, System Design S1–S5, Architecture A1–A5) of [levels.md](levels.md) plus levels of authored tracks; start state, objective display, completion flow.
7. **Sandbox** — free building, shared across all tracks: player-defined parameters and objectives ([data-model.md](data-model.md) § SandboxScenario). The workbench layer includes **event storming**: rapid `domain-event` sticker placement (an empty-canvas click) and grouping — into an `aggregate` by wiring `domain-event.out → aggregate.in`, into a `bounded-context` by declaration order ([data-model.md](data-model.md) § 2).
8. **Glossary** — the interactive translator of [glossary.md](glossary.md); block tooltips reuse its matrix.
9. **Extension packs** — `ExtensionPack` management (import, validation, namespace), plugin API surface, the three registries (§ 5), and Palette/Track manifests.

---

## 3. Simulation modes

A mode is an **overlay on one engine** — there is exactly one simulation core:

- which block categories are allowed (validation table: [data-model.md](data-model.md) § Validation rules);
- which metrics are shown by default (from the core 17);
- which visualizers are active (e.g. wait-for graph for `concurrency`, hot-shard map for `system`).

Each level belongs to a track; the track fixes its modes:

| track | allowed `mode` values | block types |
|---|---|---|
| `runtime` | `concurrency`, `async`, `queues` | union of the track's palettes (§ 12) |
| `system-design` | `system` | union of the track's palettes (§ 12) |
| `architecture` | `ddd`, `clean` | union of the track's palettes (§ 12) |

The palette and default metrics of a level follow its track (§ 12): the allowed block types are the union of the track's palettes.

Modes do not fork semantics: a `mutex` behaves identically in `concurrency` and in `ddd`. Adding a mode = a new overlay descriptor (allowed categories + default metrics + visualizer set), not an engine change.

---

## 4. Tech stack

Fixed choices:

- **TypeScript SPA**; no backend for Phases 1–3.
- **Backend (Phase 4 only)** — one **Node.js + TypeScript** service (`packages/server/`), REST/JSON over HTTPS per [community-backend.md](community-backend.md): storage in **PostgreSQL** (items, ratings, progress, device tokens, moderation log) plus **S3-compatible object storage** for ExtensionPack blobs (content-addressed by sha256, [data-model.md](data-model.md) § Community entities). Community features are additive; the SPA stays self-sufficient without the backend.
- **React** — UI chrome: inspector, panels, menus, modals.
- **PixiJS** — rendering of the canvas scene graph and animation of thousands of tasks.
- **Zustand** — editor state (selection, viewport, palette, inspector bindings).
- **Engine** — a pure TS module running in a **Web Worker**: no DOM, no wall clock, no RNG outside the run PRNG ([simulation-engine.md](simulation-engine.md) § 3). Exchange via the run protocol: `run:start`, `metrics:batch` (throttled 10 Hz), `log:events`, `run:end`.
- **Content** — YAML files validated against schemas derived from [data-model.md](data-model.md).
- **i18n** — UI strings are i18n keys with `en`/`ru` locales (the product is bilingual); `document.documentElement.lang` mirrors the active locale. Authored captions carry `title` (en) + optional `titleRu`, scenario parameters `label` + optional `labelRu`, and track cards a `description`/`descriptionRu` subtitle pair — each half renders only in its own locale.
- **Performance targets** (design goals, not guarantees): engine ≥ 10⁶ events/s in a Web Worker (Chrome, mid-range laptop); UI ≥ 60 fps with 2000 animated tasks on the canvas.

---

## 5. Extensibility & plugins

Extensibility is a day-one requirement; the model is **hybrid** — two paths:

**(a) Declarative ExtensionPacks — the primary path (~90% of cases), no code:**

- block **presets** (existing `type` + fixed `params` + `label`),
- **levels**, **language profiles**, **metric aggregates** (pure functions over metric values at the same `simTime`),
- **entity palettes** (`kind: Palette`) and **track manifests** (`kind: Track`, [data-model.md](data-model.md) § Track and Palette schema).

Manifest, namespace `<packId>/<id>` and rejection rules: [data-model.md](data-model.md) § Extension packs. Loading: local import of the pack (YAML); packs declare `requiresPack: [{id, version}]` (semver; unmet, unknown or cyclic dependency → the pack is rejected; local imports are topologically sorted, [data-model.md](data-model.md) § Extension packs). Distribution as npm packages (ESM bundle + YAML, served via CDN) is Phase 4 — semver and load order come from the ecosystem, no own backend (template + publishing how-to: [pack-authoring.md](pack-authoring.md)). Versioning via `apiVersion` / `requiresEngine` / `requiresPack`.

**(b) Plugin API — code extensions:**

- new **engine primitives** (`PrimitiveRegistry`), **metrics** (`MetricRegistry`), **objective evaluators** (`ObjectiveEvaluatorRegistry`);
- contract `onEvent(state, event, ctx)`, `ctx = {schedule, rng, emit}`; the `rng` is the run PRNG — determinism MUST hold for extensions, nondeterministic extensions are rejected at load ([simulation-engine.md](simulation-engine.md) § 9);
- **visualizers** are a UI-side extension point: shipped inside the ExtensionPack as UI ESM chunks (`provides.visualizers`), loaded by dynamic `import()` and registered against the event log under `<packId>/<vizId>`; they live outside the worker ([simulation-engine.md](simulation-engine.md) § 9); the chunk contract and a worked example: [pack-authoring.md](pack-authoring.md).

**Extension surfaces, explicitly:** block presets, levels, language profiles, metrics, check rules, engine primitives, visualizers, entity palettes, tracks.

Creating a new track (e.g. AI agents — agent/tool/graph entities with LangChain, LangGraph, CrewAI vocabulary): (1) define the new entity types — declarative presets over core primitives, or new primitives with code semantics via the plugin API (`PrimitiveRegistry`, `onEvent(state, event, ctx)`); (2) group them into palettes of entities (`kind: Palette`, reusable across tracks); (3) author the track over the palettes (`kind: Track`: modes, levels, terms, metrics, visualizers); (4) write levels and a language profile; (5) distribute as an ExtensionPack. Core stays untouched; the engine sees only registered types — palettes and tracks are content above it. Worked example: [data-model.md](data-model.md) § Track and Palette schema.

The architectural invariant: **the core knows nothing about concrete blocks or metrics — only about the registries.** Adding a block or a metric is a registration, never a core patch. If code extensions later need stricter isolation (e.g. WASM modules or SES compartments instead of JS in the Worker), only the loading mechanism changes; the `onEvent` contract and the registries stay.

---

## 6. Determinism & sharing

A run is the triple (scenario snapshot, params, seed) → identical event log and metrics ([simulation-engine.md](simulation-engine.md) § 3). Therefore a shareable URL = scenario snapshot + params + seed reproduces the run bit-for-bit on any machine; fault injection is part of the snapshot and replay is exact. Code extensions obey the same contract (§ 5), so a shared run including plugin primitives is reproducible as well.

---

## 7. Target repository layout

```text
packages/engine/     # pure TS simulation core + registries (Web Worker entry)
packages/schema/     # content schemas (zod), graph validator, YAML loader — implementation of data-model.md § 2/§ 5/§ 6/§ 8/§ 9/§ 11/§ 12
packages/ui/         # React + PixiJS SPA, modules of § 2
packages/server/     # community backend service (Phase 4): REST/JSON API of community-backend.md
content/             # blocks.yaml, levels/, profiles/
content/packs/       # extension packs (§ 5)
docs/                # this documentation package
```

A backend is optional and arrives in Phase 4 (progress saving, scenario sharing, ratings) as the `packages/server/` service — its normative contract is [community-backend.md](community-backend.md) (HTTP API, entities, identification, moderation, limits). Until then the SPA is fully self-sufficient.

---

## 8. Roadmap

Four phases (refined from the original concept):

- **Phase 1 — Core:** engine (scheduler, determinism, metrics), canvas + inspector; modes `concurrency`, `async`, `queues`; the full Concurrency & Async track (R1–R7); content schemas generated from [data-model.md](data-model.md).
- **Phase 2 — System design:** mode `system`, fault injection; System Design track (S1–S5); language profiles (Go, Java, Python, Rust); glossary module.
- **Phase 3 — Architecture:** modes `ddd`, `clean`; event storming on the canvas; dependency-rule validator; Architecture track (A1–A5).
- **Phase 4 — Community:** sandbox with sharing, user levels, ratings — user levels and new tracks (with new entity palettes) are distributed as ExtensionPacks (§ 5), a backend appears only here (its normative contract: [community-backend.md](community-backend.md)).
