// mc-20 — profile term resolution: block → abstraction mapping, profile term
// lookup, and the store switch. The matrix content itself is pinned against
// glossary.md in @praxis/schema (test/profiles-glossary.test.ts); here we pin
// the UI mapping and the § 9 fallback rules.
import { describe, expect, it } from 'vitest';
import { useStore } from '../src/store';
import { BLOCK_ABSTRACTION, blockLabel, blockTerm, blockTooltip, profileById, PROFILE_IDS } from '../src/profiles';

describe('language profiles (data-model § 9)', () => {
  it('all four profiles are loaded from content', () => {
    expect(PROFILE_IDS).toEqual(['go', 'java', 'python', 'rust']);
    for (const id of PROFILE_IDS) {
      const p = profileById(id);
      expect(p, id).not.toBeNull();
      expect(Object.keys(p!.terms)).toHaveLength(18);
    }
    expect(profileById(null)).toBeNull();
    expect(profileById('klingon')).toBeNull();
  });

  it('every abstraction-bearing block resolves a term per profile', () => {
    for (const [type, abstraction] of Object.entries(BLOCK_ABSTRACTION)) {
      for (const id of PROFILE_IDS) {
        const t = blockTerm(id, type);
        expect(t, `${id}/${type}`).not.toBeNull();
        expect(t!.abstraction).toBe(abstraction);
        expect(t!.term.length).toBeGreaterThan(0);
      }
    }
  });

  it('switching profile changes the term of every mapped abstraction', () => {
    const types = Object.keys(BLOCK_ABSTRACTION);
    const labels = PROFILE_IDS.map((id) => types.map((t) => blockLabel(id, t)).join('|'));
    expect(new Set(labels).size).toBe(PROFILE_IDS.length); // each language names blocks differently
  });

  it('no profile → raw ids; unmapped blocks never produce terms (§ 9 fallback)', () => {
    expect(blockLabel(null, 'mutex')).toBe('mutex');
    expect(blockTerm('go', 'mutex')).toEqual({ abstraction: 'mutex', term: 'sync.Mutex', hint: 'blocks the OS thread' });
    expect(blockTerm(null, 'mutex')).toBeNull();
    for (const t of ['source', 'sink', 'rate-limiter', 'load-balancer', 'cache', 'database', 'service', 'layer']) {
      expect(BLOCK_ABSTRACTION[t], t).toBeUndefined();
      expect(blockTerm('go', t)).toBeNull();
      expect(blockLabel('go', t)).toBe(t);
      expect(blockTooltip('go', t)).toBe(t);
    }
  });

  it('tooltip names abstraction, term and hint under a profile', () => {
    expect(blockTooltip('rust', 'mutex')).toBe('mutex — Mutex (std): blocks the thread');
    expect(blockTooltip('go', 'domain-event')).toBe('domain-event — struct + event bus');
  });

  it('store switch is reactive state, not a reload', () => {
    expect(useStore.getState().profileId).toBeNull();
    useStore.getState().setProfile('python');
    expect(useStore.getState().profileId).toBe('python');
    expect(blockLabel(useStore.getState().profileId, 'worker-pool')).toBe('Task (asyncio)');
    useStore.getState().setProfile(null);
    expect(useStore.getState().profileId).toBeNull();
  });
});
