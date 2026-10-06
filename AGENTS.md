# AGENTS.md

Working rules for AI agents operating in this repository. Humans: see [CONTRIBUTING.md](CONTRIBUTING.md); this file is the agent-side contract.

## What this repo is

Praxis — a no-code platform for learning concurrency and system design through deterministic visual simulation. **Phase 0: normative documentation only, no code.** The docs are the product; the 20/17/2/18/18 core contract (blocks / metrics / check rules / profile terms / levels) is the baseline tagged `v0.1.0`.

## Documentation map

| Document | What it is |
|---|---|
| [README.md](README.md) / [README.ru.md](README.ru.md) | product overview, principles, tracks, roadmap (EN/RU pair, edit both) |
| [docs/architecture.md](docs/architecture.md) | platform architecture: layers, modules, tech stack, extensibility, roadmap |
| [docs/simulation-engine.md](docs/simulation-engine.md) | normative spec of the simulation core: virtual time, determinism, primitives, metrics, run protocol, extension seams — **the source of metric names** |
| [docs/data-model.md](docs/data-model.md) | scenario schema, core block catalog, palettes & track authoring, language profiles, extension packs — **the single source of ids** |
| [docs/community-backend.md](docs/community-backend.md) | normative community backend contract (Phase 4): HTTP API, published entities, device identity, moderation, limits |
| [docs/pack-authoring.md](docs/pack-authoring.md) | pack authoring guide: npm package template, semver (`requiresEngine`/`requiresPack`), visualizers, local verification |
| [docs/levels.md](docs/levels.md) | 18 levels across three core tracks: progression, win criteria, traps |
| [docs/glossary.md](docs/glossary.md) | terminology translator: 18 abstractions in Go, Java, Python, Rust |
| [CONTRIBUTING.md](CONTRIBUTING.md) | human workflow: branching, PR policy, commit/tag conventions |
| [CONTEXT.md](CONTEXT.md) | the original concept note (Russian), kept current with the spec |

Authority relations: ids come from data-model (§ 3 catalog, § 12 Palette/Track manifests); metric names come from engine § 5.2; win criteria reference engine § 5.2 metrics and data-model § 7 rules. When two docs disagree, the normative one wins and the other gets fixed in the same change.

## Ground rules

1. **Normative sections require a PR** (trunk-based, squash-merge): `docs/data-model.md` § 2, § 3, § 5, § 6, § 7, § 8, § 9, § 12, § 13 (Community entities); `docs/simulation-engine.md` § 3, § 4, § 5.2, § 8, § 9; all of `docs/community-backend.md`; track tables in `docs/levels.md` / `docs/glossary.md`. Direct commits to `main` are fine for typos, README, CONTEXT.md, tooling.
2. **Never renumber doc sections** — cross-references go by section names (e.g. "§ Track and Palette schema"), never by new numbers.
3. **Core ids are frozen**: 18 level ids (`sequential-processing` … `anti-corruption-layer`), 20 blocks, 17 metrics, 2 check rules (`dependency-rule`, `context-isolation`), 18 profile terms. Track numbering is per-track (`R1–R7`, `S1–S5`, `A1–A5`) + numberless shared `sandbox`. Stale numbered level references (the word "level"/"уровень" followed by digits) are bugs — convert to `R#/S#/A#` or delete.
4. **Consistency contracts** (breaking any of these is a regression):
   - track → allowed `mode` values tables in `data-model.md` § 6 and `architecture.md` § 3 are **byte-identical**;
   - `levels:`/`terms:` in the three core Track manifests (data-model § 12) = level ids of the three tables in `levels.md` = glossary matrix split (11/1/6);
   - palette blocks ⊆ core 20 ∪ `<packId>/*`; pack example vocabulary: `agent-lab` (LangChain / LangGraph / CrewAI);
   - every fenced ```yaml block in the docs parses; sandbox has no `track` field.
5. **Languages**: normative spec — English; `README.md`/`README.ru.md` — 1:1 pairs, edit both; `CONTEXT.md` — Russian; all ids — kebab-case Latin.

## Git

- Branch model: trunk-based; short-lived `docs/…`, `spec/…`, `feat/…`, `fix/…`; squash-merge. Details: [CONTRIBUTING.md](CONTRIBUTING.md).
- **Agents work in dedicated worktrees** — `git worktree add /work/kwork/arch-soft-sim-task-<id> <branch>` — and never switch branches in the main checkout (`/work/projects/arch-soft-sim`): parallel agents and the user's dev server live there. PRs are pushed from the worktree; the worktree and its branch are removed after merge. A bare `git worktree add … <branch>` fails while the branch is checked out elsewhere — and inside a `cmd | tail` pipeline the fatal is masked by `pipe_exit_status`; run bare worktree/branch commands without pipes.
- Commits: Conventional Commits with per-file scopes (`docs(data-model): …`, `spec(engine): …`). `spec:` = normative semantics change → minor tag (`v0.2.0`, …) after a coherent portion lands.
- Tags mark contract revisions, not feature releases. `engine-v1.0.0` will anchor `requiresEngine` when code exists.

## Orenda

- Project **№ 18 «Praxis»**; this checkout's agent identity lives in `.orenda/agent.yaml` (url + token, mode 0600). **Never commit, print, or transmit the token.** The file is gitignored — keep it that way.
- Etiquette: one claim at a time; `submit` only work you verified; `comment` + stop when blocked; `release` before walking away; propose new work with self-sufficient descriptions (goal, scope, DoD) instead of parking it in comments.
- Task descriptions reference the spec by file + section; DoD must be machine-checkable where possible.

## Verification (run before submitting)

```bash
# 1. All docs YAML snippets parse
python3 - <<'EOF'
import re, yaml, glob
for f in glob.glob('docs/*.md') + ['README.md', 'README.ru.md']:
    for s in re.findall(r'```yaml\n(.*?)```', open(f).read(), re.S):
        yaml.safe_load(s)
print('yaml OK')
EOF

# 2. All relative md links resolve
grep -ohE '\]\((docs/[^)]*|README[^)]*|CONTRIBUTING[^)]*|AGENTS[^)]*|CONTEXT[^)]*)\)' README.md README.ru.md CONTRIBUTING.md AGENTS.md CONTEXT.md docs/*.md | \
  sed -E 's/^\]\((.*)\)$/\1/' | sort -u | while read -r p; do test -f "$p" || echo "MISSING $p"; done

# 3. No stale numbered level references (must print nothing)
grep -rniE 'levels? [0-9]+|уровн[ьяеи]+ [0-9]+' README.md README.ru.md CONTRIBUTING.md AGENTS.md docs/ || true

# 4. No foreign codename (must print 0)
grep -rio conflux README.md README.ru.md docs/ | wc -l
```

After substantive spec changes also re-check contract sets (rule 4) with a set-compare script against data-model § 12 manifests.
