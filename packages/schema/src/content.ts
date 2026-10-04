// content/ loader — docs/data-model.md § 1 (layout), § 12 (Palette/Track),
// § 8 (pack namespace + load pipeline), § 9 (profiles).
// Content loading is all-or-nothing per pack (§ 8: "Any failure rejects the
// pack atomically"); core content loads first, then packs in dependency order.

import { parse } from 'yaml';
import { z } from 'zod';
import {
  BlockDecl,
  CORE_BLOCKS,
  CORE_METRICS,
  CORE_MODES,
  CORE_TERMS,
  CORE_TRACKS,
  KEBAB_RE,
  ParamDecl,
  blockDecl,
} from './catalog.js';
import { Finding, finding } from './errors.js';
import {
  BlockPresetManifest,
  ExtensionPackManifest,
  LanguageProfile,
  PaletteManifest,
  TrackManifest,
  blockPresetSchema,
  extensionPackSchema,
  languageProfileSchema,
  paletteSchema,
  trackSchema,
} from './manifests.js';
import { Scenario, scenarioSchema } from './scenario.js';
import { ValidationContext } from './validate.js';

/** One parsed content file: path is relative to `content/` (§ 1). */
export interface ContentFile {
  path: string;
  text: string;
}

export interface LoadedContent {
  palettes: Map<string, PaletteManifest>;
  tracks: Map<string, TrackManifest>;
  profiles: Map<string, LanguageProfile>;
  packs: Map<string, ExtensionPackManifest>;
  levels: Map<string, Scenario>;
  /** ValidationContext over all loaded tracks + pack block types. */
  ctx: ValidationContext;
}

const blocksMirrorSchema = z.object({
  blocks: z.array(z.strictObject({
    id: z.string(),
    category: z.string().optional(),
    ports: z.array(z.string()).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  })),
});

function issuesToString(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
}

function parseDoc(file: ContentFile, findings: Finding[]): unknown | undefined {
  try {
    return parse(file.text);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    findings.push(finding(file.path, 'yaml', message));
    return undefined;
  }
}

function hasErrors(findings: readonly Finding[]): boolean {
  return findings.some((f) => f.severity === 'error');
}

/** Loads the whole `content/` tree: core files first, then packs (§ 8 order). */
export function loadContent(files: readonly ContentFile[]): { findings: Finding[]; content?: LoadedContent } {
  const findings: Finding[] = [];
  const content: LoadedContent = {
    palettes: new Map(),
    tracks: new Map(),
    profiles: new Map(),
    packs: new Map(),
    levels: new Map(),
    ctx: { tracks: new Map(), blockTypes: new Map() },
  };
  for (const t of CORE_TRACKS) content.ctx.tracks.set(t.id, { id: t.id, modes: t.modes });

  const coreFiles = files.filter((f) => !f.path.startsWith('packs/'));
  const packFiles = files.filter((f) => f.path.startsWith('packs/'));

  loadCore(content, coreFiles, findings);
  if (!hasErrors(findings)) loadPacks(content, packFiles, findings);
  if (!hasErrors(findings)) resolveContentRefs(content, findings);
  return { findings, content: hasErrors(findings) ? undefined : content };
}

/**
 * § 8 load pipeline step "id resolution against the registries and already-loaded
 * content" + § 12 field rules: every track id (palettes, levels, metrics, terms,
 * visualizers) must resolve once all content is loaded.
 */
