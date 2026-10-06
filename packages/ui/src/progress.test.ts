// Level progress + offline outbox (progress.ts): a won level is recorded
// locally and queued for the community service; the queue survives an
// unreachable service and replays the upserts on the next sync — nothing is
// lost (community-backend § 1 graceful degradation, architecture § 7).
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
