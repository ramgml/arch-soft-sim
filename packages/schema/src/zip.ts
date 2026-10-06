// Minimal ZIP codec for the ExtensionPack blob — `praxis/pack+zip`
// (data-model § 8 Extension packs / § 13 Community entities, community-backend
// § HTTP API). Enough of the ZIP container for text files: `writeZip` emits
// stored entries with a fixed DOS timestamp (byte-deterministic output — the
// `payload.pack.sha256` content address stays stable for identical input),
// `readZip` reads stored and deflate entries via the central directory (the
// layout every common zip writer produces). No zip64, encryption or data
// descriptors — an unreadable entry throws, so the server's "the blob opens as
// a zip" check (community-backend § HTTP API) has one crisp failure mode.

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

/** Standard ZIP CRC-32 (IEEE 802.3), unsigned. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One text file inside a zip — path is pack-relative (`pack.yaml`, `levels/x.yaml`). */
export interface ZipFile {
  path: string;
  text: string;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
/** UTF-8 file names (bit 11). */
const FLAG_UTF8 = 0x0800;
const DOS_TIME = 0; // 00:00:00 — fixed for byte determinism
const DOS_DATE = 0x0021; // 1980-01-01 — fixed for byte determinism

/**
 * Packs text files into a stored (uncompressed) zip. Deterministic: identical
 * input order yields byte-identical output.
 */
export function writeZip(files: readonly ZipFile[]): Uint8Array {
  const encoder = new TextEncoder();
  const encoded = files.map((f) => {
    if (f.path.length === 0 || f.path.startsWith('/') || f.path.includes('..')) {
      throw new Error(`zip: unsafe entry path ${JSON.stringify(f.path)}`);
    }
    return { path: f.path, name: encoder.encode(f.path), data: encoder.encode(f.text) };
  });

  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of encoded) {
    const header = new Uint8Array(30 + entry.name.length);
    const hv = new DataView(header.buffer);
    hv.setUint32(0, SIG_LOCAL, true);
    hv.setUint16(4, 20, true); // version needed
    hv.setUint16(6, FLAG_UTF8, true);
    hv.setUint16(8, 0, true); // method: stored
    hv.setUint16(10, DOS_TIME, true);
    hv.setUint16(12, DOS_DATE, true);
    hv.setUint32(14, crc32(entry.data), true);
    hv.setUint32(18, entry.data.length, true);
    hv.setUint32(22, entry.data.length, true);
    hv.setUint16(26, entry.name.length, true);
    hv.setUint16(28, 0, true); // extra length
    header.set(entry.name, 30);
    parts.push(header, entry.data);

    const cd = new Uint8Array(46 + entry.name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, FLAG_UTF8, true);
    cv.setUint16(10, 0, true); // method: stored
    cv.setUint16(12, DOS_TIME, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc32(entry.data), true);
    cv.setUint32(20, entry.data.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, entry.name.length, true);
    // extra/comment/disk/attrs stay zero
    cv.setUint32(42, offset, true);
    cd.set(entry.name, 46);
    central.push(cd);
    offset += header.length + entry.data.length;
  }

  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, SIG_EOCD, true);
  ev.setUint16(8, encoded.length, true);
  ev.setUint16(10, encoded.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdSize + 22);
  let pos = 0;
  for (const part of [...parts, ...central, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/**
 * Opens a zip into its text entries. Throws (`zip: …`) on anything outside the
 * stored/deflate subset — the server maps that to `validation-failed`
 * (community-backend § HTTP API: "the payload.pack blob opens as a zip").
 * Directory entries are skipped; CRC-32 is verified per entry.
 */
export async function readZip(bytes: Uint8Array): Promise<ZipFile[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip: end-of-central-directory record not found');
  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const out: ZipFile[] = [];
  let pos = cdOffset;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== SIG_CENTRAL) {
      throw new Error('zip: corrupt central directory');
    }
    const method = view.getUint16(pos + 10, true);
    const expectedCrc = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory entry
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw new Error(`zip: entry "${name}" has no local header`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = bytes.subarray(dataStart, dataStart + compSize);
    if (raw.length !== compSize) throw new Error(`zip: entry "${name}" is truncated`);

    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`zip: entry "${name}" uses unsupported compression method ${method}`);
    if (crc32(data) !== expectedCrc) throw new Error(`zip: entry "${name}" fails its CRC-32 check`);
    out.push({ path: name, text: decoder.decode(data) });
  }
  return out;
}

// `writable` is typed loosely on purpose (see share.ts): the DOM declares
// WritableStream<BufferSource>, Node's types WritableStream<Uint8Array> — both
// are structurally fine at runtime, neither is assignable to the other.
async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<any> } =
    new DecompressionStream('deflate-raw') as unknown as {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<any>;
    };
  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();
  const chunks: Uint8Array[] = [];
  const reading = (async () => {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) chunks.push(chunk.value);
  })();
  await Promise.all([
    (async () => {
      await writer.write(bytes);
      await writer.close();
    })(),
    reading,
  ]);
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
