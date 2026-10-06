// Storage — community-backend § Entities and storage. Two stores per the spec:
// one logical relational database (SQLite via node:sqlite: items, ratings,
// progress, device tokens, moderation audit log) and an object store for
// ExtensionPack blobs, content-addressed by sha256 (immutable; garbage
// collection is only allowed after no item references the hash — v1 never
// collects). The rating aggregate is denormalized per item and updated
// transactionally with the rating write. `internal` on fault means "no partial
// writes are visible" (§ HTTP API): row mutations run in single transactions
// and blobs land via write-temp + rename.

import { renameSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Scenario } from '@praxis/schema';
import { sha256Hex } from './util.js';

/** The published run — the triple of simulation-engine § Determinism contract. */
export interface RunTriple {
  snapshot: Scenario;
  params: Record<string, number | boolean | string>;
  seed: number;
}

export interface ItemRow {
  id: string;
  kind: 'scenario' | 'level';
  title: string;
  titleRu?: string;
  createdAt: string;
  deviceId: string;
  packBytes: number;
  packSha256: string;
  packFiles: string[];
  run: RunTriple;
  hidden: boolean;
  ratingSum: number;
  ratingCount: number;
}

export interface ProgressRow {
  deviceId: string;
  levelId: string;
  solved: boolean;
  solvedAt?: string;
  updatedAt: string;
}

export interface AuditEntry {
  itemId: string;
  action: 'hide' | 'unhide';
  reason: string;
  at: string;
}

export class CommunityStore {
  readonly db: DatabaseSync;
  readonly blobsDir: string;

