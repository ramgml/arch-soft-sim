// Community backend HTTP API — docs/community-backend.md § HTTP API (the
// endpoint list and the closed error catalog), § Identification, § Moderation,
// § Limits. REST/JSON under `/api/v1`; every non-2xx body is the error
// envelope with a catalog code. All published-payload validation is structural:
// wire schema + the § HTTP API publish checks (the blob opens as a zip whose
// pack.yaml passes the ExtensionPack schema, the blob contains the
// payload.run.snapshot document, the run is a complete triple) — the service
// NEVER runs simulation code and NEVER derives metrics. TLS is terminated by
// the deployment (the bearer token travels over HTTPS only).

import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { parse as parseYaml } from 'yaml';
import {
  base64Decode,
  canonicalJson,
  extensionPackSchema,
  progressUpdateSchema,
  publishRequestSchema,
  ratingValueSchema,
  readZip,
} from '@praxis/schema';
import type { ItemSummary, PublishedItem, RatingAggregate } from '@praxis/schema';
import { CommunityStore, ItemRow } from './store.js';
import { dayWindowStart, newDeviceId, newDeviceToken, nowIso, sha256Hex, ulid } from './util.js';

const BASE = '/api/v1';

/** § Limits — identical on every conforming deployment. */
export const LIMITS = {
  requestBodyBytes: 300 * 1024,
  packBlobBytes: 262144,
  snapshotBytes: 65536,
  titleChars: 120,
  pageSize: 100,
  publishesPerDay: 20,
  ratingsPerDay: 100,
  progressPerDay: 200,
  /** `POST /devices` has no table row in § Limits; issuance is quota-capped like the rest. */
  devicesPerDay: 100,
} as const;

/** The closed error catalog (§ HTTP API) — an error response carries one of these codes. */
export type ErrorCode =
  | 'bad-request'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'item-hidden'
  | 'payload-too-large'
  | 'validation-failed'
  | 'rate-limited'
  | 'internal';

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface CommunityServiceOptions {
  /** `auth: moderator` credentials (deployment-defined, never from POST /devices). */
  moderatorTokens: ReadonlySet<string>;
  /** A deployment MAY set lower quotas (§ Limits); size limits are fixed. */
  quotas?: Partial<Pick<typeof LIMITS, 'publishesPerDay' | 'ratingsPerDay' | 'progressPerDay' | 'devicesPerDay'>>;
  now?: () => Date;
}

export function createCommunityHandler(store: CommunityStore, opts: CommunityServiceOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const now = opts.now ?? (() => new Date());
  const quotas = { ...LIMITS, ...opts.quotas };

  return (req, res) => {
    route(req, res, store, opts, quotas, now).catch((e: unknown) => {
      if (res.headersSent) return;
      if (e instanceof ApiError) {
        sendError(res, e);
        return;
      }
      // § HTTP API: `internal` — server fault, no partial writes are visible
      sendError(res, new ApiError(500, 'internal', 'server fault'));
    });
  };
}

export function createCommunityServer(store: CommunityStore, opts: CommunityServiceOptions): Server {
  return createServer(createCommunityHandler(store, opts));
}

// ---- transport ---------------------------------------------------------------

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS });
  res.end(text);
}

function sendError(res: ServerResponse, e: ApiError): void {
  sendJson(res, e.status, {
    error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) },
  });
}

/** Drains the body with a hard cap; over-limit bodies end in `payload-too-large`. */
function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let overflow = false;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        overflow = true;
        chunks.length = 0;
        return;
      }
      if (!overflow) chunks.push(chunk);
    });
    req.on('end', () => {
      if (overflow) reject(new ApiError(413, 'payload-too-large', `request body exceeds ${maxBytes} bytes`));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', () => reject(new ApiError(400, 'bad-request', 'request stream failed')));
  });
}

function parseJsonBody(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new ApiError(400, 'bad-request', 'request body is not valid JSON');
  }
}

function zodFailure(error: { issues: { path: PropertyKey[]; message: string }[] }): ApiError {
  const issue = error.issues[0];
  const path = (issue?.path ?? []).map(String).join('.');
  return new ApiError(422, 'validation-failed', issue?.message ?? 'payload is structurally invalid', {
    path: path.length > 0 ? path : '$',
  });
}

// ---- identification (§ Identification) --------------------------------------

function bearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const m = /^Bearer (.+)$/.exec(header);
  return m ? m[1]! : null;
}

function deviceOf(store: CommunityStore, req: IncomingMessage): string {
  const token = bearerToken(req);
  const deviceId = token === null ? null : store.deviceIdByTokenHash(sha256Hex(token));
  if (deviceId === null) throw new ApiError(401, 'unauthorized', 'missing or invalid device token');
  return deviceId;
}

