// Community service unit tests — docs/community-backend.md § HTTP API: the
// closed error catalog, structural validation of a publish (§ HTTP API), the
// § Limits table, auth classes (§ Identification), moderation hiding (§ 5) and
// the DoD triple: a published item's `payload.run` is exactly snapshot+params+seed.

import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { base64Encode, buildPublishRequest, writeZip } from '@praxis/schema';
import type { PublishRequest, Scenario } from '@praxis/schema';
import { createCommunityServer } from '../src/http.js';
import { CommunityStore } from '../src/store.js';

const MOD_TOKEN = 'moderator-secret-token';

const sandbox: Scenario = {
  apiVersion: 'praxis/v1',
  kind: 'SandboxScenario',
  metadata: { id: 'sandbox', title: 'Sandbox', titleRu: 'Песочница', mode: 'concurrency', difficulty: 1, version: 1 },
  blocks: [
    { id: 'source-1', type: 'source', x: 80, y: 440, params: {} },
    { id: 'sink-2', type: 'sink', x: 230, y: 440, params: {} },
  ],
  edges: [{ id: 'e1', from: { block: 'source-1', port: 'out' }, to: { block: 'sink-2', port: 'in' }, delay: 0 }],
  parameters: [{ id: 'runs', label: 'Runs', type: 'int', min: 1, max: 32, default: 4 }],
  objective: [],
  faults: [],
};

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

let dir: string;
let store: CommunityStore;
let server: Server;
let base: string;
/** Monotonic clock — each request gets a distinct second, so createdAt/ULID
 *  ordering (sort: recent) is deterministic across the suite. */
let tick: number;

interface Res {
  status: number;
  body: any;
}

async function call(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; raw?: string } = {},
): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(opts.token !== undefined ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.raw !== undefined || opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  return { status: res.status, body: await res.json() };
}

async function newDevice(): Promise<{ deviceId: string; token: string }> {
  const res = await call('POST', '/devices');
  expect(res.status).toBe(201);
  return res.body;
}

async function validPublish(overrides: Partial<{ title: string; params: Record<string, number | boolean | string>; seed: number }> = {}): Promise<PublishRequest> {
  return buildPublishRequest({
    scenario: sandbox,
    params: overrides.params ?? { runs: 17 },
    seed: overrides.seed ?? 4242,
    title: overrides.title ?? 'Bounded contexts bootcamp',
  });
}

