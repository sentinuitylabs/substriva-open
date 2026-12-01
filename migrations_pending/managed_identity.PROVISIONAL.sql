-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva 0008 (bootstrap) / live PROVISIONAL 0004 - managed institutional identity.
-- The production filename/number is PROVISIONAL until the remote migration list
-- is confirmed. The SQL is identical in both chains.
--
-- WHY A TABLE REBUILD. partner_users carried
--     CHECK (status <> 'ACTIVE' OR password_hash IS NOT NULL)
-- and the already-applied publication triggers (0006 / live 0002) require
-- partner_users.status = 'ACTIVE'. An identity authenticated by Cloudflare
-- Access has no Substriva password, so it could never publish except by
-- storing a fake credential. SQLite cannot drop a CHECK, so the table is
-- rebuilt under the SAME NAME with the SAME user_id values. Every foreign key
-- and every trigger that names partner_users keeps resolving.
--
-- FAIL-CLOSED PREFLIGHT. The migration aborts (and D1 rolls the file back)
-- unless the database is exactly the expected starting schema: partner_users
-- with precisely its 12 password-era columns, plus the 0006 ledger and 0007
-- registry. A second application, an unexpected extra/missing column, or a
-- database that never received 0006/0007 all stop here, before any change.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE _preflight_managed_identity (ok INTEGER NOT NULL CHECK (ok = 1));
INSERT INTO _preflight_managed_identity (ok) SELECT (
      (SELECT COUNT(*) FROM pragma_table_info('partner_users')) = 12
  AND (SELECT COUNT(*) FROM pragma_table_info('partner_users') WHERE name IN (
        'user_id','organisation_id','email','password_hash','role','status','email_verified_at',
        'mfa_enabled','mfa_secret_hash','failed_logins','locked_until','created_at')) = 12
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'events_org_publisher_scope')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'partner_publisher_grants')
  AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'source_registry')
  AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'partner_identities'));
DROP TABLE _preflight_managed_identity;

-- 1. Hold the existing rows (explicit columns).
CREATE TABLE partner_users__hold AS
SELECT user_id, organisation_id, email, password_hash, role, status, email_verified_at,
       mfa_enabled, mfa_secret_hash, failed_logins, locked_until, created_at
FROM partner_users;

-- 2. Drop and recreate under the same name. A table rename is deliberately not
--    used: SQLite re-parses every trigger on rename, and three 0006 triggers
--    name partner_users. Child references (sessions, submissions, publisher
--    grants) are deferred and re-satisfied by step 3 in this same transaction.
DROP TABLE partner_users;

CREATE TABLE partner_users (
  user_id           TEXT PRIMARY KEY,
  organisation_id   TEXT NOT NULL REFERENCES partner_organisations (organisation_id),
  email             TEXT NOT NULL UNIQUE,
  password_hash     TEXT
                    CHECK (password_hash IS NULL OR password_hash LIKE 'pbkdf2$sha256$%'),
  role              TEXT NOT NULL
                    CHECK (role IN ('ORG_ADMIN','CONTRIBUTOR','REVIEWER','READ_ONLY')),
  status            TEXT NOT NULL DEFAULT 'INVITED'
                    CHECK (status IN ('INVITED','ACTIVE','SUSPENDED')),
  email_verified_at TEXT,
  mfa_enabled       INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0,1)),
  mfa_secret_hash   TEXT,
  failed_logins     INTEGER NOT NULL DEFAULT 0,
  locked_until      TEXT,
  created_at        TEXT NOT NULL,
  auth_method       TEXT NOT NULL DEFAULT 'LEGACY_PASSWORD'
                    CHECK (auth_method IN ('LEGACY_PASSWORD','MANAGED_ACCESS')),
  -- A managed identity never holds a Substriva credential of any kind.
  CHECK (auth_method <> 'MANAGED_ACCESS' OR (password_hash IS NULL AND mfa_secret_hash IS NULL)),
  -- An active legacy account still has a password (the original guarantee);
  -- an active managed account is authenticated upstream instead.
  CHECK (status <> 'ACTIVE' OR auth_method = 'MANAGED_ACCESS' OR password_hash IS NOT NULL)
);

-- 3. Restore every row unchanged; every pre-existing account is LEGACY_PASSWORD.
INSERT INTO partner_users
      (user_id, organisation_id, email, password_hash, role, status, email_verified_at,
       mfa_enabled, mfa_secret_hash, failed_logins, locked_until, created_at, auth_method)