function moderatorOf(opts: CommunityServiceOptions, store: CommunityStore, req: IncomingMessage): void {
  const token = bearerToken(req);
  if (token !== null && opts.moderatorTokens.has(token)) return;
  if (token !== null && store.deviceIdByTokenHash(sha256Hex(token)) !== null) {
    throw new ApiError(403, 'forbidden', 'device token is not a moderator credential');
  }
  throw new ApiError(401, 'unauthorized', 'missing or invalid moderator token');
}

function isModerator(opts: CommunityServiceOptions, req: IncomingMessage): boolean {
  const token = bearerToken(req);
  return token !== null && opts.moderatorTokens.has(token);
}

// ---- routing -----------------------------------------------------------------

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  store: CommunityStore,
  opts: CommunityServiceOptions,
  quotas: typeof LIMITS,
  now: () => Date,
): Promise<void> {
  const method = req.method ?? 'GET';
  if (method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }
  const url = new URL(req.url ?? '/', 'http://community');
  const path = url.pathname;
  if (path !== BASE && !path.startsWith(`${BASE}/`)) {
    throw new ApiError(404, 'not-found', 'unknown endpoint');
  }
  const rest = path.slice(BASE.length);
  const at = now();

  if (rest === '/devices' && method === 'POST') return createDevice(req, res, store, quotas, at);
  if (rest === '/items' && method === 'POST') return publishItem(req, res, store, quotas, at);
  if (rest === '/items' && method === 'GET') return listItems(res, url, store);

  const item = /^\/items\/([0-9A-HJKMNP-TV-Z]{26})(\/rate)?$/.exec(rest);
  if (item && method === 'GET' && item[2] === undefined) return getItem(res, store, opts, req, item[1]!);
  if (item && method === 'POST' && item[2] === '/rate') return rateItem(req, res, store, quotas, at, item[1]!);

  if (rest === '/progress' && method === 'GET') return getProgress(req, res, store);
  if (rest.startsWith('/progress/') && method === 'PUT') {
    return putProgress(req, res, store, quotas, at, decodeURIComponent(rest.slice('/progress/'.length)));
  }

  const mod = /^\/mod\/items\/([0-9A-HJKMNP-TV-Z]{26})\/(hide|unhide)$/.exec(rest);
  if (mod && method === 'POST') return moderate(req, res, store, opts, at, mod[1]!, mod[2] === 'hide');

  throw new ApiError(404, 'not-found', 'unknown endpoint');
}

// ---- POST /devices (§ Identification) ---------------------------------------

async function createDevice(
  req: IncomingMessage,
  res: ServerResponse,
  store: CommunityStore,
  quotas: typeof LIMITS,
  at: Date,
): Promise<void> {
  const subject = `ip:${req.socket.remoteAddress ?? 'unknown'}`;
  req.resume(); // no request body — drain so keep-alive stays in sync
  if (store.quotaUsed(subject, 'devices', dayWindowStart(at)) >= quotas.devicesPerDay) {
    throw new ApiError(429, 'rate-limited', `device issuance quota exhausted (${quotas.devicesPerDay} per 24 h)`);
  }
  const token = newDeviceToken();
  const deviceId = newDeviceId();
  store.createDevice(deviceId, sha256Hex(token), nowIso(at));
  store.recordQuota(subject, 'devices', nowIso(at));
  sendJson(res, 201, { deviceId, token });
}

// ---- POST /items (publish) ---------------------------------------------------

