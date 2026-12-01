-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva deployment-environment marker. NOT a schema migration: written ONCE into a non-production D1
-- database by deploy/staging/Deploy-SubstrivaStaging.ps1 (value 'staging'), or by local test harnesses
-- (value 'local'). Production is never marked by this tooling.
--
-- A deployment that declares SUBSTRIVA_ENV refuses every data request unless its bound database carries the
-- same value here (src/institution/guards.ts). The row is immutable once written.
CREATE TABLE IF NOT EXISTS _substriva_environment (
  key     TEXT PRIMARY KEY CHECK (key = 'environment'),
  value   TEXT NOT NULL CHECK (value IN ('staging', 'local')),
  set_at  TEXT NOT NULL,
  set_by  TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS substriva_environment_no_update BEFORE UPDATE ON _substriva_environment
BEGIN SELECT RAISE(ABORT, 'the environment marker is immutable'); END;
CREATE TRIGGER IF NOT EXISTS substriva_environment_no_delete BEFORE DELETE ON _substriva_environment
BEGIN SELECT RAISE(ABORT, 'the environment marker is immutable'); END;
INSERT OR IGNORE INTO _substriva_environment (key, value, set_at, set_by)
VALUES ('environment', '__SUBSTRIVA_ENV__', '__SET_AT__', '__SET_BY__');
