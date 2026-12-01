-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Reconstructed from hashed production D1 schema export.
-- Recovery artefact: do not apply remotely without review.

CREATE TABLE source_licences (
  licence_id                 TEXT PRIMARY KEY CHECK (licence_id LIKE 'lic_%'),
  licence_name               TEXT NOT NULL CHECK (length(trim(licence_name)) > 0),
  licence_url                TEXT CHECK (licence_url IS NULL OR licence_url LIKE 'https://%'),
  terms_sha256               TEXT CHECK (terms_sha256 IS NULL OR (length(terms_sha256) = 64 AND terms_sha256 NOT GLOB '*[^0-9a-f]*')),
  attribution_text           TEXT,
  redistribution_status      TEXT NOT NULL CHECK (redistribution_status IN ('ALLOWED','RESTRICTED','UNKNOWN')),
  derivatives_status         TEXT NOT NULL CHECK (derivatives_status IN ('ALLOWED','RESTRICTED','UNKNOWN')),
  commercial_use_status      TEXT NOT NULL CHECK (commercial_use_status IN ('ALLOWED','RESTRICTED','UNKNOWN')),
  reviewed_at                TEXT NOT NULL,
  reviewed_by                TEXT NOT NULL,
  actor_kind                 TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  notes                      TEXT
);

CREATE TABLE source_registry (
  source_id                  TEXT PRIMARY KEY CHECK (source_id LIKE 'src_%'),
  source_title               TEXT NOT NULL CHECK (length(trim(source_title)) > 0),
  source_kind                TEXT NOT NULL CHECK (source_kind IN (
                               'OFFICIAL_DATASET','OFFICIAL_DOCUMENT','PUBLIC_RECORD','PARTNER_SUPPLIED',
                               'THIRD_PARTY_REFERENCE','MANUAL_RESEARCH')),
  publisher_name             TEXT NOT NULL CHECK (length(trim(publisher_name)) > 0),
  publisher_organisation_id  TEXT REFERENCES partner_organisations (organisation_id),
  canonical_url              TEXT CHECK (canonical_url IS NULL OR canonical_url LIKE 'https://%'),
  jurisdiction               TEXT,
  access_method              TEXT NOT NULL CHECK (access_method IN (
                               'API','DOWNLOAD','WEB_PAGE','FEED','EMAIL','PARTNER_PORTAL','MANUAL')),
  update_cadence             TEXT NOT NULL CHECK (update_cadence IN (
                               'EVENT_DRIVEN','DAILY','WEEKLY','MONTHLY','QUARTERLY','ANNUAL','IRREGULAR','STATIC','UNKNOWN')),
  licence_id                 TEXT REFERENCES source_licences (licence_id),
  rights_summary             TEXT NOT NULL CHECK (length(trim(rights_summary)) > 0),
  source_status              TEXT NOT NULL CHECK (source_status IN ('ACTIVE','PAUSED','RETIRED','UNVERIFIED')),
  originating_source_id      TEXT,
  first_registered_at        TEXT NOT NULL,
  registered_by              TEXT NOT NULL,
  actor_kind                 TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  CHECK (originating_source_id IS NULL OR originating_source_id <> source_id)
);

CREATE TABLE source_spatial_profiles (
  source_id                  TEXT PRIMARY KEY REFERENCES source_registry (source_id),
  native_crs                 TEXT NOT NULL CHECK (length(trim(native_crs)) > 0),
  target_crs                 TEXT NOT NULL DEFAULT 'EPSG:4326' CHECK (target_crs = 'EPSG:4326'),
  axis_order                 TEXT NOT NULL CHECK (axis_order IN ('LONGITUDE_LATITUDE','LATITUDE_LONGITUDE','SOURCE_DEFINED')),
  geometry_types_json        TEXT NOT NULL CHECK (json_valid(geometry_types_json) AND json_type(geometry_types_json) = 'array'),
  transform_method           TEXT NOT NULL CHECK (length(trim(transform_method)) > 0),
  source_precision_note      TEXT NOT NULL CHECK (length(trim(source_precision_note)) > 0),
  derived_geometry_policy    TEXT NOT NULL CHECK (derived_geometry_policy IN ('NONE','DISPLAY_ONLY','REVIEW_REQUIRED')),
  reviewed_at                TEXT NOT NULL,
  reviewed_by                TEXT NOT NULL,
  actor_kind                 TEXT NOT NULL CHECK (actor_kind = 'HUMAN')
);

