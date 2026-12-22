import { normalizePhone, phoneLast4, type MeResponse, type SessionResponse } from "@ekhaya/shared";
import type { Db } from "./db";
import { ApiError } from "./errors";
import { hmacHex, randomCode, randomToken, sha256Hex, timingSafeEqual } from "./crypto";
import { POLICY } from "./policy";
import type { RateLimiter } from "./ratelimit";
import type { OtpSender } from "./otp";
import { recompute } from "./service";

const DAY = 86_400_000;
export const SESSION_LIFETIME_MS = 180 * DAY;
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;

const iso = (ms: number) => new Date(ms).toISOString();

export function requireSecret(secret: string | undefined): string {
  if (!secret || secret.length < 16) throw new ApiError(500, "misconfigured", "Sign-in is not configured on this server");
  return secret;
}

// --------------------------------------------------------------- sessions ---

async function issueSession(db: Db, userId: string, nowMs: number) {
  const token = randomToken();
  const expiresAt = iso(nowMs + SESSION_LIFETIME_MS);
  await db
    .prepare(`INSERT INTO session (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)`)
    .bind(await sha256Hex(token), userId, iso(nowMs), expiresAt)
    .run();
  return { token, expiresAt };
}

/** Resolve a bearer token to a user. Sessions renew themselves once half their life is used. */
export async function authenticate(db: Db, header: string | undefined, nowMs: number): Promise<{ userId: string; tokenHash: string } | null> {
  const m = /^Bearer (ekh_[A-Za-z0-9_-]{40,64})$/.exec(header ?? "");
  if (!m) return null;
  const tokenHash = await sha256Hex(m[1]!);
  const row = await db
    .prepare(`SELECT user_id, expires_at FROM session WHERE token_hash = ?`)
    .bind(tokenHash)
    .first<{ user_id: string; expires_at: string }>();
  if (!row || row.expires_at <= iso(nowMs)) return null;
  if (Date.parse(row.expires_at) - nowMs < SESSION_LIFETIME_MS / 2) {
    await db.prepare(`UPDATE session SET expires_at = ? WHERE token_hash = ?`).bind(iso(nowMs + SESSION_LIFETIME_MS), tokenHash).run();
  }
  return { userId: row.user_id, tokenHash };
}

export async function revokeSession(db: Db, tokenHash: string) {
  await db.prepare(`DELETE FROM session WHERE token_hash = ?`).bind(tokenHash).run();
}

export async function me(db: Db, userId: string): Promise<MeResponse> {
  const u = await db.prepare(`SELECT phone_last4 FROM app_user WHERE id = ?`).bind(userId).first<{ phone_last4: string | null }>();
  return { anonymous: !u?.phone_last4, phone_last4: u?.phone_last4 ?? null };
}

// -------------------------------------------------------------- anonymous ---

/** Every install starts as an anonymous user so it can work immediately. Phone sign-in comes later. */
export async function createAnonymous(db: Db, nowMs: number): Promise<SessionResponse> {
  const userId = crypto.randomUUID();
  await db.prepare(`INSERT INTO app_user (id, created_at) VALUES (?, ?)`).bind(userId, iso(nowMs)).run();
  const s = await issueSession(db, userId, nowMs);
  return { token: s.token, expires_at: s.expiresAt, user: { anonymous: true, phone_last4: null } };
}

// -------------------------------------------------------------- phone OTP ---

export interface OtpDeps {
  db: Db;
  secret: string;
  limiter: RateLimiter;
  now: () => number;
  sender: OtpSender | null;
}

const phoneKey = (secret: string, e164: string) => hmacHex(secret, `phone:${e164}`);
const codeKey = (secret: string, id: string, code: string) => hmacHex(secret, `otp:${id}:${code}`);

function parsePhone(raw: string): string {
  const p = normalizePhone(raw);
  if (!p) throw new ApiError(422, "invalid_phone", "Enter a valid phone number, for example 7612 3456");
  return p;
}

/** Send a code. The answer is the same whether or not the number already has an account. */
export async function requestOtp(d: OtpDeps, rawPhone: string, ip: string): Promise<{ expires_in_s: number }> {
  const phone = parsePhone(rawPhone);
  const hash = await phoneKey(d.secret, phone);
  await d.limiter.hit(POLICY.otpRequestIp, ip);
  await d.limiter.hit(POLICY.otpRequestPhone, hash);
  if (!d.sender) throw new ApiError(503, "otp_unavailable", "Phone sign-in is not available right now");

  const now = d.now();
  const id = crypto.randomUUID();
  const code = randomCode();
  // A new code replaces any earlier one for this number.
  await d.db.batch([
    d.db.prepare(`UPDATE otp_challenge SET consumed_at = ? WHERE phone_hash = ? AND consumed_at IS NULL`).bind(iso(now), hash),
    d.db
      .prepare(`INSERT INTO otp_challenge (id, phone_hash, code_hash, expires_at, created_at) VALUES (?,?,?,?,?)`)
      .bind(id, hash, await codeKey(d.secret, id, code), iso(now + OTP_TTL_MS), iso(now)),
  ]);
  try {
    await d.sender.send(phone, `Your Ekhaya code is ${code}. It expires in ${OTP_TTL_MS / 60_000} minutes. Do not share it.`);
  } catch (e) {
    console.error("otp send failed", e instanceof Error ? e.message : e);
    await d.db.prepare(`DELETE FROM otp_challenge WHERE id = ?`).bind(id).run();
    throw new ApiError(503, "otp_unavailable", "We could not send the code. Please try again shortly.");
  }
  return { expires_in_s: OTP_TTL_MS / 1000 };
}

