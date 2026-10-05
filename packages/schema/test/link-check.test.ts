// Task mc-16 — link checker for docs/*.md + README pair: relative targets,
// GitHub-slug anchors, textual `§ Section Name` cross-references (AGENTS.md
// rule 2). DoD fixture: a broken link and a broken anchor yield two findings.

import { describe, expect, it } from 'vitest';
import { checkLinks, extractSectionRefs, githubSlug, headingName, type LinkCheckReport } from '../src/link-check.js';

const FILES: Record<string, string> = {
  '/r/docs/a.md': [
    '# Doc A',
    '',
    '## Usage',
    '',
    'see [other](b.md#section-2) and [broken](ghost.md) and [bad anchor](b.md#nope) and [same](#usage).',
    '',
    'external [site](https://example.com) is skipped.',
    '',
    '```',
    'a fenced [fake](link.md) and # not-a-heading',
    '```',
    '',
    'refers to § Section 2.',
    '',
    '### Usage',
  ].join('\n'),
  '/r/docs/b.md': ['# Doc B', '', '## Section 2', '', '## Section 2'].join('\n'),
};

const exists = (f: string): boolean => FILES[f] !== undefined;

function scan(): LinkCheckReport {
  return checkLinks(Object.keys(FILES), (f) => FILES[f]!, exists);
}

describe('link-check', () => {
  it('DoD fixture: broken link and broken anchor are exactly the two findings', () => {
    const { findings } = scan();
    expect(findings).toEqual([
      { file: '/r/docs/a.md', target: 'ghost.md', reason: 'target file not found' },
      { file: '/r/docs/a.md', target: 'b.md#nope', reason: 'anchor not found in target document' },
    ]);
  });

  it('same-file anchor targets resolve against the file itself', () => {
    // add the heading so the pure-anchor target resolves; a § name that no
    // scanned doc has stays a finding
    const files: Record<string, string> = {
      ...FILES,
      '/r/docs/a.md': `${FILES['/r/docs/a.md']!}\n\n## missing-anchor\n\nmentions § No Such Section Here.`,
    };
    const { findings } = checkLinks(Object.keys(files), (f) => files[f]!, exists);
    expect(findings).toEqual([
      { file: '/r/docs/a.md', target: 'ghost.md', reason: 'target file not found' },
      { file: '/r/docs/a.md', target: 'b.md#nope', reason: 'anchor not found in target document' },
      { file: '/r/docs/a.md', target: '§ No Such Section Here', reason: 'section name not found in any scanned document' },
    ]);
  });

  it('duplicate headings get -N anchor suffixes', () => {
    const withLink: Record<string, string> = { '/r/docs/x.md': '# X\n\n## Dup\n\n## Dup\n\n[d](#dup-1)' };
    const ok = checkLinks(Object.keys(withLink), (f) => withLink[f]!, exists);
    expect(ok.findings).toHaveLength(0);
    // dup-2 exceeds the occurrence count → finding
    const withBad: Record<string, string> = { '/r/docs/x.md': '# X\n\n## Dup\n\n## Dup\n\n[d](#dup-2)' };
    const bad = checkLinks(Object.keys(withBad), (f) => withBad[f]!, exists);
    expect(bad.findings).toHaveLength(1);
  });

  it('githubSlug keeps Cyrillic, drops punctuation, collapses spaces', () => {
    expect(githubSlug('Track and Palette schema')).toBe('track-and-palette-schema');
    expect(githubSlug('Глоссарий: «Многопоточность»')).toBe('глоссарий-многопоточность');
    expect(headingName('12. Track and Palette schema')).toBe('Track and Palette schema');
    expect(headingName('6.2 Faults')).toBe('Faults');
  });

  it('§ references resolve by longest phrase with word-by-word backoff', () => {
    // the capture over-runs into the sentence; resolution backs off to the heading
    expect(extractSectionRefs('see § Track and Palette schema next').map((r) => r.name)).toEqual([
      'Track and Palette schema next',
    ]);
    const files: Record<string, string> = {
      '/r/docs/m.md': '# M\n\n§ Metrics engine or the core check rules `dependency-rule` is normative.\n\n## 5. Metrics engine',
    };
    const { findings } = checkLinks(Object.keys(files), (f) => files[f]!, exists);
    expect(findings).toHaveLength(0);
  });

  it('unresolved § reference is a finding; numbered § mentions are ignored', () => {
    const files: Record<string, string> = { '/r/docs/y.md': '# Y\n\nper data-model § 6.2 and § 12. Also § No Such Section Here.' };
    const { findings, refsChecked } = checkLinks(Object.keys(files), (f) => files[f]!, exists);
    expect(refsChecked).toBe(1); // § 6.2 / § 12 start with a digit — not section-name refs
    expect(findings).toEqual([
      { file: '/r/docs/y.md', target: '§ No Such Section Here', reason: 'section name not found in any scanned document' },
    ]);
  });

  it('links inside fenced code blocks are invisible', () => {
    const files: Record<string, string> = { '/r/docs/z.md': '# Z\n\n```\n[ghost](ghost.md)\n```\n' };
    const { findings, linksChecked } = checkLinks(Object.keys(files), (f) => files[f]!, exists);
    expect(linksChecked).toBe(0);
    expect(findings).toHaveLength(0);
  });
});
