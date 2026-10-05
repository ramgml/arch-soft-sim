# Praxis — Community Backend

**Status:** normative, Phase 4. The community backend is the **only** backend in Praxis and it exists only in Phase 4 ([architecture.md](architecture.md) § Roadmap): it implements the three Phase 4 services of the target repository layout — progress saving, scenario sharing, ratings ([architecture.md](architecture.md) § Target repository layout).
**Scope:** the HTTP API, the persisted entities, device identification, moderation and limits of the community service. Entity schemas: [data-model.md](data-model.md) § Community entities; reproducibility of published runs: [simulation-engine.md](simulation-engine.md) § Determinism contract and [architecture.md](architecture.md) § Determinism & sharing.

The key words **MUST**, **MUST NOT**, **SHOULD**, **MAY** are per RFC 2119. Sizes use `KiB` = 1024 bytes; timestamps are RFC 3339 UTC.

---

## 1. Role in Phase 4

The backend is additive: the SPA stays fully self-sufficient without it (Phases 1–3 ship no backend at all) and every community feature degrades gracefully — a client without a device token can still build, run and share via shareable URLs. The backend adds persistence and exchange on top:

- **scenario sharing** — publish a scenario or a level; list and get what others published;
- **ratings** — one rating per device per item, aggregate derived;
- **progress saving** — per-level progress survives across devices of the same anonymous identity.

Publication is aligned with [architecture.md](architecture.md) § Determinism & sharing: what is published is the **triple (scenario snapshot, parameter overrides, `seed`)** — the same triple a shareable URL encodes, so a published run reproduces bit-for-bit on any machine ([simulation-engine.md](simulation-engine.md) § Determinism contract). The publishable content additionally travels as an **ExtensionPack blob** ([data-model.md](data-model.md) § Extension packs) so a published level imports through the existing pack pipeline without a special case.

The backend NEVER runs simulation code and NEVER derives metrics: it stores, lists and moderates opaque content. All validation of a published payload is structural (§ HTTP API) plus the client-side validation the authoring UI already performs ([data-model.md](data-model.md) § Validation rules).

---

## 2. Entities and storage

Persisted entities:

- `PublishedItem` and `Rating` — defined normatively in [data-model.md](data-model.md) § Community entities (metadata + ExtensionPack blob + the published run triple; rating value 1..5);
- `ProgressRecord` — `{ deviceId, levelId, solved: bool, solvedAt?: timestamp, updatedAt: timestamp }`, at most one record per (device, level); `levelId` is a level id of [data-model.md](data-model.md) § Scenario schema (core or `<packId>/<levelId>`);
- `DeviceToken` — § Identification;
- moderation audit log — § Moderation.

Storage requirements:

- **Relational store** (one logical database) for items, ratings, progress, device tokens and the audit log. The rating aggregate (`average`, `count`) MAY be denormalized per item but MUST be updated transactionally with the rating write.
- **Object storage** for ExtensionPack blobs — content-addressed by `sha256`: a blob is immutable and MUST be garbage-collected only after no item references its hash.
- Published items are immutable in v1 (publishing a revision = a new item). The only mutable fields are the moderation state (§ Moderation) and the rating aggregate.

---

## 3. Identification

Identity is an **anonymous device token** — no accounts, no e-mail, no personal data:

- `POST /devices` issues a `DeviceCredentials` pair: a `deviceId` (`dev_` + lowercase hex) and a secret `token` — an opaque bearer credential with ≥ 128 bits of entropy.
- The token authenticates `auth: device` endpoints via `Authorization: Bearer <token>` over HTTPS only. The server MUST store only a hash of the token; the plaintext exists only on the device.
- The device identity owns the device's items, ratings and progress records and carries the per-device quotas (§ Limits). Items, ratings and progress MUST NOT contain personal data; `deviceId` values are pseudonymous and MUST NOT be derived from any hardware or account identifier.
- There is no recovery: a lost token loses access to the device's data. This is a deliberate property of anonymous identity, not a gap.
- `auth: moderator` is a separate credential class (deployment-defined: static moderator tokens or an internal role). Moderator credentials MUST NOT be obtainable through `POST /devices`.

