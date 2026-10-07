// Community service client — docs/community-backend.md. The SPA stays fully
// self-sufficient without it (§ 1): every community call degrades gracefully —
// a fetch failure surfaces as a `CommunityError` with `code: 'unavailable'` and
// the UI keeps working via shareable URLs. Identity is an anonymous device
// token (§ Identification) issued by `POST /devices` and kept in localStorage;
// no accounts, no personal data, no recovery.
import { buildPublishRequest } from '@praxis/schema';
import type {
  DeviceCredentials,
  ItemPage,
  ProgressList,
  ProgressRecord,
  ProgressUpdate,
  PublishedItem,
  RatingAggregate,
  SharePayload,
} from '@praxis/schema';

/** Service base URL — same-origin `/api/v1` in deployments, local service in dev/e2e. */
export const COMMUNITY_API: string = import.meta.env.VITE_COMMUNITY_URL ?? 'http://localhost:4174/api/v1';

const DEVICE_KEY = 'praxis.device.v1';

export class CommunityError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number = 0,
  ) {
    super(message);
  }
}

/** The persisted anonymous identity (§ Identification) — null until issued. */
export function readDevice(): DeviceCredentials | null {
  try {
    const raw = globalThis.localStorage?.getItem(DEVICE_KEY);
    if (!raw) return null;
    const doc = JSON.parse(raw) as Partial<DeviceCredentials>;
    return typeof doc.deviceId === 'string' && typeof doc.token === 'string'
      ? { deviceId: doc.deviceId, token: doc.token }
      : null;
  } catch {
    return null;
  }
}

function writeDevice(creds: DeviceCredentials): void {
  try {
    globalThis.localStorage?.setItem(DEVICE_KEY, JSON.stringify(creds));
  } catch {
    // storage unavailable — the session keeps working, the token is simply lost
  }
}

/** Web Locks name guarding identity issuance across tabs (see ensureDevice). */
const DEVICE_LOCK = 'praxis.device.v1.issuance';

/** In-tab single-flight: concurrent callers share one issuance. */
let issuing: Promise<DeviceCredentials> | null = null;

/**
 * Issues and persists the anonymous device identity (§ Identification).
 * Single-flight within the tab and guarded by the Web Locks API across tabs:
 * two parallel callers (the two first tabs, a 401 re-issue racing a fresh
 * boot) must never issue two identities — that would split one device's
 * history in two. The identity is re-read after the lock is won: another tab
 * may have issued it while this caller waited, and adopting it is as good as
 * issuing our own (no second `POST /devices`).
 */
export function ensureDevice(): Promise<DeviceCredentials> {
  const existing = readDevice();
  if (existing) return Promise.resolve(existing);
  if (issuing) return issuing;
  issuing = issueDevice();
  const clear = (): void => {
    issuing = null;
  };
  void issuing.then(clear, clear);
  return issuing;
}

async function issueDevice(): Promise<DeviceCredentials> {
  const locks = globalThis.navigator?.locks;
  if (locks) return (await locks.request(DEVICE_LOCK, () => adoptOrIssue())) as DeviceCredentials;
  // no Web Locks (tests, exotic runtimes) — adoptOrIssue's re-check below is
  // the only guard; the in-tab single-flight above still holds
  return adoptOrIssue();
}

async function adoptOrIssue(): Promise<DeviceCredentials> {
  const existing = readDevice();
  if (existing) return existing;
  const creds = (await api('/devices', { method: 'POST' })) as DeviceCredentials;
  writeDevice(creds);
  return creds;
}

/** Drops the persisted device identity — used when the service answers 401
 *  (identity was reset server-side); the next ensureDevice re-issues it. */
export function clearDevice(): void {
  try {
    globalThis.localStorage?.removeItem(DEVICE_KEY);
  } catch {
    // storage unavailable — nothing to clear
  }
}

/** Hard cap on a single service call: a hung service must not suspend the
 *  sync (and with it the outbox) for minutes. */
export const FETCH_TIMEOUT_MS = 10_000;

async function api(path: string, init: RequestInit = {}, auth = false): Promise<unknown> {
  const device = auth ? readDevice() : null;
  let res: Response;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
  try {
    res = await fetch(`${COMMUNITY_API}${path}`, {
      ...init,
      signal: abort.signal,
      headers: {
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(device ? { Authorization: `Bearer ${device.token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new CommunityError('unavailable', 'community service is unreachable');
  } finally {
    clearTimeout(timer);
  }
  const doc = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const error = (doc as Record<string, unknown>)?.error ?? {};
    const err = error as Record<string, unknown>;
    throw new CommunityError(String(err.code ?? 'internal'), String(err.message ?? `HTTP ${res.status}`), res.status);
  }
  return doc;
}

/** `GET /items` — visible items, newest first unless `sort: rating`. */
export async function listItems(query: { kind?: 'scenario' | 'level'; sort?: 'recent' | 'rating'; limit?: number } = {}): Promise<ItemPage> {
  const params = new URLSearchParams();
  if (query.kind) params.set('kind', query.kind);
  if (query.sort) params.set('sort', query.sort);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return (await api(`/items${qs ? `?${qs}` : ''}`)) as ItemPage;
}

/** `GET /items/{id}` — the full item with its published run (snapshot+params+seed). */
export async function getItem(id: string): Promise<PublishedItem> {
  return (await api(`/items/${id}`)) as PublishedItem;
}

/**
 * Publishes the current workspace triple (§ Determinism & sharing): builds the
 * ExtensionPack blob + `payload.run` and issues `POST /items` (§ HTTP API).
 */
export async function publishPayload(payload: SharePayload, title: string, titleRu?: string): Promise<PublishedItem> {
  await ensureDevice();
  const request = await buildPublishRequest({ ...payload, title, ...(titleRu !== undefined ? { titleRu } : {}) });
  return (await api('/items', { method: 'POST', body: JSON.stringify(request) }, true)) as PublishedItem;
}

/** `POST /items/{id}/rate` — upserts this device's rating (value 1..5) and
 *  returns the recomputed aggregate (§ HTTP API). */
export async function rateItem(id: string, value: number): Promise<RatingAggregate> {
  await ensureDevice();
  return (await api(`/items/${id}/rate`, { method: 'POST', body: JSON.stringify({ value }) }, true)) as RatingAggregate;
}

/** `GET /progress` — the caller's own progress records (§ HTTP API). */
export async function listProgress(): Promise<ProgressList> {
  await ensureDevice();
  return (await api('/progress', {}, true)) as ProgressList;
}

/** `PUT /progress/{levelId}` — upserts this device's `ProgressRecord` (§ HTTP API). */
export async function putProgress(levelId: string, update: ProgressUpdate): Promise<ProgressRecord> {
  await ensureDevice();
  return (await api(`/progress/${encodeURIComponent(levelId)}`, { method: 'PUT', body: JSON.stringify(update) }, true)) as ProgressRecord;
}
