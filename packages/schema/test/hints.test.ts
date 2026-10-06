// mc-38 — the hints data layer: every core block and every declared param
// carries an EN/RU hint pair; the pairs must not be empty or mismatched in
// length (they render as tooltip text for learners).
import { describe, expect, it } from 'vitest';
import { CORE_BLOCKS } from '../src/catalog.js';

const filled = (s: string | undefined): boolean => typeof s === 'string' && s.trim().length > 0;

describe('core catalog hints (doc + docRu)', () => {
  it('every core block carries a non-empty doc/docRu pair', () => {
    for (const b of CORE_BLOCKS) {
      expect(filled(b.doc), `doc of "${b.id}"`).toBe(true);
      expect(filled(b.docRu), `docRu of "${b.id}"`).toBe(true);
    }
  });

  it('every declared param carries a non-empty doc/docRu pair', () => {
    for (const b of CORE_BLOCKS) {
      for (const [name, param] of Object.entries(b.params)) {
        expect(filled(param.doc), `doc of "${b.id}.${name}"`).toBe(true);
        expect(filled(param.docRu), `docRu of "${b.id}.${name}"`).toBe(true);
      }
    }
  });

  it('block and param docs never leak backticks into plain-text hints', () => {
    // hints render as plain text; parameter names are referenced with quotes, not markdown
    for (const b of CORE_BLOCKS) {
      expect(b.doc).not.toMatch(/`/);
      expect(b.docRu).not.toMatch(/`/);
      for (const param of Object.values(b.params)) {
        expect(param.doc).not.toMatch(/`/);
        expect(param.docRu).not.toMatch(/`/);
      }
    }
  });
});