  constructor(opts: { dbPath: string; blobsDir: string }) {
    mkdirSync(opts.blobsDir, { recursive: true });
    this.blobsDir = opts.blobsDir;
    this.db = new DatabaseSync(opts.dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS devices (
        device_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        title_ru TEXT,
        created_at TEXT NOT NULL,
        device_id TEXT NOT NULL,
        pack_bytes INTEGER NOT NULL,
        pack_sha256 TEXT NOT NULL,
        pack_files TEXT NOT NULL,
        run_json TEXT NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0,
        rating_sum INTEGER NOT NULL DEFAULT 0,
        rating_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS ratings (
        item_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        value INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (item_id, device_id)
      );
      CREATE TABLE IF NOT EXISTS progress (
        device_id TEXT NOT NULL,
        level_id TEXT NOT NULL,
        solved INTEGER NOT NULL,
        solved_at TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (device_id, level_id)
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL,
        action TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS quota_events (
        subject TEXT NOT NULL,
        kind TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS quota_subject_kind ON quota_events (subject, kind, at);
    `);
  }

  close(): void {
    this.db.close();
  }

  // ---- devices (§ Identification) ------------------------------------------

  createDevice(deviceId: string, tokenHash: string, createdAt: string): void {
    this.db.prepare('INSERT INTO devices (device_id, token_hash, created_at) VALUES (?, ?, ?)').run(deviceId, tokenHash, createdAt);
  }

  /** The device owning a token hash, or null (unknown token). */
  deviceIdByTokenHash(tokenHash: string): string | null {
    const row = this.db.prepare('SELECT device_id FROM devices WHERE token_hash = ?').get(tokenHash) as { device_id?: string } | undefined;
    return row?.device_id ?? null;
  }

  // ---- items (§ HTTP API POST /items) --------------------------------------

  /** Stores the ExtensionPack blob content-addressed and inserts the item row. */
  publishItem(
    row: Omit<ItemRow, 'hidden' | 'ratingSum' | 'ratingCount'>,
    blob: Uint8Array,
  ): void {
    if (sha256Hex(blob) !== row.packSha256) throw new Error('blob does not match its content address');
    this.writeBlob(row.packSha256, blob);
    this.db
      .prepare(
        `INSERT INTO items (id, kind, title, title_ru, created_at, device_id, pack_bytes, pack_sha256, pack_files, run_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.kind,
        row.title,
        row.titleRu ?? null,
        row.createdAt,
        row.deviceId,
        row.packBytes,
        row.packSha256,
        JSON.stringify(row.packFiles),
        JSON.stringify(row.run),
      );
  }

  getItem(id: string): ItemRow | null {
    const row = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToItem(row) : null;
  }

  listItems(opts: { kind?: 'scenario' | 'level'; sort: 'recent' | 'rating'; offset: number; limit: number }): {
    rows: ItemRow[];
    total: number;
  } {
    const where = opts.kind ? 'WHERE hidden = 0 AND kind = ?' : 'WHERE hidden = 0';
    const args: (string | number)[] = opts.kind ? [opts.kind] : [];
    const order =
      opts.sort === 'rating'
        ? 'ORDER BY (CASE WHEN rating_count = 0 THEN 0.0 ELSE rating_sum * 1.0 / rating_count END) DESC, rating_count DESC, created_at DESC, id DESC'
        : 'ORDER BY created_at DESC, id DESC';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM items ${where}`).get(...args) as { n: number }
    ).n;
    const rows = this.db
      .prepare(`SELECT * FROM items ${where} ${order} LIMIT ? OFFSET ?`)
      .all(...args, opts.limit, opts.offset) as Record<string, unknown>[];
    return { rows: rows.map(rowToItem), total };
  }

  // ---- ratings (§ HTTP API POST /items/{id}/rate) ---------------------------

  /** Upserts the device's rating and recomputes the aggregate in one transaction (§ 2). */
  upsertRating(itemId: string, deviceId: string, value: number, updatedAt: string): { value: number; count: number } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO ratings (item_id, device_id, value, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (item_id, device_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .run(itemId, deviceId, value, updatedAt);
      const agg = this.db
        .prepare('SELECT COALESCE(SUM(value), 0) AS s, COUNT(*) AS c FROM ratings WHERE item_id = ?')
        .get(itemId) as { s: number; c: number };
      this.db.prepare('UPDATE items SET rating_sum = ?, rating_count = ? WHERE id = ?').run(agg.s, agg.c, itemId);
      this.db.exec('COMMIT');
      return { value: agg.c > 0 ? agg.s / agg.c : 0, count: agg.c };
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---- progress (§ HTTP API /progress) -------------------------------------

  listProgress(deviceId: string): ProgressRow[] {
    const rows = this.db
      .prepare('SELECT * FROM progress WHERE device_id = ? ORDER BY level_id')
      .all(deviceId) as Record<string, unknown>[];
    return rows.map(rowToProgress);
  }

  putProgress(row: ProgressRow): void {
    this.db
      .prepare(
        `INSERT INTO progress (device_id, level_id, solved, solved_at, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (device_id, level_id) DO UPDATE SET solved = excluded.solved, solved_at = excluded.solved_at, updated_at = excluded.updated_at`,
      )
      .run(row.deviceId, row.levelId, row.solved ? 1 : 0, row.solvedAt ?? null, row.updatedAt);
  }

  // ---- moderation (§ Moderation) ------------------------------------------

  /** Hiding only, never deletion; every action lands in the append-only audit log. */
  setHidden(itemId: string, hidden: boolean, reason: string, at: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE items SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, itemId);
      this.db
        .prepare('INSERT INTO audit_log (item_id, action, reason, at) VALUES (?, ?, ?, ?)')
        .run(itemId, hidden ? 'hide' : 'unhide', reason, at);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  auditLog(): AuditEntry[] {
    const rows = this.db.prepare('SELECT item_id, action, reason, at FROM audit_log ORDER BY seq').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      itemId: String(r.item_id),
      action: r.action === 'hide' ? 'hide' : 'unhide',
      reason: String(r.reason ?? ''),
      at: String(r.at),
    }));
  }

  // ---- per-device quotas (§ Limits) ---------------------------------------

  /** Successful operations of `kind` by `subject` within the current 24 h window. */
  quotaUsed(subject: string, kind: string, windowStart: string): number {
    return (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM quota_events WHERE subject = ? AND kind = ? AND at >= ?')
        .get(subject, kind, windowStart) as { n: number }
    ).n;
  }

  recordQuota(subject: string, kind: string, at: string): void {
    this.db.prepare('INSERT INTO quota_events (subject, kind, at) VALUES (?, ?, ?)').run(subject, kind, at);
  }

  // ---- object storage for ExtensionPack blobs (§ 2) ------------------------

  /** Content-addressed, immutable: a blob is written once, later writes are no-ops. */
  writeBlob(sha256: string, bytes: Uint8Array): void {
    const path = join(this.blobsDir, sha256);
    if (existsSync(path)) return;
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(tmp, bytes);
    renameSync(tmp, path);
  }

  hasBlob(sha256: string): boolean {
    return existsSync(join(this.blobsDir, sha256));
  }
}

function rowToItem(row: Record<string, unknown>): ItemRow {
  const run = JSON.parse(String(row.run_json)) as RunTriple;
  const titleRu = row.title_ru == null ? undefined : String(row.title_ru);
  return {
    id: String(row.id),
    kind: row.kind === 'level' ? 'level' : 'scenario',
    title: String(row.title),
    ...(titleRu !== undefined ? { titleRu } : {}),
    createdAt: String(row.created_at),
    deviceId: String(row.device_id),
    packBytes: Number(row.pack_bytes),
    packSha256: String(row.pack_sha256),
    packFiles: JSON.parse(String(row.pack_files)) as string[],
    run,
    hidden: Number(row.hidden) !== 0,
    ratingSum: Number(row.rating_sum),
    ratingCount: Number(row.rating_count),
  };
}

function rowToProgress(row: Record<string, unknown>): ProgressRow {
  const solvedAt = row.solved_at == null ? undefined : String(row.solved_at);
  return {
    deviceId: String(row.device_id),
    levelId: String(row.level_id),
    solved: Number(row.solved) !== 0,
    ...(solvedAt !== undefined ? { solvedAt } : {}),
    updatedAt: String(row.updated_at),
  };
}
