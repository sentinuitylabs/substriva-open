-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva Phase 4 — sites, site geometry, management events, sources, revisions.
-- Applied to PARTNERS_DB (substriva-partners). Additive; safe to re-run.
--
-- What this schema guarantees, in the database rather than in application code:
--
--   1. PUBLIC LEDGER ONLY. Rows here are published. Drafts, submissions and
--      review stay in partner_submissions, which no public endpoint reads, so
--      unpublished material cannot leak through a forgotten WHERE clause.
--   2. HUMAN PUBLICATION. Every published row names the person who published it
--      and declares actor_kind = 'HUMAN'. A machine may propose; only a person
--      may publish. A council publisher must belong to a verified organisation
--      and may publish only for sites that organisation manages (sign-off D3).
--   3. APPEND-ONLY. Published rows are never updated or deleted. A correction is
--      a new row that supersedes the old one; a withdrawal is its own row. Every
--      change is chained into site_revisions by hash.
--   4. EVENTS ARE NOT OBSERVATIONS. Community observations live in the separate
--      community evidence database. An event here cannot carry the
--      COMMUNITY_OBSERVATION provenance class.
--   5. PRECISION BY GEOMETRY CLASS (sign-off D2). Only managed-asset and
--      public-land geometry is stored here, at full source precision. Observer
--      locations are not a geometry class this table accepts.
--   6. NO ABSENCE CLAIMS. There is no event type meaning "not treated". Every
--      event states what its source does not establish (unknown_json non-empty).

-- ---------------------------------------------------------------------------
-- PUBLISHER capability (sign-off D3). A grant to a named person, never to an
-- organisation or a service account. Grants and revocations are append-only,
-- so who could publish, and when, is always reconstructable.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partner_publisher_grants (
  grant_id                 TEXT PRIMARY KEY CHECK (grant_id LIKE 'pgr_%'),
  user_id                  TEXT NOT NULL REFERENCES partner_users (user_id),
  organisation_id          TEXT NOT NULL REFERENCES partner_organisations (organisation_id),
  granted_by               TEXT NOT NULL,
  granted_at               TEXT NOT NULL,
  actor_kind               TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  UNIQUE (user_id, organisation_id, granted_at)
);
CREATE TABLE IF NOT EXISTS partner_publisher_revocations (
  grant_id                 TEXT PRIMARY KEY REFERENCES partner_publisher_grants (grant_id),
  revoked_by               TEXT NOT NULL,
  revoked_at               TEXT NOT NULL,
  reason                   TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  actor_kind               TEXT NOT NULL CHECK (actor_kind = 'HUMAN')
);
CREATE TRIGGER IF NOT EXISTS publisher_grants_no_update BEFORE UPDATE ON partner_publisher_grants
BEGIN SELECT RAISE(ABORT, 'publisher grants are append-only; revoke by inserting a revocation'); END;
CREATE TRIGGER IF NOT EXISTS publisher_grants_no_delete BEFORE DELETE ON partner_publisher_grants
BEGIN SELECT RAISE(ABORT, 'publisher grants are append-only'); END;
CREATE TRIGGER IF NOT EXISTS publisher_revocations_no_update BEFORE UPDATE ON partner_publisher_revocations
BEGIN SELECT RAISE(ABORT, 'publisher revocations are append-only'); END;
CREATE TRIGGER IF NOT EXISTS publisher_revocations_no_delete BEFORE DELETE ON partner_publisher_revocations
BEGIN SELECT RAISE(ABORT, 'publisher revocations are append-only'); END;
-- A grant is only to a person inside the organisation it names.
CREATE TRIGGER IF NOT EXISTS publisher_grants_same_org BEFORE INSERT ON partner_publisher_grants
WHEN NOT EXISTS (SELECT 1 FROM partner_users u WHERE u.user_id = NEW.user_id AND u.organisation_id = NEW.organisation_id)
BEGIN SELECT RAISE(ABORT, 'a publisher grant must be to a member of the organisation it names'); END;

CREATE VIEW IF NOT EXISTS active_publishers AS
  SELECT g.user_id, g.organisation_id FROM partner_publisher_grants g
  WHERE NOT EXISTS (SELECT 1 FROM partner_publisher_revocations r WHERE r.grant_id = g.grant_id);

