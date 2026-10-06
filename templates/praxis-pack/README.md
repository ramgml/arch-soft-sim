# praxis-pack — Praxis ExtensionPack starter

A working npm package template for a Praxis extension pack: YAML content in
`pack/`, an optional UI visualizer chunk (`pack/ui/`), and a dependency-free
build (`scripts/build.mjs`) that assembles `dist/` — YAML + chunks + the ESM
bundle (`architecture.md` § 5). Full walkthrough:
[docs/pack-authoring.md](../../docs/pack-authoring.md).

```bash
# rename acme-lab (kebab-case) to your pack id in pack.yaml + package.json
node scripts/build.mjs          # or: npm run build
npm pack                        # prepack runs the build → praxis-pack-*.tgz
```

Then drop the `.tgz` onto **Library → Extension packs** in the Praxis UI —
the pack installs, its track and levels appear, and `acme-lab/flow-view`
renders in the run panel during a run. No registry or CDN needed for local
verification; `npm publish` distributes it for real.
