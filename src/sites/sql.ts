/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Public site queries. They read only the public views defined in
 * migrations/0006_sites_events.sql, never the base tables, and never
 * partner_submissions. tests/sites_sql.py executes these exact strings against
 * the migration in SQLite, including a check that drafts cannot appear.
 */

/** Published current geometry intersecting a viewport. ?1 west ?2 south ?3 east ?4 north ?5 limit. */
export const VIEWPORT_SQL = `SELECT g.geometry_id, g.site_id, s.slug, s.name, s.site_kind, g.geometry_class,
  g.geojson, g.bbox_west, g.bbox_south, g.bbox_east, g.bbox_north, g.area_m2, g.source_scale,
  g.published_at, g.publisher_kind, o.organisation_name AS publisher_organisation_name
FROM current_site_geometries g
JOIN sites s ON s.site_id = g.site_id
LEFT JOIN partner_organisations o ON o.organisation_id = g.publisher_organisation_id
WHERE g.bbox_west <= ?3 AND g.bbox_east >= ?1 AND g.bbox_south <= ?4 AND g.bbox_north >= ?2
ORDER BY g.bbox_west, g.geometry_id
LIMIT ?5`;

/** Public events for one site, newest first. ?1 site_id. */
export const SITE_EVENTS_SQL = `SELECT e.event_id, e.event_type, e.summary, e.occurred_from, e.occurred_to, e.date_precision,
  e.evidence_class, e.provenance_class, e.published_at, e.publisher_kind,
  o.organisation_name AS publisher_organisation_name
FROM public_events e
LEFT JOIN partner_organisations o ON o.organisation_id = e.publisher_organisation_id
WHERE e.site_id = ?1
ORDER BY e.occurred_from IS NULL, e.occurred_from DESC, e.published_at DESC`;

export const MAX_VIEWPORT_SPAN_DEG = 2;
export const MAX_VIEWPORT_FEATURES = 500;
