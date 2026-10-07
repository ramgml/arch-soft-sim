// mc-56 — device identity issuance: parallel ensureDevice calls join one
// issue (single-flight within a tab), and cross-tab issuance serializes via
// Web Locks with a re-check inside the lock — two first tabs must not create
// two identities (§ Identification: the device id is the join key of the
// progress/ratings history; a split fragments it and doubles the quota burn).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDevice, ensureDevice, readDevice } from '../src/community';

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

let storage: Storage;
let devices = 0;

beforeEach(() => {
  storage = memoryStorage();
  globalThis.localStorage = storage;
  devices = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '');
    if (path === '/api/v1/devices') {
      devices += 1;
      return json({ deviceId: `dev-${devices}`, token: `tok-${devices}` });
    }
    return json({});
  }) as typeof fetch;
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.unstubAllGlobals();
});

describe('ensureDevice identity issuance (mc-56)', () => {
  it('parallel calls in one tab join a single issuance', async () => {
    const [a, b, c] = await Promise.all([ensureDevice(), ensureDevice(), ensureDevice()]);

    expect(devices).toBe(1);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(readDevice()).toEqual(a);
    expect(JSON.parse(storage.getItem('praxis.device.v1')!)).toEqual(a);
  });

  it('a competing tab issuing under the Web Lock joins the first identity', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    const first = ensureDevice();
    // "tab B": a fresh module generation — its own single-flight state, but
    // the same storage and lock manager, exactly like a second browser tab
    vi.resetModules();
    const communityB = await import('../src/community');
    const second = communityB.ensureDevice();

    const [a, b] = await Promise.all([first, second]);

    expect(devices).toBe(1);
    expect(b).toEqual(a);
  });

  it('issues again after clearDevice — the single-flight memo does not pin a dead identity', async () => {
    const a = await ensureDevice();
    clearDevice();

    const b = await ensureDevice();

    expect(devices).toBe(2);
    expect(b.deviceId).not.toBe(a.deviceId);
  });

  it('an existing identity short-circuits without any service call', async () => {
    storage.setItem('praxis.device.v1', JSON.stringify({ deviceId: 'dev-0', token: 'tok-0' }));

    const device = await ensureDevice();

    expect(device).toEqual({ deviceId: 'dev-0', token: 'tok-0' });
    expect(devices).toBe(0);
  });
});
