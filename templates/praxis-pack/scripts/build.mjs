#!/usr/bin/env node
// Praxis ExtensionPack build (docs/pack-authoring.md) — assembles `dist/` from
// the `pack/` source tree: the YAML documents and the optional UI ESM chunks
// (`provides.visualizers`, engine § 9) copied as-is, plus two generated files:
//   dist/manifest.json — machine-readable pack identity (npm consumers);
//   dist/index.js      — the ESM bundle: manifest + `files` (the § 8 import
//                        documents as text) + lazy visualizer loaders.
// Dependency-free on purpose: the template builds with plain Node ≥ 18.
// `npm pack` runs this via `prepack`, so the tarball always carries a fresh
// `dist/` — feed that tarball to the Praxis UI to install the pack.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = join(ROOT, '..');
const PACK_SRC = join(PKG_ROOT, 'pack');
const DIST = join(PKG_ROOT, 'dist');

const fail = (message) => {
  console.error(`pack-build: ${message}`);
  process.exit(1);
};

// ---- tiny YAML subset reader (the manifest shape of data-model § 8) --------

const scalar = (text) => text.trim().replace(/^['"]|['"]$/g, '');

function blockOf(lines, key) {
  const head = new RegExp(`^\\s*${key}:\\s*(.*)$`);
  const start = lines.findIndex((l) => head.test(l));
  if (start < 0) return { inline: undefined, lines: [] };
  const inline = lines[start].replace(new RegExp(`^\\s*${key}:\\s*`), '');
  const indent = lines[start].match(/^ */)[0].length;
  const rest = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    if (line.match(/^ */)[0].length <= indent) break;
    rest.push(line);
  }
  return { inline, lines: rest };
}

function listEntries(lines, key) {
  const block = blockOf(lines, key);
  if (block.inline === undefined) return [];
  const inline = block.inline.trim();
  if (inline.startsWith('[')) {
    const inner = inline.slice(1, inline.endsWith(']') ? -1 : undefined).trim();
    return inner === '' ? [] : inner.split(',').map((s) => scalar(s));
  }
  return block.lines
    .filter((l) => /^\s*-\s+/.test(l))
    .map((l) => scalar(l.replace(/^\s*-\s+/, '')));
}

function mapListEntries(lines, key) {
  const block = blockOf(lines, key);
  if (block.inline === undefined) return [];
  const inline = block.inline.trim();
  if (inline === '[]') return [];
  const out = [];
  let current;
  for (const line of block.lines) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item) {
      current = {};
      out.push(current);
      const body = item[1].trim();
      const inner = body.startsWith('{') ? body.slice(1, body.endsWith('}') ? -1 : undefined) : body;
      for (const pair of inner.split(',')) {
        const kv = /^\s*([A-Za-z][\w-]*):\s*(.+?)\s*$/.exec(pair);
        if (kv) current[kv[1]] = scalar(kv[2]);
      }
      continue;
    }
    const kv = /^\s+([A-Za-z][\w-]*):\s*(.+?)\s*$/.exec(line);
    if (kv && current) current[kv[1]] = scalar(kv[2]);
  }
  return out;
}

