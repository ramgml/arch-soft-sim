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
// content in requiresPack order by loadContent().
const packGlob = import.meta.glob('../../../content/packs/**/*.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

const rel = (key: string): string => key.replace(/^.*content\//, '');

const files: ContentFile[] = [
  { path: 'blocks.yaml', text: blocksYaml },
  ...Object.entries(trackGlob).map(([key, text]) => ({ path: rel(key), text })),
  ...Object.entries(levelGlob).map(([key, text]) => ({ path: rel(key), text })),
  ...Object.entries(profileGlob).map(([key, text]) => ({ path: rel(key), text })),
  ...Object.entries(packGlob).map(([key, text]) => ({ path: rel(key), text })),
];

const loaded = loadContent(files);

if (!loaded.content) {
  throw new Error(`content failed to load: ${JSON.stringify(loaded.findings)}`);
}

export const CONTENT: LoadedContent = loaded.content;
export const CONTENT_FINDINGS = loaded.findings;

const EMPTY_CONTENT: LoadedContent = {
  palettes: new Map(),
  tracks: new Map(),
  profiles: new Map(),
  packs: new Map(),
  levels: new Map(),
  ctx: coreContext(),
};
export const CONTENT_FALLBACK: LoadedContent = EMPTY_CONTENT;
