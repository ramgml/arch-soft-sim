# Praxis — pack authoring guide

How to build, package and publish an ExtensionPack: the npm package template,
semver rules (`requiresEngine` / `requiresPack`), the visualizer plugin surface,
and how to verify everything locally **without a CDN**. The normative contract is
[data-model.md](data-model.md) § Extension packs (manifest, namespace, load
pipeline) and [simulation-engine.md](simulation-engine.md) § Extension seams
(registries, visualizers); this guide is the how-to on top of them.

## 1. What a pack is

An ExtensionPack is content first — YAML documents — and code only where it
earns it (UI visualizer chunks):

| Kind | Where | Notes |
|---|---|---|
| `ExtensionPack` | `pack.yaml` | manifest: identity, semver, `provides` |
| `BlockPreset` | `presets/*.yaml` | an existing block type + pinned params + label |
| `Level` | `levels/*.yaml` | `kind: Level`, `metadata.track` required |
| `Palette` | `palettes/*.yaml` | the track's block universe |
| `Track` | `tracks/*.yaml` | modes, levels, terms, metrics, visualizers |
| language profile | `profiles/*.yaml` | the profile format |
| visualizer chunk | `ui/*.js` | self-contained UI ESM chunk |

Every id a pack provides is namespaced `<packId>/<id>`; file-local ids stay
unprefixed and the loader derives the global form — see
[data-model.md](data-model.md) § Namespace rules. A minimal manifest:

```yaml
apiVersion: praxis/v1
kind: ExtensionPack
metadata:
  id: acme-lab
  title: "ACME Lab — starter extension pack"
  titleRu: "ACME Lab — стартовый пакет расширений"
  version: 1
  requiresEngine: ">=1"
  requiresPack:
    - { id: acme-core, version: "1.x" }
provides:
  palettes:
    - palettes/acme-pipeline.yaml
  tracks:
    - tracks/acme-track.yaml
  levels:
    - levels/flow-basics.yaml
  visualizers:
    - ui/flow-view.js
  presets: []
  profiles: []
  metrics: []
  primitives: []
```

Rules the loader enforces (atomically — any failure rejects the whole pack):
every file listed in `provides` must exist, every file in the pack must be
listed, and each declared visualizer must ship its `.js`/`.mjs` chunk.

## 2. The npm package template

`templates/praxis-pack/` is a working starter pack — copy it, rename `acme-lab`
to your pack id, edit the YAML, done. Layout:

```text
praxis-pack-<packId>/
  package.json        # npm identity + exports + the `praxis` pin (below)
  scripts/build.mjs   # dependency-free build: pack/ → dist/
  pack/               # the pack source tree (pack.yaml + provides files)
  dist/               # generated — never edited: YAML + chunks + manifest.json + index.js
```

`package.json` — note the `exports` map and the `praxis` pin the build
cross-checks against `pack.yaml` (no drift between the two):

```json
{
  "name": "praxis-pack-acme-lab",
  "version": "1.0.0",
  "type": "module",
  "files": ["dist"],
  "exports": {
    ".": "./dist/index.js",
    "./manifest.json": "./dist/manifest.json",
    "./pack.yaml": "./dist/pack.yaml",
    "./ui/*": "./dist/ui/*"
  },
  "scripts": {
    "build": "node scripts/build.mjs",
    "prepack": "node scripts/build.mjs"
  },
  "praxis": {
    "packId": "acme-lab",
    "apiVersion": "praxis/v1",
    "requiresEngine": ">=1",
    "requiresPack": []
  }
}
```

Build (`node scripts/build.mjs`, or automatically via `prepack` on `npm pack` /
`npm publish`) validates the manifest and assembles `dist/`:

```text
dist/
  pack.yaml, presets/, levels/, …   # the YAML documents, copied
  ui/*.js                           # the visualizer chunks, copied
  manifest.json                     # machine-readable identity for consumers
  index.js                          # ESM bundle: manifest + files + lazy visualizer loaders
```

The ESM bundle (`architecture.md` § 5: "ESM bundle + YAML") exports `manifest`,
`files` — the § 8 import documents as text, exactly what the UI import consumes —
and `loadVisualizer(vizId)`, which `import()`s the chunk lazily.

## 3. Semver: versions, `requiresEngine`, `requiresPack`

Four version surfaces, deliberately different:

| Surface | Form | Means |
|---|---|---|
| `package.json` `version` | semver `x.y.z` | the npm distribution; consumers pin ranges over it |
| `metadata.version` | integer | content revision of the manifest itself |
| `metadata.requiresEngine` | semver range | over the engine `apiVersion` major (`praxis/v1` → 1); syntax: `*`, `1`, `1.x`, `=1`, `>=1`, `>1.2`, `<2`, `^1`, `~1.2`, space-ANDed |
| `metadata.requiresPack` | `[{id, version}]` | semver ranges over other packs |

