// Static content loading — YAML read via Vite (?raw + import.meta.glob), parsed by
// @praxis/schema loadContent() at startup. Paths in ContentFile are relative to content/.
import { loadContent, coreContext } from '@praxis/schema';
import type { ContentFile, LoadedContent } from '@praxis/schema';
import blocksYaml from '../../../content/blocks.yaml?raw';

const trackGlob = import.meta.glob('../../../content/tracks/*.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
const paletteGlob = import.meta.glob('../../../content/palettes/*.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
const levelGlob = import.meta.glob('../../../content/levels/*.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
const profileGlob = import.meta.glob('../../../content/profiles/*.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
// Extension packs (§ 8): whole packs/<packId>/ subtrees, loaded after core
// content in requiresPack order by loadContent(). `.js`/`.mjs` files are the
// `provides.visualizers` UI ESM chunks (engine § 9) — carried as raw text.
const packGlob = import.meta.glob('../../../content/packs/**/*.{yaml,js,mjs}', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

const rel = (key: string): string => key.replace(/^.*content\//, '');

const files: ContentFile[] = [
  { path: 'blocks.yaml', text: blocksYaml },
  ...Object.entries(trackGlob).map(([key, text]) => ({ path: rel(key), text })),
  ...Object.entries(paletteGlob).map(([key, text]) => ({ path: rel(key), text })),
  ...Object.entries(levelGlob).map(([key, text]) => ({ path: rel(key), text })),
  ...Object.entries(profileGlob).map(([key, text]) => ({ path: rel(key), text })),
  ...Object.entries(packGlob).map(([key, text]) => ({ path: rel(key), text })),
];

const loaded = loadContent(files);

if (!loaded.content) {
  throw new Error(`content failed to load: ${JSON.stringify(loaded.findings)}`);
}

/** The bundled `content/` tree — the base every registry rebuild starts from (§ 8). */
export const BASE_FILES: readonly ContentFile[] = files;

function swapMap<K, V>(target: Map<K, V>, source: ReadonlyMap<K, V>): void {
  target.clear();
  for (const [key, value] of source) target.set(key, value);
}

/**
 * Swaps a freshly loaded registry into the stable `CONTENT` object (§ 8 pack
 * import/removal at runtime) — modules holding `CONTENT` keep seeing the new
 * maps without re-importing.
 */
export function applyContent(next: LoadedContent): void {
  swapMap(CONTENT.palettes, next.palettes);
  swapMap(CONTENT.tracks, next.tracks);
  swapMap(CONTENT.profiles, next.profiles);
  swapMap(CONTENT.packs, next.packs);
  swapMap(CONTENT.levels, next.levels);
  swapMap(CONTENT.visualizers, next.visualizers);
  swapMap(CONTENT.ctx.tracks, next.ctx.tracks);
  swapMap(CONTENT.ctx.blockTypes, next.ctx.blockTypes);
}

export const CONTENT: LoadedContent = loaded.content;
export const CONTENT_FINDINGS = loaded.findings;

const EMPTY_CONTENT: LoadedContent = {
  palettes: new Map(),
  tracks: new Map(),
  profiles: new Map(),
  packs: new Map(),
  levels: new Map(),
  visualizers: new Map(),
  ctx: coreContext(),
};
export const CONTENT_FALLBACK: LoadedContent = EMPTY_CONTENT;
