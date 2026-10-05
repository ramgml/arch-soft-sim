// Link checker for the normative documentation (AGENTS.md documentation map):
// docs/*.md plus the README.md/README.ru.md pair. Checks, offline only:
//   1. relative markdown link targets exist on disk;
//   2. `path.md#anchor` anchors match a heading by GitHub slug rules
//      (Cyrillic kept, punctuation dropped, spaces → `-`, `-1` dedup);
//   3. textual cross-references `§ Section Name` (AGENTS.md rule 2:
//      references go by section names, never by renumbered numbers) resolve
//      to a heading of some scanned doc — the heading's numeric prefix
//      (`## 12. Track and Palette schema`) is ignored, and a captured phrase
//      matches the whole heading name or a prefix of it (backoff word by
//      word: `§ Metrics engine or the core check rules …` → `Metrics engine`).
// External http(s)/mailto targets are out of scope by design (no network).

import { existsSync } from 'node:fs';

export interface LinkFinding {
  file: string;
  target: string;
  reason: string;
}

export interface LinkCheckReport {
  filesChecked: number;
  linksChecked: number;
  refsChecked: number;
  findings: LinkFinding[];
}

const DOC_HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;
const MD_LINK = /\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const SECTION_REF = /§\s+([A-Z][A-Za-z0-9'&-]*(?:[ \t]+[A-Za-z0-9'&-]+)*)/g;

/** Lines inside fenced code blocks are prose-invisible. */
export function stripFenced(md: string): string {
  const lines = md.split('\n');
  let inside = false;
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inside = !inside;
        return '';
      }
      return inside ? '' : line;
    })
    .join('\n');
}

/** GitHub-style anchor slug: lowercase; keep Unicode letters, digits, spaces,
 *  hyphens; drop the rest; spaces become hyphens. */
export function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .split('')
    .filter((ch) => /[\p{L}\p{N}\s-]/u.test(ch))
    .join('')
    .replace(/\s+/g, '-');
}

/** `## 12. Track and Palette schema` → `Track and Palette schema` (AGENTS.md:
 *  section identities are their names; the printed numbers are decoration). */
export function headingName(heading: string): string {
  return heading.replace(/^\d+(?:\.\d+)*\.?\s+/, '').trim();
}

interface HeadingIndex {
  /** slug → occurrence count (`-1`, `-2` suffixes for duplicates) */
  bySlug: Map<string, number>;
  /** normalized heading names in file order */
  names: string[];
}

function headingIndex(md: string): HeadingIndex {
  const bySlug = new Map<string, number>();
  const names: string[] = [];
  for (const line of stripFenced(md).split('\n')) {
    const m = line.match(DOC_HEADING);
    if (!m) continue;
    const slug = githubSlug(m[2]!);
    const seen = bySlug.get(slug) ?? 0;
    bySlug.set(slug, seen + 1);
    names.push(headingName(m[2]!));
  }
  return { bySlug, names };
}

/** The heading `anchor` exists: exact slug, or the `-N` duplicate suffix form
 *  (GitHub: the second occurrence of `dup` is `dup-1`, so N < occurrences). */
function anchorExists(index: HeadingIndex, anchor: string): boolean {
  if (index.bySlug.has(anchor)) return true;
  const m = anchor.match(/^(.*)-(\d+)$/);
  if (!m) return false;
  const seen = index.bySlug.get(m[1]!);
  return seen !== undefined && Number(m[2]) < seen;
}

export function extractLinks(md: string): { target: string }[] {
  const text = stripFenced(md);
  const links: { target: string }[] = [];
  for (const m of text.matchAll(MD_LINK)) {
    const target = m[2]!;
    if (/^(https?:|mailto:)/i.test(target)) continue; // external: offline scope
    links.push({ target });
  }
  return links;
}

export function extractSectionRefs(md: string): { name: string }[] {
  const text = stripFenced(md);
  const refs: { name: string }[] = [];
  for (const m of text.matchAll(SECTION_REF)) {
    refs.push({ name: m[1]!.trim() });
  }
  return refs;
}

function joinTarget(fromFile: string, target: string): string {
  const pathPart = target.split('#')[0]!;
  if (pathPart === '') return fromFile;
  const dir = fromFile.replace(/\/[^/]*$/, '');
  return `${dir}/${pathPart}`;
}

/** Checks the given markdown files against each other. `files` are absolute
 *  or repo-relative paths; findings use the given path strings verbatim.
 *  Link targets may point at files outside the scan set (e.g. README →
 *  AGENTS.md): those are checked for existence on disk, anchors only inside
 *  the scanned set. */
export function checkLinks(
  files: string[],
  read: (file: string) => string,
  exists: (file: string) => boolean = existsSync,
): LinkCheckReport {
  const contents = new Map<string, string>();
  for (const f of files) contents.set(f, read(f));
  const indexes = new Map<string, HeadingIndex>();
  for (const f of files) indexes.set(f, headingIndex(contents.get(f)!));
  const allNames: { file: string; name: string }[] = [];
  for (const f of files) {
    for (const name of indexes.get(f)!.names) allNames.push({ file: f, name });
  }

  const findings: LinkFinding[] = [];
  let linksChecked = 0;
  let refsChecked = 0;

  for (const file of files) {
    const md = contents.get(file)!;
    for (const { target } of extractLinks(md)) {
      linksChecked++;
      const hashIndex = target.indexOf('#');
      const pathPart = hashIndex >= 0 ? target.slice(0, hashIndex) : target;
      const anchor = hashIndex >= 0 ? target.slice(hashIndex + 1) : '';
      const resolved = joinTarget(file, target);
      if (pathPart !== '') {
        if (!contents.has(resolved) && !exists(resolved)) {
          findings.push({ file, target, reason: 'target file not found' });
          continue;
        }
      }
      if (anchor !== '') {
        const anchorFile = pathPart === '' ? file : resolved;
        const targetIndex = indexes.get(anchorFile);
        if (targetIndex && !anchorExists(targetIndex, anchor)) {
          findings.push({ file, target, reason: 'anchor not found in target document' });
        }
      }
    }

    for (const { name } of extractSectionRefs(md)) {
      refsChecked++;
      // backoff: `§ Metrics engine or the core check rules …` resolves at
      // `Metrics engine` — the longest captured phrase wins, then drop the
      // trailing word until a heading matches
      const words = name.split(/[ \t]+/);
      const resolved = words.some((_, keep) => {
        const candidate = words.slice(0, words.length - keep).join(' ');
        return allNames.some((h) => {
          const n = h.name;
          return n === candidate || n.startsWith(`${candidate} `) || n.startsWith(`${candidate}:`);
        });
      });
      if (!resolved) {
        findings.push({ file, target: `§ ${name}`, reason: 'section name not found in any scanned document' });
      }
    }
  }

  return { filesChecked: files.length, linksChecked, refsChecked, findings };
}