CREATE TABLE IF NOT EXISTS sites (
  site_id                  TEXT PRIMARY KEY CHECK (site_id LIKE 'site_%'),
  slug                     TEXT NOT NULL UNIQUE CHECK (slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*'),
  name                     TEXT NOT NULL CHECK (length(trim(name)) > 0),
  site_kind                TEXT NOT NULL CHECK (site_kind IN (
                             'RESERVE','PARK','RESERVE_SECTION','LANDSCAPE_BED','GARDEN_BED','MANAGEMENT_ZONE',
                             'REVEGETATION_ZONE','PATH_VERGE','DRAINAGE_AREA','WATERWAY_FRONTAGE','PUBLIC_LAND_PARCEL')),
  parent_site_id           TEXT REFERENCES sites (site_id),
  manager_organisation_id  TEXT REFERENCES partner_organisations (organisation_id),
  manager_display          TEXT,          -- as the source names the manager; NULL = unresolved
  lga_context              TEXT,          -- geographic context only; never used to infer the manager
  place_id                 TEXT,          -- optional link to a published pilot place
  created_at               TEXT NOT NULL,
  created_by               TEXT NOT NULL,
  actor_kind               TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  CHECK (parent_site_id IS NULL OR parent_site_id <> site_id)
);
CREATE INDEX IF NOT EXISTS idx_sites_manager ON sites (manager_organisation_id);
CREATE INDEX IF NOT EXISTS idx_sites_parent  ON sites (parent_site_id);

-- ---------------------------------------------------------------------------
-- Geometry. One row per published version. D1 has no spatial index, so every
-- row carries its bounding box; viewport queries use the bbox indexes below.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS site_geometries (
  geometry_id              TEXT PRIMARY KEY CHECK (geometry_id LIKE 'geom_%'),
  site_id                  TEXT NOT NULL REFERENCES sites (site_id),
  supersedes_geometry_id   TEXT UNIQUE REFERENCES site_geometries (geometry_id),
  geometry_class           TEXT NOT NULL CHECK (geometry_class IN ('MANAGED_ASSET','PUBLIC_LAND_PARCEL')),
  provenance_class         TEXT NOT NULL CHECK (provenance_class IN ('LAND_MANAGER_SUPPLIED','THIRD_PARTY_PUBLIC_RECORD')),
  geometry_type            TEXT NOT NULL CHECK (geometry_type IN ('Point','LineString','Polygon','MultiPolygon')),
  geojson                  TEXT NOT NULL CHECK (json_valid(geojson) AND json_extract(geojson, '$.type') = geometry_type),
  bbox_west                REAL NOT NULL CHECK (bbox_west  BETWEEN -180 AND 180),
  bbox_south               REAL NOT NULL CHECK (bbox_south BETWEEN  -90 AND  90),
  bbox_east                REAL NOT NULL CHECK (bbox_east  BETWEEN -180 AND 180),
  bbox_north               REAL NOT NULL CHECK (bbox_north BETWEEN  -90 AND  90),
  area_m2                  REAL CHECK (area_m2 IS NULL OR area_m2 >= 0),
  perimeter_m              REAL CHECK (perimeter_m IS NULL OR perimeter_m >= 0),
  source_scale             TEXT,          -- e.g. '1:25,000'; stated, not implied
  positional_accuracy_m    REAL CHECK (positional_accuracy_m IS NULL OR positional_accuracy_m > 0),
  source_id                TEXT NOT NULL,
  source_version_date      TEXT,
  published_at             TEXT NOT NULL,
  published_by             TEXT NOT NULL,
  publisher_kind           TEXT NOT NULL CHECK (publisher_kind IN ('ORGANISATION_PUBLISHER','SUBSTRIVA_REVIEWER')),
  publisher_organisation_id TEXT REFERENCES partner_organisations (organisation_id),
  actor_kind               TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  CHECK (bbox_west <= bbox_east AND bbox_south <= bbox_north),
  CHECK (publisher_kind <> 'ORGANISATION_PUBLISHER' OR publisher_organisation_id IS NOT NULL),
  CHECK (supersedes_geometry_id IS NULL OR supersedes_geometry_id <> geometry_id)
);
CREATE INDEX IF NOT EXISTS idx_geom_site     ON site_geometries (site_id, published_at);
CREATE INDEX IF NOT EXISTS idx_geom_bbox_lng ON site_geometries (bbox_west, bbox_east);
CREATE INDEX IF NOT EXISTS idx_geom_bbox_lat ON site_geometries (bbox_south, bbox_north);

-- ---------------------------------------------------------------------------
-- Management events. What a land manager or public record says happened.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS events (
  event_id                 TEXT PRIMARY KEY CHECK (event_id LIKE 'evt_%'),
  site_id                  TEXT NOT NULL REFERENCES sites (site_id),
  geometry_id              TEXT REFERENCES site_geometries (geometry_id),
  supersedes_event_id      TEXT UNIQUE REFERENCES events (event_id),
  event_type               TEXT NOT NULL CHECK (event_type IN (
                             'MULCH_REPLACEMENT','PLANTING','MAINTENANCE','MOWING','SUBSTRATE_WORK',
                             'REHABILITATION','REMOVAL','REVEGETATION','INFRASTRUCTURE_WORK',
                             'HERBICIDE_APPLICATION','PESTICIDE_APPLICATION','OTHER')),
  summary                  TEXT NOT NULL CHECK (length(trim(summary)) > 0),
  occurred_from            TEXT,
  occurred_to              TEXT,
  date_precision           TEXT NOT NULL CHECK (date_precision IN ('DAY','MONTH','YEAR','UNKNOWN')),
  evidence_class           TEXT NOT NULL CHECK (evidence_class IN ('DOCUMENT','WITNESS','INSTRUMENT','INFERENCE','HYPOTHESIS')),
  provenance_class         TEXT NOT NULL CHECK (provenance_class IN ('LAND_MANAGER_SUPPLIED','SUBSTRIVA_RESEARCH','THIRD_PARTY_PUBLIC_RECORD')),
  known_json               TEXT NOT NULL CHECK (json_valid(known_json) AND json_type(known_json) = 'array'),
  unknown_json             TEXT NOT NULL CHECK (json_valid(unknown_json) AND json_type(unknown_json) = 'array'
                                                AND json_array_length(unknown_json) > 0),
  quantity_value           REAL,
  quantity_unit            TEXT CHECK (quantity_unit IS NULL OR quantity_unit IN ('m2','m3','t','kg','L','count')),
  work_order_ref           TEXT,
  submission_id            TEXT REFERENCES partner_submissions (submission_id),
  published_at             TEXT NOT NULL,
  published_by             TEXT NOT NULL,
  publisher_kind           TEXT NOT NULL CHECK (publisher_kind IN ('ORGANISATION_PUBLISHER','SUBSTRIVA_REVIEWER')),
  publisher_organisation_id TEXT REFERENCES partner_organisations (organisation_id),
  actor_kind               TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  -- A chemical application is asserted only from a document or instrument record.
  CHECK (event_type NOT IN ('HERBICIDE_APPLICATION','PESTICIDE_APPLICATION') OR evidence_class IN ('DOCUMENT','INSTRUMENT')),
  -- Research and inference cannot be published as the land manager's own record.
  CHECK (publisher_kind <> 'ORGANISATION_PUBLISHER' OR provenance_class = 'LAND_MANAGER_SUPPLIED'),
  CHECK (publisher_kind <> 'ORGANISATION_PUBLISHER' OR publisher_organisation_id IS NOT NULL),
  CHECK (occurred_to IS NULL OR occurred_from IS NULL OR occurred_to >= occurred_from),
  CHECK ((quantity_value IS NULL) = (quantity_unit IS NULL)),
  CHECK (supersedes_event_id IS NULL OR supersedes_event_id <> event_id)
);
CREATE INDEX IF NOT EXISTS idx_events_site ON events (site_id, occurred_from);
CREATE INDEX IF NOT EXISTS idx_events_published ON events (published_at);

CREATE TABLE IF NOT EXISTS event_sources (
  event_id                 TEXT NOT NULL REFERENCES events (event_id),
  source_id                TEXT NOT NULL,
  role                     TEXT NOT NULL CHECK (role IN ('PRIMARY','CORROBORATING')),
  source_title             TEXT NOT NULL,
  source_url               TEXT CHECK (source_url IS NULL OR source_url LIKE 'https://%'),
  content_sha256           TEXT CHECK (content_sha256 IS NULL OR (length(content_sha256) = 64 AND content_sha256 NOT GLOB '*[^0-9a-f]*')),
  originating_source_id    TEXT NOT NULL,  -- mirrors and reposts share this; used for independence (D1)
  source_published_at      TEXT,
  retrieved_at             TEXT NOT NULL,
  added_at                 TEXT NOT NULL,
  PRIMARY KEY (event_id, source_id)
);
CREATE INDEX IF NOT EXISTS idx_event_sources_origin ON event_sources (originating_source_id);

CREATE TABLE IF NOT EXISTS event_withdrawals (
  event_id                 TEXT PRIMARY KEY REFERENCES events (event_id),
  reason                   TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  withdrawn_at             TEXT NOT NULL,
  withdrawn_by             TEXT NOT NULL,
  actor_kind               TEXT NOT NULL CHECK (actor_kind = 'HUMAN')
);

-- ---------------------------------------------------------------------------
-- Revisions: an append-only, hash-chained log per site of everything published.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS site_revisions (
  revision_id              TEXT PRIMARY KEY CHECK (revision_id LIKE 'rev_%'),
  site_id                  TEXT NOT NULL REFERENCES sites (site_id),
  sequence                 INTEGER NOT NULL CHECK (sequence >= 1),
  entity_type              TEXT NOT NULL CHECK (entity_type IN ('SITE','GEOMETRY','EVENT','EVENT_SOURCE','WITHDRAWAL')),
  entity_id                TEXT NOT NULL,
  change_kind              TEXT NOT NULL CHECK (change_kind IN ('CREATED','PUBLISHED','SUPERSEDED','SOURCE_ADDED','WITHDRAWN')),
  previous_hash            TEXT,
  new_hash                 TEXT NOT NULL CHECK (length(new_hash) = 64),
  snapshot_json            TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  reason                   TEXT,
  actor_ref                TEXT NOT NULL,
  actor_kind               TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  organisation_id          TEXT REFERENCES partner_organisations (organisation_id),
  recorded_at              TEXT NOT NULL,
  UNIQUE (site_id, sequence),
  CHECK ((sequence = 1) = (previous_hash IS NULL))
);

-- ---------------------------------------------------------------------------
-- Append-only enforcement.
-- ---------------------------------------------------------------------------
CREATE TRIGGER IF NOT EXISTS sites_no_update BEFORE UPDATE ON sites
BEGIN SELECT RAISE(ABORT, 'sites are append-only; record a revision instead'); END;
CREATE TRIGGER IF NOT EXISTS sites_no_delete BEFORE DELETE ON sites
BEGIN SELECT RAISE(ABORT, 'sites are append-only'); END;

CREATE TRIGGER IF NOT EXISTS geometries_no_update BEFORE UPDATE ON site_geometries
BEGIN SELECT RAISE(ABORT, 'published geometry is immutable; publish a superseding geometry'); END;
CREATE TRIGGER IF NOT EXISTS geometries_no_delete BEFORE DELETE ON site_geometries
BEGIN SELECT RAISE(ABORT, 'published geometry is immutable'); END;

CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'published events are immutable; publish a superseding event or a withdrawal'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'published events are immutable'); END;

