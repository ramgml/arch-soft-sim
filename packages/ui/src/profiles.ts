// Language profiles (data-model § 9, glossary § 2) — UI-side term resolution.
// Profiles are content data (content/profiles/*.yaml, loaded in content.ts);
// this module only maps core block types to abstraction ids and resolves the
// active profile's term. Term ids and block ids are independent namespaces
// (§ 9): the mapping below is presentation data, engine ids never change.
import type { LanguageProfile } from '@praxis/schema';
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
