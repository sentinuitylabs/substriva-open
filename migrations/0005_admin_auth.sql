-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva internal administrator authentication.
-- Separate from partner_users by design: a Substriva administrator is not a
-- council/land-manager tenant and must never gain partner write capability by
-- virtue of administering onboarding.

CREATE TABLE IF NOT EXISTS substriva_admin_users (
  admin_user_id    TEXT PRIMARY KEY,
  email            TEXT NOT NULL UNIQUE,
  password_hash    TEXT NOT NULL CHECK (password_hash LIKE 'pbkdf2$sha256$%'),
  status           TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  failed_logins    INTEGER NOT NULL DEFAULT 0,
  locked_until     TEXT,
  created_at       TEXT NOT NULL,
  last_login_at    TEXT
);

CREATE TABLE IF NOT EXISTS substriva_admin_sessions (
  admin_session_id TEXT PRIMARY KEY,
  admin_user_id    TEXT NOT NULL REFERENCES substriva_admin_users(admin_user_id) ON DELETE CASCADE,
  token_hash       TEXT NOT NULL UNIQUE,
  issued_at        TEXT NOT NULL,
  expires_at       TEXT NOT NULL,
  revoked_at       TEXT,
  security_context TEXT
);

CREATE INDEX IF NOT EXISTS idx_substriva_admin_sessions_user
  ON substriva_admin_sessions(admin_user_id, expires_at);