CREATE TRIGGER IF NOT EXISTS event_sources_no_update BEFORE UPDATE ON event_sources
BEGIN SELECT RAISE(ABORT, 'event sources are append-only'); END;
CREATE TRIGGER IF NOT EXISTS event_sources_no_delete BEFORE DELETE ON event_sources
BEGIN SELECT RAISE(ABORT, 'event sources are append-only'); END;

CREATE TRIGGER IF NOT EXISTS withdrawals_no_update BEFORE UPDATE ON event_withdrawals
BEGIN SELECT RAISE(ABORT, 'withdrawals are append-only'); END;
CREATE TRIGGER IF NOT EXISTS withdrawals_no_delete BEFORE DELETE ON event_withdrawals
BEGIN SELECT RAISE(ABORT, 'withdrawals are append-only'); END;

CREATE TRIGGER IF NOT EXISTS revisions_no_update BEFORE UPDATE ON site_revisions
BEGIN SELECT RAISE(ABORT, 'site revisions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS revisions_no_delete BEFORE DELETE ON site_revisions
BEGIN SELECT RAISE(ABORT, 'site revisions are append-only'); END;

-- The hash chain: each revision must name the hash of the one before it.
CREATE TRIGGER IF NOT EXISTS revisions_chain BEFORE INSERT ON site_revisions
WHEN NEW.sequence > 1 AND NEW.previous_hash IS NOT (
  SELECT new_hash FROM site_revisions WHERE site_id = NEW.site_id AND sequence = NEW.sequence - 1)
BEGIN SELECT RAISE(ABORT, 'revision chain broken: previous_hash does not match the prior revision'); END;

-- Council publication (D3): verified organisation, in scope, named person with PUBLISHER.
CREATE TRIGGER IF NOT EXISTS events_org_publisher_scope BEFORE INSERT ON events
WHEN NEW.publisher_kind = 'ORGANISATION_PUBLISHER' AND (
  NOT EXISTS (SELECT 1 FROM partner_organisations o
              WHERE o.organisation_id = NEW.publisher_organisation_id
                AND o.verification_status = 'IDENTITY_VERIFIED')
  OR NOT EXISTS (SELECT 1 FROM sites s
                 WHERE s.site_id = NEW.site_id
                   AND s.manager_organisation_id = NEW.publisher_organisation_id)
  OR NOT EXISTS (SELECT 1 FROM partner_users u
                 WHERE u.user_id = NEW.published_by
                   AND u.organisation_id = NEW.publisher_organisation_id
                   AND u.status = 'ACTIVE'
                   AND EXISTS (SELECT 1 FROM active_publishers p
                               WHERE p.user_id = u.user_id AND p.organisation_id = u.organisation_id)))
BEGIN SELECT RAISE(ABORT, 'organisation publication requires a verified organisation, a site it manages and an active person with PUBLISHER'); END;

CREATE TRIGGER IF NOT EXISTS geometries_org_publisher_scope BEFORE INSERT ON site_geometries
WHEN NEW.publisher_kind = 'ORGANISATION_PUBLISHER' AND (
  NOT EXISTS (SELECT 1 FROM partner_organisations o
              WHERE o.organisation_id = NEW.publisher_organisation_id
                AND o.verification_status = 'IDENTITY_VERIFIED')
  OR NOT EXISTS (SELECT 1 FROM sites s
                 WHERE s.site_id = NEW.site_id
                   AND s.manager_organisation_id = NEW.publisher_organisation_id)
  OR NOT EXISTS (SELECT 1 FROM partner_users u
                 WHERE u.user_id = NEW.published_by
                   AND u.organisation_id = NEW.publisher_organisation_id
                   AND u.status = 'ACTIVE'
                   AND EXISTS (SELECT 1 FROM active_publishers p
                               WHERE p.user_id = u.user_id AND p.organisation_id = u.organisation_id))
  OR NEW.provenance_class <> 'LAND_MANAGER_SUPPLIED')
BEGIN SELECT RAISE(ABORT, 'organisation publication requires a verified organisation, a site it manages and an active person with PUBLISHER'); END;

-- A superseding row must belong to the same site as the row it replaces.
CREATE TRIGGER IF NOT EXISTS events_supersede_same_site BEFORE INSERT ON events
WHEN NEW.supersedes_event_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM events e WHERE e.event_id = NEW.supersedes_event_id AND e.site_id = NEW.site_id)
BEGIN SELECT RAISE(ABORT, 'a superseding event must belong to the same site'); END;

CREATE TRIGGER IF NOT EXISTS geometries_supersede_same_site BEFORE INSERT ON site_geometries
WHEN NEW.supersedes_geometry_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM site_geometries g WHERE g.geometry_id = NEW.supersedes_geometry_id AND g.site_id = NEW.site_id)
BEGIN SELECT RAISE(ABORT, 'a superseding geometry must belong to the same site'); END;

-- ---------------------------------------------------------------------------
-- Current public state. Public endpoints read these views and nothing else.
-- ---------------------------------------------------------------------------
CREATE VIEW IF NOT EXISTS current_site_geometries AS
  SELECT g.* FROM site_geometries g
  WHERE NOT EXISTS (SELECT 1 FROM site_geometries n WHERE n.supersedes_geometry_id = g.geometry_id);

-- An event with no source is not public, whatever else is true of it.
CREATE VIEW IF NOT EXISTS public_events AS
  SELECT e.* FROM events e
  WHERE NOT EXISTS (SELECT 1 FROM events n WHERE n.supersedes_event_id = e.event_id)
    AND NOT EXISTS (SELECT 1 FROM event_withdrawals w WHERE w.event_id = e.event_id)
    AND EXISTS (SELECT 1 FROM event_sources s WHERE s.event_id = e.event_id);
