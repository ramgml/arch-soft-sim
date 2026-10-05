// dump — the inverse of load for round-tripping (T404 DoD:
// `load(dump(load(file)))` is structurally identical to `load(file)`).
// Key order = declared order (plain JS objects), matching the loader's output.

import { stringify } from 'yaml';
import { BlockPresetManifest, ExtensionPackManifest, LanguageProfile, PaletteManifest, TrackManifest } from './manifests.js';
import { Scenario } from './scenario.js';

/** `kind`-bearing manifests (§ 8/§ 12). */
export type Manifest = PaletteManifest | TrackManifest | ExtensionPackManifest | BlockPresetManifest;

/** Serializes a validated scenario back to `praxis/v1` YAML (§ 2). */
export function dumpScenario(scenario: Scenario): string {
  return stringify(scenario, { lineWidth: 120, singleQuote: true });
}

export function dumpProfile(profile: LanguageProfile): string {
  return stringify(profile, { lineWidth: 120, singleQuote: true });
}

export function dumpManifest(manifest: Manifest): string {
  return stringify(manifest, { lineWidth: 120, singleQuote: true });
}
