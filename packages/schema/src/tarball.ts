// npm tarball (`.tgz`) reader — the Phase 4 distribution seam (architecture § 5:
// packs ship as npm packages, ESM bundle + YAML, semver and load order from the
// ecosystem). `unpackNpmPack` turns an `npm pack` tarball into upload documents
// for the § 8 import pipeline, so a built pack installs without any CDN — the
// tarball is fed straight to the Library file picker. Browser-safe (no node:
// imports): gunzip uses `DecompressionStream('gzip')` (browsers + Node ≥ 18).

import type { PackDocument } from './content.js';

interface ChunkReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
}

interface ByteStreamPair {
  readable: { getReader(): ChunkReader };
  writable: { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } };
}

type DecompressionCtor = new (format: 'gzip' | 'deflate' | 'deflate-raw') => ByteStreamPair;

/** One text file inside a tar archive. */
export interface TarFile {
  path: string;
  text: string;
}

/** Inflates a gzip stream (npm `.tgz` = gzipped ustar). */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const ctor = (globalThis as { DecompressionStream?: DecompressionCtor }).DecompressionStream;
  if (!ctor) throw new Error('gunzip: DecompressionStream is not available in this runtime');
  try {
    const ds = new ctor('gzip');
    const writer = ds.writable.getWriter();
    const written = (async () => {
      await writer.write(bytes);
      await writer.close();
    })();
    // a corrupt gzip stream errors on BOTH sides of the pipe; the writer's
    // rejection is swallowed here so the reader's (the descriptive one) is the
    // only error that escapes — and never as an unhandled rejection
    written.catch(() => {});
    const chunks: Uint8Array[] = [];
    const reader = ds.readable.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    await written;
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  } catch (err) {
    // runtimes surface corrupt streams with opaque (sometimes empty) messages —
    // rethrow with the gunzip context so the import findings text is useful
    const detail = err instanceof Error ? err.message || err.name : String(err);
    throw new Error(`gunzip: ${detail.length > 0 ? detail : 'the data is not valid gzip data'}`);
  }
}

function cstr(bytes: Uint8Array, off: number, len: number): string {
  const slice = bytes.subarray(off, off + len);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end < 0 ? slice : slice.subarray(0, end));
}

function octal(bytes: Uint8Array, off: number, len: number): number {
  const text = cstr(bytes, off, len).trim();
  return text.length === 0 ? 0 : parseInt(text, 8);
}

/**
 * Reads a ustar archive: regular files only (directories, symlinks and pax
 * metadata are skipped), entries decoded as UTF-8 text. Stops at the first
 * zero block. Sufficient for `npm pack` output — paths stay under 100 chars.
 */
export function readTar(bytes: Uint8Array): TarFile[] {
  const out: TarFile[] = [];
  const decoder = new TextDecoder();
  let off = 0;
  while (off + 512 <= bytes.length) {
    const header = bytes.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break; // end-of-archive marker
    const name = cstr(header, 0, 100);
    const prefix = cstr(header, 345, 155);
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] ?? 0);
    if (type === '0' || type === '\0') {
      out.push({ path: prefix.length > 0 ? `${prefix}/${name}` : name, text: decoder.decode(bytes.subarray(off + 512, off + 512 + size)) });
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

const BOILERPLATE_RE = /^(?:package\.json|manifest\.json|index\.(?:m?js)|README[^/]*|LICENSE[^/]*|CHANGELOG[^/]*)$/i;

/**
 * Unpacks an `npm pack` tarball into § 8 import documents: the npm root
 * (`package/`) is stripped, the assembled `dist/` tree (build output) is
 * preferred over a raw source tree, and npm boilerplate (package.json, the
 * generated `manifest.json` / `index.js` bundle, README/LICENSE) is dropped —
 * what remains is `pack.yaml` + the pack files the § 8 classifier routes.
 */
export async function unpackNpmPack(bytes: Uint8Array): Promise<PackDocument[]> {
  let entries = readTar(await gunzip(bytes))
    .map((e) => ({ path: e.path.replace(/^\.?\/?package\//, ''), text: e.text }))
    .filter((e) => e.path.length > 0 && !e.path.includes('..'));
  if (entries.some((e) => e.path.startsWith('dist/'))) {
    entries = entries
      .filter((e) => e.path.startsWith('dist/'))
      .map((e) => ({ path: e.path.slice('dist/'.length), text: e.text }));
  }
  const keep = (path: string): boolean => {
    const base = path.split('/').pop() ?? path;
    if (BOILERPLATE_RE.test(base) && !path.includes('/')) return false;
    if (/^(?:node_modules|\.git|scripts)\//.test(path) || base.startsWith('.')) return false;
    return /\.(?:ya?ml|m?js)$/i.test(base);
  };
  return entries.filter((e) => keep(e.path)).map((e) => ({ name: e.path, text: e.text }));
}
