// Multi-tab consistency (fix(ui) мульти-таб): localStorage is shared between
// browser tabs and raw writes are last-writer-wins. The `storage` event merge
// must UNION the solved maps (a win made in one tab survives a write made in
// another) and the outbox (an op a foreign write clobbered is healed back),
// and ensureDevice must never issue two identities for parallel callers —
// one identity per device, or the history splits in two.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type FetchCall = { path: string; method: string };

function stubFetch(respond: (n: number, path: string) => Response | Promise<Response>): FetchCall[] {
  const calls: FetchCall[] = [];
  let n = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '');
    calls.push({ path, method: init?.method ?? 'GET' });
    return respond(++n, path);
  }) as typeof fetch;
  return calls;
}

let storage: Storage;
type ProgressModule = typeof import('../src/progress');
type CommunityModule = typeof import('../src/community');
let progress: ProgressModule;
let community: CommunityModule;

// fresh module generation per test — the in-memory caches of progress.ts
// (solved snapshot, own pending outbox ops) must start empty
beforeEach(async () => {
  vi.resetModules();
  storage = memoryStorage();
  globalThis.localStorage = storage;
  storage.setItem('praxis.device.v1', JSON.stringify({ deviceId: 'dev-0', token: 'tok-0' }));
  progress = await import('../src/progress');
  community = await import('../src/community');
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.unstubAllGlobals();
});

/** What another tab would have written for one solved record. */
const solvedDoc = (entries: Record<string, { solvedAt: string; updatedAt?: string }>): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(entries).map(([id, r]) => [id, { solved: true, solvedAt: r.solvedAt, updatedAt: r.updatedAt ?? r.solvedAt }]),
    ),
  );

describe('storage-event merge — solved maps (multi-tab)', () => {
  it('unions the solved maps instead of letting a foreign write clobber a local win', async () => {
    stubFetch(() => json({}));
    progress.markLevelSolved('r1', new Date('2026-02-01T10:20:30Z')); // this tab's win

    // another tab writes its own win over the slot before its event arrives —
    // the raw slot lost r1, the merge must not
    const foreign = solvedDoc({ r2: { solvedAt: '2026-02-01T11:00:00Z' } });
    storage.setItem(progress.PROGRESS_KEY, foreign);
    progress.handleStorageEvent({ key: progress.PROGRESS_KEY, newValue: foreign });

    const solved = progress.readSolved();
    expect(solved['r1']?.solved).toBe(true);
    expect(solved['r2']?.solved).toBe(true);
    // and the healed union is persisted — the next reload keeps both badges
    const doc = JSON.parse(storage.getItem(progress.PROGRESS_KEY)!) as Record<string, unknown>;
    expect(Object.keys(doc).sort()).toEqual(['r1', 'r2']);
    await progress.flushOutbox(); // settle the fire-and-forget flush before the next test
  });

  it('keeps the earliest solvedAt of the two tabs (existing merge semantics)', async () => {
    stubFetch(() => json({}));
    progress.markLevelSolved('r1', new Date('2026-02-01T10:20:30Z'));

    const foreign = solvedDoc({ r1: { solvedAt: '2026-01-01T00:00:00Z' } });
    storage.setItem(progress.PROGRESS_KEY, foreign);
    progress.handleStorageEvent({ key: progress.PROGRESS_KEY, newValue: foreign });

    expect(progress.readSolved()['r1']?.solvedAt).toBe('2026-01-01T00:00:00Z');
    await progress.flushOutbox();
  });

  it('a win recorded after a foreign merge keeps both records', async () => {
    stubFetch(() => json({}));
    // tab A's write delivered to tab B (this module instance)…
    const fromA = solvedDoc({ rA: { solvedAt: '2026-01-01T00:00:00Z' } });
    storage.setItem(progress.PROGRESS_KEY, fromA);
    progress.handleStorageEvent({ key: progress.PROGRESS_KEY, newValue: fromA });
    // …then tab B wins its own level on top
    progress.markLevelSolved('rB', new Date('2026-01-02T00:00:00Z'));

    const doc = JSON.parse(storage.getItem(progress.PROGRESS_KEY)!) as Record<string, { solved: boolean }>;
    expect(Object.keys(doc).sort()).toEqual(['rA', 'rB']);
    expect(doc['rA']?.solved).toBe(true);
    expect(doc['rB']?.solved).toBe(true);
    await progress.flushOutbox();
  });
});

describe('storage-event merge — outbox (multi-tab)', () => {
  it('heals back an own op a foreign write clobbered and keeps the foreign op too', () => {
    progress.enqueue({ kind: 'rate', itemId: 'i1', value: 5 }); // ours, still queued

    // interleaved write from another tab replaced the whole queue
    const foreign = JSON.stringify([{ kind: 'rate', itemId: 'i2', value: 3 }]);
    storage.setItem(progress.OUTBOX_KEY, foreign);
    progress.handleStorageEvent({ key: progress.OUTBOX_KEY, newValue: foreign });

    const ops = JSON.parse(storage.getItem(progress.OUTBOX_KEY)!) as { itemId: string }[];
    expect(ops.map((o) => o.itemId).sort()).toEqual(['i1', 'i2']);
    expect(progress.outboxSize()).toBe(2); // nothing is lost from either tab
  });

  it('a foreign op joins the queue of a tab that already has its own op', () => {
    progress.enqueue({ kind: 'progress', levelId: 'r1', solved: true });

    const foreign = JSON.stringify([{ kind: 'rate', itemId: 'i2', value: 3 }]);
    storage.setItem(progress.OUTBOX_KEY, foreign);
    progress.handleStorageEvent({ key: progress.OUTBOX_KEY, newValue: foreign });

    const ops = JSON.parse(storage.getItem(progress.OUTBOX_KEY)!) as { kind: string }[];
    expect(ops.map((o) => o.kind).sort()).toEqual(['progress', 'rate']);
    expect(progress.outboxSize()).toBe(2);
  });
});

describe('ensureDevice single-flight (multi-tab)', () => {
  beforeEach(() => {
    storage.removeItem('praxis.device.v1'); // no identity yet — the race is on
  });

  it('parallel callers share one issuance — a single POST /devices', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const calls = stubFetch((n, path) => {
      if (path.endsWith('/devices')) return gate.then(() => json({ deviceId: 'dev-1', token: 'tok-1' }));
      return json({});
    });

    const first = community.ensureDevice();
    const second = community.ensureDevice(); // must join the in-flight issuance
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(a).toEqual(b);
    expect(calls.filter((c) => c.path.endsWith('/devices'))).toHaveLength(1);
    expect(JSON.parse(storage.getItem('praxis.device.v1')!).deviceId).toBe('dev-1');
  });

  it('a caller waiting on the web lock adopts the identity the lock winner issued', async () => {
    const calls = stubFetch(() => json({ deviceId: 'dev-x', token: 'tok-x' }));
    // a stub lock whose critical section runs after "another tab" won the race
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, cb: () => unknown) => {
          storage.setItem('praxis.device.v1', JSON.stringify({ deviceId: 'dev-other', token: 'tok-other' }));
          return cb();
        },
      },
    });

    const creds = await community.ensureDevice();

    expect(creds).toEqual({ deviceId: 'dev-other', token: 'tok-other' }); // adopted
    expect(calls.filter((c) => c.path.endsWith('/devices'))).toHaveLength(0); // not a second identity
  });
});