// ---- validations ----------------------------------------------------------

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
// semver ranges over the engine major (data-model § 8 `requiresEngine`):
// comparators, partial versions and wildcards, ANDed by whitespace
const RANGE_TOKEN = /^(\*|x|X|[<>]=?|=|\^|~)?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function main() {
  if (!existsSync(PACK_SRC)) fail(`no pack/ source tree at ${PACK_SRC}`);
  const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'));
  if (!SEMVER.test(pkg.version ?? '')) fail(`package.json version "${pkg.version}" is not semver (x.y.z)`);
  if (pkg.type !== 'module') fail('package.json must set "type": "module" (the chunks and the bundle are ESM)');

  const manifestPath = join(PACK_SRC, 'pack.yaml');
  if (!existsSync(manifestPath)) fail('pack/pack.yaml is missing');
  const manifestText = readFileSync(manifestPath, 'utf8');
  const lines = manifestText.split('\n');
  if (!/^apiVersion:\s*praxis\/v1\s*$/m.test(manifestText)) fail('pack.yaml: apiVersion must be "praxis/v1"');
  if (!/^kind:\s*ExtensionPack\s*$/m.test(manifestText)) fail('pack.yaml: kind must be "ExtensionPack"');

  const meta = blockOf(lines, 'metadata').lines;
  const packId = scalar(blockOf(meta, 'id').inline ?? '');
  const manifestVersion = scalar(blockOf(meta, 'version').inline ?? '');
  const requiresEngine = scalar(blockOf(meta, 'requiresEngine').inline ?? '');
  const requiresPack = mapListEntries(meta, 'requiresPack');
  if (!KEBAB.test(packId)) fail(`metadata.id "${packId}" is not kebab-case`);
  if (!/^\d+$/.test(manifestVersion)) fail(`metadata.version "${manifestVersion}" is not an integer`);
  if (requiresEngine === '') fail('metadata.requiresEngine is missing');
  if (requiresEngine.split(/\s+/).some((t) => !RANGE_TOKEN.test(t))) {
    fail(`metadata.requiresEngine "${requiresEngine}" is not a semver range (e.g. ">=1")`);
  }
  for (const dep of requiresPack) {
    if (!KEBAB.test(dep.id ?? '')) fail(`requiresPack entry ${JSON.stringify(dep)} needs a kebab-case id`);
    if ((dep.version ?? '').split(/\s+/).some((t) => t === '' || !RANGE_TOKEN.test(t))) {
      fail(`requiresPack entry ${JSON.stringify(dep)} needs a semver range version`);
    }
    // semver + load order come from the ecosystem (architecture § 5): the npm
    // dependency MUST mirror the range of the requiresPack entry
    const depName = `praxis-pack-${dep.id}`;
    const declared = (pkg.dependencies ?? {})[depName];
    if (declared !== dep.version) {
      fail(`requiresPack {id: ${dep.id}, version: ${dep.version}} must be mirrored as dependencies.${depName}: "${dep.version}" (got ${JSON.stringify(declared)})`);
    }
  }

  // the `praxis` field of package.json mirrors the manifest — no drift
  const pin = pkg.praxis ?? {};
  if (pin.packId !== packId || pin.apiVersion !== 'praxis/v1' || pin.requiresEngine !== requiresEngine) {
    fail('package.json "praxis" must mirror pack.yaml ({packId, apiVersion, requiresEngine})');
  }
  if (JSON.stringify(pin.requiresPack ?? []) !== JSON.stringify(requiresPack)) {
    fail('package.json "praxis.requiresPack" must mirror pack.yaml');
  }

  const providesBlock = blockOf(lines, 'provides').lines;
  const SECTIONS = ['presets', 'levels', 'profiles', 'palettes', 'tracks', 'visualizers', 'metrics', 'primitives'];
  const provides = {};
  for (const section of SECTIONS) provides[section] = listEntries(providesBlock, section);

  const listed = new Set(['pack.yaml']);
  for (const files of Object.values(provides)) {
    for (const file of files) {
      if (listed.has(file)) fail(`provides lists "${file}" twice`);
      listed.add(file);
      if (!existsSync(join(PACK_SRC, file))) fail(`provides lists "${file}" but pack/${file} does not exist`);
    }
  }
  for (const file of walk(PACK_SRC)) {
    const rel = file.slice(PACK_SRC.length + 1).replaceAll('\\', '/');
    if (!listed.has(rel)) fail(`pack/${rel} is not listed in provides (§ 8: unexpected file in pack)`);
    if (!/\.(?:ya?ml|m?js)$/i.test(rel)) fail(`pack/${rel} is neither a YAML document nor a .js/.mjs ESM chunk`);
  }
  for (const chunk of provides.visualizers) {
    if (!/\.(?:m?js)$/i.test(chunk)) fail(`visualizer "${chunk}" is not a .js/.mjs UI ESM chunk (engine § 9)`);
    if (!/export\s+default/.test(readFileSync(join(PACK_SRC, chunk), 'utf8'))) {
      fail(`visualizer "${chunk}" must default-export { mount(host, api) } (engine § 9)`);
    }
  }

  // ---- assemble dist/ -----------------------------------------------------

  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });
  cpSync(PACK_SRC, DIST, { recursive: true });

  const files = [...listed].sort();
  const manifest = {
    name: pkg.name,
    version: pkg.version,
    packId,
    apiVersion: 'praxis/v1',
    requiresEngine,
    requiresPack,
    provides,
    files,
  };
  writeFileSync(join(DIST, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const textFiles = {};
  for (const rel of files) textFiles[rel] = readFileSync(join(DIST, rel), 'utf8');
  const visualizers = {};
  const loaders = [];
  for (const chunk of provides.visualizers) {
    const vizId = posix.basename(chunk).replace(/\.[^.]*$/, '');
    visualizers[vizId] = `./${chunk}`;
    loaders.push(`  ${JSON.stringify(vizId)}: () => import(${JSON.stringify(`./${chunk}`)}),`);
  }
  const bundle = `// generated by scripts/build.mjs — do not edit.
// ESM bundle of the ExtensionPack (architecture § 5): the manifest, the § 8
// import documents as text (\`files\`), and lazy loaders for the UI visualizer
// chunks (engine § 9). \`files\` is exactly what the Praxis UI import expects.
export const manifest = ${JSON.stringify(manifest, null, 2)};
export const files = ${JSON.stringify(textFiles, null, 2)};
export const visualizers = ${JSON.stringify(visualizers, null, 2)};
const loaders = {
${loaders.join('\n')}
};
export async function loadVisualizer(vizId) {
  const load = loaders[vizId];
  if (!load) throw new Error(${JSON.stringify(`${packId}: unknown visualizer "`) } + vizId + '"');
  return load();
}
export default { manifest, files, visualizers, loadVisualizer };
`;
  writeFileSync(join(DIST, 'index.js'), bundle);

  const size = walk(DIST).reduce((n, f) => n + statSync(f).size, 0);
  console.log(`pack-build: ${packId}@${pkg.version} → dist/ (${files.length} files, ${size} bytes)`);
}

main();