async function publishItem(
  req: IncomingMessage,
  res: ServerResponse,
  store: CommunityStore,
  quotas: typeof LIMITS,
  at: Date,
): Promise<void> {
  const deviceId = deviceOf(store, req);
  const raw = await readBody(req, LIMITS.requestBodyBytes);
  const doc = parseJsonBody(raw);
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new ApiError(422, 'validation-failed', 'payload must be a PublishedItem document', { path: '$' });
  }

  // § Limits size errors take precedence over schema findings (413 vs 422)
  const packNode = (doc as { payload?: { pack?: { bytes?: unknown; content?: unknown } } }).payload?.pack;
  if (typeof packNode?.bytes === 'number' && packNode.bytes > LIMITS.packBlobBytes) {
    throw new ApiError(413, 'payload-too-large', `ExtensionPack blob exceeds ${LIMITS.packBlobBytes} bytes`, {
      path: 'payload.pack.bytes',
    });
  }
  let blob: Uint8Array;
  try {
    blob = base64Decode(String(packNode?.content ?? ''));
  } catch {
    throw new ApiError(422, 'validation-failed', 'payload.pack.content is not valid base64', {
      path: 'payload.pack.content',
    });
  }
  if (blob.length > LIMITS.packBlobBytes) {
    throw new ApiError(413, 'payload-too-large', `ExtensionPack blob exceeds ${LIMITS.packBlobBytes} bytes`, {
      path: 'payload.pack.content',
    });
  }

  const parsed = publishRequestSchema.safeParse(doc);
  if (!parsed.success) throw zodFailure(parsed.error);
  const body = parsed.data;
  if (body.author !== undefined && body.author.deviceId !== deviceId) {
    throw new ApiError(422, 'validation-failed', 'author.deviceId must match the device token', {
      path: 'author.deviceId',
    });
  }
  if (blob.length !== body.payload.pack.bytes) {
    throw new ApiError(422, 'validation-failed', 'payload.pack.bytes does not match the blob length', {
      path: 'payload.pack.bytes',
    });
  }
  if (sha256Hex(blob) !== body.payload.pack.sha256) {
    throw new ApiError(422, 'validation-failed', 'payload.pack.sha256 does not match the blob content', {
      path: 'payload.pack.sha256',
    });
  }

  const run = body.payload.run;
  const snapshotSerialized = Buffer.byteLength(JSON.stringify(run.snapshot), 'utf8');
  if (snapshotSerialized > LIMITS.snapshotBytes) {
    throw new ApiError(422, 'validation-failed', `payload.run.snapshot exceeds ${LIMITS.snapshotBytes} bytes serialized`, {
      path: 'payload.run.snapshot',
    });
  }
  const expectedKind = run.snapshot.kind === 'Level' ? 'level' : 'scenario';
  if (body.metadata.kind !== expectedKind) {
    throw new ApiError(422, 'validation-failed', `metadata.kind "${body.metadata.kind}" does not match snapshot kind "${run.snapshot.kind}"`, {
      path: 'metadata.kind',
    });
  }
  const declared = new Set(run.snapshot.parameters.map((p) => p.id));
  for (const key of Object.keys(run.params)) {
    if (!declared.has(key)) {
      throw new ApiError(422, 'validation-failed', `payload.run.params overrides undeclared parameter "${key}"`, {
        path: `payload.run.params.${key}`,
      });
    }
  }

  // the blob opens as a zip whose pack.yaml passes the ExtensionPack schema …
  let files: { path: string; text: string }[];
  try {
    files = await readZip(blob);
  } catch (e) {
    throw new ApiError(422, 'validation-failed', `payload.pack blob does not open as a zip: ${e instanceof Error ? e.message : String(e)}`, {
      path: 'payload.pack.content',
    });
  }
  const entryNames = files.map((f) => f.path).sort();
  const listed = [...body.payload.pack.files].sort();
  if (JSON.stringify(entryNames) !== JSON.stringify(listed) || !entryNames.includes('pack.yaml')) {
    throw new ApiError(422, 'validation-failed', 'payload.pack.files must list exactly the blob entries including pack.yaml', {
      path: 'payload.pack.files',
    });
  }
  const manifestFile = files.find((f) => f.path === 'pack.yaml')!;
  let manifestDoc: unknown;
  try {
    manifestDoc = parseYaml(manifestFile.text);
  } catch {
    throw new ApiError(422, 'validation-failed', 'pack.yaml is not valid YAML', { path: 'payload.pack.files' });
  }
  const manifest = extensionPackSchema.safeParse(manifestDoc);
  if (!manifest.success) {
    throw new ApiError(422, 'validation-failed', `pack.yaml does not pass the ExtensionPack schema: ${manifest.error.issues[0]?.message ?? ''}`, {
      path: 'payload.pack.files',
    });
  }
  // … and the blob contains the payload.run.snapshot document among its files
  const snapshotJson = JSON.stringify(canonicalJson(run.snapshot));
  const carriesSnapshot = files.some((f) => {
    if (f.path === 'pack.yaml') return false;
    try {
      return JSON.stringify(canonicalJson(parseYaml(f.text))) === snapshotJson;
    } catch {
      return false;
    }
  });
  if (!carriesSnapshot) {
    throw new ApiError(422, 'validation-failed', 'the blob does not contain the payload.run.snapshot document among its files', {
      path: 'payload.run.snapshot',
    });
  }

  if (store.quotaUsed(deviceId, 'publish', dayWindowStart(at)) >= quotas.publishesPerDay) {
    throw new ApiError(429, 'rate-limited', `publish quota exhausted (${quotas.publishesPerDay} per 24 h)`);
  }

  const id = ulid(at.getTime());
  store.publishItem(
    {
      id,
      kind: body.metadata.kind,
      title: body.metadata.title,
      ...(body.metadata.titleRu !== undefined ? { titleRu: body.metadata.titleRu } : {}),
      createdAt: nowIso(at),
      deviceId,
      packBytes: body.payload.pack.bytes,
      packSha256: body.payload.pack.sha256,
      packFiles: body.payload.pack.files,
      run,
    },
    blob,
  );
  store.recordQuota(deviceId, 'publish', nowIso(at));
  sendJson(res, 201, toPublishedItem(store.getItem(id)!));
}

