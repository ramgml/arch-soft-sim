// Community backend contract — docs/community-backend.md (Phase 4) and
// docs/data-model.md § Community entities (PublishedItem, Rating).
// Machine-checkable surface of the HTTP API: the closed method set, endpoint
// shapes and the closed error-code catalog — `httpApiSchema` additionally
// enforces reference integrity (every endpoint's `errors` MUST reference
// catalog codes) and method+path uniqueness.

import { z } from 'zod';
import { KEBAB_RE } from './catalog.js';
import { scenarioSchema } from './scenario.js';

const kebab = z.string().regex(KEBAB_RE, 'kebab-case id expected');
/** Server-assigned item id: Crockford base32 ULID (community-backend § HTTP API). */
const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'ULID expected');
/** Anonymous device id — `dev_` + lowercase hex (community-backend § Identification). */
const deviceId = z.string().regex(/^dev_[0-9a-f]{16}$/, 'anonymous device id expected (dev_ + 16 hex chars)');
/** RFC 3339 timestamp in UTC, second precision (community-backend § HTTP API). */
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'RFC 3339 UTC timestamp expected');
/** Content address of the ExtensionPack blob (data-model § Community entities). */
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'lowercase sha256 hex digest expected');

// ---- data-model § Community entities ---------------------------------------

/** The publishable scenario/level: metadata + ExtensionPack blob + the published
 *  run (the triple of engine § Determinism contract). `run.snapshot` is a §
 *  Scenario schema document (Level | SandboxScenario). */
export const publishedItemSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('PublishedItem'),
  metadata: z.strictObject({
    id: ulid,
    kind: z.enum(['scenario', 'level']),
    title: z.string().min(1).max(120),
    titleRu: z.string().min(1).max(120).optional(),
    createdAt: isoDateTime,
  }),
  author: z.strictObject({ deviceId }),
  payload: z.strictObject({
    pack: z.strictObject({
      format: z.literal('praxis/pack+zip'),
      bytes: z.number().int().min(1).max(262144),
      sha256: sha256Hex,
      files: z.array(z.string().min(1)).min(2),
    }),
    run: z.strictObject({
      snapshot: scenarioSchema,
      params: z.record(z.string().min(1), z.union([z.number(), z.boolean(), z.string()])).default({}),
      seed: z.number().int().min(0),
    }),
  }),
  moderation: z.strictObject({ hidden: z.boolean() }).default({ hidden: false }),
});

/** One device's rating of one item: at most one per (device, item) — re-rating upserts. */
export const ratingSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('Rating'),
  itemId: ulid,
  deviceId,
  value: z.number().int().min(1).max(5),
  updatedAt: isoDateTime,
});

// ---- community-backend § HTTP API wire shapes ------------------------------

/** `DeviceCredentials` — § Identification: `{ deviceId, token }`. */
export interface DeviceCredentials {
  deviceId: string;
  token: string;
}

/** `RatingAggregate` — `{ value: float, count: int }`, derived, never authored. */
export interface RatingAggregate {
  value: number;
  count: number;
}

/** `ItemPage.items` entry: a `PublishedItem` summary — metadata, author, the
 *  rating aggregate and moderation, but not `payload` (§ HTTP API). */
export interface ItemSummary {
  apiVersion: 'praxis/v1';
  kind: 'PublishedItem';
  metadata: PublishedItem['metadata'];
  author: PublishedItem['author'];
  rating: RatingAggregate;
  moderation: { hidden: boolean };
}

/** `ItemPage` — `{ items: [PublishedItem summary], nextCursor: string | null }`. */
export interface ItemPage {
  items: ItemSummary[];
  nextCursor: string | null;
}

/** `ProgressRecord` — § Entities and storage; at most one per (device, level). */
export interface ProgressRecord {
  deviceId: string;
  levelId: string;
  solved: boolean;
  solvedAt?: string;
  updatedAt: string;
}

/** `ProgressList` — `{ items: [ProgressRecord] }`, the caller's own records. */
export interface ProgressList {
  items: ProgressRecord[];
}

/** The non-2xx error envelope (§ HTTP API); `code` is from the closed catalog. */
export interface ErrorEnvelope {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

/** `RatingValue` request body — `{ value: 1..5 }` (§ Limits). */
export const ratingValueSchema = z.strictObject({
  value: z.number().int().min(1).max(5),
});

/** Level id of the ProgressRecord: core kebab or `<packId>/<levelId>` (§ Entities and storage). */
const levelId = z.string().refine((s) => KEBAB_RE.test(s) || /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s), 'core level id or <packId>/<levelId> expected');

