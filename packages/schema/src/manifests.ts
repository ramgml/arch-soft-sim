// Authoring manifests — docs/data-model.md § 8 (ExtensionPack, BlockPreset),
// § 9 (language profiles), § 12 (Palette, Track).

import { z } from 'zod';
import { CORE_PROFILE_IDS, KEBAB_RE, PACK_QUALIFIED_RE, PROFILE_LOCALES } from './catalog.js';

const kebab = z.string().regex(KEBAB_RE, 'kebab-case id expected');
/** Core entities are kebab; pack-provided entities carry the `<packId>/<id>` namespace (§ 8). */
const coreOrPackId = z.string().refine((s) => KEBAB_RE.test(s) || PACK_QUALIFIED_RE.test(s), 'kebab-case id or <packId>/<id> expected');

const manifestMetadata = z.strictObject({
  id: coreOrPackId,
  title: z.string().min(1),
  titleRu: z.string().min(1).optional(),
  version: z.number().int().min(1),
  /** semver range over the engine apiVersion major (§ 8), e.g. ">=1". */
  requiresEngine: z.string().min(1),
});

/** Track card subtitles (task: «сабтайтл трека не дублирует чужую локаль»):
 *  `description`/`descriptionRu` are the en/ru captions, each rendered ONLY in
 *  its own locale — the UI never falls back across the pair, so a track card
 *  never shows one locale's text under the other locale's title. */
const trackDescriptionFields = {
  description: z.string().min(1).optional(),
  descriptionRu: z.string().min(1).optional(),
};

/** § 12 Palette. */
export const paletteSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('Palette'),
  metadata: manifestMetadata,
  /** ≥ 1 block type id; every id MUST resolve (core § 3, registered primitive, or § 8 preset). */
  blocks: z.array(coreOrPackId).min(1),
});

/** § 12 Track. `palettes` is REQUIRED for every track — core and pack alike;
 *  the union of the palettes is the track's allowed block-type set (§ 6 rule 5). */
export const trackSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('Track'),
  metadata: manifestMetadata.extend(trackDescriptionFields),
  palettes: z.array(coreOrPackId).min(1),
  modes: z.array(z.string().min(1)).min(1),
  levels: z.array(coreOrPackId),
  metrics: z.array(z.string().min(1)),
  terms: z.array(z.string().min(1)),
  visualizers: z.array(z.string().min(1)),
});

/** § 8 ExtensionPack manifest. `requiresPack` lives in `metadata` — both § 8 examples place it there. */
export const extensionPackSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('ExtensionPack'),
  metadata: manifestMetadata.extend({
    id: kebab,
    requiresPack: z.array(z.strictObject({ id: kebab, version: z.string().min(1) })).default([]),
  }),
  provides: z.strictObject({
    presets: z.array(z.string().min(1)).optional(),
    levels: z.array(z.string().min(1)).optional(),
    profiles: z.array(z.string().min(1)).optional(),
    palettes: z.array(z.string().min(1)).optional(),
    tracks: z.array(z.string().min(1)).optional(),
    visualizers: z.array(z.string().min(1)).optional(),
    /** names of code extensions via the plugin API — none in declarative packs (§ 8). */
    metrics: z.array(z.string().min(1)).optional(),
    primitives: z.array(z.string().min(1)).optional(),
  }),
});

/** § 8 preset: an existing block type + fixed params + label — not a new primitive. */
export const blockPresetSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('BlockPreset'),
  metadata: z.strictObject({ id: kebab, title: z.string().min(1), version: z.number().int().min(1).optional() }),
  block: z.strictObject({
    type: z.string().min(1),
    label: z.string().min(1).optional(),
    params: z.record(z.string().min(1), z.union([z.number(), z.boolean(), z.string()])).optional(),
  }),
});

// ---- § 9 language profile ---------------------------------------------------

export const profileTerm = z.strictObject({
  term: z.string().min(1),
  hint: z.string(),
  snippet: z.string().optional(),
});

/**
 * § 9: `profile`/`locale` + `terms`. Core profiles MUST contain all 18 core keys;
 * pack profiles MUST contain their track's terms and MAY omit core keys — both
 * resolved by the content loader (the requirement is contextual, not structural).
 */
export const languageProfileSchema = z.strictObject({
  profile: z.enum(CORE_PROFILE_IDS as [string, ...string[]]),
  locale: z.enum(PROFILE_LOCALES as [string, ...string[]]),
  terms: z.record(z.string().refine((k) => KEBAB_RE.test(k) || PACK_QUALIFIED_RE.test(k), 'term key must be kebab-case or <packId>/<termId>'), profileTerm),
});

/** Every `kind`-bearing manifest document (§ 8, § 12). Scenario kinds (§ 2/§ 11) validate via scenarioSchema. */
export const kindedManifestSchema = z.discriminatedUnion('kind', [
  paletteSchema,
  trackSchema,
  extensionPackSchema,
  blockPresetSchema,
]);

export type PaletteManifest = z.infer<typeof paletteSchema>;
export type TrackManifest = z.infer<typeof trackSchema>;
export type ExtensionPackManifest = z.infer<typeof extensionPackSchema>;
export type BlockPresetManifest = z.infer<typeof blockPresetSchema>;
export type LanguageProfile = z.infer<typeof languageProfileSchema>;
