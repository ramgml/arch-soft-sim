/**
 * Mode overlay model — `concurrency` / `async` / `queues` / … overlays on the
 * single simulation core (architecture.md § 3, data-model.md § 6).
 *
 * A mode decides:
 *   - which block categories are allowed (data-model § 6 rule 6, MODE_CATEGORIES);
 *   - the palette the canvas exposes (allowed block types + their parameter
 *     defaults, data-model § 3 catalog);
 *   - the parameter defaults the engine applies when a block declares no
 *     explicit `params` values.
 *
 * A mode is inherited from the track: `kind: Level` scenarios get the track's
 * `modes` (data-model § 6 rule 5 / § 12 Track manifest); the sandbox MAY use
 * any core mode (data-model § 11).
 */
import {
  BLOCK_CATALOG,
  CORE_MODES,
  CORE_TRACK_IDS,
  MODE_CATEGORIES,
  TRACK_MODES,
  getBlockEntry,
  type BlockCategory,
  type BlockCatalogEntry,
  type CoreMode,
  type CoreTrackId,
  type Port,
} from './schema/catalog.js';
import type { Scenario } from './schema/scenario.js';

// ─── Types ──────────────────────────────────────────────────────────────────

export type ParamValue = number | boolean | string;

/** One palette entry: a block type visible on the canvas in a given mode. */
export interface PaletteItem {
  type: string;
  category: BlockCategory;
  ports: readonly Port[];
  /** Parameter defaults for the palette item (data-model § 3 catalog). */
  defaults: Record<string, ParamValue>;
}

/** Minimal track data needed to resolve mode inheritance for pack tracks. */
export interface TrackModesSource {
  modes: string[];
  palettes?: string[];
}

// ─── Palette resolution (data-model § 6 rule 6 + § 3 catalog) ───────────────

/** Default parameter values of a block type (catalog § 3); `{}` for unknown types. */
export function defaultParamsFor(type: string): Record<string, ParamValue> {
  const entry = getBlockEntry(type);
  if (!entry) return {};
  return defaultsOf(entry);
}

function defaultsOf(entry: BlockCatalogEntry): Record<string, ParamValue> {
  const defaults: Record<string, ParamValue> = {};
  for (const [name, spec] of Object.entries(entry.params)) {
    defaults[name] = spec.default as ParamValue;
  }
  return defaults;
}

/**
 * Palette of a mode: the block types visible on the canvas with their
 * parameter defaults. Unknown modes yield an empty palette.
 */
export function paletteForMode(mode: string): PaletteItem[] {
  const categories = MODE_CATEGORIES[mode as CoreMode];
  if (!categories) return [];
  const items: PaletteItem[] = [];
  for (const entry of Object.values(BLOCK_CATALOG)) {
    if (!categories.includes(entry.category)) continue;
    items.push({
      type: entry.id,
      category: entry.category,
      ports: entry.ports,
      defaults: defaultsOf(entry),
    });
  }
  return items;
}

/** Palette defaults indexed by block type for one mode. */
export function paletteDefaultsFor(mode: string): Record<string, Record<string, ParamValue>> {
  const out: Record<string, Record<string, ParamValue>> = {};
  for (const item of paletteForMode(mode)) {
    out[item.type] = item.defaults;
  }
  return out;
}

// ─── Mode inheritance from the track (data-model § 6 rule 5, § 12) ─────────

/**
 * Modes a scenario of the given track MAY declare.
 * Core tracks: the TRACK_MODES table; pack tracks: their Track manifest `modes`
 * (a mode of a new track is `<packId>/<modeId>`). Unknown track → [].
 */
export function modesForTrack(
  trackId: string,
  tracks?: Map<string, TrackModesSource>
): readonly string[] {
  if ((CORE_TRACK_IDS as readonly string[]).includes(trackId)) {
    return TRACK_MODES[trackId as CoreTrackId];
  }
  return tracks?.get(trackId)?.modes ?? [];
}

/**
 * Modes a scenario MAY declare given its kind and track.
 * `kind: SandboxScenario` has no track and MAY use any core mode (§ 11).
 */
export function allowedModesFor(
  scenario: Pick<Scenario, 'kind' | 'metadata'>,
  tracks?: Map<string, TrackModesSource>
): readonly string[] {
  if (scenario.kind === 'SandboxScenario') return CORE_MODES;
  if (!scenario.metadata.track) return [];
  return modesForTrack(scenario.metadata.track, tracks);
}

// ─── Engine: mode defaults when params are not explicit ─────────────────────

/**
 * Resolve the effective params of a block: explicit values win; every param
 * without an explicit value takes the mode palette default (data-model § 3).
 * A type outside the mode palette (or a pack type) has no known defaults —
 * explicit values pass through unchanged.
 */
export function resolveBlockParams(
  type: string,
  mode: string,
  explicit: Record<string, ParamValue> = {}
): Record<string, ParamValue> {
  const defaults = paletteDefaultsFor(mode)[type] ?? {};
  return { ...defaults, ...explicit };
}

/**
 * Engine-side defaulting: return the scenario with every block's `params`
 * completed from the mode palette defaults. Explicit values are preserved;
 * blocks are never mutated.
 */
export function applyModeDefaults(scenario: Scenario): Scenario {
  return {
    ...scenario,
    blocks: scenario.blocks.map((block) => ({
      ...block,
      params: resolveBlockParams(block.type, scenario.metadata.mode, block.params),
    })),
  };
}
