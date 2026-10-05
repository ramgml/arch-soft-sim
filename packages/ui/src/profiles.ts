// Language profiles (data-model § 9, glossary § 2) — UI-side term resolution.
// Profiles are content data (content/profiles/*.yaml, loaded in content.ts);
// this module only maps core block types to abstraction ids and resolves the
// active profile's term. Term ids and block ids are independent namespaces
// (§ 9): the mapping below is presentation data, engine ids never change.
import type { BlockCategory, LanguageProfile } from '@praxis/schema';
import { CORE_BLOCKS, MODE_CATEGORIES } from '@praxis/schema';
import { CONTENT } from './content';

export const PROFILE_IDS = ['go', 'java', 'python', 'rust'] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

/** Core block type → glossary abstraction id (glossary.md § 2). Blocks not
 *  listed are infrastructure with no language abstraction (source, sink,
 *  rate-limiter, load-balancer, cache, database, service, layer). */
export const BLOCK_ABSTRACTION: Record<string, string> = {
  'worker-pool': 'execution-unit',
  queue: 'queue',
  channel: 'channel',
  mutex: 'mutex',
  'event-loop': 'event-loop',
  'timeout-retry': 'timeout',
  'circuit-breaker': 'circuit-breaker',
  aggregate: 'aggregate',
  'bounded-context': 'bounded-context',
  'domain-event': 'domain-event',
  port: 'port',
  adapter: 'adapter',
};

export function profileById(id: string | null): LanguageProfile | null {
  if (!id) return null;
  return CONTENT.profiles.get(`profiles/${id}.yaml`) ?? null;
}

export interface BlockTerm {
  abstraction: string;
  term: string;
  hint: string;
}

/** Abstraction + current profile term for a block type, or null when the block
 *  has no abstraction or no profile is active (§ 9 render fallback). */
export function blockTerm(profileId: string | null, type: string): BlockTerm | null {
  const abstraction = BLOCK_ABSTRACTION[type];
  if (!abstraction) return null;
  const profile = profileById(profileId);
  const entry = profile?.terms[abstraction];
  if (!entry) return null;
  return { abstraction, term: entry.term, hint: entry.hint };
}

/** Display label for a block type: the profile term when active. */
export function blockLabel(profileId: string | null, type: string): string {
  return blockTerm(profileId, type)?.term ?? type;
}

/** Tooltip text for a block instance: "abstraction — term: hint" under an
 *  active profile, otherwise just the type. */
export function blockTooltip(profileId: string | null, type: string): string {
  const t = blockTerm(profileId, type);
  if (!t) return type;
  return t.hint ? `${t.abstraction} — ${t.term}: ${t.hint}` : `${t.abstraction} — ${t.term}`;
}

// ---- glossary view (mc-21) -------------------------------------------------
// The 18 core abstractions (data-model § 9, glossary.md § 2). Term/hint data
// always comes from content/profiles (single source of truth, same loader as
// the switcher). The RU names below are UI presentation data for the RU search
// filter — the spec carries no Russian column.

export const ABSTRACTION_RU: Record<string, string> = {
  'execution-unit': 'единица исполнения',
  queue: 'очередь',
  channel: 'канал',
  mutex: 'мьютекс',
  atomic: 'атомарные операции',
  'wait-select': 'ожидание на нескольких источниках',
  timeout: 'таймаут',
  'backoff-retry': 'повтор с нарастающей паузой',
  'event-loop': 'цикл событий',
  future: 'фьючерса (Future)',
  backpressure: 'обратное давление',
  'circuit-breaker': 'предохранитель',
  aggregate: 'агрегат',
  'bounded-context': 'ограниченный контекст',
  'domain-event': 'доменное событие',
  port: 'порт',
  adapter: 'адаптер',
  'dependency-rule': 'правило зависимостей',
};

/** Abstraction ids in glossary.md § 2 reading order (the `terms` key order of
 *  every core profile; the matrix test in @praxis/schema pins that order). */
export function abstractionOrder(): string[] {
  const go = profileById('go');
  return go ? Object.keys(go.terms) : [];
}

/** Core block types carrying the abstraction, in catalog order. */
export function blocksOfAbstraction(abstraction: string): string[] {
  return CORE_BLOCKS.filter((b) => BLOCK_ABSTRACTION[b.id] === abstraction).map((b) => b.id);
}

/** Minimal scenario mode whose palette shows the abstraction's blocks.
 *  Abstractions with no dedicated block (§ 9 has 18 keys, the catalog maps 12)
 *  default to concurrency. */
export function modeOfAbstraction(abstraction: string): string {
  const cats = blocksOfAbstraction(abstraction)
    .map((t) => CORE_BLOCKS.find((b) => b.id === t)?.category)
    .filter((c): c is BlockCategory => !!c);
  for (const mode of ['concurrency', 'async', 'queues', 'system', 'ddd', 'clean']) {
    const allowed = MODE_CATEGORIES[mode] ?? [];
    if (cats.every((c) => allowed.includes(c))) return mode;
  }
  return 'concurrency';
}

export interface GlossaryCell {
  lang: ProfileId;
  term: string;
  hint: string;
}

export interface GlossaryRow {
  abstraction: string;
  ru: string;
  cells: GlossaryCell[];
}

/** One matrix row per abstraction, terms/hints from the profile content. */
export function glossaryRows(): GlossaryRow[] {
  const langs: ProfileId[] = ['go', 'java', 'python', 'rust'];
  return abstractionOrder().map((abstraction) => ({
    abstraction,
    ru: ABSTRACTION_RU[abstraction] ?? '',
    cells: langs.map((lang) => {
      const entry = profileById(lang)?.terms[abstraction];
      return { lang, term: entry?.term ?? '', hint: entry?.hint ?? '' };
    }),
  }));
}

/** Glossary filter (mc-21: EN/RU search) — case-insensitive substring over the
 *  abstraction id, its RU name, and every term/hint of the row. */
export function filterGlossaryRows(query: string): GlossaryRow[] {
  const q = query.trim().toLowerCase();
  const rows = glossaryRows();
  if (!q) return rows;
  return rows.filter((r) =>
    [r.abstraction, r.ru, ...r.cells.flatMap((c) => [c.term, c.hint])].some((s) => s.toLowerCase().includes(q)),
  );
}
