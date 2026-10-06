// Storage conformance — community-backend § 2: one logical relational store +
// content-addressed immutable blobs, rating aggregate updated transactionally,
// progress upserts keyed (device, level), moderation never deletes.

import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunTriple } from '../src/store.js';
import { CommunityStore } from '../src/store.js';
import { sha256Hex } from '../src/util.js';

const run: RunTriple = {
  snapshot: {
    apiVersion: 'praxis/v1',
    kind: 'SandboxScenario',
    metadata: { id: 'sandbox', title: 'Sandbox', mode: 'concurrency', difficulty: 1, version: 1 },
    blocks: [],
    edges: [],
    parameters: [],
    objective: [],
    faults: [],
  },
  params: {},
  seed: 4242,
};

let dir: string;
let store: CommunityStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'praxis-store-'));
  store = new CommunityStore({ dbPath: join(dir, 'db.sqlite'), blobsDir: join(dir, 'blobs') });
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function publish(id: string, blob: Uint8Array = new Uint8Array([1, 2, 3])): void {
  store.publishItem(
    {
      id,
      kind: 'scenario',
      title: `item ${id}`,
      createdAt: '2026-02-14T12:00:00Z',
      deviceId: 'dev_0123456789abcdef',
      packBytes: blob.length,
      packSha256: sha256Hex(blob),
      packFiles: ['pack.yaml', 'scenarios/sandbox.yaml'],
      run,
    },
    blob,
  );
}

describe('CommunityStore', () => {
  it('survives a reopen — items, ratings, progress and audit are persisted', () => {
    publish('01JA8ZK9N4T2QW7RXF0M3HVB6C');
    store.createDevice('dev_0123456789abcdef', sha256Hex('token'), '2026-02-14T11:00:00Z');
    store.upsertRating('01JA8ZK9N4T2QW7RXF0M3HVB6C', 'dev_0123456789abcdef', 4, '2026-02-14T12:05:00Z');
    store.putProgress({ deviceId: 'dev_0123456789abcdef', levelId: 'sequential-processing', solved: true, updatedAt: '2026-02-14T12:06:00Z' });
    store.setHidden('01JA8ZK9N4T2QW7RXF0M3HVB6C', true, 'spam', '2026-02-14T12:07:00Z');
    store.close();

    store = new CommunityStore({ dbPath: join(dir, 'db.sqlite'), blobsDir: join(dir, 'blobs') });
    const item = store.getItem('01JA8ZK9N4T2QW7RXF0M3HVB6C')!;
    expect(item.hidden).toBe(true);
    expect(item.run.seed).toBe(4242);
    expect(item.ratingSum).toBe(4);
    expect(store.listProgress('dev_0123456789abcdef')).toHaveLength(1);
    expect(store.auditLog()).toHaveLength(1);
    expect(store.deviceIdByTokenHash(sha256Hex('token'))).toBe('dev_0123456789abcdef');
  });

  it('stores blobs content-addressed by sha256, immutable', () => {
    const blob = new Uint8Array([9, 9, 9]);
    publish('01JA8ZK9N4T2QW7RXF0M3HVB6C', blob);
    expect(store.hasBlob(sha256Hex(blob))).toBe(true);
    expect(readdirSync(join(dir, 'blobs'))).toEqual([sha256Hex(blob)]);
    // a second write of the same content address is a no-op, not an error
    store.writeBlob(sha256Hex(blob), blob);
    expect(readdirSync(join(dir, 'blobs'))).toEqual([sha256Hex(blob)]);
    // publish refuses a blob that does not match its claimed content address
    expect(() =>
      store.publishItem(
        {
          id: '01JA8ZK9N4T2QW7RXF0M3HVB6BD',
          kind: 'scenario',
          title: 'mismatch',
          createdAt: '2026-02-14T12:00:00Z',
          deviceId: 'dev_0123456789abcdef',
          packBytes: blob.length,
          packSha256: createHash('sha256').update('other').digest('hex'),
          packFiles: ['pack.yaml', 'scenarios/x.yaml'],
          run,
        },
        blob,
      ),
    ).toThrow();
  });

  it('updates the rating aggregate transactionally with the rating write (upsert)', () => {
    publish('01JA8ZK9N4T2QW7RXF0M3HVB6C');
    expect(store.upsertRating('01JA8ZK9N4T2QW7RXF0M3HVB6C', 'dev_aaaaaaaaaaaaaaaa', 4, '2026-02-14T12:05:00Z')).toEqual({ value: 4, count: 1 });
    expect(store.upsertRating('01JA8ZK9N4T2QW7RXF0M3HVB6C', 'dev_aaaaaaaaaaaaaaaa', 2, '2026-02-14T12:06:00Z')).toEqual({ value: 2, count: 1 });
    expect(store.upsertRating('01JA8ZK9N4T2QW7RXF0M3HVB6C', 'dev_bbbbbbbbbbbbbbbb', 5, '2026-02-14T12:07:00Z')).toEqual({ value: 3.5, count: 2 });
    const item = store.getItem('01JA8ZK9N4T2QW7RXF0M3HVB6C')!;
    expect(item.ratingSum).toBe(7);
    expect(item.ratingCount).toBe(2);
  });

  it('upserts progress per (device, level) and keeps it device-private', () => {
    store.putProgress({ deviceId: 'dev_aaaaaaaaaaaaaaaa', levelId: 'sequential-processing', solved: true, updatedAt: '2026-02-14T12:00:00Z' });
    store.putProgress({ deviceId: 'dev_aaaaaaaaaaaaaaaa', levelId: 'sequential-processing', solved: false, updatedAt: '2026-02-14T12:01:00Z' });
    store.putProgress({ deviceId: 'dev_bbbbbbbbbbbbbbbb', levelId: 'sequential-processing', solved: true, updatedAt: '2026-02-14T12:02:00Z' });
    expect(store.listProgress('dev_aaaaaaaaaaaaaaaa')).toEqual([
      { deviceId: 'dev_aaaaaaaaaaaaaaaa', levelId: 'sequential-processing', solved: false, updatedAt: '2026-02-14T12:01:00Z' },
    ]);
    expect(store.listProgress('dev_bbbbbbbbbbbbbbbb')).toHaveLength(1);
    expect(store.listProgress('dev_cccccccccccccccc')).toEqual([]);
  });

  it('counts quota events inside the rolling 24 h window (§ Limits)', () => {
    store.recordQuota('dev_aaaaaaaaaaaaaaaa', 'publish', '2026-02-14T11:00:00Z');
    store.recordQuota('dev_aaaaaaaaaaaaaaaa', 'publish', '2026-02-14T12:00:00Z');
    expect(store.quotaUsed('dev_aaaaaaaaaaaaaaaa', 'publish', '2026-02-14T12:00:00Z')).toBe(1);
    expect(store.quotaUsed('dev_aaaaaaaaaaaaaaaa', 'publish', '2026-02-13T12:00:00Z')).toBe(2);
    expect(store.quotaUsed('dev_aaaaaaaaaaaaaaaa', 'rate', '2026-02-13T12:00:00Z')).toBe(0);
  });
});