function resolveContentRefs(content: LoadedContent, findings: Finding[]): void {
  const knownMetrics = new Set<string>(CORE_METRICS);
  const knownTerms = new Set<string>(CORE_TERMS);
  const knownVisualizers = new Set<string>();
  // profile term keys loaded anywhere (core 18 + `<packId>/<termId>` from pack profiles)
  for (const profile of content.profiles.values()) {
    for (const key of Object.keys(profile.terms)) knownTerms.add(key);
  }
  for (const [packId, pack] of content.packs) {
    for (const m of pack.provides.metrics ?? []) knownMetrics.add(m.includes('/') ? m : `${packId}/${m}`);
    for (const v of pack.provides.visualizers ?? []) knownVisualizers.add(`${packId}/${v.replace(/.*\//, '').replace(/\.[a-z]+$/, '')}`);
  }
  for (const track of content.tracks.values()) {
    const at = (field: string, i: number): string => `tracks/${track.metadata.id}:${field}[${i}]`;
    track.modes.forEach((mode, i) => {
      if (!track.metadata.id.includes('/') && !CORE_MODES.includes(mode)) {
        findings.push(finding(at('modes', i), 'mode-allowed', `core track mode "${mode}" is not one of the six core modes`));
      }
    });
    track.levels.forEach((levelId, i) => {
      if (!content.levels.has(levelId)) findings.push(finding(at('levels', i), 'track-resolvable', `track "${track.metadata.id}" references unknown level "${levelId}"`));
    });
    track.metrics.forEach((metricId, i) => {
      if (!knownMetrics.has(metricId)) findings.push(finding(at('metrics', i), 'track-resolvable', `track "${track.metadata.id}" references unresolvable metric "${metricId}"`));
    });
    track.terms.forEach((termId, i) => {
      if (!knownTerms.has(termId)) findings.push(finding(at('terms', i), 'track-resolvable', `track "${track.metadata.id}" references unresolvable term "${termId}"`));
    });
    track.visualizers.forEach((vizId, i) => {
      if (!knownVisualizers.has(vizId)) findings.push(finding(at('visualizers', i), 'track-resolvable', `track "${track.metadata.id}" references unresolvable visualizer "${vizId}"`));
    });
    for (const paletteId of track.palettes ?? []) {
      if (!content.palettes.has(paletteId)) {
        findings.push(finding(`tracks/${track.metadata.id}:palettes`, 'track-resolvable', `track "${track.metadata.id}" references unknown palette "${paletteId}"`));
      }
    }
  }
}

// ---- core content (§ 1: blocks.yaml, tracks/, levels/, profiles/) -------------

function loadCore(content: LoadedContent, files: readonly ContentFile[], findings: Finding[]): void {
  for (const file of files) {
    const doc = parseDoc(file, findings);
    if (doc === undefined) continue;
    if (file.path === 'blocks.yaml') {
      validateBlocksMirror(file, doc, findings);
      continue;
    }
    if (file.path.startsWith('tracks/')) {
      loadTrack(content, file.path, doc, findings);
      continue;
    }
    if (file.path.startsWith('levels/')) {
      loadLevel(content, file.path, doc, findings);
      continue;
    }
    if (file.path.startsWith('profiles/')) {
      // § 9: core profiles (go/java/python/rust) MUST contain all 18 core keys.
      loadProfile(content, file.path, doc, CORE_TERMS, findings);
      continue;
    }
    findings.push(finding(file.path, 'schema', `unexpected core content file (§ 1 layout): ${file.path}`));
  }
}

/** `content/blocks.yaml` is a generated mirror of the § 3 tables — it must match the catalog exactly. */
function validateBlocksMirror(file: ContentFile, doc: unknown, findings: Finding[]): void {
  const parsed = blocksMirrorSchema.safeParse(doc);
  if (!parsed.success) {
    findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
    return;
  }
  const seen = new Set<string>();
  for (const [i, entry] of parsed.data.blocks.entries()) {
    seen.add(entry.id);
    const decl = blockDecl(entry.id);
    if (!decl) {
      findings.push(finding(`${file.path}:blocks[${i}]`, 'block-type-allowed', `"${entry.id}" is not a core catalog type (§ 3)`));
      continue;
    }
    if (entry.ports !== undefined && entry.ports.join(',') !== decl.ports.join(',')) {
      findings.push(finding(`${file.path}:blocks[${i}]:ports`, 'schema', `ports of "${entry.id}" diverge from the § 3 table`));
    }
  }
  for (const core of CORE_BLOCKS) {
    if (!seen.has(core.id)) findings.push(finding(`${file.path}:blocks`, 'schema', `core block "${core.id}" missing from the mirror`));
  }
}

function loadTrack(content: LoadedContent, path: string, doc: unknown, findings: Finding[]): void {
  const parsed = trackSchema.safeParse(doc);
  if (!parsed.success) {
    findings.push(finding(path, 'schema', issuesToString(parsed.error)));
    return;
  }
  const track = parsed.data;
  const isCore = !track.metadata.id.includes('/');
  // § 12: core tracks omit `palettes`; tracks outside core REQUIRE ≥ 1 palette.
  if (!isCore && (!track.palettes || track.palettes.length === 0)) {
    findings.push(finding(`${path}:palettes`, 'schema', `track "${track.metadata.id}" is outside core and requires ≥ 1 palette (§ 12)`));
  }
  if (isCore && track.palettes !== undefined) {
    findings.push(finding(`${path}:palettes`, 'schema', 'core tracks MUST omit "palettes" (§ 12, the only special case of the model)'));
  }
  if (content.tracks.has(track.metadata.id)) {
    findings.push(finding(path, 'id-uniqueness', `duplicate track id "${track.metadata.id}"`));
    return;
  }
  content.tracks.set(track.metadata.id, track);
  content.ctx.tracks.set(track.metadata.id, { id: track.metadata.id, modes: track.modes });
}

