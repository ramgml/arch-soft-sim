// mc-21 — glossary view data layer: matrix rows from content/profiles, EN/RU
// filter, abstraction → blocks/mode mapping for the palette highlight.
// Matrix completeness against glossary.md § 2 is pinned in @praxis/schema
// (test/profiles-glossary.test.ts); here we pin the UI-side derivation.
import { describe, expect, it } from 'vitest';
import {
  ABSTRACTION_RU,
  abstractionOrder,
  blocksOfAbstraction,
  filterGlossaryRows,
  glossaryRows,
  modeOfAbstraction,
} from '../src/profiles';
import { CORE_BLOCKS, MODE_CATEGORIES } from '@praxis/schema';
import { useStore } from '../src/store';

const CORE_18 = [
  'execution-unit', 'queue', 'channel', 'mutex', 'atomic', 'wait-select', 'timeout',
  'backoff-retry', 'event-loop', 'future', 'backpressure', 'circuit-breaker',
  'aggregate', 'bounded-context', 'domain-event', 'port', 'adapter', 'dependency-rule',
];

describe('glossary view (mc-21)', () => {
  it('matrix has all 18 abstractions × 4 languages, in glossary § 2 order', () => {
    expect(abstractionOrder()).toEqual(CORE_18);
    const rows = glossaryRows();
    expect(rows).toHaveLength(18);
    for (const row of rows) {
      expect(row.cells.map((c) => c.lang)).toEqual(['go', 'java', 'python', 'rust']);
      for (const c of row.cells) expect(c.term.length).toBeGreaterThan(0);
    }
  });

  it('cells carry the matrix terms and hints', () => {
    const mutex = glossaryRows().find((r) => r.abstraction === 'mutex')!;
    expect(mutex.ru).toBe(ABSTRACTION_RU.mutex);
    expect(mutex.cells.find((c) => c.lang === 'go')).toMatchObject({ term: 'sync.Mutex', hint: 'blocks the OS thread' });
    expect(mutex.cells.find((c) => c.lang === 'python')).toMatchObject({ term: 'asyncio.Lock' });
  });

  it('filter matches abstraction id, EN terms/hints and RU names, case-insensitively', () => {
    expect(filterGlossaryRows('').length).toBe(18);
    expect(filterGlossaryRows('goroutine').map((r) => r.abstraction)).toEqual(['execution-unit']);
    expect(filterGlossaryRows('мьютекс').map((r) => r.abstraction)).toEqual(['mutex']);
    expect(filterGlossaryRows('  ASYNCIO  ').map((r) => r.abstraction)).toEqual(
      expect.arrayContaining(['mutex', 'timeout', 'event-loop', 'future']),
    );
    expect(filterGlossaryRows('no-such-term-€')).toEqual([]);
  });

  it('abstraction → blocks and a mode whose palette shows them', () => {
    expect(blocksOfAbstraction('mutex')).toEqual(['mutex']);
    expect(blocksOfAbstraction('execution-unit')).toEqual(['worker-pool']);
    expect(blocksOfAbstraction('atomic')).toEqual([]); // no dedicated block
    for (const a of CORE_18) {
      const mode = modeOfAbstraction(a);
      expect(MODE_CATEGORIES[mode]).toBeDefined();
      for (const type of blocksOfAbstraction(a)) {
        const cat = CORE_BLOCKS.find((b) => b.id === type)!.category;
        expect(MODE_CATEGORIES[mode]).toContain(cat);
      }
    }
  });

  it('term click opens the sandbox in the right mode with the highlight set', () => {
    useStore.getState().openFromGlossary('bounded-context');
    const st = useStore.getState();
    expect(st.route).toEqual({ view: 'workspace', kind: 'sandbox' });
    expect(st.paletteHit).toBe('bounded-context');
    expect(MODE_CATEGORIES[st.scenario!.metadata.mode]).toContain('clean');
    useStore.getState().openLibrary();
    expect(useStore.getState().paletteHit).toBeNull();
  });
});