/** A publish request with a hand-built pack blob (for zip-level failure cases). */
async function requestWithPack(files: { path: string; text: string }[]): Promise<PublishRequest> {
  const req = await validPublish();
  const zip = writeZip(files);
  return {
    ...req,
    payload: {
      ...req.payload,
      pack: {
        format: 'praxis/pack+zip',
        bytes: zip.length,
        sha256: createHash('sha256').update(zip).digest('hex'),
        files: files.map((f) => f.path),
        content: base64Encode(zip),
      },
    },
  };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'praxis-community-'));
  store = new CommunityStore({ dbPath: join(dir, 'db.sqlite'), blobsDir: join(dir, 'blobs') });
  tick = Date.parse('2026-02-14T12:00:00Z');
  server = createCommunityServer(store, {
    moderatorTokens: new Set([MOD_TOKEN]),
    now: () => new Date((tick += 1000)),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/v1`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('POST /devices (§ Identification)', () => {
  it('issues anonymous device credentials with an opaque ≥128-bit token', async () => {
    const creds = await newDevice();
    expect(creds.deviceId).toMatch(/^dev_[0-9a-f]{16}$/);
    expect(creds.token.length).toBeGreaterThanOrEqual(32);
    // the server stores only a hash — the plaintext token is never persisted
    expect(store.deviceIdByTokenHash(createHash('sha256').update(creds.token).digest('hex'))).toBe(creds.deviceId);
  });

  it('rate-limits device issuance (rate-limited)', async () => {
    for (let i = 0; i < 100; i++) await newDevice();
    const res = await call('POST', '/devices');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('rate-limited');
  }, 60_000);
});

describe('POST /items (publish)', () => {
  it('publishes the triple snapshot + params + seed and returns the stored entity', async () => {
    const device = await newDevice();
    const req = await validPublish();
    const res = await call('POST', '/items', { token: device.token, body: req });
    expect(res.status).toBe(201);
    const item = res.body;
    expect(item.metadata.id).toMatch(ULID_RE);
    expect(item.metadata.createdAt).toMatch(ISO_RE);
    expect(item.metadata.kind).toBe('scenario');
    expect(item.author.deviceId).toBe(device.deviceId);
    expect(item.moderation).toEqual({ hidden: false });
    // DoD: the published run is the § 6 triple, untouched
    expect(item.payload.run.snapshot).toEqual(req.payload.run.snapshot);
    expect(item.payload.run.params).toEqual({ runs: 17 });
    expect(item.payload.run.seed).toBe(4242);
    // the entity keeps the blob reference only — content lives in object storage
    expect(Object.keys(item.payload.pack).sort()).toEqual(['bytes', 'files', 'format', 'sha256']);
    expect(store.hasBlob(req.payload.pack.sha256)).toBe(true);
  });

  it('requires a device token', async () => {
    const req = await validPublish();
    expect((await call('POST', '/items', { body: req })).body.error.code).toBe('unauthorized');
    expect((await call('POST', '/items', { token: 'bogus', body: req })).body.error.code).toBe('unauthorized');
    expect((await call('POST', '/items', { token: 'bogus', body: req })).status).toBe(401);
  });

  it('maps structural violations to validation-failed with details.path', async () => {
    const device = await newDevice();
    const bad = async (req: unknown, path: string): Promise<void> => {
      const res = await call('POST', '/items', { token: device.token, body: req });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('validation-failed');
      expect(res.body.error.details.path).toBe(path);
    };

    // title ≤ 120 chars (§ Limits)
    await bad({ ...(await validPublish()), metadata: { kind: 'scenario', title: 'x'.repeat(121) } }, 'metadata.title');

    // the run triple must be complete: seed is a non-negative integer
    const negSeed = await validPublish({ seed: 7 });
    (negSeed.payload.run as { seed: number }).seed = -1;
    await bad(negSeed, 'payload.run.seed');

    // params reference declared parameters only
    const undeclared = await validPublish();
    undeclared.payload.run.params = { undeclared: 1 };
    await bad(undeclared, 'payload.run.params.undeclared');

    // metadata.kind matches the snapshot kind
    const mismatch = await validPublish();
    (mismatch.metadata as { kind: string }).kind = 'level';
    await bad(mismatch, 'metadata.kind');

    // content addressing: bytes and sha256 describe the blob exactly
    const badBytes = await validPublish();
    badBytes.payload.pack.bytes += 1;
    await bad(badBytes, 'payload.pack.bytes');
    const badSha = await validPublish();
    badSha.payload.pack.sha256 = '0'.repeat(64);
    await bad(badSha, 'payload.pack.sha256');
    const badContent = await validPublish();
    badContent.payload.pack.content = 'not base64!';
    await bad(badContent, 'payload.pack.content');
  });

  it('rejects a blob that is not a zip / lacks a valid pack.yaml / lacks the snapshot document', async () => {
    const device = await newDevice();
    const req = await validPublish();
    const failure = async (body: unknown): Promise<void> => {
      const res = await call('POST', '/items', { token: device.token, body });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('validation-failed');
    };

    // not a zip
    const junk = Buffer.from('this is not a zip at all');
    await failure({
      ...req,
      payload: {
        ...req.payload,
        pack: {
          ...req.payload.pack,
          bytes: junk.length,
          sha256: createHash('sha256').update(junk).digest('hex'),
          content: junk.toString('base64'),
        },
      },
    });

    // pack.yaml does not pass the ExtensionPack schema
    await failure(await requestWithPack([{ path: 'pack.yaml', text: 'kind: Nope\n' }, { path: 'scenarios/x.yaml', text: 'kind: SandboxScenario\n' }]));

    // the blob does not carry the payload.run.snapshot document
    await failure(await requestWithPack([{ path: 'pack.yaml', text: 'apiVersion: praxis/v1\nkind: ExtensionPack\nmetadata: { id: pub-x, title: t, version: 1, requiresEngine: ">=1" }\nprovides: {}\n' }, { path: 'scenarios/x.yaml', text: 'kind: SomethingElse\n' }]));

    // pack files listed in payload.pack.files must match the blob entries
    const mismatched = await validPublish();
    mismatched.payload.pack.files = ['pack.yaml', 'scenarios/other.yaml'];
    await failure(mismatched);
  });

  it('enforces the § Limits size table', async () => {
    const device = await newDevice();
    const req = await validPublish();

    // request body of POST /items ≤ 300 KiB → payload-too-large
    const huge = `${JSON.stringify(req)}${' '.repeat(301 * 1024)}`;
    const big = await call('POST', '/items', { token: device.token, raw: huge });
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('payload-too-large');

    // ExtensionPack blob ≤ 256 KiB → payload-too-large
    const fat = await validPublish();
    fat.payload.pack.bytes = 262145;
    const fatRes = await call('POST', '/items', { token: device.token, body: fat });
    expect(fatRes.status).toBe(413);
    expect(fatRes.body.error.code).toBe('payload-too-large');

    // payload.run.snapshot serialized ≤ 64 KiB → validation-failed
    const bigScenario: Scenario = {
      ...sandbox,
      blocks: [{ id: 'source-1', type: 'source', x: 0, y: 0, params: {}, label: 'x'.repeat(70000) }],
      edges: [],
    };
    const bigSnapshot = await buildPublishRequest({ scenario: bigScenario, params: { runs: 1 }, seed: 1, title: 'Big snapshot' });
    const bigRes = await call('POST', '/items', { token: device.token, body: bigSnapshot });
    expect(bigRes.status).toBe(422);
    expect(bigRes.body.error.code).toBe('validation-failed');
    expect(bigRes.body.error.details.path).toBe('payload.run.snapshot');
  });

  it('rate-limits publishes per device (≤ 20 per 24 h → rate-limited)', async () => {
    const device = await newDevice();
    const req = await validPublish();
    for (let i = 0; i < 20; i++) {
      expect((await call('POST', '/items', { token: device.token, body: req })).status).toBe(201);
    }
    const res = await call('POST', '/items', { token: device.token, body: req });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('rate-limited');
  }, 60_000);

  it('reports malformed JSON as bad-request', async () => {
    const device = await newDevice();
    const res = await call('POST', '/items', { token: device.token, raw: '{oops' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('bad-request');
  });
});

describe('GET /items and GET /items/{id}', () => {
  it('lists summaries without payload and pages with a cursor', async () => {
    const device = await newDevice();
    const ids: string[] = [];
    for (const title of ['first item', 'second item', 'third item']) {
      const res = await call('POST', '/items', { token: device.token, body: await validPublish({ title }) });
      ids.push(res.body.metadata.id);
    }
    const page1 = await call('GET', '/items?limit=2');
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    for (const summary of page1.body.items) {
      expect(summary.payload).toBeUndefined();
      expect(summary.rating).toEqual({ value: 0, count: 0 });
      expect(summary.moderation).toEqual({ hidden: false });
    }
    // sort: recent orders by createdAt descending
    expect(page1.body.items.map((i: { metadata: { id: string } }) => i.metadata.id)).toEqual([ids[2], ids[1]]);
    const page2 = await call('GET', `/items?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`);
    expect(page2.body.items.map((i: { metadata: { id: string } }) => i.metadata.id)).toEqual([ids[0]]);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('rejects a bad query with bad-request', async () => {
    for (const q of ['?limit=101', '?limit=0', '?limit=abc', '?kind=bogus', '?sort=bogus', '?cursor=%%%']) {
      const res = await call('GET', `/items${q}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('bad-request');
    }
  });

  it('returns the full item with the published run, or not-found', async () => {
    const device = await newDevice();
    const req = await validPublish();
    const created = await call('POST', '/items', { token: device.token, body: req });
    const res = await call('GET', `/items/${created.body.metadata.id}`);
    expect(res.status).toBe(200);
    expect(res.body.payload.run).toEqual({ snapshot: req.payload.run.snapshot, params: { runs: 17 }, seed: 4242 });
    expect(res.body.payload.pack.sha256).toBe(req.payload.pack.sha256);

    const missing = await call('GET', '/items/01JA8ZK9N4T2QW7RXF0M3HVB6C');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not-found');
  });
});