function loadLevel(content: LoadedContent, path: string, doc: unknown, findings: Finding[]): void {
  const parsed = scenarioSchema.safeParse(doc);
  if (!parsed.success) {
    findings.push(finding(path, 'schema', issuesToString(parsed.error)));
    return;
  }
  const level = parsed.data;
  if (content.levels.has(level.metadata.id)) {
    findings.push(finding(path, 'id-uniqueness', `duplicate level id "${level.metadata.id}"`));
    return;
  }
  content.levels.set(level.metadata.id, level);
}

function loadProfile(content: LoadedContent, path: string, doc: unknown, requiredTerms: readonly string[], findings: Finding[]): void {
  const parsed = languageProfileSchema.safeParse(doc);
  if (!parsed.success) {
    findings.push(finding(path, 'schema', issuesToString(parsed.error)));
    return;
  }
  const profile = parsed.data;
  for (const key of requiredTerms) {
    if (!profile.terms[key]) findings.push(finding(`${path}:terms`, 'schema', `missing required term "${key}" (§ 9)`));
  }
  content.profiles.set(path, profile);
}

// ---- packs (§ 8: namespace rules, atomic rejection, dependency order) ----------

function loadPacks(content: LoadedContent, files: readonly ContentFile[], findings: Finding[]): void {
  const packs = new Map<string, { manifest?: ExtensionPackManifest; files: ContentFile[] }>();
  for (const file of files) {
    const packId = file.path.split('/')[1] ?? '';
    if (!KEBAB_RE.test(packId)) {
      findings.push(finding(file.path, 'schema', `pack directory "${packId}" is not a kebab-case packId (§ 8)`));
      continue;
    }
    const entry = packs.get(packId) ?? { files: [] };
    if (file.path === `packs/${packId}/pack.yaml`) {
      const doc = parseDoc(file, findings);
      if (doc === undefined) continue;
      const parsed = extensionPackSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else entry.manifest = parsed.data;
    } else {
      entry.files.push(file);
    }
    packs.set(packId, entry);
  }
  const loaded = new Set<string>();
  const loading = new Set<string>();
  const load = (packId: string): boolean => {
    if (loaded.has(packId)) return true;
    if (loading.has(packId)) {
      findings.push(finding(`packs/${packId}`, 'schema', `cyclic requiresPack at "${packId}" (§ 8)`));
      return false;
    }
    loading.add(packId);
    const entry = packs.get(packId);
    if (!entry) {
      findings.push(finding(`packs/${packId}`, 'schema', `requiresPack references unknown pack "${packId}"`));
      return false;
    }
    if (!entry.manifest) {
      findings.push(finding(`packs/${packId}`, 'schema', `pack "${packId}" has no valid pack.yaml`));
      return false;
    }
    let ok = true;
    for (const dep of entry.manifest.metadata.requiresPack) {
      if (!load(dep.id)) ok = false; // dependency order: deps first (§ 8)
    }
    if (ok) ok = loadPackBody(content, packId, entry.manifest, entry.files, findings);
    loading.delete(packId);
    if (ok) {
      loaded.add(packId);
      content.packs.set(packId, entry.manifest);
    }
    return ok;
  };
  for (const packId of packs.keys()) load(packId);
}

