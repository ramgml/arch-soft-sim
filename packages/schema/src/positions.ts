// Source positions for validation findings. The `yaml` package keeps a CST;
// we walk it once per document and map JSON-ish paths to 1-based line/col, so
// zod (schema) and graph findings can be reported positionally.

import { Document, Node, isMap, isSeq, Scalar } from 'yaml';

export interface Position {
  line: number;
  col: number;
}

/** Path → node start position, as produced by buildPositionMap. */
export type PositionMap = Map<string, Position>;

export type Path = (string | number)[];

/** Formats segments (`blocks`, 0, `params`, `rate`) as `blocks[0].params.rate`. */
export function formatPath(segments: (string | number)[]): string {
  let out = '';
  for (const seg of segments) {
    if (typeof seg === 'number') out = `${out}[${seg}]`;
    else out = out.length === 0 ? seg : `${out}.${seg}`;
  }
  return out;
}

/** Path → node start position, covering every map key and sequence item. */
export function buildPositionMap(doc: unknown, source: string): PositionMap {
  const lineStarts = computeLineStarts(source);
  const positions = (node: Node): Position => {
    const [offset] = node.range ?? [0];
    return offsetToPosition(lineStarts, offset);
  };
  const map: PositionMap = new Map<string, Position>();
  const walk = (node: unknown, path: string): void => {
    if (node === null || node === undefined) return;
    if (isMap(node)) {
      map.set(path, positions(node));
      for (const pair of node.items) {
        const key = (pair.key as Scalar).value;
        if (typeof key !== 'string' && typeof key !== 'number') continue;
        const seg = path.length === 0 ? `${key}` : `${path}.${key}`;
        map.set(seg, positions(pair.key as Node));
        walk(pair.value ?? null, seg);
      }
      return;
    }
    if (isSeq(node)) {
      map.set(path, positions(node));
      node.items.forEach((item, i) => {
        const seg = `${path}[${i}]`;
        map.set(seg, positions(item as Node));
        walk(item ?? null, seg);
      });
    }
  };
  walk(doc, '');
  return map;
}

/** Deepest known position for a zod issue path; `undefined` when nothing matched. */
export function lookupPosition(positions: PositionMap, path: Path): Position | undefined {
  for (let end = path.length; end > 0; end--) {
    const pos = positions.get(path.slice(0, end).join('.'));
    if (pos) return pos;
  }
  return positions.get('');
}

export function offsetToPosition(lineStarts: number[], offset: number): Position {
  // binary search over line starts
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, col: offset - lineStarts[lo]! + 1 };
}

export function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

/** Formats a Finding path (`blocks[2].params.workers`) into a Path array for position lookup. */
export function pathToSegments(path: string): Path {
  const segments: Path = [];
  for (const raw of path.split('.')) {
    const bracket = raw.indexOf('[');
    if (bracket === -1) {
      segments.push(raw);
      continue;
    }
    if (bracket > 0) segments.push(raw.slice(0, bracket));
    for (const m of raw.slice(bracket).matchAll(/\[(\d+)\]/g)) segments.push(Number(m[1]));
  }
  return segments;
}
