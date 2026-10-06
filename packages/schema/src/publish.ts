// Publishable content — community-backend § 1/§ HTTP API and data-model § 13:
// a PublishedItem payload = an ExtensionPack blob (`praxis/pack+zip` — the
// importable form, data-model § 8) + the published run (the reproducible triple
// (snapshot, params, seed), simulation-engine § Determinism contract — the same
// triple a shareable URL encodes). `buildPublishRequest` assembles the
// `POST /items` body client-side and self-checks it against the wire schema, so
// the authoring UI ships the exact document the service validates. Browser-safe
// (no node: imports) — used from packages/ui and the server tests alike.

import { parse as parseYaml } from 'yaml';
import { PublishRequest, publishRequestSchema } from './community.js';
import { dumpManifest, dumpScenario } from './dump.js';
import { ExtensionPackManifest, extensionPackSchema } from './manifests.js';
import { Scenario } from './scenario.js';
import { SharePayload } from './share.js';
import { writeZip } from './zip.js';

export interface PublishInput extends SharePayload {
  /** Item title (en), ≤ 120 chars (community-backend § Limits). */
  title: string;
  titleRu?: string;
}

/** The published run — the triple of simulation-engine § Determinism contract. */
export type PublishedRun = PublishRequest['payload']['run'];

// ---- base64 (standard alphabet, padded — the `pack.content` wire encoding) ---

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += B64[b0 >> 2];
    out += B64[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)];
    if (b1 === undefined) {
      out += '==';
      break;
    }
    out += B64[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)];
    if (b2 === undefined) {
      out += '=';
      break;
    }
    out += B64[b2 & 0x3f];
  }
  return out;
}

export function base64Decode(text: string): Uint8Array {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('bad base64 string');
  const end = text.indexOf('=');
  const body = end < 0 ? text : text.slice(0, end);
  const out: number[] = [];
  let bits = 0;
  let acc = 0;
  for (const ch of body) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** JSON shape with sorted object keys — document equality independent of key order. */
export function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value !== null && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(src).sort().map((k) => [k, canonicalJson(src[k])]));
  }
  return value;
}

// ---- sha256 (crypto.subtle: browser + Node ≥ 18) -----------------------------

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  // copy into an ArrayBuffer-backed view — DOM BufferSource typing is strict
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- publish request assembly ----------------------------------------------

/**
 * Assembles the `POST /items` body (community-backend § HTTP API): the
 * ExtensionPack blob (`pack.yaml` + the snapshot document, data-model § 13 —
 * "the blob MUST contain the `payload.run.snapshot` document among its files")
 * and the published run triple. Throws with a readable message when the input
 * cannot form a valid request (title out of bounds, undeclared param override).
 */
export async function buildPublishRequest(input: PublishInput): Promise<PublishRequest> {
  const scenario: Scenario = input.scenario;
  const kind: 'scenario' | 'level' = scenario.kind === 'Level' ? 'level' : 'scenario';
  const localId = scenario.metadata.id.split('/').pop() ?? scenario.metadata.id;
  const snapshotPath = kind === 'level' ? `levels/${localId}.yaml` : `scenarios/${localId}.yaml`;
  const packId = `pub-${randomHex(6)}`;

  const declared = new Set(scenario.parameters.map((p) => p.id));
  for (const key of Object.keys(input.params)) {
    if (!declared.has(key)) throw new Error(`publish payload overrides undeclared parameter "${key}"`);
  }

  const manifest: ExtensionPackManifest = {
    apiVersion: 'praxis/v1',
    kind: 'ExtensionPack',
    metadata: {
      id: packId,
      title: input.title,
      version: 1,
      requiresEngine: '>=1',
      requiresPack: [],
    },
    provides: kind === 'level' ? { levels: [snapshotPath] } : {},
  };
  // self-check: the manifest must pass the § 8 ExtensionPack schema or the
  // server would reject the publish with validation-failed
  const manifestCheck = extensionPackSchema.safeParse(manifest);
  if (!manifestCheck.success) throw new Error(`pack manifest does not pass the ExtensionPack schema: ${manifestCheck.error.issues[0]?.message ?? ''}`);

  const snapshotText = dumpScenario(scenario);
  // self-check: dump → parse must reproduce the snapshot document exactly —
  // the server compares the blob copy against `payload.run.snapshot`
  const roundtrip = parseYaml(snapshotText);
  if (JSON.stringify(canonicalJson(roundtrip)) !== JSON.stringify(canonicalJson(scenario))) {
    throw new Error('scenario dump does not round-trip to the snapshot document');
  }

  const zip = writeZip([
    { path: 'pack.yaml', text: dumpManifest(manifest) },
    { path: snapshotPath, text: snapshotText },
  ]);

  const request = {
    apiVersion: 'praxis/v1',
    kind: 'PublishedItem',
    metadata: {
      kind,
      title: input.title,
      ...(input.titleRu !== undefined ? { titleRu: input.titleRu } : {}),
    },
    payload: {
      pack: {
        format: 'praxis/pack+zip',
        bytes: zip.length,
        sha256: await sha256Hex(zip),
        files: ['pack.yaml', snapshotPath],
        content: base64Encode(zip),
      },
      run: {
        snapshot: scenario,
        params: input.params,
        seed: input.seed,
      },
    },
  } satisfies PublishRequest;
  return publishRequestSchema.parse(request) as PublishRequest;
}
