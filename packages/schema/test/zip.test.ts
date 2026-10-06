// Minimal ZIP codec for the ExtensionPack blob (praxis/pack+zip — data-model
// § 13): round-trip, byte determinism (payload.pack.sha256 content addressing),
// deflate entries from other zip writers, and the crisp failure modes the
// server maps to validation-failed.

import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32, readZip, writeZip } from '../src/zip.js';
import type { ZipFile } from '../src/zip.js';

const files: ZipFile[] = [
  { path: 'pack.yaml', text: "apiVersion: praxis/v1\nkind: ExtensionPack\n" },
  { path: 'levels/ёлка-🎄.yaml', text: 'title: "Ёлка 🎄 и «кавычки»"\n' },
];

describe('zip codec', () => {
  it('round-trips text entries through writeZip → readZip', async () => {
    const zip = writeZip(files);
    expect(await readZip(zip)).toEqual(files);
  });

  it('is byte-deterministic — the sha256 content address is stable', () => {
    const a = writeZip(files);
    const b = writeZip([...files]);
    expect(a).toEqual(b);
  });

  it('reads deflate entries produced by other zip writers', async () => {
    // a hand-rolled method-8 entry, the layout Python's zipfile / info-zip emit
    const name = new TextEncoder().encode('pack.yaml');
    const data = new TextEncoder().encode('kind: ExtensionPack\n');
    const packed = new Uint8Array(deflateRawSync(data));
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.set(name, 30);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 42);
    central.set(name, 46);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length, 12);
    eocd.writeUInt32LE(local.length + packed.length, 16);
    const zip = new Uint8Array(Buffer.concat([local, packed, central, eocd]));
    expect(await readZip(zip)).toEqual([{ path: 'pack.yaml', text: 'kind: ExtensionPack\n' }]);
  });

  it('rejects unreadable input with a zip: error', async () => {
    await expect(readZip(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toThrow(/^zip:/);
    const zip = writeZip(files);
    const corrupt = Uint8Array.from(zip);
    corrupt[corrupt.length - 22] = 0xff; // break the EOCD signature
    await expect(readZip(corrupt)).rejects.toThrow(/^zip:/);
  });

  it('rejects an entry whose CRC-32 does not match its data', async () => {
    const zip = writeZip([{ path: 'a.txt', text: 'hello' }]);
    const corrupt = Uint8Array.from(zip);
    corrupt[30 + 'a.txt'.length] = 'x'.charCodeAt(0); // payload byte after the name
    await expect(readZip(corrupt)).rejects.toThrow(/CRC-32/);
  });
});
