-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva 0010 - council GIS pilot workspace.
--
-- Additive only. Nothing existing is altered in meaning:
--   1. site_geometries gains CRS / datum / transformation / source-reference columns. Existing rows
--      keep NULL in all of them, which the application reads as UNRECORDED. Nothing is backfilled.
--   2. Organisation-scoped pilot configuration: workspace extent, approved remote hosts, imagery
--      sources (credentials referenced by secret NAME only), read-only GIS connections, and
--      append-only links between a Substriva site and a feature in the council's own GIS.
--
-- Credentials never live in this database. credential_secret_ref names a deployment secret that
-- must be prefixed ORGSECRET_<ORGANISATION KEY>__ (checked again in application code).

-- --------------------------------------------------------------------------- 1. geometry CRS provenance
ALTER TABLE site_geometries ADD COLUMN storage_crs TEXT
  CHECK (storage_crs IS NULL OR storage_crs IN ('EPSG:7844', 'EPSG:4283', 'EPSG:4326'));
ALTER TABLE site_geometries ADD COLUMN horizontal_datum TEXT
  CHECK (horizontal_datum IS NULL OR horizontal_datum IN ('GDA2020', 'GDA94', 'WGS84_UNSPECIFIED_REALISATION'));
ALTER TABLE site_geometries ADD COLUMN source_crs TEXT;          -- as declared by the source, e.g. 'EPSG:7855'
ALTER TABLE site_geometries ADD COLUMN source_epoch REAL;        -- only for dynamic-datum sources; NULL otherwise
ALTER TABLE site_geometries ADD COLUMN transform_method TEXT
  CHECK (transform_method IS NULL OR transform_method IN
    ('NONE_SAME_CRS', 'PROJECTION_ONLY_SAME_DATUM', 'HELMERT_7P_EPSG_8048', 'SERVER_SIDE_UNRECORDED', 'UNKNOWN'));
ALTER TABLE site_geometries ADD COLUMN transform_grid TEXT;      -- NTv2 grid file name when a grid is used
ALTER TABLE site_geometries ADD COLUMN capture_method TEXT
  CHECK (capture_method IS NULL OR capture_method IN
    ('COUNCIL_GIS', 'AUTHORITY_DATASET', 'GNSS_WALK', 'DIGITISED_ON_IMAGERY', 'SURVEY'));
ALTER TABLE site_geometries ADD COLUMN imagery_source_id TEXT;   -- when DIGITISED_ON_IMAGERY
ALTER TABLE site_geometries ADD COLUMN external_ref TEXT
  CHECK (external_ref IS NULL OR json_valid(external_ref));      -- {connection_id, source_feature_id, global_id}
ALTER TABLE site_geometries ADD COLUMN source_edited_at TEXT;
ALTER TABLE site_geometries ADD COLUMN geometry_sha256 TEXT
  CHECK (geometry_sha256 IS NULL OR length(geometry_sha256) = 64);

-- --------------------------------------------------------------------------- 2. pilot workspace extent
CREATE TABLE IF NOT EXISTS org_workspaces (
  organisation_id  TEXT PRIMARY KEY REFERENCES partner_organisations (organisation_id),
  pilot_name       TEXT NOT NULL CHECK (length(trim(pilot_name)) > 0),
  bbox_west        REAL NOT NULL CHECK (bbox_west  BETWEEN 96 AND 169),
  bbox_south       REAL NOT NULL CHECK (bbox_south BETWEEN -56 AND -8),
  bbox_east        REAL NOT NULL CHECK (bbox_east  BETWEEN 96 AND 169),
  bbox_north       REAL NOT NULL CHECK (bbox_north BETWEEN -56 AND -8),
  configured_by    TEXT NOT NULL,
  configured_at    TEXT NOT NULL,
  CHECK (bbox_west < bbox_east AND bbox_south < bbox_north)
);

-- --------------------------------------------------------------------------- 3. approved remote hosts
-- Two-key rule: Substriva approves a host for an organisation (provisioning); the organisation's
-- admin can then add connections on that host only. No wildcards, no IPs.
CREATE TABLE IF NOT EXISTS org_allowed_hosts (
  organisation_id  TEXT NOT NULL REFERENCES partner_organisations (organisation_id),
  hostname         TEXT NOT NULL CHECK (hostname = lower(hostname) AND hostname GLOB '*.*'
                                        AND hostname NOT GLOB '*[^a-z0-9.-]*' AND hostname NOT GLOB '*..*'),
  purpose          TEXT NOT NULL CHECK (purpose IN ('GIS', 'IMAGERY')),
  approved_by      TEXT NOT NULL,
  approved_at      TEXT NOT NULL,
  note             TEXT,
  PRIMARY KEY (organisation_id, hostname, purpose)
);