CREATE TABLE source_ingest_runs (
  ingest_run_id              TEXT PRIMARY KEY CHECK (ingest_run_id LIKE 'ing_%'),
  source_id                  TEXT NOT NULL REFERENCES source_registry (source_id),
  started_at                 TEXT NOT NULL,
  completed_at               TEXT,
  run_status                 TEXT NOT NULL CHECK (run_status IN ('RUNNING','SUCCEEDED','PARTIAL','FAILED','SKIPPED')),
  fetch_method               TEXT NOT NULL CHECK (fetch_method IN ('API','DOWNLOAD','WEB_PAGE','FEED','EMAIL','PARTNER_PORTAL','MANUAL')),
  upstream_http_status       INTEGER CHECK (upstream_http_status IS NULL OR upstream_http_status BETWEEN 100 AND 599),
  upstream_etag              TEXT,
  upstream_last_modified     TEXT,
  content_sha256             TEXT CHECK (content_sha256 IS NULL OR (length(content_sha256) = 64 AND content_sha256 NOT GLOB '*[^0-9a-f]*')),
  records_seen               INTEGER NOT NULL DEFAULT 0 CHECK (records_seen >= 0),
  records_accepted           INTEGER NOT NULL DEFAULT 0 CHECK (records_accepted >= 0),
  records_rejected           INTEGER NOT NULL DEFAULT 0 CHECK (records_rejected >= 0),
  error_summary              TEXT,
  worker_ref                 TEXT,
  CHECK (completed_at IS NULL OR completed_at >= started_at),
  CHECK (records_accepted + records_rejected <= records_seen)
);

CREATE TABLE source_health_checks (
  health_check_id            TEXT PRIMARY KEY CHECK (health_check_id LIKE 'chk_%'),
  source_id                  TEXT NOT NULL REFERENCES source_registry (source_id),
  checked_at                 TEXT NOT NULL,
  health_status              TEXT NOT NULL CHECK (health_status IN ('HEALTHY','DEGRADED','UNAVAILABLE','AUTH_REQUIRED','UNKNOWN')),
  http_status                INTEGER CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  response_time_ms           INTEGER CHECK (response_time_ms IS NULL OR response_time_ms >= 0),
  detail                     TEXT,
  worker_ref                 TEXT
);

CREATE INDEX idx_ingest_runs_source_time ON source_ingest_runs (source_id, started_at DESC);

CREATE INDEX idx_ingest_runs_status ON source_ingest_runs (run_status, started_at DESC);

CREATE INDEX idx_source_health_source_time ON source_health_checks (source_id, checked_at DESC);

CREATE INDEX idx_source_registry_publisher ON source_registry (publisher_organisation_id);

CREATE INDEX idx_source_registry_status ON source_registry (source_status, update_cadence);

CREATE TRIGGER source_health_checks_no_delete BEFORE DELETE ON source_health_checks
BEGIN SELECT RAISE(ABORT, 'source health checks are immutable'); END;

CREATE TRIGGER source_health_checks_no_update BEFORE UPDATE ON source_health_checks
BEGIN SELECT RAISE(ABORT, 'source health checks are immutable'); END;

CREATE TRIGGER source_ingest_runs_no_delete BEFORE DELETE ON source_ingest_runs
BEGIN SELECT RAISE(ABORT, 'ingest runs are immutable'); END;

CREATE TRIGGER source_ingest_runs_no_update BEFORE UPDATE ON source_ingest_runs
BEGIN SELECT RAISE(ABORT, 'ingest runs are immutable; write a new run'); END;

CREATE TRIGGER source_licences_no_delete BEFORE DELETE ON source_licences
BEGIN SELECT RAISE(ABORT, 'source licences are immutable'); END;

CREATE TRIGGER source_licences_no_update BEFORE UPDATE ON source_licences
BEGIN SELECT RAISE(ABORT, 'source licences are immutable; register a new licence review row/id'); END;

CREATE TRIGGER source_registry_no_delete BEFORE DELETE ON source_registry
BEGIN SELECT RAISE(ABORT, 'source registry rows are immutable'); END;

CREATE TRIGGER source_registry_no_update BEFORE UPDATE ON source_registry
BEGIN SELECT RAISE(ABORT, 'source registry rows are immutable; register a successor source id'); END;

CREATE TRIGGER source_spatial_profiles_no_delete BEFORE DELETE ON source_spatial_profiles
BEGIN SELECT RAISE(ABORT, 'source spatial profiles are immutable'); END;

CREATE TRIGGER source_spatial_profiles_no_update BEFORE UPDATE ON source_spatial_profiles
BEGIN SELECT RAISE(ABORT, 'source spatial profiles are immutable; register a successor source id'); END;

CREATE VIEW latest_source_ingest AS
SELECT r.*
FROM source_ingest_runs r
WHERE r.started_at = (
  SELECT MAX(r2.started_at) FROM source_ingest_runs r2 WHERE r2.source_id = r.source_id
);

CREATE VIEW latest_source_health AS
SELECT h.*
FROM source_health_checks h
WHERE h.checked_at = (
  SELECT MAX(h2.checked_at) FROM source_health_checks h2 WHERE h2.source_id = h.source_id
);