---

## 4. HTTP API

REST/JSON over HTTPS. Base path `/api/v1`; request and response bodies are UTF-8 JSON. Item ids are ULIDs; every non-2xx response body is the error envelope:

```json
{ "error": { "code": "validation-failed", "message": "…", "details": { "path": "payload.run.seed" } } }
```

The endpoint list and the closed error catalog below are machine-checkable (`kind: HttpApi`, contract schema in `packages/schema/src/community.ts`): methods come from the closed set `GET | POST | PUT | DELETE`, and every endpoint's `errors` list MUST reference catalog codes.

```yaml
apiVersion: praxis/v1
kind: HttpApi
metadata:
  id: community-backend
  title: "Community backend HTTP API"
  version: 1
base: /api/v1
endpoints:
  - method: POST
    path: /devices
    auth: none
    summary: "Issue an anonymous device token"
    responses:
      - { status: 201, type: DeviceCredentials }
    errors: [rate-limited]
  - method: POST
    path: /items
    auth: device
    summary: "Publish a scenario or a level"
    request: PublishedItem
    responses:
      - { status: 201, type: PublishedItem }
    errors: [unauthorized, validation-failed, payload-too-large, rate-limited]
  - method: GET
    path: /items
    auth: none
    summary: "List visible items (scenarios and levels)"
    query: { kind: "scenario|level", sort: "recent|rating", cursor: string, limit: int }
    responses:
      - { status: 200, type: ItemPage }
    errors: [bad-request]
  - method: GET
    path: /items/{id}
    auth: none
    summary: "Get one item with its ExtensionPack blob and published run"
    responses:
      - { status: 200, type: PublishedItem }
    errors: [not-found, item-hidden]
  - method: POST
    path: /items/{id}/rate
    auth: device
    summary: "Rate an item (upsert: one rating per device per item)"
    request: RatingValue
    responses:
      - { status: 200, type: RatingAggregate }
    errors: [unauthorized, not-found, item-hidden, validation-failed, rate-limited]
  - method: GET
    path: /progress
    auth: device
    summary: "List my progress records"
    responses:
      - { status: 200, type: ProgressList }
    errors: [unauthorized]
  - method: PUT
    path: /progress/{levelId}
    auth: device
    summary: "Save progress for a level (upsert)"
    request: ProgressRecord
    responses:
      - { status: 200, type: ProgressRecord }
    errors: [unauthorized, validation-failed, rate-limited]
  - method: POST
    path: /mod/items/{id}/hide
    auth: moderator
    summary: "Hide an item (moderation)"
    responses:
      - { status: 200, type: PublishedItem }
    errors: [unauthorized, forbidden, not-found]
  - method: POST
    path: /mod/items/{id}/unhide
    auth: moderator
    summary: "Unhide an item (moderation)"
    responses:
      - { status: 200, type: PublishedItem }
    errors: [unauthorized, forbidden, not-found]
errors:
  - { code: bad-request, status: 400, description: "Malformed request (bad JSON, bad query)" }
  - { code: unauthorized, status: 401, description: "Missing or invalid device/moderator token" }
  - { code: forbidden, status: 403, description: "Authenticated but not allowed (e.g. device token on a moderator endpoint)" }
  - { code: not-found, status: 404, description: "Unknown item or level id" }
  - { code: item-hidden, status: 403, description: "Item is hidden by moderation" }
  - { code: payload-too-large, status: 413, description: "Request body or ExtensionPack blob exceeds the size limits" }
  - { code: validation-failed, status: 422, description: "Payload is structurally invalid or violates a limit" }
  - { code: rate-limited, status: 429, description: "Per-device quota exhausted (§ Limits)" }
  - { code: internal, status: 500, description: "Server fault; no partial writes are visible" }
```