describe('POST /items/{id}/rate', () => {
  it('upserts one rating per device and returns the derived aggregate', async () => {
    const author = await newDevice();
    const rater = await newDevice();
    const created = await call('POST', '/items', { token: author.token, body: await validPublish() });
    const id = created.body.metadata.id;

    expect((await call('POST', `/items/${id}/rate`, { token: rater.token, body: { value: 4 } })).body).toEqual({ value: 4, count: 1 });
    // re-rating upserts — one rating per device per item
    expect((await call('POST', `/items/${id}/rate`, { token: rater.token, body: { value: 2 } })).body).toEqual({ value: 2, count: 1 });
    const other = await newDevice();
    expect((await call('POST', `/items/${id}/rate`, { token: other.token, body: { value: 5 } })).body).toEqual({ value: 3.5, count: 2 });

    for (const value of [0, 6, 1.5]) {
      const res = await call('POST', `/items/${id}/rate`, { token: rater.token, body: { value } });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('validation-failed');
    }
    expect((await call('POST', `/items/${id}/rate`, { body: { value: 3 } })).body.error.code).toBe('unauthorized');
    expect((await call('POST', '/items/01JA8ZK9N4T2QW7RXF0M3HVB6C/rate', { token: rater.token, body: { value: 3 } })).body.error.code).toBe('not-found');
  });

  it('rate-limits ratings per device (≤ 100 per 24 h)', async () => {
    const device = await newDevice();
    const created = await call('POST', '/items', { token: device.token, body: await validPublish() });
    const id = created.body.metadata.id;
    for (let i = 0; i < 100; i++) {
      expect((await call('POST', `/items/${id}/rate`, { token: device.token, body: { value: 3 } })).status).toBe(200);
    }
    const res = await call('POST', `/items/${id}/rate`, { token: device.token, body: { value: 3 } });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('rate-limited');
  }, 60_000);
});