// ---- GET /items (list) -------------------------------------------------------

function parseListQuery(url: URL): { kind?: 'scenario' | 'level'; sort: 'recent' | 'rating'; cursor?: string } {
  const rawKind = url.searchParams.get('kind');
  const rawSort = url.searchParams.get('sort');
  const rawCursor = url.searchParams.get('cursor');
  if (rawKind !== null && rawKind !== '' && rawKind !== 'scenario' && rawKind !== 'level') {
    throw new ApiError(400, 'bad-request', 'kind must be "scenario" or "level"', { path: 'query.kind' });
  }
  if (rawSort !== null && rawSort !== '' && rawSort !== 'recent' && rawSort !== 'rating') {
    throw new ApiError(400, 'bad-request', 'sort must be "recent" or "rating"', { path: 'query.sort' });
  }
  return {
    ...(rawKind === 'scenario' || rawKind === 'level' ? { kind: rawKind } : {}),
    sort: rawSort === 'rating' ? 'rating' : 'recent',
    ...(rawCursor !== null && rawCursor !== '' ? { cursor: rawCursor } : {}),
  };
}

function parseLimit(url: URL): number {
  const raw = url.searchParams.get('limit');
  if (raw === null || raw === '') return 20; // default page size (§ HTTP API)
  if (!/^\d+$/.test(raw)) throw new ApiError(400, 'bad-request', 'limit must be a positive integer', { path: 'query.limit' });
  const limit = Number(raw);
  if (limit < 1 || limit > LIMITS.pageSize) {
    throw new ApiError(400, 'bad-request', `limit must be between 1 and ${LIMITS.pageSize}`, { path: 'query.limit' });
  }
  return limit;
}

