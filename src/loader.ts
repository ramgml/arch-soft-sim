/**
 * Content loader — reads YAML files and parses them into typed objects.
 * Supports: scenario files (§ 2), palettes (§ 12), tracks (§ 12),
 * extension packs (§ 8), profiles (§ 9), block presets (§ 8).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { ScenarioSchema, type Scenario } from './schema/scenario.js';
import {
  PaletteSchema,
  TrackSchema,
  ExtensionPackSchema,
  BlockPresetSchema,
  ProfileSchema,
  type Palette,
  type Track,
  type ExtensionPack,
  type BlockPreset,
  type Profile,
} from './schema/manifests.js';

// ─── Generic loader ─────────────────────────────────────────────────────────

export interface LoadResult<T> {
  data: T | null;
  errors: Array<{ path: string; message: string }>;
}

/**
 * Load a YAML file and parse it with a Zod schema.
 */
export function loadYaml<T>(filePath: string, schema: { parse: (data: unknown) => T }): LoadResult<T> {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = yaml.load(raw);
    const data = schema.parse(parsed);
    return { data, errors: [] };
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return {
        data: null,
        errors: err.issues.map((issue: any) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      };
    }
    return {
      data: null,
      errors: [{ path: filePath, message: err.message }],
    };
  }
}

// ─── Specific loaders ───────────────────────────────────────────────────────

export function loadScenario(filePath: string): LoadResult<Scenario> {
  return loadYaml(filePath, ScenarioSchema);
}

export function loadPalette(filePath: string): LoadResult<Palette> {
  return loadYaml(filePath, PaletteSchema);
}

export function loadTrack(filePath: string): LoadResult<Track> {
  return loadYaml(filePath, TrackSchema);
}

export function loadExtensionPack(filePath: string): LoadResult<ExtensionPack> {
  return loadYaml(filePath, ExtensionPackSchema);
}

export function loadBlockPreset(filePath: string): LoadResult<BlockPreset> {
  return loadYaml(filePath, BlockPresetSchema);
}

export function loadProfile(filePath: string): LoadResult<Profile> {
  return loadYaml(filePath, ProfileSchema);
}

// ─── Content directory loader ───────────────────────────────────────────────

export interface ContentIndex {
  scenarios: Scenario[];
  palettes: Palette[];
  tracks: Track[];
  packs: ExtensionPack[];
  profiles: Profile[];
  presets: BlockPreset[];
  errors: Array<{ file: string; path: string; message: string }>;
}

/**
 * Scan a content directory for YAML files and load them.
 * Expected structure:
 *   content/
 *     blocks.yaml           (block catalog — informational)
 *     tracks/*.yaml
 *     levels/*.yaml
 *     profiles/*.yaml
 *     packs/<packId>/pack.yaml
 *     packs/<packId>/palettes/*.yaml
 *     packs/<packId>/levels/*.yaml
 *     packs/<packId>/tracks/*.yaml
 *     packs/<packId>/profiles/*.yaml
 *     packs/<packId>/presets/*.yaml
 */
export function loadContentDir(contentDir: string): ContentIndex {
  const index: ContentIndex = {
    scenarios: [],
    palettes: [],
    tracks: [],
    packs: [],
    profiles: [],
    presets: [],
    errors: [],
  };

  function scanYamlFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'))
      .map((f) => path.join(dir, f));
  }

  // Load tracks
  for (const file of scanYamlFiles(path.join(contentDir, 'tracks'))) {
    const result = loadTrack(file);
    if (result.data) index.tracks.push(result.data);
    else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
  }

  // Load levels
  for (const file of scanYamlFiles(path.join(contentDir, 'levels'))) {
    const result = loadScenario(file);
    if (result.data) index.scenarios.push(result.data);
    else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
  }

  // Load profiles
  for (const file of scanYamlFiles(path.join(contentDir, 'profiles'))) {
    const result = loadProfile(file);
    if (result.data) index.profiles.push(result.data);
    else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
  }

  // Load packs
  const packsDir = path.join(contentDir, 'packs');
  if (fs.existsSync(packsDir)) {
    for (const packId of fs.readdirSync(packsDir)) {
      const packDir = path.join(packsDir, packId);
      if (!fs.statSync(packDir).isDirectory()) continue;

      const packFile = path.join(packDir, 'pack.yaml');
      if (fs.existsSync(packFile)) {
        const result = loadExtensionPack(packFile);
        if (result.data) index.packs.push(result.data);
        else index.errors.push(...result.errors.map((e) => ({ file: packFile, ...e })));
      }

      // Pack subdirectories
      for (const file of scanYamlFiles(path.join(packDir, 'palettes'))) {
        const result = loadPalette(file);
        if (result.data) index.palettes.push(result.data);
        else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
      }
      for (const file of scanYamlFiles(path.join(packDir, 'levels'))) {
        const result = loadScenario(file);
        if (result.data) index.scenarios.push(result.data);
        else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
      }
      for (const file of scanYamlFiles(path.join(packDir, 'tracks'))) {
        const result = loadTrack(file);
        if (result.data) index.tracks.push(result.data);
        else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
      }
      for (const file of scanYamlFiles(path.join(packDir, 'profiles'))) {
        const result = loadProfile(file);
        if (result.data) index.profiles.push(result.data);
        else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
      }
      for (const file of scanYamlFiles(path.join(packDir, 'presets'))) {
        const result = loadBlockPreset(file);
        if (result.data) index.presets.push(result.data);
        else index.errors.push(...result.errors.map((e) => ({ file, ...e })));
      }
    }
  }

  return index;
}