describe('progress (private per device)', () => {
  it('upserts and lists only the caller\'s records', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const put = await call('PUT', '/progress/sequential-processing', { token: a.token, body: { solved: true, solvedAt: '2026-02-14T12:00:00Z' } });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ deviceId: a.deviceId, levelId: 'sequential-processing', solved: true });
    expect(put.body.updatedAt).toMatch(ISO_RE);

    // pack-scoped level ids are `<packId>/<levelId>`
    expect((await call('PUT', '/progress/agent-lab/agent-basics', { token: a.token, body: { solved: false } })).status).toBe(200);

    const mine = await call('GET', '/progress', { token: a.token });
    expect(mine.body.items.map((r: { levelId: string }) => r.levelId)).toEqual(['agent-lab/agent-basics', 'sequential-processing']);
    expect((await call('GET', '/progress', { token: b.token })).body.items).toEqual([]);
    expect((await call('GET', '/progress')).body.error.code).toBe('unauthorized');

    // upsert overwrites
    const again = await call('PUT', '/progress/sequential-processing', { token: a.token, body: { solved: false } });
    expect(again.body.solved).toBe(false);
    expect(again.body.solvedAt).toBeUndefined();

    for (const [path, body] of [
      ['/progress/Bad_Id', { solved: true }],
      ['/progress/bad id!', { solved: true }],
      ['/progress/sequential-processing', { solved: 'yes' }],
    ] as const) {
      const res = await call('PUT', path, { token: a.token, body });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('validation-failed');
    }
  });

  it('rate-limits progress writes per device (≤ 200 per 24 h)', async () => {
    const device = await newDevice();
    for (let i = 0; i < 200; i++) {
      expect((await call('PUT', '/progress/sequential-processing', { token: device.token, body: { solved: false } })).status).toBe(200);
    }
    const res = await call('PUT', '/progress/sequential-processing', { token: device.token, body: { solved: false } });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('rate-limited');
  }, 60_000);
});