-- --------------------------------------------------------------------------- 4. imagery sources
CREATE TABLE IF NOT EXISTS org_imagery_sources (
  source_id              TEXT PRIMARY KEY CHECK (source_id LIKE 'img_%'),
  organisation_id        TEXT NOT NULL REFERENCES partner_organisations (organisation_id),
  label                  TEXT NOT NULL CHECK (length(trim(label)) > 0),
  provider               TEXT NOT NULL CHECK (length(trim(provider)) > 0),
  service_type           TEXT NOT NULL CHECK (service_type IN ('XYZ', 'WMTS_REST_WEBMERCATOR', 'ARCGIS_TILE_WEBMERCATOR')),
  url_template           TEXT NOT NULL CHECK (url_template LIKE 'https://%'),
  access_mode            TEXT NOT NULL CHECK (access_mode IN ('PROXY', 'PUBLIC_DIRECT')),
  credential_secret_ref  TEXT,
  credential_placement   TEXT CHECK (credential_placement IS NULL OR credential_placement IN ('QUERY', 'HEADER')),
  credential_name        TEXT,
  credential_prefix      TEXT,
  tile_min_zoom          INTEGER NOT NULL DEFAULT 0 CHECK (tile_min_zoom BETWEEN 0 AND 24),
  tile_max_zoom          INTEGER NOT NULL CHECK (tile_max_zoom BETWEEN 0 AND 24),
  native_gsd_m           REAL CHECK (native_gsd_m IS NULL OR (native_gsd_m > 0 AND native_gsd_m < 1000)),
  capture_date           TEXT,
  capture_date_basis     TEXT NOT NULL CHECK (capture_date_basis IN ('PROVIDER_METADATA', 'LICENCE_DOCUMENT', 'NOT_STATED')),
  positional_accuracy_m  REAL CHECK (positional_accuracy_m IS NULL OR positional_accuracy_m > 0),
  accuracy_basis         TEXT,
  source_crs             TEXT,
  horizontal_datum       TEXT CHECK (horizontal_datum IS NULL OR horizontal_datum IN ('GDA2020', 'GDA94', 'WGS84_UNSPECIFIED_REALISATION')),
  coverage_west          REAL, coverage_south REAL, coverage_east REAL, coverage_north REAL,
  attribution            TEXT NOT NULL CHECK (length(trim(attribution)) > 0),
  licence_basis          TEXT NOT NULL CHECK (length(trim(licence_basis)) > 0),
  limitations            TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(limitations)),
  is_test_fixture        INTEGER NOT NULL DEFAULT 0 CHECK (is_test_fixture IN (0, 1)),
  registered_by          TEXT NOT NULL,
  registered_at          TEXT NOT NULL,
  CHECK (tile_min_zoom <= tile_max_zoom),
  CHECK (access_mode = 'PROXY' OR credential_secret_ref IS NULL),
  CHECK ((credential_secret_ref IS NULL) = (credential_placement IS NULL)),
  CHECK (capture_date_basis = 'NOT_STATED' OR capture_date IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_imagery_org ON org_imagery_sources (organisation_id);
CREATE TABLE IF NOT EXISTS org_imagery_source_revocations (
  source_id   TEXT PRIMARY KEY REFERENCES org_imagery_sources (source_id),
  revoked_by  TEXT NOT NULL,
  revoked_at  TEXT NOT NULL,
  reason      TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS imagery_sources_no_update BEFORE UPDATE ON org_imagery_sources
BEGIN SELECT RAISE(ABORT, 'imagery sources are immutable; revoke and register a new one'); END;
CREATE TRIGGER IF NOT EXISTS imagery_sources_no_delete BEFORE DELETE ON org_imagery_sources
BEGIN SELECT RAISE(ABORT, 'imagery sources are immutable; revoke instead'); END;
CREATE VIEW IF NOT EXISTS active_imagery_sources AS
  SELECT s.* FROM org_imagery_sources s
  WHERE NOT EXISTS (SELECT 1 FROM org_imagery_source_revocations r WHERE r.source_id = s.source_id);

-- --------------------------------------------------------------------------- 5. read-only GIS connections
CREATE TABLE IF NOT EXISTS org_gis_connections (
  connection_id          TEXT PRIMARY KEY CHECK (connection_id LIKE 'gis_%'),
  organisation_id        TEXT NOT NULL REFERENCES partner_organisations (organisation_id),
  kind                   TEXT NOT NULL CHECK (kind IN ('ARCGIS_FEATURE_LAYER', 'ARCGIS_MAPSERVER_LAYER', 'GEOJSON_SNAPSHOT')),
  display_name           TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  layer_url              TEXT,                 -- normalised https layer URL; NULL for snapshots
  hostname               TEXT,
  source_layer_name      TEXT,
  geometry_type          TEXT,
  object_id_field        TEXT,
  global_id_field        TEXT,
  display_field          TEXT,
  edit_date_field        TEXT,
  source_wkid            INTEGER,
  source_crs_label       TEXT NOT NULL,
  crs_declaration_basis  TEXT NOT NULL CHECK (crs_declaration_basis IN ('SOURCE_SERVICE_METADATA', 'DECLARED_BY_UPLOADER')),
  horizontal_datum       TEXT NOT NULL CHECK (horizontal_datum IN ('GDA2020', 'GDA94', 'WGS84_UNSPECIFIED_REALISATION')),
  request_wkid           INTEGER,
  storage_crs            TEXT NOT NULL CHECK (storage_crs IN ('EPSG:7844', 'EPSG:4326')),
  transform_method       TEXT NOT NULL CHECK (transform_method IN
                           ('NONE_SAME_CRS', 'PROJECTION_ONLY_SAME_DATUM', 'HELMERT_7P_EPSG_8048', 'SERVER_SIDE_UNRECORDED', 'UNKNOWN')),
  copyright_text         TEXT,
  max_record_count       INTEGER,
  credential_secret_ref  TEXT,
  snapshot_geojson       TEXT CHECK (snapshot_geojson IS NULL OR json_valid(snapshot_geojson)),
  snapshot_sha256        TEXT,
  snapshot_feature_count INTEGER,
  id_property            TEXT,
  access                 TEXT NOT NULL DEFAULT 'READ_ONLY' CHECK (access = 'READ_ONLY'),
  created_by             TEXT NOT NULL,
  created_at             TEXT NOT NULL,
  actor_kind             TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  CHECK ((kind = 'GEOJSON_SNAPSHOT') = (snapshot_geojson IS NOT NULL)),
  CHECK (kind = 'GEOJSON_SNAPSHOT' OR (layer_url LIKE 'https://%' AND hostname IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_gis_org ON org_gis_connections (organisation_id);
CREATE TABLE IF NOT EXISTS org_gis_connection_revocations (
  connection_id TEXT PRIMARY KEY REFERENCES org_gis_connections (connection_id),
  revoked_by    TEXT NOT NULL,
  revoked_at    TEXT NOT NULL,
  reason        TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS gis_connections_no_update BEFORE UPDATE ON org_gis_connections
BEGIN SELECT RAISE(ABORT, 'GIS connections are immutable; revoke and add a new one'); END;
CREATE TRIGGER IF NOT EXISTS gis_connections_no_delete BEFORE DELETE ON org_gis_connections
BEGIN SELECT RAISE(ABORT, 'GIS connections are immutable; revoke instead'); END;
CREATE TRIGGER IF NOT EXISTS gis_connection_host_approved BEFORE INSERT ON org_gis_connections
WHEN NEW.kind <> 'GEOJSON_SNAPSHOT' AND NOT EXISTS (
  SELECT 1 FROM org_allowed_hosts h
   WHERE h.organisation_id = NEW.organisation_id AND h.hostname = NEW.hostname AND h.purpose = 'GIS')
BEGIN SELECT RAISE(ABORT, 'GIS host is not approved for this organisation'); END;
CREATE VIEW IF NOT EXISTS active_gis_connections AS
  SELECT c.* FROM org_gis_connections c
  WHERE NOT EXISTS (SELECT 1 FROM org_gis_connection_revocations r WHERE r.connection_id = c.connection_id);

-- --------------------------------------------------------------------------- 6. site <-> council feature links
-- A reference, not a copy: the council's GIS stays the system of record for the shape. The hash
-- captured at link time lets the workspace say when the source geometry has since changed.
CREATE TABLE IF NOT EXISTS org_site_feature_links (
  link_id            TEXT PRIMARY KEY CHECK (link_id LIKE 'lnk_%'),
  site_id            TEXT NOT NULL REFERENCES sites (site_id),
  organisation_id    TEXT NOT NULL REFERENCES partner_organisations (organisation_id),
  connection_id      TEXT NOT NULL REFERENCES org_gis_connections (connection_id),
  source_feature_id  TEXT NOT NULL,
  source_global_id   TEXT,
  source_edited_at   TEXT,
  geometry_sha256    TEXT NOT NULL CHECK (length(geometry_sha256) = 64),
  storage_crs        TEXT NOT NULL,
  transform_method   TEXT NOT NULL,
  linked_by          TEXT NOT NULL,
  linked_at          TEXT NOT NULL,
  actor_kind         TEXT NOT NULL CHECK (actor_kind = 'HUMAN')
);
CREATE INDEX IF NOT EXISTS idx_links_site ON org_site_feature_links (site_id);
CREATE INDEX IF NOT EXISTS idx_links_feature ON org_site_feature_links (connection_id, source_feature_id);
CREATE TRIGGER IF NOT EXISTS links_no_update BEFORE UPDATE ON org_site_feature_links
BEGIN SELECT RAISE(ABORT, 'site-feature links are append-only'); END;
CREATE TRIGGER IF NOT EXISTS links_no_delete BEFORE DELETE ON org_site_feature_links
BEGIN SELECT RAISE(ABORT, 'site-feature links are append-only'); END;
CREATE TRIGGER IF NOT EXISTS links_same_org BEFORE INSERT ON org_site_feature_links
WHEN NOT EXISTS (SELECT 1 FROM sites s WHERE s.site_id = NEW.site_id AND s.manager_organisation_id = NEW.organisation_id)
  OR NOT EXISTS (SELECT 1 FROM org_gis_connections c WHERE c.connection_id = NEW.connection_id AND c.organisation_id = NEW.organisation_id)
BEGIN SELECT RAISE(ABORT, 'a link must join a site and a connection of the same organisation'); END;
