// Level progress + offline outbox (progress.ts): a won level is recorded
// locally and queued for the community service; the queue survives an
// unreachable service and replays the upserts on the next sync — nothing is
// lost (community-backend § 1 graceful degradation, architecture § 7).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listProgress: vi.fn(),
  putProgress: vi.fn(),
  rateItem: vi.fn(),
  readDevice: vi.fn(),
}));

vi.mock('./community', () => ({
  CommunityError: class CommunityError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly status: number = 0,
    ) {
      super(message);
    }
  },
  listProgress: api.listProgress,
  putProgress: api.putProgress,
  rateItem: api.rateItem,
  readDevice: api.readDevice,
}));

class FakeStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const unavailable = () => new mods.CommunityError('unavailable', 'community service is unreachable');

let storage: FakeStorage;
let mods: typeof import('./community');
type ProgressModule = typeof import('./progress');
let progress: ProgressModule;

beforeEach(async () => {
  vi.resetModules();
  api.listProgress.mockReset();
  api.putProgress.mockReset();
  api.rateItem.mockReset();
  api.readDevice.mockReset();
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
  // the same module generation progress.ts sees after resetModules — an
  // instanceof check against this class must hold inside the module
  mods = await import('./community');
  progress = await import('./progress');
});

describe('markLevelSolved', () => {
  it('records the win locally with a second-precision timestamp even when the service is down', async () => {
    api.putProgress.mockRejectedValue(unavailable());
    progress.markLevelSolved('sequential-processing', new Date('2026-02-01T10:20:30.400Z'));
    await progress.flushOutbox();

    const record = progress.readSolved()['sequential-processing'];
    expect(record?.solved).toBe(true);
    expect(record?.solvedAt).toBe('2026-02-01T10:20:30Z'); // RFC 3339 UTC, § HTTP API
    expect(JSON.parse(storage.getItem('praxis.progress.v1') ?? '{}')).toHaveProperty('sequential-processing');
  });

  it('keeps the service write queued while the service is unreachable', async () => {
    api.putProgress.mockRejectedValue(unavailable());
    progress.markLevelSolved('worker-pool');
    await progress.flushOutbox();

    const ops = JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]') as { kind: string; levelId: string }[];
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: 'progress', levelId: 'worker-pool', solved: true });
  });

  it('notifies subscribers so the Library badges re-render', async () => {
    api.putProgress.mockRejectedValue(unavailable());
    const seen: number[] = [];
    progress.subscribeSolved(() => seen.push(Object.keys(progress.readSolved()).length));
    progress.markLevelSolved('event-loop');
    expect(seen).toEqual([1]);
  });
});

describe('flushOutbox', () => {
  it('replays queued writes through the upsert endpoints and clears the outbox', async () => {
    api.putProgress.mockRejectedValue(unavailable());
    progress.markLevelSolved('sequential-processing');
    await progress.flushOutbox();
    api.putProgress.mockResolvedValue({ deviceId: 'dev_x', levelId: 'sequential-processing', solved: true, updatedAt: '2026-02-01T10:20:30Z' });

    await progress.flushOutbox();

    expect(api.putProgress).toHaveBeenCalledWith('sequential-processing', expect.objectContaining({ solved: true }));
    expect(JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]')).toEqual([]);
  });

  it('keeps the queue in order on a retryable error, drops definitive rejections', async () => {
    api.putProgress.mockRejectedValue(unavailable());
    progress.markLevelSolved('sequential-processing');
    progress.markLevelSolved('worker-pool');
    await progress.flushOutbox();
    expect(JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]')).toHaveLength(2);

    // definitive rejection of the first op — it is dropped, the rest still syncs
    api.putProgress.mockClear();
    api.putProgress
      .mockRejectedValueOnce(new mods.CommunityError('validation-failed', 'bad record', 422))
      .mockResolvedValueOnce({ deviceId: 'dev_x', levelId: 'worker-pool', solved: true, updatedAt: '2026-02-01T10:20:30Z' });
    await progress.flushOutbox();

    expect(api.putProgress).toHaveBeenCalledTimes(2); // only the replay above
    expect(JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]')).toEqual([]);
    expect(api.putProgress).toHaveBeenLastCalledWith('worker-pool', expect.objectContaining({ solved: true }));
  });
});

