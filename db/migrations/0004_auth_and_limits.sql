-- M4 hardening: users, sessions, phone sign-in codes and rate limit counters.
--
-- address.created_by and address_event.actor_id now hold app_user.id values.
-- Phone numbers are never stored in the clear: only a keyed hash (for lookup) and the last four digits (for display).

CREATE TABLE app_user (
  id           TEXT PRIMARY KEY,                -- opaque, server generated
  phone_hash   TEXT UNIQUE,                     -- HMAC of the E.164 number; NULL for an anonymous user
  phone_last4  TEXT,
  created_at   TEXT NOT NULL,
  CHECK ((phone_hash IS NULL) = (phone_last4 IS NULL))
);

CREATE TABLE session (
  token_hash   TEXT PRIMARY KEY,                -- sha256 of the bearer token; the token itself is never stored
  user_id      TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL
);
CREATE INDEX idx_session_user ON session(user_id);

-- One row per code sent. The code is stored as a keyed hash and burns after 5 wrong guesses.
CREATE TABLE otp_challenge (
  id           TEXT PRIMARY KEY,
  phone_hash   TEXT NOT NULL,
  code_hash    TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  consumed_at  TEXT
);
CREATE INDEX idx_otp_phone ON otp_challenge(phone_hash, created_at);

-- Fixed-window counters. key = '<policy>:<subject>', window_start = unix seconds.
CREATE TABLE rate_limit (
  key          TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
) WITHOUT ROWID;