function loadPackBody(content: LoadedContent, packId: string, manifest: ExtensionPackManifest, files: readonly ContentFile[], findings: Finding[]): boolean {
  const pre = findings.length;
  const prefix = `packs/${packId}`;
  const qualified = (id: string): string => (id.includes('/') ? id : `${packId}/${id}`);

  // namespace rules (§ 8): every id a pack provides is `<packId>/<id>`
  const primitives = new Set<string>((manifest.provides.primitives ?? []).map(qualified));
  const presets = new Map<string, BlockPresetManifest>();
  const palettes = new Map<string, PaletteManifest>();

  for (const file of files) {
    const rel = file.path.slice(prefix.length + 1);
    const doc = parseDoc(file, findings);
    if (doc === undefined) continue;
    if (rel.startsWith('presets/')) {
      const parsed = blockPresetSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else presets.set(qualified(parsed.data.metadata.id), parsed.data);
      continue;
    }
    if (rel.startsWith('palettes/')) {
      const parsed = paletteSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else palettes.set(qualified(parsed.data.metadata.id), parsed.data);
      continue;
    }
    if (rel.startsWith('tracks/')) {
      const parsed = trackSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else {
        const track = parsed.data;
        if (!track.metadata.id.includes('/')) {
          findings.push(finding(`${file.path}:metadata:id`, 'schema', `pack track id must be "<packId>/<trackId>", got "${track.metadata.id}" (§ 8)`));
          continue;
        }
        content.tracks.set(track.metadata.id, track);
      }
      continue;
    }
    if (rel.startsWith('levels/')) {
      const parsed = scenarioSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else content.levels.set(qualified(parsed.data.metadata.id), parsed.data);
      continue;
    }
    if (rel.startsWith('profiles/')) {
      const parsed = languageProfileSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else content.profiles.set(file.path, parsed.data);
      continue;
    }
    findings.push(finding(file.path, 'schema', `unexpected file in pack (§ 8 provides): ${rel}`));
  }

  // palette block ids resolve against: core catalog, this pack's primitives/presets,
  // or already-loaded content (§ 12 palette rules; loaded content wins, § 8)
  const resolves = (typeId: string): boolean =>
    KEBAB_RE.test(typeId) ? blockDecl(typeId) !== undefined
      : primitives.has(typeId) || presets.has(typeId) || content.ctx.blockTypes.has(typeId);
  for (const [paletteId, palette] of palettes) {
    for (const [i, typeId] of palette.blocks.entries()) {
      if (!resolves(typeId)) {
        findings.push(finding(`${prefix}/palettes/${paletteId}:blocks[${i}]`, 'block-type-allowed', `palette "${paletteId}" references unresolvable block type "${typeId}" (§ 12)`));
      }
    }
    content.palettes.set(paletteId, palette);
  }

  // pack track block types = union of palettes (§ 12 field rules); id resolution
  // against the whole registry happens in resolveContentRefs (§ 8 pipeline)
  for (const track of [...content.tracks.values()].filter((t) => t.metadata.id.startsWith(`${packId}/`))) {
    const allowed = new Set<string>();
    for (const paletteId of track.palettes ?? []) {
      const palette = palettes.get(paletteId);
      if (palette) for (const t of palette.blocks) allowed.add(t);
    }
    content.ctx.tracks.set(track.metadata.id, { id: track.metadata.id, modes: track.modes, allowedTypes: allowed });
  }

  // register pack block types: presets carry full decls; code primitives are
  // opaque until the plugin API registers their ports/params (engine § 9)
  for (const primitiveId of primitives) {
    if (!content.ctx.blockTypes.has(primitiveId)) {
      content.ctx.blockTypes.set(primitiveId, { id: primitiveId, category: 'concurrency', ports: ['in', 'out', 'fail', 'miss', 'dlq'], params: {}, opaque: true });
    }
  }
  for (const [presetId, preset] of presets) {
    const base = blockDecl(preset.block.type);
    if (!base) {
      findings.push(finding(`${prefix}:presets`, 'block-type-allowed', `preset "${presetId}" builds on unknown type "${preset.block.type}"`));
      continue;
    }
    content.ctx.blockTypes.set(presetId, presetAsBlockDecl(presetId, base, preset));
  }

  return !hasErrors(findings.slice(pre));
}

/** A preset pins literal params; each pin becomes a fixed single-value decl so catalog ranges still hold. */
function presetAsBlockDecl(presetId: string, base: BlockDecl, preset: BlockPresetManifest): BlockDecl {
  const params: Record<string, ParamDecl> = { ...base.params };
  for (const [name, value] of Object.entries(preset.block.params ?? {})) {
    if (typeof value === 'string') params[name] = { type: 'enum', values: [value], default: value };
    else if (typeof value === 'boolean') params[name] = { type: 'bool', default: value };
    else if (Number.isInteger(value)) params[name] = { type: 'int', min: value, max: value, default: value };
    else params[name] = { type: 'float', min: value, max: value, default: value };
  }
  return { ...base, id: presetId, extendsType: preset.block.type, params };
}