describe('submitRating', () => {
  it('returns the service aggregate on success without queueing', async () => {
    api.rateItem.mockResolvedValue({ value: 4.5, count: 2 });
    const res = await progress.submitRating('01J0000000000000000000000A', 5);
    expect(res).toEqual({ aggregate: { value: 4.5, count: 2 }, queued: false });
    expect(JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]')).toEqual([]);
  });

  it('queues the rating instead of losing it when the service is unreachable', async () => {
    api.rateItem.mockRejectedValue(unavailable());
    const res = await progress.submitRating('01J0000000000000000000000A', 3);
    expect(res).toEqual({ aggregate: null, queued: true });
    const ops = JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]') as { kind: string; value: number }[];
    expect(ops).toEqual([{ kind: 'rate', itemId: '01J0000000000000000000000A', value: 3 }]);
  });
});

describe('syncProgress', () => {
  it('merges service-side records of the same identity as a union of solved levels', async () => {
    api.readDevice.mockReturnValue({ deviceId: 'dev_x', token: 't' });
    api.putProgress.mockResolvedValue({ deviceId: 'dev_x', levelId: 'sequential-processing', solved: true, updatedAt: '2026-02-01T10:20:30Z' });
    progress.markLevelSolved('sequential-processing');
    api.listProgress.mockResolvedValue({
      items: [
        { deviceId: 'dev_x', levelId: 'sequential-processing', solved: true, solvedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        { deviceId: 'dev_x', levelId: 'worker-pool', solved: true, solvedAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' },
        { deviceId: 'dev_x', levelId: 'caching', solved: false, updatedAt: '2026-01-03T00:00:00Z' },
      ],
    });

    await progress.syncProgress();

    const solved = progress.readSolved();
    expect(Object.keys(solved).sort()).toEqual(['sequential-processing', 'worker-pool']);
    // the earliest solvedAt wins across the local record and service records
    expect(solved['sequential-processing']?.solvedAt).toBe('2026-01-01T00:00:00Z');
    expect(solved['worker-pool']?.solvedAt).toBe('2026-01-02T00:00:00Z');
  });

  it('changes nothing locally when the service is unreachable', async () => {
    api.readDevice.mockReturnValue({ deviceId: 'dev_x', token: 't' });
    api.putProgress.mockRejectedValue(unavailable());
    api.listProgress.mockRejectedValue(unavailable());
    progress.markLevelSolved('sequential-processing');

    await progress.syncProgress();

    expect(Object.keys(progress.readSolved())).toEqual(['sequential-processing']);
    expect(JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]')).toHaveLength(1);
  });
});

// ---- cross-tab coordination (mc-56) -----------------------------------------

/** A minimal Web Locks stand-in: per-name promise chains — requests serialize
 *  exactly like the browser's lock manager across tabs. */
function fakeLocks() {
  const chains = new Map<string, Promise<unknown>>();
  return {
    requests: [] as string[],
    request<R>(name: string, callback: () => R | Promise<R>): Promise<R> {
      this.requests.push(name);
      const run = (chains.get(name) ?? Promise.resolve()).then(callback);
      chains.set(name, run.catch(() => undefined));
      return run;
    },
  };
}

/** Delivers a storage event on the stubbed window, like another tab's write. */
function storageEvent(win: EventTarget, key: string | null): void {
  win.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: null }) as StorageEvent);
}

