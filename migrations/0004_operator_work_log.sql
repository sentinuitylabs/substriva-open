-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva 0004 — verified-organisation operational work log
-- Additive only. No Enroofe member/account tables are copied here.
-- Organisation identity comes from the existing verified partner session.

CREATE TABLE IF NOT EXISTS partner_operator_profiles (
  user_id                  TEXT PRIMARY KEY REFERENCES partner_users(user_id) ON DELETE CASCADE,
  organisation_id          TEXT NOT NULL REFERENCES partner_organisations(organisation_id),
  operational_role         TEXT NOT NULL CHECK(operational_role IN ('council_staff','parks_staff','land_manager','contractor','subcontractor','grounds_staff','other')),
  relationship             TEXT NOT NULL CHECK(relationship IN ('employee','contractor','subcontractor','authorised_volunteer','other')),
  contractor_business      TEXT CHECK(contractor_business IS NULL OR length(contractor_business) <= 120),
  authority_confirmed_at   TEXT NOT NULL,
  terms_version            TEXT NOT NULL,
  terms_accepted_at        TEXT NOT NULL,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_partner_operator_profiles_org ON partner_operator_profiles(organisation_id, operational_role);

CREATE TABLE IF NOT EXISTS partner_operator_sessions (
  id                    TEXT PRIMARY KEY,
  organisation_id       TEXT NOT NULL REFERENCES partner_organisations(organisation_id),
  user_id               TEXT NOT NULL REFERENCES partner_users(user_id) ON DELETE CASCADE,
  operational_role      TEXT NOT NULL,
  relationship          TEXT NOT NULL,
  work_type             TEXT NOT NULL CHECK(work_type IN ('chemical_application','mowing_grounds','other_vegetation_work')),
  client_organisation   TEXT NOT NULL CHECK(length(client_organisation) BETWEEN 2 AND 120),
  site_label            TEXT CHECK(site_label IS NULL OR length(site_label) <= 160),
  product_trade_name    TEXT CHECK(product_trade_name IS NULL OR length(product_trade_name) <= 160),
  application_rate      REAL,
  application_rate_unit TEXT CHECK(application_rate_unit IS NULL OR application_rate_unit IN ('label_rate','ml_per_l','l_per_ha','ml_per_ha','g_per_ha','kg_per_ha','other')),
  target_situation      TEXT CHECK(target_situation IS NULL OR length(target_situation) <= 240),
  wind_speed_kmh        REAL CHECK(wind_speed_kmh IS NULL OR (wind_speed_kmh >= 0 AND wind_speed_kmh <= 150)),
  wind_direction        TEXT CHECK(wind_direction IS NULL OR wind_direction IN ('N','NE','E','SE','S','SW','W','NW','VARIABLE','CALM')),
  status                TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','submitted','withdrawn','expired')),
  review_state          TEXT NOT NULL DEFAULT 'private_review' CHECK(review_state IN ('private_review','eligible_for_official_context','not_for_publication')),
  started_at            TEXT NOT NULL,
  ended_at              TEXT,
  point_count           INTEGER NOT NULL DEFAULT 0 CHECK(point_count >= 0),
  summary_json          TEXT CHECK(summary_json IS NULL OR length(summary_json) <= 4000),
  location_consent_at   TEXT NOT NULL,
  authority_confirmed_at TEXT NOT NULL,
  terms_version         TEXT NOT NULL,
  terms_accepted_at     TEXT NOT NULL,
  delete_after          TEXT NOT NULL,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  CHECK(work_type <> 'chemical_application' OR (product_trade_name IS NOT NULL AND application_rate IS NOT NULL AND application_rate_unit IS NOT NULL AND target_situation IS NOT NULL AND wind_speed_kmh IS NOT NULL AND wind_direction IS NOT NULL)),
  CHECK(status = 'active' OR ended_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_partner_operator_one_active ON partner_operator_sessions(user_id) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_partner_operator_sessions_org_review ON partner_operator_sessions(organisation_id, status, review_state, created_at);
CREATE INDEX IF NOT EXISTS idx_partner_operator_sessions_retention ON partner_operator_sessions(delete_after);

CREATE TABLE IF NOT EXISTS partner_operator_track_points (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES partner_operator_sessions(id) ON DELETE CASCADE,
  captured_at   TEXT NOT NULL,
  accuracy_m    REAL NOT NULL CHECK(accuracy_m > 0 AND accuracy_m <= 50),
  public_lat    REAL NOT NULL,
  public_lon    REAL NOT NULL,
  encrypted_fix TEXT NOT NULL,
  fix_iv        TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  CHECK(abs(public_lat * 1000 - round(public_lat * 1000)) < 0.000001),
  CHECK(abs(public_lon * 1000 - round(public_lon * 1000)) < 0.000001)
);
CREATE INDEX IF NOT EXISTS idx_partner_operator_points_session_time ON partner_operator_track_points(session_id, captured_at);
