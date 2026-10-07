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
import { TrackInfo } from './validate.js';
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
  /** `provides.visualizers` UI ESM chunks (engine § 9) by `<packId>/<vizId>`. */
  visualizers: Map<string, ContentFile>;
  /** ValidationContext over all loaded tracks + pack block types. */
  ctx: ValidationContext;
}

/** `<packId>/<vizId>` derivation for a `provides.visualizers` file path (§ 8): the vizId is the file stem. */
export function visualizerIdOf(path: string): string {
  const name = path.split('/').pop() ?? path;
  return name.replace(/\.[^.]*$/, '');
}

const blocksMirrorSchema = z.object({
  blocks: z.array(z.strictObject({
    id: z.string(),
    category: z.string().optional(),
    ports: z.array(z.string()).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
    // § 3 UI hints: block-level pair, validated against the catalog in
    // validateBlocksMirror (pairing + non-emptiness + exact match).
    doc: z.string().optional(),
    docRu: z.string().optional(),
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
    visualizers: new Map(),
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
    for (const v of pack.provides.visualizers ?? []) knownVisualizers.add(`${packId}/${visualizerIdOf(v)}`);
  }
  for (const track of content.tracks.values()) {
    const at = (field: string, i: number): string => `tracks/${track.metadata.id}:${field}[${i}]`;
    // § 6 rule 5 (unified): EVERY track's allowed block types = union of its
    // palettes (§ 12); core and pack tracks follow the same rule now.
    const allowed = new Set<string>();
    for (const paletteId of track.palettes ?? []) {
      const palette = content.palettes.get(paletteId);
      if (palette) for (const t of palette.blocks) allowed.add(t);
    }
    content.ctx.tracks.set(track.metadata.id, { id: track.metadata.id, modes: track.modes, allowedTypes: allowed });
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
    if (file.path.startsWith('palettes/')) {
      // § 12 core entity palette: kind: Palette, id WITHOUT the pack prefix
      // (pack palettes are namespaced `<packId>/<paletteId>`).
      const parsed = paletteSchema.safeParse(doc);
      if (!parsed.success) {
        findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
        continue;
      }
      const palette = parsed.data;
      if (palette.metadata.id.includes('/')) {
        findings.push(finding(`${file.path}:metadata:id`, 'schema', `core palette id must not contain "/", got "${palette.metadata.id}" (§ 12)`));
        continue;
      }
      if (content.palettes.has(palette.metadata.id)) {
        findings.push(finding(file.path, 'id-uniqueness', `duplicate palette id "${palette.metadata.id}"`));
        continue;
      }
      content.palettes.set(palette.metadata.id, palette);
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
    // § 3 UI hints: the block-level doc/docRu pair travels together — either
    // both, or neither — must be non-empty, and (since this file is a generated
    // mirror, not a second place to author hints) must equal the catalog pair.
    const doc = entry.doc;
    const docRu = entry.docRu;
    if ((doc === undefined) !== (docRu === undefined)) {
      findings.push(finding(`${file.path}:blocks[${i}]:doc`, 'schema', `block "${entry.id}": doc and docRu must come as a pair (§ 3 UI hints)`));
    } else if (doc !== undefined && docRu !== undefined) {
      if (doc.trim() === '' || docRu.trim() === '') {
        findings.push(finding(`${file.path}:blocks[${i}]:doc`, 'schema', `block "${entry.id}": doc/docRu must be non-empty (§ 3 UI hints)`));
      } else if (doc !== decl.doc || docRu !== decl.docRu) {
        findings.push(finding(`${file.path}:blocks[${i}]:doc`, 'schema', `doc/docRu of "${entry.id}" diverge from the catalog pair (§ 3 UI hints)`));
      }
    } else if (decl.doc !== undefined || decl.docRu !== undefined) {
      findings.push(finding(`${file.path}:blocks[${i}]:doc`, 'schema', `block "${entry.id}": doc/docRu pair missing from the mirror (§ 3 UI hints)`));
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
  // § 12: `palettes` is REQUIRED for every track — core and pack alike.
  if (!track.palettes || track.palettes.length === 0) {
    findings.push(finding(`${path}:palettes`, 'schema', `track "${track.metadata.id}" requires ≥ 1 palette (§ 12)`));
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

/**
 * § 8 pack pipeline over a set of `packs/<packId>/…` files. `loadContent` runs
 * it over the whole tree and the browser runtime pack import rebuilds through
 * it (UI `packs.ts`); § 8 semantics hold in both cases: atomic rejection,
 * dependency order, and "a loaded pack cannot be displaced: on an id conflict
 * the newly loaded pack is rejected".
 */
export function loadPacks(content: LoadedContent, files: readonly ContentFile[], findings: Finding[]): void {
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
    const entry = packs.get(packId);
    if (!entry) {
      // § 8 dependency order: a pack already loaded by an earlier run satisfies requiresPack
      if (content.packs.has(packId)) return true;
      findings.push(finding(`packs/${packId}`, 'schema', `requiresPack references unknown pack "${packId}"`));
      return false;
    }
    if (content.packs.has(packId)) {
      // § 8: "a loaded pack cannot be displaced: on an id conflict the newly
      // loaded pack is rejected (loaded content wins)"
      findings.push(finding(`packs/${packId}`, 'id-uniqueness', `pack "${packId}" is already loaded — a loaded pack cannot be displaced (§ 8)`));
      return false;
    }
    loading.add(packId);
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
  // § 8: "Any failure rejects the pack atomically — nothing is registered".
  // Everything is staged locally and committed to `content` only on success,
  // so a rejected pack never displaces or leaks into loaded content.
  const primitives = new Set<string>((manifest.provides.primitives ?? []).map(qualified));
  const presets = new Map<string, BlockPresetManifest>();
  const palettes = new Map<string, PaletteManifest>();
  const tracks = new Map<string, TrackManifest>();
  const levels = new Map<string, Scenario>();
  const profiles = new Map<string, LanguageProfile>();
  const trackInfos = new Map<string, TrackInfo>();
  const blockTypes = new Map<string, BlockDecl>();

  // § 8 `provides.visualizers` — UI ESM chunks (engine § 9): plain files, not
  // YAML documents. Declared by path; the view id is `<packId>/<file stem>`.
  const declaredVisualizers = new Map<string, string>(); // pack-relative path → `<packId>/<vizId>`
  for (const v of manifest.provides.visualizers ?? []) {
    const vizId = `${packId}/${visualizerIdOf(v)}`;
    if (declaredVisualizers.has(v)) continue;
    if ([...declaredVisualizers.values()].includes(vizId)) {
      findings.push(finding(`${prefix}:provides.visualizers`, 'id-uniqueness', `visualizer id "${vizId}" is declared by more than one file`));
      continue;
    }
    declaredVisualizers.set(v, vizId);
  }
  const visualizers = new Map<string, ContentFile>();
  const invalidVisualizers = new Set<string>();

  // § 8: "a loaded pack cannot be displaced" — any id conflict with already-loaded
  // content (or another file of this pack) rejects the pack; loaded content wins.
  const rejectDup = (path: string, id: string, what: string): void => {
    findings.push(finding(path, 'id-uniqueness', `${what} "${id}" conflicts with already-loaded content — loaded content wins (§ 8)`));
  };

  for (const file of files) {
    const rel = file.path.slice(prefix.length + 1);
    const vizId = declaredVisualizers.get(rel);
    if (vizId !== undefined) {
      if (!/\.(?:m?js)$/i.test(rel)) {
        invalidVisualizers.add(vizId);
        findings.push(finding(file.path, 'schema', `visualizer "${rel}" is not a .js/.mjs UI ESM chunk (engine § 9)`));
      } else if (visualizers.has(vizId)) {
        rejectDup(file.path, vizId, 'visualizer');
      } else {
        visualizers.set(vizId, file);
      }
      continue;
    }
    const doc = parseDoc(file, findings);
    if (doc === undefined) continue;
    if (rel.startsWith('presets/')) {
      const parsed = blockPresetSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else {
        const id = qualified(parsed.data.metadata.id);
        if (presets.has(id)) rejectDup(file.path, id, 'preset');
        else presets.set(id, parsed.data);
      }
      continue;
    }
    if (rel.startsWith('palettes/')) {
      const parsed = paletteSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else {
        const id = qualified(parsed.data.metadata.id);
        if (palettes.has(id) || content.palettes.has(id)) rejectDup(file.path, id, 'palette');
        else palettes.set(id, parsed.data);
      }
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
        if (content.tracks.has(track.metadata.id) || tracks.has(track.metadata.id)) rejectDup(file.path, track.metadata.id, 'track');
        else tracks.set(track.metadata.id, track);
      }
      continue;
    }
    if (rel.startsWith('levels/')) {
      const parsed = scenarioSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else {
        const id = qualified(parsed.data.metadata.id);
        if (content.levels.has(id) || levels.has(id)) rejectDup(file.path, id, 'level');
        else levels.set(id, parsed.data);
      }
      continue;
    }
    if (rel.startsWith('profiles/')) {
      const parsed = languageProfileSchema.safeParse(doc);
      if (!parsed.success) findings.push(finding(file.path, 'schema', issuesToString(parsed.error)));
      else if (content.profiles.has(file.path) || profiles.has(file.path)) rejectDup(file.path, file.path, 'profile');
      else profiles.set(file.path, parsed.data);
      continue;
    }
    findings.push(finding(file.path, 'schema', `unexpected file in pack (§ 8 provides): ${rel}`));
  }
  // every declared visualizer ships its chunk — a missing file rejects the pack
  for (const [path, vizId] of declaredVisualizers) {
    if (!visualizers.has(vizId) && !invalidVisualizers.has(vizId)) {
      findings.push(finding(`${prefix}:provides.visualizers`, 'schema', `declared visualizer "${path}" has no file in the pack (§ 8 provides)`));
    }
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
  }

  // pack track block types = union of palettes (§ 12 field rules); id resolution
  // against the whole registry happens in resolveContentRefs (§ 8 pipeline)
  for (const track of tracks.values()) {
    const allowed = new Set<string>();
    for (const paletteId of track.palettes ?? []) {
      const palette = palettes.get(paletteId);
      if (palette) for (const t of palette.blocks) allowed.add(t);
    }
    trackInfos.set(track.metadata.id, { id: track.metadata.id, modes: track.modes, allowedTypes: allowed });
  }

  // register pack block types: presets carry full decls; code primitives are
  // opaque until the plugin API registers their ports/params (engine § 9)
  for (const primitiveId of primitives) {
    if (content.ctx.blockTypes.has(primitiveId) || blockTypes.has(primitiveId)) rejectDup(`${prefix}:provides.primitives`, primitiveId, 'primitive');
    else blockTypes.set(primitiveId, { id: primitiveId, category: 'concurrency', ports: ['in', 'out', 'fail', 'miss', 'dlq'], params: {}, opaque: true });
  }
  for (const [presetId, preset] of presets) {
    const base = blockDecl(preset.block.type);
    if (!base) {
      findings.push(finding(`${prefix}:presets`, 'block-type-allowed', `preset "${presetId}" builds on unknown type "${preset.block.type}"`));
      continue;
    }
    if (content.ctx.blockTypes.has(presetId) || blockTypes.has(presetId)) {
      rejectDup(`${prefix}:presets`, presetId, 'preset');
      continue;
    }
    blockTypes.set(presetId, presetAsBlockDecl(presetId, base, preset));
  }

  if (hasErrors(findings.slice(pre))) return false;

  // § 8 registration — only reached when the pack passed everything
  for (const [id, track] of tracks) content.tracks.set(id, track);
  for (const [id, level] of levels) content.levels.set(id, level);
  for (const [path, profile] of profiles) content.profiles.set(path, profile);
  for (const [id, palette] of palettes) content.palettes.set(id, palette);
  for (const [id, info] of trackInfos) content.ctx.tracks.set(id, info);
  for (const [id, decl] of blockTypes) content.ctx.blockTypes.set(id, decl);
  for (const [id, file] of visualizers) content.visualizers.set(id, file);
  return true;
}

// ---- runtime pack import (§ 8): uploaded documents → pack layout -----------

/** One uploaded pack document (browser `File` → `{name, text}`), any layout. */
export interface PackDocument {
  name: string;
  text: string;
}

/**
 * Maps a flat set of uploaded pack documents onto the § 1 pack layout by
 * document `kind` (§ 8: a pack holds the same scenario/profile schemas as core
 * content): `pack.yaml`, `presets/`, `palettes/`, `tracks/`, `levels/`,
 * `profiles/`. Per § 8 `metadata.id` is file-local and names the target file.
 * Nothing is loaded here — the returned files feed `loadContent`/`loadPacks`,
 * which validate and register, or reject the pack atomically. Returned paths are
 * relative to the pack root (no `packs/<packId>/` prefix).
 */
export function classifyPackDocuments(docs: readonly PackDocument[]): { packId: string | null; files: ContentFile[]; findings: Finding[] } {
  const findings: Finding[] = [];
  const files: ContentFile[] = [];
  const targets = new Map<string, string>();
  const codeDocs: PackDocument[] = [];
  let packId: string | null = null;
  let sawManifest = false;
  let declaredVisualizers: string[] = [];

  const put = (target: string, doc: PackDocument): void => {
    const prev = targets.get(target);
    if (prev !== undefined) {
      findings.push(finding(target, 'id-uniqueness', `documents "${prev}" and "${doc.name}" map to the same pack file`));
      return;
    }
    targets.set(target, doc.name);
    files.push({ path: target, text: doc.text });
  };
  const sectionFile = (section: string, doc: PackDocument, id: unknown): string =>
    `${section}/${typeof id === 'string' && id.length > 0 ? id.split('/').pop()! : doc.name.replace(/\.[^.]*$/, '')}.yaml`;

  for (const doc of docs) {
    // § 8 `provides.visualizers` UI ESM chunks ride along as upload documents;
    // they map to their declared pack path in the second pass below.
    if (/\.(?:m?js)$/i.test(doc.name)) {
      codeDocs.push(doc);
      continue;
    }
    if (!/\.ya?ml$/i.test(doc.name)) continue; // drag-and-drop may carry non-YAML junk
    let parsed: unknown;
    try {
      parsed = parse(doc.text);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      findings.push(finding(doc.name, 'yaml', message));
      continue;
    }
    if (parsed === null || typeof parsed !== 'object') continue; // comments-only / empty docs
    const kind = (parsed as { kind?: unknown }).kind;
    const metaId = (parsed as { metadata?: { id?: unknown } }).metadata?.id;
    if (kind === 'ExtensionPack') {
      sawManifest = true;
      const manifest = extensionPackSchema.safeParse(parsed);
      if (!manifest.success) {
        findings.push(finding(doc.name, 'schema', issuesToString(manifest.error)));
        continue;
      }
      if (packId !== null) {
        findings.push(finding(doc.name, 'id-uniqueness', `multiple ExtensionPack manifests ("${packId}" and "${manifest.data.metadata.id}") — one pack per import (§ 8)`));
        continue;
      }
      packId = manifest.data.metadata.id;
      declaredVisualizers = manifest.data.provides.visualizers ?? [];
      put('pack.yaml', doc);
      continue;
    }
    if (kind === 'BlockPreset' || kind === 'Palette' || kind === 'Track' || kind === 'Level') {
      const section = { BlockPreset: 'presets', Palette: 'palettes', Track: 'tracks', Level: 'levels' }[kind];
      put(sectionFile(section, doc, metaId), doc);
      continue;
    }
    const profile = (parsed as { profile?: unknown; terms?: unknown });
    if (kind === undefined && typeof profile.profile === 'string' && profile.terms !== undefined) {
      put(`profiles/${doc.name.replace(/\.[^.]*$/, '')}.yaml`, doc);
      continue;
    }
    findings.push(finding(doc.name, 'schema', `unrecognized document kind ${JSON.stringify(kind ?? null)} — pack files are ExtensionPack / BlockPreset / Palette / Track / Level / language profile (§ 8, § 9)`));
  }
  // UI ESM chunks map onto their `provides.visualizers` entry (by path or file name)
  for (const doc of codeDocs) {
    const base = doc.name.split('/').pop() ?? doc.name;
    const target = declaredVisualizers.find((v) => v === doc.name || (v.split('/').pop() ?? v) === base);
    if (target !== undefined) put(target, doc);
    else findings.push(finding(doc.name, 'schema', `not listed in provides.visualizers — pack code files are declared UI ESM chunks only (§ 8, engine § 9)`));
  }
  if (!sawManifest) findings.push(finding('pack.yaml', 'schema', 'no ExtensionPack manifest (kind: ExtensionPack) among the selected files (§ 8)'));
  return { packId, files, findings };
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