Request/response type names (the ones not being entities of [data-model.md](data-model.md) § Community entities):

- `DeviceCredentials` — `{ deviceId, token }` (§ Identification).
- `RatingValue` — `{ value: 1..5 }`.
- `ItemPage` — `{ items: [PublishedItem summary], nextCursor: string | null }`; a summary carries `metadata`, `author`, the rating aggregate and `moderation`, but not `payload`.
- `RatingAggregate` — `{ value: float, count: int }`, the derived average over all ratings of the item.
- `ProgressRecord` / `ProgressList` — § Entities and storage; `ProgressList` is `{ items: [ProgressRecord] }`.

Endpoint semantics:

- **`POST /items`** — the body is a `PublishedItem` without server fields: `metadata.id`, `metadata.createdAt` and `moderation` are assigned by the server. The server MUST reject with `validation-failed` unless: the `payload.pack` blob opens as a zip whose `pack.yaml` passes the ExtensionPack schema ([data-model.md](data-model.md) § Extension packs), the blob contains the `payload.run.snapshot` document among its files, and `payload.run` is a complete triple (snapshot + params + seed). Sizes: § Limits.
- **`GET /items`** — lists visible (not hidden) items, both scenarios and levels; `cursor` pagination, `limit` default 20. `sort: recent` orders by `metadata.createdAt` descending; `sort: rating` orders by the rating aggregate descending, ties broken by recency.
- **`GET /items/{id}`** — returns the full item including `payload` (the blob reference and the triple). A hidden item yields `item-hidden` for non-moderator callers (§ Moderation).
- **`POST /items/{id}/rate`** — upserts the caller's rating of the item and returns the recomputed aggregate; rating a hidden item yields `item-hidden`.
- **`PUT /progress/{levelId}`** — upserts the caller's `ProgressRecord` for the level; `GET /progress` returns only the caller's own records. Progress is private to the device identity — there is no public progress API in v1.
- **`POST /mod/items/{id}/hide` / `/unhide`** — § Moderation.

The error catalog is **closed** for v1: an error response MUST carry one of the catalog codes; unknown codes are a server conformance bug.

---

## 5. Moderation

Basic moderation is **hiding**, not deletion:

- A hidden item is excluded from `GET /items`; `GET /items/{id}` and `POST /items/{id}/rate` on a hidden item yield `item-hidden` for non-moderator callers. Moderator callers see and can unhide it.
- `hide`/`unhide` require `auth: moderator` and MUST be recorded in an append-only audit log: `{ itemId, action, reason, at }`.
- There is no hard deletion in v1: nothing is destroyed, hidden content stays auditable and unhideable. Take-down of illegal content is an out-of-band operational procedure (drop the blob and the row), not an API surface.

---

## 6. Limits

| What | Limit | On breach |
|---|---|---|
| request body of `POST /items` | ≤ 300 KiB | `payload-too-large` (413) |
| ExtensionPack blob (`payload.pack.bytes`) | ≤ 256 KiB (262 144 bytes) | `payload-too-large` (413) |
| `payload.run.snapshot` serialized | ≤ 64 KiB (65 536 bytes) | `validation-failed` (422) |
| `metadata.title` / `metadata.titleRu` | ≤ 120 chars | `validation-failed` (422) |
| rating `value` | integer 1..5 | `validation-failed` (422) |
| `GET /items` page size (`limit`) | ≤ 100 | `bad-request` (400) |
| publishes per device | ≤ 20 per 24 h | `rate-limited` (429) |
| ratings per device | ≤ 100 per 24 h | `rate-limited` (429) |
| progress writes per device | ≤ 200 per 24 h | `rate-limited` (429) |

Limits are normative and identical on every conforming deployment; a deployment MAY set lower quotas (announced in its `429` message) but MUST NOT exceed the size limits above.
