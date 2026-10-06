// mc-52 — outbox durability: concurrent flush+enqueue never loses an op; a 401
// re-issues the device identity and retries the same op; a direct rate success
// supersedes the queued rate for the same item; an aborted/hung fetch maps to
// `unavailable` (retryable), so the op stays queued.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OUTBOX_KEY,
  PROGRESS_KEY,
  enqueue,
  flushOutbox,
  markLevelSolved,
  outboxSize,
  submitRating,
} from '../src/progress';

type FetchCall = { path: string; method: string; auth: string | null };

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

/** Installs a scripted fetch: `respond` gets the 1-based call number and the
 *  request path; every call is recorded for assertions. */
function stubFetch(respond: (n: number, path: string) => Response | Promise<Response>): FetchCall[] {
  const calls: FetchCall[] = [];
  let n = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '');
    const call: FetchCall = {
      path,
      method: init?.method ?? 'GET',
      auth: (init?.headers as Record<string, string> | undefined)?.Authorization ?? null,
    };
    calls.push(call);
    return respond(++n, path);
  }) as typeof fetch;
  return calls;
}

let storage: Storage;

beforeEach(() => {
  storage = memoryStorage();
  globalThis.localStorage = storage;
  storage.setItem('praxis.device.v1', JSON.stringify({ deviceId: 'dev-0', token: 'tok-0' }));
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('outbox durability (mc-52)', () => {
  it('an op enqueued while a flush is in flight is not lost', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const calls = stubFetch((n) => {
      if (n === 1) return gate.then(() => json({})); // the first PUT hangs until released
      return json({});
    });
    markLevelSolved('r1');
    markLevelSolved('r2'); // mid-flight enqueue while the first PUT is gated
    release();
    await flushOutbox();
    expect(outboxSize()).toBe(0);
    expect(calls.filter((c) => c.path.includes('/progress/')).map((c) => c.path)).toEqual([
      '/api/v1/progress/r1',
      '/api/v1/progress/r2',
    ]);
  });

  it('a 401 re-issues the device and retries the same op', async () => {
    const calls = stubFetch((n) => {
      if (n === 1) return json({ error: { code: 'unauthorized', message: 'unknown device' } }, 401);
      if (n === 2) return json({ deviceId: 'dev-1', token: 'tok-1' }); // re-issue
      return json({}); // retried PUT
    });
    enqueue({ kind: 'progress', levelId: 'r1', solved: true, solvedAt: '2026-01-01T00:00:00Z' });
    await flushOutbox();
    expect(outboxSize()).toBe(0);
    const puts = calls.filter((c) => c.path.includes('/progress/'));
    expect(puts).toHaveLength(2);
    expect(puts[0]!.auth).toBe('Bearer tok-0');
    expect(puts[1]!.auth).toBe('Bearer tok-1'); // fresh token after re-issue
    expect(JSON.parse(storage.getItem('praxis.device.v1')!).token).toBe('tok-1');
  });

  it('a direct rate success removes the queued rate for the same item', async () => {
    storage.setItem(OUTBOX_KEY, JSON.stringify([{ kind: 'rate', itemId: 'i1', value: 2 }]));
    stubFetch(() => json({ average: 5, count: 1 }));
    const res = await submitRating('i1', 5);
    expect(res.queued).toBe(false);
    expect(outboxSize()).toBe(0); // the stale value=2 op must not replay later
  });

  it('an aborted fetch maps to unavailable and keeps the op queued', async () => {
    stubFetch(() => Promise.reject(new DOMException('aborted', 'AbortError')));
    enqueue({ kind: 'progress', levelId: 'r1', solved: true, solvedAt: '2026-01-01T00:00:00Z' });
    await flushOutbox();
    expect(outboxSize()).toBe(1); // retryable — nothing lost
    expect(JSON.parse(storage.getItem(OUTBOX_KEY)!)[0].kind).toBe('progress');
  });

  it('the local solved record is badge-shaped right after a win', () => {
    markLevelSolved('r1');
    const doc = JSON.parse(storage.getItem(PROGRESS_KEY)!);
    expect(doc['r1'].solved).toBe(true);
    expect(typeof doc['r1'].solvedAt).toBe('string');
  });
});
