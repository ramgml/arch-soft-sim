// npm tarball seam (architecture § 5: packs distribute as npm packages) —
// `unpackNpmPack` turns an `npm pack` tarball into § 8 import documents, so a
// built pack installs from the tarball without any CDN. Tar fixtures are built
// byte-by-byte here (ustar + gzip) to pin the reader against the real format.

import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gunzip, readTar, unpackNpmPack } from '../src/tarball.js';

/** Minimal ustar writer: regular files, short paths — exactly what npm pack emits. */
function writeTar(files: readonly { path: string; text: string }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const file of files) {
    const data = enc.encode(file.text);
    const header = new Uint8Array(512);
    const put = (text: string, off: number, len: number): void => header.set(enc.encode(text).subarray(0, len), off);
    put(file.path, 0, 100);
    put('0000644\0', 100, 8);
    put('0000000\0', 108, 8);
    put('0000000\0', 116, 8);
    put(data.length.toString(8).padStart(11, '0') + '\0', 124, 12);
    put('00000000000\0', 136, 12);
    put('        ', 148, 8); // checksum placeholder (blanks) while summing
    header[156] = '0'.charCodeAt(0);
    put('ustar\0', 257, 6);
    put('00', 263, 2);
    let sum = 0;
    for (const b of header) sum += b;
    put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
    parts.push(header, data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad > 0) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(1024)); // end-of-archive
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

const tgz = (files: readonly { path: string; text: string }[]): Uint8Array => new Uint8Array(gzipSync(writeTar(files)));

describe('readTar / gunzip', () => {
  it('round-trips text entries through gzip + ustar', async () => {
    const bytes = tgz([
      { path: 'package/pack.yaml', text: 'apiVersion: praxis/v1\n' },
      { path: 'package/dist/ui/view.js', text: 'export default {};\n' },
    ]);
    expect((await gunzip(bytes)).length).toBeGreaterThan(512);
    expect(readTar(await gunzip(bytes))).toEqual([
      { path: 'package/pack.yaml', text: 'apiVersion: praxis/v1\n' },
      { path: 'package/dist/ui/view.js', text: 'export default {};\n' },
    ]);
  });
});

describe('unpackNpmPack (Phase 4 npm distribution)', () => {
  it('strips the npm root and keeps the pack files of dist/', async () => {
    const docs = await unpackNpmPack(
      tgz([
        { path: 'package/package.json', text: '{"name":"praxis-pack-acme-lab"}' },
        { path: 'package/README.md', text: '# acme-lab' },
        { path: 'package/dist/manifest.json', text: '{"packId":"acme-lab"}' },
        { path: 'package/dist/index.js', text: 'export const manifest = {};' },
        { path: 'package/dist/pack.yaml', text: 'apiVersion: praxis/v1' },
        { path: 'package/dist/levels/flow-basics.yaml', text: 'kind: Level' },
        { path: 'package/dist/ui/flow-view.js', text: 'export default {};' },
      ]),
    );
    expect(docs.map((d) => d.name).sort()).toEqual(['levels/flow-basics.yaml', 'pack.yaml', 'ui/flow-view.js']);
    expect(docs.find((d) => d.name === 'ui/flow-view.js')?.text).toBe('export default {};');
  });

  it('falls back to the source tree when the tarball carries no dist/', async () => {
    const docs = await unpackNpmPack(
      tgz([
        { path: 'package/package.json', text: '{}' },
        { path: 'package/pack/pack.yaml', text: 'apiVersion: praxis/v1' },
        { path: 'package/pack/ui/flow-view.js', text: 'export default {};' },
        { path: 'package/scripts/build.mjs', text: '// build tooling' },
      ]),
    );
    expect(docs.map((d) => d.name).sort()).toEqual(['pack/pack.yaml', 'pack/ui/flow-view.js']);
  });
});
