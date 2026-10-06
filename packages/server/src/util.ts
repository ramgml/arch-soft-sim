// Server-side identity and time primitives — community-backend § Identification
// and § HTTP API (RFC 3339 UTC timestamps, ULID item ids).

import { createHash, randomBytes } from 'node:crypto';

/** RFC 3339 UTC, second precision (community-backend § HTTP API). */
export function nowIso(at: Date = new Date()): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Item id: Crockford base32 ULID — 10 chars of ms time + 16 chars of randomness. */
export function ulid(now: number = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32]! + time;
    t = Math.floor(t / 32);
  }
  const rnd = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += CROCKFORD[rnd[i]! % 32]!;
  return time + rand;
}

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Anonymous device id — `dev_` + 16 lowercase hex (community-backend § Identification). */
export function newDeviceId(): string {
  return `dev_${randomBytes(8).toString('hex')}`;
}

/** Opaque bearer token, 256 bits of entropy (§ Identification requires ≥ 128). */
export function newDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Start of the rolling 24 h quota window as an RFC 3339 timestamp (§ Limits). */
export function dayWindowStart(at: Date = new Date()): string {
  return nowIso(new Date(at.getTime() - 24 * 60 * 60 * 1000));
}
