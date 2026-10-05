// mc-20 DoD — the glossary Concept matrix (glossary.md § 2) is the canonical
// data source for content/profiles/*.yaml, and the track split of terms
// (11/1/6) must agree between the glossary sections, the § 12 Track manifests
// in data-model.md and the authored content track manifests.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { CORE_TERMS } from '../src/catalog.js';
import { extractYamlBlocks } from '../src/docs-yaml.js';
import { loadProfileText } from '../src/load.js';

const REPO = join(import.meta.dirname, '../../..');
const LANGS = ['go', 'java', 'python', 'rust'] as const;
const TRACK_IDS = ['runtime', 'system-design', 'architecture'] as const;

interface Cell {
  term: string;
  hint: string;
}

/** One matrix row cell: `**term** — hint`, backticks are markdown styling. */
function parseCell(raw: string): Cell {
  const cell = raw.replaceAll('`', '').trim();
  const sep = cell.indexOf(' — ');
  if (sep === -1) return { term: cell.replaceAll('**', '').trim(), hint: '' };
  return { term: cell.slice(0, sep).replaceAll('**', '').trim(), hint: cell.slice(sep + 3).trim() };
}

/** Parses the three § 2 tables: track id → abstraction id → per-language cell. */
function parseGlossary(): Map<string, Map<string, Record<(typeof LANGS)[number], Cell>>> {
  const md = readFileSync(join(REPO, 'docs', 'glossary.md'), 'utf8');
  const result = new Map<string, Map<string, Record<(typeof LANGS)[number], Cell>>>();
  const sectionTrack = new Map<string, string>([
    ['Runtime track', 'runtime'],
    ['System design track', 'system-design'],
    ['Architecture track', 'architecture'],
  ]);
  let track = '';
  for (const line of md.split('\n')) {
    const heading = line.match(/^### (.+?) \(\d+ abstractions?\)$/);
    if (heading) {
      track = sectionTrack.get(heading[1]!) ?? '';
      continue;
    }
    if (track === '' || !line.startsWith('| `')) continue;
    const cells = line.split('|').map((c) => c.trim()).filter((c) => c.length > 0);
    const id = cells[0]!.replaceAll('`', '');
    const [go, java, python, rust] = cells.slice(1) as [string, string, string, string];
    result.set(track, (result.get(track) ?? new Map()).set(id, { go: parseCell(go!), java: parseCell(java!), python: parseCell(python!), rust: parseCell(rust!) }));
  }
  return result;
}

const GLOSSARY = parseGlossary();

describe('glossary matrix → content/profiles (mc-20 DoD)', () => {
  it('glossary defines exactly the 18 core terms, split 11/1/6 across tracks', () => {
    expect([...GLOSSARY.keys()].sort()).toEqual([...TRACK_IDS].sort());
    const all = new Set<string>();
    for (const track of TRACK_IDS) {
      for (const id of GLOSSARY.get(track)!.keys()) {
        expect(all.has(id), `duplicate term ${id}`).toBe(false);
        all.add(id);
      }
    }
    expect(all.size).toBe(18);
    expect(all).toEqual(new Set(CORE_TERMS));
    expect(GLOSSARY.get('runtime')!.size).toBe(11);
    expect(GLOSSARY.get('system-design')!.size).toBe(1);
    expect(GLOSSARY.get('architecture')!.size).toBe(6);
  });

  for (const lang of LANGS) {
    it(`content/profiles/${lang}.yaml matches the glossary "${lang}" column term-for-term`, () => {
      const yaml = readFileSync(join(REPO, 'content', 'profiles', `${lang}.yaml`), 'utf8');
      const res = loadProfileText(yaml, CORE_TERMS);
      expect(res.errors).toEqual([]);
      const profile = res.profile!;
      let compared = 0;
      for (const track of TRACK_IDS) {
        for (const [id, cells] of GLOSSARY.get(track)!) {
          expect(profile.terms[id], `${lang}/${id} missing`).toBeDefined();
          expect(profile.terms[id]!.term, `${lang}/${id} term`).toBe(cells[lang].term);
          expect(profile.terms[id]!.hint, `${lang}/${id} hint`).toBe(cells[lang].hint);
          compared++;
        }
      }
      expect(compared).toBe(18);
    });
  }
});

describe('track manifest terms == glossary split (set-compare, mc-20 DoD)', () => {
  const dataModel = readFileSync(join(REPO, 'docs', 'data-model.md'), 'utf8');
  const docTracks = extractYamlBlocks('data-model.md', dataModel)
    .map((b) => parse(b.yaml) as { kind?: string; metadata?: { id?: string }; terms?: string[] })
    .filter((t) => t.kind === 'Track');

  it('data-model § 12 defines the three core tracks with the glossary term split', () => {
    const core = docTracks.filter((t) => TRACK_IDS.includes(t.metadata?.id as (typeof TRACK_IDS)[number]));
    expect(core.map((t) => t.metadata?.id).sort()).toEqual([...TRACK_IDS].sort());
    for (const track of core) {
      expect(new Set(track.terms)).toEqual(new Set([...GLOSSARY.get(track.metadata!.id!)!.keys()]));
    }
  });

  // Content tracks appear as their phases author them (Phase 1: runtime only;
  // Phase 2 integration, MC #22, adds system-design). Each authored manifest
  // must carry its glossary section's terms.
  it('authored content/tracks manifests agree with the glossary sections', () => {
    let checked = 0;
    for (const track of TRACK_IDS) {
      const file = join(REPO, 'content', 'tracks', `${track}.yaml`);
      if (!existsSync(file)) continue;
      const manifest = parse(readFileSync(file, 'utf8')) as { metadata: { id: string }; terms: string[] };
      expect(manifest.metadata.id).toBe(track);
      expect(new Set(manifest.terms)).toEqual(new Set([...GLOSSARY.get(track)!.keys()]));
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(1);
  });
});