/**
 * Check a code and sign in. If this device already has an anonymous account, its addresses and
 * evidence move to the phone's account (joining it when the phone was used before).
 */
export async function verifyOtp(
  d: OtpDeps,
  rawPhone: string,
  code: string,
  current: { userId: string; tokenHash: string } | null,
  ip: string,
): Promise<SessionResponse> {
  const phone = parsePhone(rawPhone);
  const hash = await phoneKey(d.secret, phone);
  await d.limiter.hit(POLICY.otpVerifyIp, ip);
  await d.limiter.hit(POLICY.otpVerifyPhone, hash);
  const now = d.now();
  const wrong = () => new ApiError(400, "invalid_code", "That code is wrong or has expired");

  const ch = await d.db
    .prepare(`SELECT id, code_hash, expires_at FROM otp_challenge WHERE phone_hash = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`)
    .bind(hash)
    .first<{ id: string; code_hash: string; expires_at: string }>();
  if (!ch || ch.expires_at <= iso(now)) throw wrong();

  // Count the guess first and atomically, so parallel guesses cannot exceed the limit.
  const tried = await d.db
    .prepare(`UPDATE otp_challenge SET attempts = attempts + 1 WHERE id = ? AND attempts < ? RETURNING attempts`)
    .bind(ch.id, OTP_MAX_ATTEMPTS)
    .first<{ attempts: number }>();
  if (!tried) throw wrong();
  if (!timingSafeEqual(await codeKey(d.secret, ch.id, code), ch.code_hash)) throw wrong();
  // Single use: only the request that flips consumed_at wins.
  const used = await d.db
    .prepare(`UPDATE otp_challenge SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL RETURNING id`)
    .bind(iso(now), ch.id)
    .first();
  if (!used) throw wrong();

  const existing = await d.db.prepare(`SELECT id FROM app_user WHERE phone_hash = ?`).bind(hash).first<{ id: string }>();
  const currentUser = current
    ? await d.db.prepare(`SELECT id, phone_hash FROM app_user WHERE id = ?`).bind(current.userId).first<{ id: string; phone_hash: string | null }>()
    : null;
  const anon = currentUser && currentUser.phone_hash === null ? currentUser.id : null;

  let userId: string;
  let merged = false;
  if (existing) {
    userId = existing.id;
    if (anon && anon !== userId) {
      await mergeUsers(d.db, anon, userId);
      merged = true;
    }
  } else if (anon) {
    userId = anon; // first sign-in for this phone: attach it to the account already in use
    await d.db.prepare(`UPDATE app_user SET phone_hash = ?, phone_last4 = ? WHERE id = ?`).bind(hash, phoneLast4(phone), userId).run();
  } else {
    userId = crypto.randomUUID();
    await d.db.prepare(`INSERT INTO app_user (id, phone_hash, phone_last4, created_at) VALUES (?,?,?,?)`).bind(userId, hash, phoneLast4(phone), iso(now)).run();
  }

  // A new token for the new standing; the one presented is retired.
  if (current) await revokeSession(d.db, current.tokenHash);
  const s = await issueSession(d.db, userId, now);
  return { token: s.token, expires_at: s.expiresAt, user: { anonymous: false, phone_last4: phoneLast4(phone) }, merged };
}

/** Move everything from one account to another, then remove the emptied account. */
export async function mergeUsers(db: Db, fromId: string, toId: string) {
  await db.batch([
    db.prepare(`UPDATE address SET created_by = ? WHERE created_by = ?`).bind(toId, fromId),
    // If both accounts gave the same evidence (one attestation per person), keep one: the target's.
    db
      .prepare(
        `UPDATE address_event e SET actor_id = ? WHERE e.actor_id = ?
         AND NOT (e.signal = 'attestation' AND EXISTS (
           SELECT 1 FROM address_event x WHERE x.address_id = e.address_id AND x.signal = 'attestation' AND x.actor_id = ?))`,
      )
      .bind(toId, fromId, toId),
    db.prepare(`DELETE FROM address_event WHERE actor_id = ?`).bind(fromId),
    // Nobody can vouch for their own address, even after two accounts become one.
    db
      .prepare(
        `DELETE FROM address_event WHERE actor_id = ? AND signal IN ('attestation','landmark_match')
         AND address_id IN (SELECT id FROM address WHERE created_by = ?)`,
      )
      .bind(toId, toId),
    db.prepare(`DELETE FROM session WHERE user_id = ?`).bind(fromId),
    db.prepare(`DELETE FROM app_user WHERE id = ?`).bind(fromId),
  ]);
  const touched = await db
    .prepare(`SELECT id, created_by FROM address WHERE created_by = ? OR id IN (SELECT address_id FROM address_event WHERE actor_id = ?)`)
    .bind(toId, toId)
    .all<{ id: string; created_by: string | null }>();
  for (const a of touched.results) await recompute(db, a.id, a.created_by);
}
