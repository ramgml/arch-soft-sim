/**
 * Editor session — headless UI state for the mode switcher.
 *
 * The mode switcher swaps the canvas palette and its parameter defaults
 * **without a reload**: one session instance keeps the scenario draft, and
 * `setMode` only re-derives the palette from the new mode overlay
 * (architecture.md § 3). The chosen mode is fixed in the scenario YAML via
 * `metadata.mode` (data-model.md § 2) and travels with `toYaml()`.
 */
import { CORE_MODES } from './schema/catalog.js';
import type { Scenario } from './schema/scenario.js';
import {
  allowedModesFor,
  paletteForMode,
  resolveBlockParams,
  type PaletteItem,
  type ParamValue,
  type TrackModesSource,
} from './mode.js';
import { dumpScenarioYaml } from './dump.js';

export class EditorSession {
  private readonly scenario: Scenario;
  private readonly tracks?: Map<string, TrackModesSource>;
  private mode: string;

  /**
   * @param scenario the scenario draft being edited; its `metadata.mode` seeds
   *   the switcher (must be allowed for the track).
   * @param tracks loaded Track manifests, for pack tracks (data-model § 12).
   */
  constructor(scenario: Scenario, tracks?: Map<string, TrackModesSource>) {
    this.scenario = structuredClone(scenario); // the session owns its draft
    this.tracks = tracks;
    this.mode = this.scenario.metadata.mode;
    if (!this.allowedModes().includes(this.mode)) {
      throw new Error(
        `mode "${this.mode}" is not allowed for ${scenario.metadata.track ?? scenario.kind}`
      );
    }
  }

  /** Modes the switcher offers: the track's modes (inherited, data-model § 6). */
  allowedModes(): readonly string[] {
    return allowedModesFor(this.scenario, this.tracks);
  }

  /** Current mode of the session. */
  getMode(): string {
    return this.mode;
  }

  /**
   * Switch the mode without reloading: the canvas palette and its parameter
   * defaults follow the new mode overlay; the scenario draft is kept and its
   * `metadata.mode` is updated (serialized by `toYaml`).
   */
  setMode(mode: string): void {
    if (!(CORE_MODES as readonly string[]).includes(mode) && !mode.includes('/')) {
      throw new Error(`unknown mode "${mode}"`);
    }
    if (!this.allowedModes().includes(mode)) {
      throw new Error(
        `mode "${mode}" is not allowed for ${this.scenario.metadata.track ?? this.scenario.kind}`
      );
    }
    this.mode = mode;
    this.scenario.metadata.mode = mode;
  }

  /** Canvas palette of the current mode: visible blocks with their defaults. */
  getPalette(): PaletteItem[] {
    return paletteForMode(this.mode);
  }

  /** Parameter defaults a palette block gets when dropped without explicit params. */
  paletteDefaults(type: string): Record<string, ParamValue> {
    return resolveBlockParams(type, this.mode);
  }

  /** The scenario draft (shares `metadata.mode` with the session). */
  getScenario(): Scenario {
    return this.scenario;
  }

  /** Serialize the scenario to YAML; the output carries the mode field. */
  toYaml(): string {
    return dumpScenarioYaml(this.scenario);
  }
}