interface Cursor {
  o: number;
  k?: 'scenario' | 'level';
  s: 'recent' | 'rating';
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(text: string, query: ReturnType<typeof parseListQuery>): Cursor {
  let doc: unknown;
  try {
    doc = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    throw new ApiError(400, 'bad-request', 'cursor is malformed', { path: 'query.cursor' });
  }
  const c = doc as Partial<Cursor>;
  if (typeof c.o !== 'number' || !Number.isInteger(c.o) || c.o < 0 || c.s !== query.sort || c.k !== query.kind) {
    throw new ApiError(400, 'bad-request', 'cursor does not match the query', { path: 'query.cursor' });
  }
  return { o: c.o, k: c.k, s: c.s };
}

function listItems(res: ServerResponse, url: URL, store: CommunityStore): void {
  const query = parseListQuery(url);
  const limit = parseLimit(url);
  const offset = query.cursor === undefined ? 0 : decodeCursor(query.cursor, query).o;
  const { rows, total } = store.listItems({ kind: query.kind, sort: query.sort, offset, limit });
  const nextOffset = offset + rows.length;
  sendJson(res, 200, {
    items: rows.map(toSummary),
    nextCursor: nextOffset < total ? encodeCursor({ o: nextOffset, k: query.kind, s: query.sort }) : null,
  });
}

// ---- GET /items/{id} ---------------------------------------------------------

function getItem(res: ServerResponse, store: CommunityStore, opts: CommunityServiceOptions, req: IncomingMessage, id: string): void {
  req.resume(); // no request body
  const row = store.getItem(id);
  if (row === null) throw new ApiError(404, 'not-found', `item ${id} is unknown`);
  if (row.hidden && !isModerator(opts, req)) throw new ApiError(403, 'item-hidden', `item ${id} is hidden by moderation`);
  sendJson(res, 200, toPublishedItem(row));
}

// ---- POST /items/{id}/rate ---------------------------------------------------

async function rateItem(
  req: IncomingMessage,
  res: ServerResponse,
  store: CommunityStore,
  quotas: typeof LIMITS,
  at: Date,
  id: string,
): Promise<void> {
  const deviceId = deviceOf(store, req);
  const row = store.getItem(id);
  if (row === null) throw new ApiError(404, 'not-found', `item ${id} is unknown`);
  if (row.hidden) throw new ApiError(403, 'item-hidden', `item ${id} is hidden by moderation`);
  const parsed = ratingValueSchema.safeParse(parseJsonBody(await readBody(req, LIMITS.requestBodyBytes)));
  if (!parsed.success) throw zodFailure(parsed.error);
  if (store.quotaUsed(deviceId, 'rate', dayWindowStart(at)) >= quotas.ratingsPerDay) {
    throw new ApiError(429, 'rate-limited', `rating quota exhausted (${quotas.ratingsPerDay} per 24 h)`);
  }
  const aggregate: RatingAggregate = store.upsertRating(id, deviceId, parsed.data.value, nowIso(at));
  store.recordQuota(deviceId, 'rate', nowIso(at));
  sendJson(res, 200, aggregate);
}

// ---- /progress ---------------------------------------------------------------

function getProgress(req: IncomingMessage, res: ServerResponse, store: CommunityStore): void {
  req.resume(); // no request body
  const deviceId = deviceOf(store, req);
  sendJson(res, 200, { items: store.listProgress(deviceId) });
}

async function putProgress(
  req: IncomingMessage,
  res: ServerResponse,
  store: CommunityStore,
  quotas: typeof LIMITS,
  at: Date,
  levelId: string,
): Promise<void> {
  const deviceId = deviceOf(store, req);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(levelId)) {
    throw new ApiError(422, 'validation-failed', 'levelId must be a core level id or <packId>/<levelId>', { path: 'levelId' });
  }
  const parsed = progressUpdateSchema.safeParse(parseJsonBody(await readBody(req, LIMITS.requestBodyBytes)));
  if (!parsed.success) throw zodFailure(parsed.error);
  if (store.quotaUsed(deviceId, 'progress', dayWindowStart(at)) >= quotas.progressPerDay) {
    throw new ApiError(429, 'rate-limited', `progress write quota exhausted (${quotas.progressPerDay} per 24 h)`);
  }
  const record = {
    deviceId,
    levelId,
    solved: parsed.data.solved,
    ...(parsed.data.solvedAt !== undefined ? { solvedAt: parsed.data.solvedAt } : {}),
    updatedAt: nowIso(at),
  };
  store.putProgress(record);
  store.recordQuota(deviceId, 'progress', nowIso(at));
  sendJson(res, 200, record);
}

// ---- /mod (§ Moderation) -----------------------------------------------------

async function moderate(
  req: IncomingMessage,
  res: ServerResponse,
  store: CommunityStore,
  opts: CommunityServiceOptions,
  at: Date,
  id: string,
  hidden: boolean,
): Promise<void> {
  moderatorOf(opts, store, req);
  const row = store.getItem(id);
  if (row === null) throw new ApiError(404, 'not-found', `item ${id} is unknown`);
  // an optional `{ reason }` body feeds the audit log; a malformed body is ignored
  let reason = '';
  try {
    const doc = parseJsonBody(await readBody(req, LIMITS.requestBodyBytes)) as { reason?: unknown };
    if (typeof doc.reason === 'string') reason = doc.reason;
  } catch {
    reason = '';
  }
  store.setHidden(id, hidden, reason, nowIso(at));
  sendJson(res, 200, toPublishedItem(store.getItem(id)!));
}

// ---- entity → wire -----------------------------------------------------------

function toSummary(row: ItemRow): ItemSummary {
  return {
    apiVersion: 'praxis/v1',
    kind: 'PublishedItem',
    metadata: {
      id: row.id,
      kind: row.kind,
      title: row.title,
      ...(row.titleRu !== undefined ? { titleRu: row.titleRu } : {}),
      createdAt: row.createdAt,
    },
    author: { deviceId: row.deviceId },
    rating: { value: row.ratingCount > 0 ? row.ratingSum / row.ratingCount : 0, count: row.ratingCount },
    moderation: { hidden: row.hidden },
  };
}

function toPublishedItem(row: ItemRow): PublishedItem {
  return {
    apiVersion: 'praxis/v1',
    kind: 'PublishedItem',
    metadata: {
      id: row.id,
      kind: row.kind,
      title: row.title,
      ...(row.titleRu !== undefined ? { titleRu: row.titleRu } : {}),
      createdAt: row.createdAt,
    },
    author: { deviceId: row.deviceId },
    payload: {
      pack: {
        format: 'praxis/pack+zip',
        bytes: row.packBytes,
        sha256: row.packSha256,
        files: row.packFiles,
      },
      run: row.run,
    },
    moderation: { hidden: row.hidden },
  };
}
