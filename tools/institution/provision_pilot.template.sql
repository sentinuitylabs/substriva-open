-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- PILOT PROVISIONING TEMPLATE - EXAMPLE VALUES ONLY. Review every line; run once per organisation.
-- Prerequisites: migrations through 0010 applied; organisation + members provisioned with
-- provision_member.template.sql; Cloudflare Access application covers /app* and /api/institution/*.
--
-- Licensing gate (people, not code): before inserting an imagery source, the council confirms in writing that its
-- licence permits display inside Substriva for its own staff. Record that in licence_basis.

-- 1. Pilot extent (one reserve). WGS84/GDA2020 lon/lat; display only.
INSERT INTO org_workspaces (organisation_id, pilot_name, bbox_west, bbox_south, bbox_east, bbox_north, configured_by, configured_at)
VALUES ('org_example_council', 'Example Reserve pilot', 145.2137, -37.7792, 145.2159, -37.7779, 'substriva:operator-name', '2026-10-06T00:00:00Z');

-- 2. Hosts Substriva approves for THIS organisation (exact names, no wildcards, no IPs).
INSERT INTO org_allowed_hosts (organisation_id, hostname, purpose, approved_by, approved_at, note) VALUES
  ('org_example_council', 'gis.example-council.vic.gov.au', 'GIS', 'substriva:operator-name', '2026-10-06T00:00:00Z', 'Council ArcGIS Enterprise, read-only layers'),
  ('org_example_council', 'tiles.example-imagery-provider.com.au', 'IMAGERY', 'substriva:operator-name', '2026-10-06T00:00:00Z', 'Council imagery licence');

-- 3. Imagery source. The credential is NOT here: set a Pages secret named
--    ORGSECRET_ORG_EXAMPLE_COUNCIL__ORTHO_KEY = <value supplied by the council>   (wrangler pages secret put ...)
--    Every metadata value below must come from the provider/licence, not from a guess. Unknown -> NULL / NOT_STATED.
INSERT INTO org_imagery_sources (source_id, organisation_id, label, provider, service_type, url_template, access_mode,
  credential_secret_ref, credential_placement, credential_name, credential_prefix, tile_min_zoom, tile_max_zoom, native_gsd_m,
  capture_date, capture_date_basis, positional_accuracy_m, accuracy_basis, source_crs, horizontal_datum,
  coverage_west, coverage_south, coverage_east, coverage_north, attribution, licence_basis, limitations, is_test_fixture,
  registered_by, registered_at)
VALUES ('img_example_ortho_2026', 'org_example_council', 'Council orthophoto 2026', 'Example Imagery Pty Ltd', 'XYZ',
  'https://tiles.example-imagery-provider.com.au/ortho/2026/{z}/{x}/{y}.jpg', 'PROXY',
  'ORGSECRET_ORG_EXAMPLE_COUNCIL__ORTHO_KEY', 'HEADER', 'X-Api-Key', NULL, 10, 21, 0.075,
  '2026-03-12', 'PROVIDER_METADATA', NULL, NULL, 'GDA2020 / Web Mercator tiles', 'GDA2020',
  144.9, -37.95, 145.4, -37.6, '(c) Example Imagery Pty Ltd 2026',
  'Council licence EX-1234 permits display to council staff in third-party viewers; confirmed by <name, role> on <date>.',
  '["Capture date applies to the mosaic, not every tile"]', 0, 'substriva:operator-name', '2026-10-06T00:00:00Z');

-- 4. GIS connections are added by the council's ORG_ADMIN in /app ("Connect a council layer"), not here, so the
--    layer's own metadata (CRS, object id field, edit-date field) is read and recorded at that moment.

-- Revoking later (append-only; never UPDATE or DELETE):
-- INSERT INTO org_imagery_source_revocations VALUES ('img_example_ortho_2026', 'substriva:operator-name', '<iso>', '<reason>');