`requiresPack` and npm dependencies mirror each other — the build fails unless
every `requiresPack` entry appears as `"praxis-pack-<id>": "<same range>"` in
`dependencies`:

```json
{
  "dependencies": {
    "praxis-pack-acme-core": "1.x"
  }
}
```

That is the point of npm distribution (architecture § 5): **semver resolution and
load order come from the ecosystem** — npm installs dependencies before the pack
itself, and the § 8 loader topologically sorts local imports the same way. A pack
with an unmet, unknown or cyclic `requiresPack` is rejected — for local imports
by the loader, for npm installs by npm itself.

Publishing is plain npm: `npm publish` (or `npm pack` for a tarball to share
directly). Consumers get the tarball and import it in the Praxis UI — see § 5.
Shared runs of your levels travel through the community backend instead
([community-backend.md](community-backend.md), the published run is the triple
snapshot + params + seed).

## 4. Visualizers (`provides.visualizers`)

A visualizer is a **UI-side** extension ([simulation-engine.md](simulation-engine.md)
§ Extension seams): a self-contained ESM chunk — no imports, no globals beyond
`document` — that renders the run's event log in the run panel. It lives outside
the worker and never touches the engine, so a run with a visualizer produces the
identical event log and metrics as one without (determinism is preserved by
construction). The file stem is the view id: `ui/graph-view.js` →
`<packId>/graph-view`, which is what a Track references:

```yaml
apiVersion: praxis/v1
kind: Track
metadata:
  id: acme-lab/acme-track
  title: "ACME Pipeline"
  titleRu: "Конвейер ACME"
  version: 1
  requiresEngine: ">=1"
palettes: [acme-lab/acme-pipeline]
modes: [concurrency, async, queues]
levels: [acme-lab/flow-basics]
metrics: []
terms: []
visualizers: [acme-lab/flow-view]
```

Module contract — default-export `{ id?, title?, mount(host, api) }`; `mount`
renders into `host` and returns the per-run handle:

```js
export default {
  id: 'flow-view', // optional, defaults to the file stem
  title: 'Flow view', // optional panel heading
  mount(host, api) {
    // api: { vizId, packId, scenario } — the running snapshot
    const el = document.createElement('div');
    host.append(el);
    return {
      onEvent(event) {
        // log events in seq order (engine § 8.3), including <packId>/<eventId> types
        el.textContent = `events: ${event.seq}`;
      },
      onEnd(summary) {
        // { status, metrics, objectives } — the run summary
        el.textContent += ` · status: ${summary.status}`;
      },
      unmount() {
        host.textContent = '';
      },
    };
  },
};
```

Contract details:

- `mount` runs once per run (the panel mounts a fresh instance on every run
  start); `onEvent` is called for every log event in `seq` order; `onEnd` once.
- Rendered output must be a pure function of the event log and the snapshot —
  throttle DOM work by event count, never by wall time, so output stays
  reproducible for a given seed.
- Unknown event types are yours to consume: core views ignore `<packId>/<eventId>`
  events and domain visualizers are their audience.

## 5. Local verification without a CDN

Everything above is verifiable offline — no registry, no CDN:

1. `npm pack` in the template → `praxis-pack-<packId>-<version>.tgz` (runs the
   build via `prepack`).
2. Open the Praxis UI (dev server: `pnpm -F @praxis/ui run dev`, or the built
   `vite preview`) → **Library → Extension packs** → drop the `.tgz` onto the
   drop zone (or pick it in the file picker). Loose YAML + chunk files upload
   the same way.
3. The pack's track and levels appear in the Library. Open a level, press
   **Run** — the track's visualizers render in the run panel as the event log
   arrives. Run twice with the same seed: the run log and the visualizer output
   must be identical.

The same loop is pinned by tests: `packages/schema/test/pack-npm.test.ts` (build
→ tarball → § 8 import) and `e2e/pack-npm.spec.ts` (tarball → UI → visualizer
during a run). A worked pack with a visualizer ships in `content/packs/agent-lab`
(`agent-lab/graph-view`).

## 6. Rejection quick reference

A pack is rejected **atomically** (nothing registers) on any of:

- schema violation in any file, or an unparsable YAML document;
- an id outside the namespace rules, or an id conflict with loaded content
  (loaded content wins — a loaded pack cannot be displaced);
- a file not listed in `provides`, a listed file missing, or a declared
  visualizer without its `.js`/`.mjs` chunk;
- unmet `requiresEngine`, or an unmet / unknown / cyclic `requiresPack`;
- a level graph that fails the validation rules
  ([data-model.md](data-model.md) § Validation rules).

Rejections surface in the UI as readable findings (`path`, `rule`, `message`) —
the same rule codes the validators report.