/** `PUT /progress/{levelId}` request body: the device fields are server-assigned. */
export const progressUpdateSchema = z.strictObject({
  solved: z.boolean(),
  solvedAt: isoDateTime.optional(),
});

/** Full `ProgressRecord` as returned by the service (§ Entities and storage). */
export const progressRecordSchema = z.strictObject({
  deviceId,
  levelId,
  solved: z.boolean(),
  solvedAt: isoDateTime.optional(),
  updatedAt: isoDateTime,
});

/** `POST /items` request body — a `PublishedItem` without the server fields
 *  (`metadata.id`, `metadata.createdAt`, `moderation`; `author` is checked
 *  against the device token). `payload.pack.content` is the wire-only base64
 *  of the ExtensionPack blob; the persisted entity keeps only its reference
 *  and the server stores the bytes content-addressed (§ Entities and storage). */
export const publishRequestSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('PublishedItem'),
  metadata: z.strictObject({
    kind: z.enum(['scenario', 'level']),
    title: z.string().min(1).max(120),
    titleRu: z.string().min(1).max(120).optional(),
  }),
  author: z.strictObject({ deviceId }).optional(),
  payload: z.strictObject({
    pack: z.strictObject({
      format: z.literal('praxis/pack+zip'),
      bytes: z.number().int().min(1),
      sha256: sha256Hex,
      files: z.array(z.string().min(1)).min(2),
      content: z.string().min(1),
    }),
    run: z.strictObject({
      snapshot: scenarioSchema,
      params: z.record(z.string().min(1), z.union([z.number(), z.boolean(), z.string()])).default({}),
      seed: z.number().int().min(0),
    }),
  }),
});

export type PublishRequest = z.infer<typeof publishRequestSchema>;
export type RatingValue = z.infer<typeof ratingValueSchema>;
export type ProgressUpdate = z.infer<typeof progressUpdateSchema>;

// ---- community-backend § HTTP API ------------------------------------------

const httpMethod = z.enum(['GET', 'POST', 'PUT', 'DELETE']);
const authMode = z.enum(['none', 'device', 'moderator']);
const apiPath = z.string().regex(/^\/[A-Za-z0-9{}._-]*(?:\/[A-Za-z0-9{}._-]*)*$/, 'absolute API path expected');

/** The HTTP API contract (community-backend § HTTP API): methods, request/
 *  response shapes and the closed error catalog with HTTP statuses. */
export const httpApiSchema = z.strictObject({
  apiVersion: z.literal('praxis/v1'),
  kind: z.literal('HttpApi'),
  metadata: z.strictObject({ id: kebab, title: z.string().min(1), version: z.number().int().min(1) }),
  base: z.string().regex(/^\/[a-z0-9/-]*$/, 'API base path expected'),
  endpoints: z
    .array(
      z.strictObject({
        method: httpMethod,
        path: apiPath,
        auth: authMode,
        summary: z.string().min(1),
        query: z.record(z.string().min(1), z.string().min(1)).optional(),
        request: z.string().min(1).optional(),
        responses: z
          .array(z.strictObject({ status: z.number().int().min(200).max(299), type: z.string().min(1) }))
          .min(1),
        errors: z.array(kebab).min(1),
      }),
    )
    .min(1),
  errors: z
    .array(
      z.strictObject({
        code: kebab,
        status: z.number().int().min(400).max(599),
        description: z.string().min(1).optional(),
      }),
    )
    .min(1),
}).superRefine((api, ctx) => {
  const add = (message: string, path: (string | number)[]): void => ctx.addIssue({ code: 'custom', message, path });
  const catalog = new Set(api.errors.map((e) => e.code));
  if (catalog.size !== api.errors.length) add('error catalog codes must be unique', ['errors']);
  const seen = new Set<string>();
  api.endpoints.forEach((ep, i) => {
    const key = `${ep.method} ${ep.path}`;
    if (seen.has(key)) add(`duplicate endpoint ${key}`, ['endpoints', i]);
    seen.add(key);
    ep.errors.forEach((code, j) => {
      if (!catalog.has(code)) add(`error code "${code}" is not in the error catalog`, ['endpoints', i, 'errors', j]);
    });
  });
});

export type PublishedItem = z.infer<typeof publishedItemSchema>;
export type Rating = z.infer<typeof ratingSchema>;
export type HttpApiContract = z.infer<typeof httpApiSchema>;
