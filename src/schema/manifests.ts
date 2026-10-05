/**
 * Zod schemas for Palette, Track, ExtensionPack, BlockPreset, Profile (data-model § 8, § 9, § 12).
 */
import { z } from 'zod';

// ─── Shared ─────────────────────────────────────────────────────────────────

const kebabCase = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be kebab-case');
const namespacedId = z.string().refine(
  (v) => /^[a-z][a-z0-9-]*$/.test(v) || /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(v),
  { message: 'must be kebab-case or namespaced <packId>/<id>' }
);

const semver = z.string(); // ">=1" etc.

// ─── BlockPreset (data-model § 8) ───────────────────────────────────────────

export const BlockPresetSchema = z.object({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('BlockPreset'),
  metadata: z.object({
    id: kebabCase,
    title: z.string(),
    titleRu: z.string().optional(),
  }),
  block: z.object({
    type: z.string(),
    label: z.string().optional(),
    params: z.record(z.union([z.number(), z.boolean(), z.string()])),
  }),
});

export type BlockPreset = z.infer<typeof BlockPresetSchema>;

// ─── Palette (data-model § 12) ──────────────────────────────────────────────

export const PaletteSchema = z.object({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('Palette'),
  metadata: z.object({
    id: namespacedId,
    title: z.string(),
    titleRu: z.string().optional(),
    version: z.number().int().positive(),
    requiresEngine: semver.optional(),
  }),
  blocks: z.array(z.string()).min(1),
});

export type Palette = z.infer<typeof PaletteSchema>;

// ─── Track (data-model § 12) ────────────────────────────────────────────────

export const TrackSchema = z.object({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('Track'),
  metadata: z.object({
    id: namespacedId,
    title: z.string(),
    titleRu: z.string().optional(),
    version: z.number().int().positive(),
    requiresEngine: semver.optional(),
  }),
  palettes: z.array(z.string()).optional(),
  modes: z.array(z.string()),
  levels: z.array(z.string()),
  metrics: z.array(z.string()),
  terms: z.array(z.string()),
  visualizers: z.array(z.string()).optional(),
});

export type Track = z.infer<typeof TrackSchema>;

// ─── ExtensionPack (data-model § 8) ─────────────────────────────────────────

export const ExtensionPackSchema = z.object({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('ExtensionPack'),
  metadata: z.object({
    id: kebabCase,
    title: z.string(),
    version: z.number().int().positive(),
    requiresEngine: semver,
    requiresPack: z.array(z.object({ id: z.string(), version: z.string() })).optional(),
  }),
  provides: z.object({
    presets: z.array(z.string()).optional(),
    levels: z.array(z.string()).optional(),
    profiles: z.array(z.string()).optional(),
    palettes: z.array(z.string()).optional(),
    tracks: z.array(z.string()).optional(),
    visualizers: z.array(z.string()).optional(),
    metrics: z.array(z.string()).optional(),
    primitives: z.array(z.string()).optional(),
  }),
});

export type ExtensionPack = z.infer<typeof ExtensionPackSchema>;

// ─── Profile (data-model § 9) ───────────────────────────────────────────────

export const ProfileTermSchema = z.object({
  term: z.string(),
  hint: z.string(),
  snippet: z.string().optional(),
});

export const ProfileSchema = z.object({
  profile: z.enum(['go', 'java', 'python', 'rust']),
  locale: z.string(),
  terms: z.record(ProfileTermSchema),
});

export type Profile = z.infer<typeof ProfileSchema>;

// ─── Generic document schema (discriminated by kind) ─────────────────────────

export const DocumentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('Level'), apiVersion: z.literal('praxis/v1') }),
  z.object({ kind: z.literal('SandboxScenario'), apiVersion: z.literal('praxis/v1') }),
  z.object({ kind: z.literal('Palette'), apiVersion: z.literal('praxis/v1') }),
  z.object({ kind: z.literal('Track'), apiVersion: z.literal('praxis/v1') }),
  z.object({ kind: z.literal('ExtensionPack'), apiVersion: z.literal('praxis/v1') }),
  z.object({ kind: z.literal('BlockPreset'), apiVersion: z.literal('praxis/v1') }),
]);