describe('moderation (§ Moderation — hiding only)', () => {
  it('hides items from the public surface, keeps them auditable and unhideable', async () => {
    const device = await newDevice();
    const created = await call('POST', '/items', { token: device.token, body: await validPublish() });
    const id = created.body.metadata.id;

    // moderator credentials are a separate class (§ Identification)
    expect((await call('POST', `/mod/items/${id}/hide`)).body.error.code).toBe('unauthorized');
    expect((await call('POST', `/mod/items/${id}/hide`, { token: device.token })).body.error.code).toBe('forbidden');
    expect((await call('POST', `/mod/items/01JA8ZK9N4T2QW7RXF0M3HVB6C/hide`, { token: MOD_TOKEN })).body.error.code).toBe('not-found');

    const hidden = await call('POST', `/mod/items/${id}/hide`, { token: MOD_TOKEN, body: { reason: 'spam' } });
    expect(hidden.status).toBe(200);
    expect(hidden.body.moderation.hidden).toBe(true);

    // excluded from GET /items; item-hidden for non-moderator callers
    expect((await call('GET', '/items')).body.items).toEqual([]);
    const get = await call('GET', `/items/${id}`);
    expect(get.status).toBe(403);
    expect(get.body.error.code).toBe('item-hidden');
    const rate = await call('POST', `/items/${id}/rate`, { token: device.token, body: { value: 3 } });
    expect(rate.status).toBe(403);
    expect(rate.body.error.code).toBe('item-hidden');
    expect((await call('GET', `/items/${id}`, { token: MOD_TOKEN })).body.moderation.hidden).toBe(true);

    const unhidden = await call('POST', `/mod/items/${id}/unhide`, { token: MOD_TOKEN });
    expect(unhidden.body.moderation.hidden).toBe(false);
    expect((await call('GET', '/items')).body.items).toHaveLength(1);

    // append-only audit log
    expect(store.auditLog()).toEqual([
      { itemId: id, action: 'hide', reason: 'spam', at: expect.stringMatching(ISO_RE) },
      { itemId: id, action: 'unhide', reason: '', at: expect.stringMatching(ISO_RE) },
    ]);
  });
});

describe('error envelope', () => {
  it('every non-2xx body is { error: { code, message } } with a catalog code', async () => {
    const codes = new Set([
      'bad-request',
      'unauthorized',
      'forbidden',
      'not-found',
      'item-hidden',
      'payload-too-large',
      'validation-failed',
      'rate-limited',
      'internal',
    ]);
    const probes: Res[] = [
      await call('GET', '/nope'),
      await call('POST', '/items', { raw: '{oops' }),
      await call('POST', '/items'),
    ];
    for (const probe of probes) {
      expect(probe.status).toBeGreaterThanOrEqual(400);
      expect(codes.has(probe.body.error.code)).toBe(true);
      expect(typeof probe.body.error.message).toBe('string');
    }
  });
});
