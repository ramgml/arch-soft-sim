// UI-side visualizers (engine § 9) — ExtensionPack ESM chunks (`provides.visualizers`,
// data-model § 8) loaded by dynamic `import()` and registered against the run's
// event log under `<packId>/<vizId>`. Visualizers live OUTSIDE the worker: they
// are pure consumers of the event log and can never affect the simulation — the
// engine is untouched and determinism (engine § 3) holds by construction.
//
// Module contract (docs/pack-authoring.md): a chunk default-exports
// `{ id?, title?, mount(host, api) }`; `mount` renders into `host` and returns
// `{ onEvent?, onEnd?, unmount? }` — `onEvent` receives log events in `seq`
// order, `onEnd` the run summary. Chunks must be self-contained (no imports).
import type { LogEvent, ObjectiveResult, RunStatus } from '@praxis/engine';
import type { Scenario } from '@praxis/schema';
import { CONTENT } from './content';

export interface VisualizerApi {
  /** `<packId>/<vizId>` — the registered view id (engine § 9). */
  vizId: string;
  packId: string;
  /** The running scenario snapshot. */
  scenario: Scenario;
}

export interface VisualizerSummary {
  status: RunStatus;
  metrics: Record<string, number>;
  objectives: ObjectiveResult[];
}

export interface VisualizerHandle {
  onEvent?(event: LogEvent): void;
  onEnd?(summary: VisualizerSummary): void;
  unmount?(): void;
}

export interface VisualizerModule {
  id?: string;
  title?: string;
  mount(host: HTMLElement, api: VisualizerApi): VisualizerHandle | void;
}

const MODULE_PREFIX = 'data:text/javascript;charset=utf-8,';

/** Dynamically imports one visualizer chunk and validates the module shape. */
export async function loadVisualizerModule(source: string): Promise<VisualizerModule> {
  const mod = (await import(/* @vite-ignore */ MODULE_PREFIX + encodeURIComponent(source))) as { default?: unknown };
  const def = mod.default;
  if (def === null || typeof def !== 'object' || typeof (def as VisualizerModule).mount !== 'function') {
    throw new Error('visualizer chunk must default-export { mount(host, api) } (engine § 9)');
  }
  return def as VisualizerModule;
}

const registry = new Map<string, VisualizerModule>();

/** Loads (once) and registers a visualizer under `<packId>/<vizId>`. */
export async function registerVisualizer(vizId: string, source: string): Promise<VisualizerModule> {
  const known = registry.get(vizId);
  if (known) return known;
  const mod = await loadVisualizerModule(source);
  registry.set(vizId, mod);
  return mod;
}

export function getVisualizer(vizId: string): VisualizerModule | undefined {
  return registry.get(vizId);
}

/** Test seam / teardown. */
export function resetVisualizers(): void {
  registry.clear();
}

/** `<packId>/<vizId>` → packId. */
export function packIdOfVisualizer(vizId: string): string {
  return vizId.split('/')[0] ?? vizId;
}

/**
 * The visualizers the current scenario's track declares (§ 12 `track.visualizers`)
 * that are present in the loaded content (bundled or installed packs).
 */
export function activeVisualizerIds(scenario: Scenario | null): string[] {
  if (!scenario) return [];
  const trackId = 'track' in scenario.metadata ? scenario.metadata.track : undefined;
  const track = trackId !== undefined ? CONTENT.tracks.get(trackId) : undefined;
  return (track?.visualizers ?? []).filter((id) => CONTENT.visualizers.has(id));
}
