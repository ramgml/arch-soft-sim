// Track-aware palette derivation (data-model § 6 rule 5, § 12) — which block
// types the palette offers for the open workspace.
//
// A level's allowed blocks are the union of its track's palettes from the
// loaded CONTENT: core palettes (content/palettes/*.yaml) plus the palettes of
// any loaded packs the track references — pack tracks use their own manifests
// through the same mechanism. The sandbox keeps the mode → categories
// allow-list (§ 2/§ 6) plus the union of the loaded packs' palettes.
//
// Pure derivation over the content registry — Palette.tsx renders it and the
// store resolves decls through paletteBlockDecl().
import { CORE_BLOCKS, MODE_CATEGORIES, blockDecl } from '@praxis/schema';
import type { BlockDecl, LoadedContent, Scenario } from '@praxis/schema';
import { CONTENT } from './content';

/** Decl of a palette block type: core § 3 catalog, or a registered pack type
 *  (presets/primitives, § 8) from the content registry. */
export function paletteBlockDecl(type: string, content: LoadedContent = CONTENT): BlockDecl | undefined {
  return blockDecl(type) ?? content.ctx.blockTypes.get(type);
}

/** Ordered union of a track's palettes (§ 12) over the loaded content — the
 *  level palette (§ 6 rule 5). Empty when the track is not loaded. */
export function trackPaletteTypes(trackId: string, content: LoadedContent = CONTENT): string[] {
  const types: string[] = [];
  const seen = new Set<string>();
  for (const paletteId of content.tracks.get(trackId)?.palettes ?? []) {
    for (const type of content.palettes.get(paletteId)?.blocks ?? []) {
      if (seen.has(type)) continue;
      seen.add(type);
      types.push(type);
    }
  }
  return types;
}

/** Sandbox palette (§ 2/§ 6): mode → categories over the core catalog plus
 *  the union of the loaded packs' palettes (§ 8 namespaced `<packId>/<id>`,
 *  deduped — pack blocks land after the core ones). */
export function sandboxPaletteTypes(mode: string, content: LoadedContent = CONTENT): string[] {
  const categories = MODE_CATEGORIES[mode] ?? [];
  const types = CORE_BLOCKS.filter((b) => categories.includes(b.category)).map((b) => b.id);
  const seen = new Set(types);
  for (const [paletteId, palette] of content.palettes) {
    if (!paletteId.includes('/')) continue; // core palettes serve levels, not the sandbox
    for (const type of palette.blocks) {
      if (seen.has(type)) continue;
      seen.add(type);
      types.push(type);
    }
  }
  return types;
}

/** The palette of the open workspace: a Level document offers its track's
 *  palette union (level route and shared level snapshots alike), everything
 *  else — a sandbox or a shared/imported sandbox snapshot — keeps the sandbox
 *  rule. A dangling track (its pack was removed) falls back to the sandbox
 *  rule so the workspace stays usable. */
export function workspacePaletteTypes(scenario: Scenario | null, content: LoadedContent = CONTENT): string[] {
  if (!scenario) return [];
  if (scenario.kind === 'Level' && content.tracks.has(scenario.metadata.track)) {
    return trackPaletteTypes(scenario.metadata.track, content);
  }
  return sandboxPaletteTypes(scenario.metadata.mode, content);
}