describe('cross-tab storage merge (mc-56)', () => {
  let win: EventTarget;

  beforeEach(async () => {
    // the module installs its storage listener at import time — re-import with
    // a window in place, sharing the same FakeStorage and community mocks
    win = new EventTarget();
    vi.stubGlobal('window', win);
    vi.resetModules();
    api.listProgress.mockReset();
    api.putProgress.mockReset();
    api.rateItem.mockReset();
    api.readDevice.mockReset();
    storage = new FakeStorage();
    vi.stubGlobal('localStorage', storage);
    mods = await import('./community');
    progress = await import('./progress');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('a storage event from another tab widens the map — earliest solvedAt wins, nothing erased', async () => {
    api.putProgress.mockRejectedValue(unavailable());
    progress.markLevelSolved('sequential-processing', new Date('2026-02-01T10:00:00Z'));
    // the other tab's commit: an older sequential-processing win plus its own
    storage.setItem(
      'praxis.progress.v1',
      JSON.stringify({
        'sequential-processing': { solved: true, solvedAt: '2026-02-01T09:00:00Z', updatedAt: '2026-02-01T09:00:00Z' },
        'worker-pool': { solved: true, solvedAt: '2026-02-01T11:00:00Z', updatedAt: '2026-02-01T11:00:00Z' },
      }),
    );
    const seen: string[][] = [];
    progress.subscribeSolved(() => seen.push(Object.keys(progress.readSolved()).sort()));

    storageEvent(win, 'praxis.progress.v1');

    const solved = progress.readSolved();
    expect(solved['sequential-processing']?.solvedAt).toBe('2026-02-01T09:00:00Z'); // earliest — not overwritten
    expect(solved['worker-pool']?.solved).toBe(true); // the other tab's win arrived
    expect(seen).toEqual([['sequential-processing', 'worker-pool']]); // badges re-render
    // the union is written back — a reload keeps both tabs' wins
    const stored = JSON.parse(storage.getItem('praxis.progress.v1') ?? '{}') as Record<string, { solvedAt?: string }>;
    expect(stored['sequential-processing']?.solvedAt).toBe('2026-02-01T09:00:00Z');
    expect(stored['worker-pool']?.solvedAt).toBe('2026-02-01T11:00:00Z');
  });

  it('a storage event never downgrades a local win to unsolved', () => {
    api.putProgress.mockRejectedValue(unavailable());
    progress.markLevelSolved('worker-pool');
    storage.setItem('praxis.progress.v1', JSON.stringify({ 'worker-pool': { solved: false, updatedAt: '2026-02-01T09:00:00Z' } }));

    storageEvent(win, 'praxis.progress.v1');

    expect(progress.readSolved()['worker-pool']?.solved).toBe(true);
  });

  it('storage events for other keys are ignored', () => {
    expect(progress.readSolved()).toEqual({}); // prime the in-memory snapshot
    storage.setItem(
      'praxis.progress.v1',
      JSON.stringify({ 'worker-pool': { solved: true, solvedAt: '2026-02-01T09:00:00Z', updatedAt: '2026-02-01T09:00:00Z' } }),
    );

    storageEvent(win, 'praxis.outbox.v1');
    storageEvent(win, null); // storage.clear() in another tab

    expect(progress.readSolved()).toEqual({});
  });
});

describe('cross-tab outbox locking (mc-56)', () => {
  it('concurrent enqueues serialize through the Web Lock and both land', async () => {
    const locks = fakeLocks();
    vi.stubGlobal('navigator', { locks });

    await Promise.all([
      progress.enqueue({ kind: 'progress', levelId: 'r1', solved: true, solvedAt: '2026-02-01T10:00:00Z' }),
      progress.enqueue({ kind: 'rate', itemId: 'i1', value: 4 }),
    ]);

    expect(locks.requests).toEqual(['praxis.outbox.v1', 'praxis.outbox.v1']);
    const ops = JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]') as { kind: string }[];
    expect(ops.map((o) => o.kind).sort()).toEqual(['progress', 'rate']);
  });

  it('enqueue resolves only after its write landed — a chained flush sees the op', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => void) => gate.then(callback),
      },
    });

    const pending = progress.enqueue({ kind: 'progress', levelId: 'r1', solved: true, solvedAt: '2026-02-01T10:00:00Z' });
    let landed = false;
    void pending.then(() => (landed = true));
    await Promise.resolve();
    expect(JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]')).toEqual([]); // still outside the lock
    expect(landed).toBe(false);

    release();
    await pending;
    expect(landed).toBe(true);
    expect(JSON.parse(storage.getItem('praxis.outbox.v1') ?? '[]')).toHaveLength(1);
  });
});
