// Shareable-URL codec — architecture § 6 (Determinism & sharing): a shareable
// URL = scenario snapshot + params + seed and reproduces the run bit-for-bit
// (simulation-engine § 3). No backend: the payload travels entirely in the URL
// fragment — JSON → deflate-raw → base64url (`#s=s1.<base64url>`).
//
// Unicode-safe by construction: the text layer is UTF-8 (TextEncoder/
// TextDecoder), the binary layer base64url (URL-safe alphabet, no padding), so
// cyrillic/emoji in titles and labels survive the round trip byte-exact.
// `s1.` is the codec version prefix: a future codec bumps it and keeps old
// links decodable.

import { z } from 'zod';
import { Finding, ValidationResult, finding, result } from './errors.js';
import { formatPath } from './positions.js';
import { Scenario, scenarioSchema } from './scenario.js';
import { ValidationContext, coreContext, validateScenario } from './validate.js';

/** The triple a shareable URL carries (architecture § 6). */
export interface SharePayload {
  scenario: Scenario;
  /** parameter overrides (§ 5) — the Inspector values at share time */
  params: Record<string, number | boolean | string>;
  seed: number;
}

/** Version prefix of the URL fragment payload. */
export const SHARE_VERSION_PREFIX = 's1.';

/** Envelope around the scenario: strict on decode so tampered links fail loudly. */
const shareEnvelope = z.strictObject({
  scenario: scenarioSchema,
  params: z.record(z.string().min(1), z.union([z.number(), z.boolean(), z.string()])).default({}),
  seed: z.number().int().min(0),
});

/** Encode outcome: the fragment only when the payload is a valid share payload. */
export type EncodeShareResult = ValidationResult & { fragment?: string };

/** zod issues mapped to the finding model (path + `schema` rule). */
function schemaFindings(error: z.ZodError): Finding[] {
  return error.issues.map((issue) => {
    const segments = issue.path.map((s) => (typeof s === 'number' ? s : String(s)));
    const path = formatPath(segments);
    return finding(path.length > 0 ? path : '$', 'schema', issue.message);
  });
}

/** The § 6 checks over a parsed envelope: graph rules (`validateScenario`)
 *  plus params binding — params must reference declared parameters (§ 5),
 *  anything else is corruption or tampering, not a link the receiver can
 *  reproduce. Shared by encode (refuse to build a dead link) and decode
 *  (refuse to open one). */
function snapshotFindings(envelope: z.infer<typeof shareEnvelope>, ctx: ValidationContext): Finding[] {
  const findings: Finding[] = validateScenario(envelope.scenario, ctx);
  const declared = new Set(envelope.scenario.parameters.map((p) => p.id));
  for (const key of Object.keys(envelope.params)) {
    if (!declared.has(key)) {
      findings.push(finding(`params.${key}`, 'param-binding', `share payload overrides undeclared parameter "${key}"`));
    }
  }
  return findings;
}

/**
 * Encodes scenario + params + seed into a compact URL fragment — but only
 * when the envelope is a valid share payload: envelope shape (zod) + the § 6
 * graph rules + params binding, exactly the checks `decodeShare` enforces on
 * the far end. A mid-edit snapshot (e.g. a block without its outgoing edge)
 * is REFUSED with the findings that made it unsharable — `fragment` is absent
 * — instead of producing a link that only fails in the receiver's tab. On
 * success `decodeShare(fragment)` returns `shareEnvelope.parse(p)` (defaults
 * filled, key order normalized).
 */
export async function encodeShare(
  payload: SharePayload,
  ctx: ValidationContext = coreContext(),
): Promise<EncodeShareResult> {
  const envelope = shareEnvelope.safeParse({ scenario: payload.scenario, params: payload.params, seed: payload.seed });
  if (!envelope.success) return result(schemaFindings(envelope.error));
  const out = result(snapshotFindings(envelope.data, ctx));
  if (!out.ok) return out;
  const json = JSON.stringify(envelope.data);
  const compressed = await deflate(new TextEncoder().encode(json));
  return { ...out, fragment: SHARE_VERSION_PREFIX + base64urlEncode(compressed) };
}

/**
 * Decodes a URL fragment produced by `encodeShare` and re-validates the
 * snapshot: envelope shape (zod) + the § 6 graph rules (`validateScenario`,
 * `ctx` defaults to the three core tracks). Findings use the same model as the
 * YAML loader; transport-level failures are reported with rule `share`.
 * `payload` is present only when the document is valid (warnings allowed).
 */
export async function decodeShare(
  fragment: string,
  ctx: ValidationContext = coreContext(),
): Promise<ValidationResult & { payload?: SharePayload }> {
  const fail = (message: string): ValidationResult & { payload?: SharePayload } =>
    result([finding('$', 'share', message)]);
  if (!fragment.startsWith(SHARE_VERSION_PREFIX)) {
    return fail(`share fragment must start with "${SHARE_VERSION_PREFIX}"`);
  }
  let compressed: Uint8Array;
  try {
    compressed = base64urlDecode(fragment.slice(SHARE_VERSION_PREFIX.length));
  } catch {
    return fail('share fragment is not valid base64url');
  }
  let json: string;
  try {
    json = new TextDecoder('utf-8', { fatal: true }).decode(await inflate(compressed));
  } catch {
    return fail('share fragment does not decompress to UTF-8 JSON');
  }
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    return fail('share payload is not valid JSON');
  }
  const envelope = shareEnvelope.safeParse(doc);
  if (!envelope.success) return result(schemaFindings(envelope.error));
  const out = result(snapshotFindings(envelope.data, ctx));
  return out.ok ? { ...out, payload: { scenario: envelope.data.scenario, params: envelope.data.params, seed: envelope.data.seed } } : out;
}

// ---- compression (deflate-raw via CompressionStream: browser + Node ≥ 18) ----

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  return transform(new CompressionStream('deflate-raw'), bytes);
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  return transform(new DecompressionStream('deflate-raw'), bytes);
}

// `writable` is typed loosely on purpose: the DOM declares
// WritableStream<BufferSource>, Node's types WritableStream<Uint8Array> — both
// are structurally fine at runtime, neither is assignable to the other.
async function transform(
  stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<any> },
  bytes: Uint8Array,
): Promise<Uint8Array> {
  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();
  const chunks: Uint8Array[] = [];
  const reading = (async () => {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) chunks.push(chunk.value);
  })();
  // Write and read CONCURRENTLY (Promise.all observes both sides): a
  // TransformStream applies backpressure and deadlocks close() if the output
  // is only drained after writing (WHATWG streams), and a stream error rejects
  // both sides — awaiting one after the other would leak the second rejection.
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

// ---- base64url (pure TS: identical in browser and Node, no padding) ----------

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_INDEX: Record<string, number> = Object.fromEntries(
  [...B64URL_ALPHABET].map((ch, i) => [ch, i]),
);

function base64urlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += B64URL_ALPHABET[b0 >> 2];
    out += B64URL_ALPHABET[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)];
    if (b1 === undefined) break;
    out += B64URL_ALPHABET[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)];
    if (b2 === undefined) break;
    out += B64URL_ALPHABET[b2 & 0x3f];
  }
  return out;
}

function base64urlDecode(text: string): Uint8Array {
  if (text.length % 4 === 1) throw new Error('bad base64url length');
  const out: number[] = [];
  let bits = 0;
  let acc = 0;
  for (const ch of text) {
    const v = B64URL_INDEX[ch];
    if (v === undefined) throw new Error(`bad base64url character "${ch}"`);
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}
