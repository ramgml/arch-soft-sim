// Phase 4 npm distribution (architecture § 5) — the pack template
// (templates/praxis-pack) builds with its dependency-free `scripts/build.mjs`,
// `npm pack` produces the tarball, and every artifact installs through the § 8
// import pipeline without any CDN: the generated ESM bundle (`files` map) and
// the unpacked tarball both classify, load and register like an uploaded pack.
// Also pins `requiresEngine` semver handling in the build.

import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { classifyPackDocuments, loadContent, validateScenario } from '../src/index.js';

const TEMPLATE = join(import.meta.dirname, '../../../templates/praxis-pack');
const out = mkdtempSync(join(tmpdir(), 'praxis-pack-npm-'));

execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: TEMPLATE, stdio: 'pipe' });
const tarballName = execFileSync('npm', ['pack', '--pack-destination', out], { cwd: TEMPLATE, stdio: 'pipe' })
  .toString()
  .trim()
  .split('\n')
  .pop()!;

afterAll(() => rmSync(out, { recursive: true, force: true }));

const bundle = await import(pathToFileURL(join(TEMPLATE, 'dist/index.js')).href) as {
  manifest: { packId: string; requiresEngine: string; files: string[] };
  files: Record<string, string>;
  visualizers: Record<string, string>;
  loadVisualizer(id: string): Promise<{ default: { mount: unknown } }>;
};

/** Upload documents → § 8 classify + load, like the Library import does. */
function importDocs(docs: { name: string; text: string }[]) {
  const classified = classifyPackDocuments(docs);
  const files = classified.files.map((f) => ({ path: `packs/${classified.packId}/${f.path}`, text: f.text }));
  const loaded = loadContent(files);
  return { classified, loaded };
}

describe('templates/praxis-pack — build output', () => {
  it('dist/ carries the manifest, the ESM bundle and the visualizer chunk', () => {
    const manifest = JSON.parse(readFileSync(join(TEMPLATE, 'dist/manifest.json'), 'utf8'));
    expect(manifest).toMatchObject({
      name: 'praxis-pack-acme-lab',
      version: '1.0.0',
      packId: 'acme-lab',
      apiVersion: 'praxis/v1',
      requiresEngine: '>=1',
      requiresPack: [],
    });
    expect(manifest.files).toEqual(['levels/flow-basics.yaml', 'pack.yaml', 'palettes/acme-pipeline.yaml', 'tracks/acme-track.yaml', 'ui/flow-view.js']);
    expect(bundle.manifest.packId).toBe('acme-lab');
    expect(Object.keys(bundle.files).sort()).toEqual(manifest.files);
  });

  it('the bundle lazy-loads the visualizer ESM chunk (engine § 9)', async () => {
    expect(bundle.visualizers).toEqual({ 'flow-view': './ui/flow-view.js' });
    const mod = await bundle.loadVisualizer('flow-view');
    expect(typeof mod.default.mount).toBe('function');
  });

  it('the build rejects a requiresEngine that is not a semver range', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'praxis-pack-bad-'));
    const root = join(scratch, 'praxis-pack');
    try {
      cpSync(TEMPLATE, root, { recursive: true });
      const manifestPath = join(root, 'pack/pack.yaml');
      writeFileSync(manifestPath, readFileSync(manifestPath, 'utf8').replace('requiresEngine: ">=1"', 'requiresEngine: "engine-one"'));
      let stderr = '';
      try {
        execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
      } catch (e) {
        stderr = String((e as { stderr?: Buffer }).stderr ?? '');
      }
      expect(stderr).toContain('is not a semver range');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe('the built pack installs through the § 8 pipeline', () => {
  for (const source of ['bundle', 'tarball'] as const) {
    it(`imports as a pack from the ${source}`, async () => {
      const docs =
        source === 'bundle'
          ? Object.entries(bundle.files).map(([name, text]) => ({ name, text }))
          : await (async () => {
              const { unpackNpmPack } = await import('../src/tarball.js');
              return unpackNpmPack(new Uint8Array(readFileSync(join(out, tarballName))));
            })();
      const { classified, loaded } = importDocs(docs);
      expect(classified.findings).toEqual([]);
      expect(loaded.findings).toEqual([]);
      expect(loaded.content!.packs.get('acme-lab')).toBeDefined();
      expect(loaded.content!.levels.get('acme-lab/flow-basics')).toBeDefined();
      expect(loaded.content!.visualizers.get('acme-lab/flow-view')?.text).toContain('export default');
    });
  }

  it('the pack level passes § 6 graph validation against the loaded context', () => {
    const { loaded } = importDocs(Object.entries(bundle.files).map(([name, text]) => ({ name, text })));
    const level = loaded.content!.levels.get('acme-lab/flow-basics')!;
    expect(validateScenario(level, loaded.content!.ctx).filter((f) => f.severity === 'error')).toEqual([]);
    expect(loaded.content!.tracks.get('acme-lab/acme-track')!.visualizers).toEqual(['acme-lab/flow-view']);
  });
});