SELECT user_id, organisation_id, email, password_hash, role, status, email_verified_at,
       mfa_enabled, mfa_secret_hash, failed_logins, locked_until, created_at, 'LEGACY_PASSWORD'
FROM partner_users__hold;

DROP TABLE partner_users__hold;
CREATE INDEX IF NOT EXISTS idx_users_org ON partner_users (organisation_id, status);

-- An account's authentication method is fixed at creation: a legacy password
-- identity can never be converted into a managed one (or back).
CREATE TRIGGER IF NOT EXISTS users_auth_method_immutable BEFORE UPDATE OF auth_method ON partner_users
WHEN NEW.auth_method IS NOT OLD.auth_method
BEGIN SELECT RAISE(ABORT, 'auth_method is immutable; create a new managed account instead'); END;

-- ---------------------------------------------------------------------------
-- External identity bindings: (provider, issuer, subject) -> one user.
-- Email is recorded for audit; it is never the lookup key.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partner_identities (
  identity_id     TEXT PRIMARY KEY CHECK (identity_id LIKE 'idn_%'),
  user_id         TEXT NOT NULL REFERENCES partner_users (user_id),
  provider        TEXT NOT NULL CHECK (provider IN ('CLOUDFLARE_ACCESS')),
  issuer          TEXT NOT NULL CHECK (issuer LIKE 'https://%'),
  subject         TEXT NOT NULL CHECK (length(trim(subject)) > 0),
  verified_email  TEXT,
  bound_by        TEXT NOT NULL,
  bound_at        TEXT NOT NULL,
  UNIQUE (provider, issuer, subject)
);
CREATE INDEX IF NOT EXISTS idx_identities_user ON partner_identities (user_id);

CREATE TABLE IF NOT EXISTS partner_identity_revocations (
  identity_id     TEXT PRIMARY KEY REFERENCES partner_identities (identity_id),
  revoked_by      TEXT NOT NULL,
  revoked_at      TEXT NOT NULL,
  reason          TEXT NOT NULL CHECK (length(trim(reason)) > 0)
);

CREATE TRIGGER IF NOT EXISTS identities_managed_only BEFORE INSERT ON partner_identities
WHEN NOT EXISTS (SELECT 1 FROM partner_users u WHERE u.user_id = NEW.user_id AND u.auth_method = 'MANAGED_ACCESS')
BEGIN SELECT RAISE(ABORT, 'an external identity may only bind to a MANAGED_ACCESS user'); END;
CREATE TRIGGER IF NOT EXISTS identities_no_update BEFORE UPDATE ON partner_identities
BEGIN SELECT RAISE(ABORT, 'identity bindings are append-only; revoke and bind anew'); END;
CREATE TRIGGER IF NOT EXISTS identities_no_delete BEFORE DELETE ON partner_identities
BEGIN SELECT RAISE(ABORT, 'identity bindings are append-only'); END;
CREATE TRIGGER IF NOT EXISTS identity_revocations_no_update BEFORE UPDATE ON partner_identity_revocations
BEGIN SELECT RAISE(ABORT, 'identity revocations are append-only'); END;
CREATE TRIGGER IF NOT EXISTS identity_revocations_no_delete BEFORE DELETE ON partner_identity_revocations
BEGIN SELECT RAISE(ABORT, 'identity revocations are append-only'); END;

CREATE VIEW IF NOT EXISTS active_identities AS
  SELECT i.* FROM partner_identities i
  WHERE NOT EXISTS (SELECT 1 FROM partner_identity_revocations r WHERE r.identity_id = i.identity_id);

-- ---------------------------------------------------------------------------
-- Review workflow: separation of duties and immutability, in the database.
-- ---------------------------------------------------------------------------
CREATE TRIGGER IF NOT EXISTS submissions_reviewer_not_submitter BEFORE UPDATE OF reviewed_by ON partner_submissions
WHEN NEW.reviewed_by IS NOT NULL AND NEW.reviewed_by = NEW.submitted_by
BEGIN SELECT RAISE(ABORT, 'a submission cannot be reviewed by the person who submitted it'); END;
CREATE TRIGGER IF NOT EXISTS submissions_published_immutable BEFORE UPDATE ON partner_submissions
WHEN OLD.stage = 'PUBLISHED'
BEGIN SELECT RAISE(ABORT, 'a published submission version is immutable; submit a new version'); END;
CREATE TRIGGER IF NOT EXISTS submissions_no_delete BEFORE DELETE ON partner_submissions
BEGIN SELECT RAISE(ABORT, 'submissions are append-only; withdraw instead'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON partner_audit_log
BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON partner_audit_log
BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;
