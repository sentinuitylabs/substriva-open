#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""SQLite sign-off for migrations/0006_sites_events.sql and src/sites/sql.ts.

D1 is SQLite, so every rule here is exercised against the real migration text.
"""
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB = sqlite3.connect(':memory:')
DB.execute('PRAGMA foreign_keys=ON')
for relative in ('migrations/0003_partner_network.sql', 'migrations/0006_sites_events.sql'):
    DB.executescript((ROOT / relative).read_text(encoding='utf-8'))
DB.executescript((ROOT / 'migrations/0006_sites_events.sql').read_text(encoding='utf-8'))  # additive: re-runnable

sql_ts = (ROOT / 'src/sites/sql.ts').read_text(encoding='utf-8')
VIEWPORT_SQL = re.search(r'VIEWPORT_SQL = `([^`]+)`', sql_ts).group(1)
SITE_EVENTS_SQL = re.search(r'SITE_EVENTS_SQL = `([^`]+)`', sql_ts).group(1)
for query in (VIEWPORT_SQL, SITE_EVENTS_SQL):
    assert 'partner_submissions' not in query, 'public queries must never read submissions'
    assert re.search(r'\bFROM (current_site_geometries|public_events)\b', query), 'public queries read the public views'

NOW = '2026-09-23T00:00:00.000Z'
passed = 0


def refused(statement, params, needle=''):
    global passed
    try:
        DB.execute(statement, params)
    except sqlite3.IntegrityError as error:
        assert needle.lower() in str(error).lower(), f'wrong refusal: {error}'
        passed += 1
        return
    raise AssertionError(f'expected refusal: {statement[:60]} {params}')


def ok(statement, params=()):
    global passed
    DB.execute(statement, params)
    passed += 1


def org(oid, verified):
    DB.execute(
        """INSERT INTO partner_organisations (organisation_id, organisation_name, organisation_type, organisation_slug,
           node_id, contact_status, node_state, verification_status, verified_by, verified_at, verification_method,
           official_contact_source, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (oid, f'Org {oid}', 'local_council', oid, f'node-{oid}', 'VERIFIED' if verified else 'NEEDS_VERIFICATION',
         'IDENTITY_VERIFIED' if verified else 'UNCONTACTED', 'IDENTITY_VERIFIED' if verified else 'UNVERIFIED',
         'admin@substriva' if verified else None, NOW if verified else None, 'official-domain' if verified else None,
         'https://example.gov.au' if verified else None, NOW))


def user(uid, oid, status='ACTIVE'):
    DB.execute("""INSERT INTO partner_users (user_id, organisation_id, email, password_hash, role, status, created_at)
                  VALUES (?,?,?,?,?,?,?)""", (uid, oid, f'{uid}@example.gov.au', 'pbkdf2$sha256$test', 'CONTRIBUTOR', status, NOW))


org('org-v', True); org('org-u', False); org('org-other', True)
user('u-pub', 'org-v'); user('u-nogrant', 'org-v'); user('u-unverified', 'org-u'); user('u-other', 'org-other')

SITE = """INSERT INTO sites (site_id, slug, name, site_kind, manager_organisation_id, manager_display, created_at, created_by, actor_kind)
          VALUES (?,?,?,?,?,?,?,?,?)"""
ok(SITE, ('site_bed14', 'hillcrest-reserve-bed-014', 'Hillcrest Reserve landscape bed 014', 'LANDSCAPE_BED', 'org-v', 'Org org-v', NOW, 'u-pub', 'HUMAN'))
ok(SITE, ('site_far', 'far-reserve', 'Far Reserve', 'RESERVE', 'org-other', 'Org org-other', NOW, 'u-other', 'HUMAN'))
refused(SITE, ('site_bad', 'Bad Slug', 'x', 'RESERVE', None, None, NOW, 'x', 'HUMAN'), 'CHECK')
refused(SITE, ('site_bot', 'bot-site', 'x', 'RESERVE', None, None, NOW, 'pipeline', 'MACHINE'), 'CHECK')
refused(SITE, ('site_kind', 'kind-site', 'x', 'HEATMAP_ZONE', None, None, NOW, 'x', 'HUMAN'), 'CHECK')

# --- geometry: full precision for managed assets; observer locations impossible (D2) ---------
GEOM = """INSERT INTO site_geometries (geometry_id, site_id, supersedes_geometry_id, geometry_class, provenance_class,
          geometry_type, geojson, bbox_west, bbox_south, bbox_east, bbox_north, area_m2, source_id,
          published_at, published_by, publisher_kind, publisher_organisation_id, actor_kind)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"""
bed = '{"type":"Polygon","coordinates":[[[145.1234567,-37.7654321],[145.1236,-37.7654321],[145.1236,-37.7653],[145.1234567,-37.7653],[145.1234567,-37.7654321]]]}'
# Organisation publication needs a PUBLISHER grant first.
refused(GEOM, ('geom_1', 'site_bed14', None, 'MANAGED_ASSET', 'LAND_MANAGER_SUPPLIED', 'Polygon', bed,
               145.1234567, -37.7654321, 145.1236, -37.7653, 184.0, 'src-gis-1', NOW, 'u-pub', 'ORGANISATION_PUBLISHER', 'org-v', 'HUMAN'),
        'PUBLISHER')
ok("INSERT INTO partner_publisher_grants VALUES ('pgr_1','u-pub','org-v','orgadmin@example.gov.au',?, 'HUMAN')", (NOW,))
refused("INSERT INTO partner_publisher_grants VALUES ('pgr_x','u-other','org-v','orgadmin',?, 'HUMAN')", (NOW,), 'member of the organisation')
ok(GEOM, ('geom_1', 'site_bed14', None, 'MANAGED_ASSET', 'LAND_MANAGER_SUPPLIED', 'Polygon', bed,
          145.1234567, -37.7654321, 145.1236, -37.7653, 184.0, 'src-gis-1', NOW, 'u-pub', 'ORGANISATION_PUBLISHER', 'org-v', 'HUMAN'))
stored = DB.execute("SELECT json_extract(geojson,'$.coordinates[0][0][0]') FROM site_geometries WHERE geometry_id='geom_1'").fetchone()[0]
assert stored == 145.1234567, 'managed-asset geometry keeps full source precision'
refused(GEOM, ('geom_obs', 'site_bed14', None, 'COMMUNITY_OBSERVER', 'LAND_MANAGER_SUPPLIED', 'Point', '{"type":"Point","coordinates":[145.1,-37.7]}',
               145.1, -37.7, 145.1, -37.7, None, 's', NOW, 'reviewer', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'), 'CHECK')
refused(GEOM, ('geom_comm', 'site_bed14', None, 'MANAGED_ASSET', 'COMMUNITY_OBSERVATION', 'Point', '{"type":"Point","coordinates":[145.1,-37.7]}',
               145.1, -37.7, 145.1, -37.7, None, 's', NOW, 'reviewer', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'), 'CHECK')
refused(GEOM, ('geom_inv', 'site_far', None, 'PUBLIC_LAND_PARCEL', 'THIRD_PARTY_PUBLIC_RECORD', 'Point', '{"type":"Point","coordinates":[145.1,-37.7]}',
               146, -37.7, 145, -37.7, None, 's', NOW, 'reviewer', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'), 'CHECK')
refused(GEOM, ('geom_type', 'site_far', None, 'PUBLIC_LAND_PARCEL', 'THIRD_PARTY_PUBLIC_RECORD', 'Polygon', '{"type":"Point","coordinates":[145.1,-37.7]}',
               145.1, -37.7, 145.1, -37.7, None, 's', NOW, 'reviewer', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'), 'CHECK')
# Out of scope: org-v cannot publish geometry for a site org-other manages.
refused(GEOM, ('geom_scope', 'site_far', None, 'MANAGED_ASSET', 'LAND_MANAGER_SUPPLIED', 'Point', '{"type":"Point","coordinates":[146.5,-38.1]}',
               146.5, -38.1, 146.5, -38.1, None, 's', NOW, 'u-pub', 'ORGANISATION_PUBLISHER', 'org-v', 'HUMAN'), 'PUBLISHER')
ok(GEOM, ('geom_far', 'site_far', None, 'PUBLIC_LAND_PARCEL', 'THIRD_PARTY_PUBLIC_RECORD', 'Point', '{"type":"Point","coordinates":[146.5,-38.1]}',
          146.5, -38.1, 146.5, -38.1, None, 'plm25.1', NOW, 'reviewer@substriva', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'))

# --- events: distinct from observations; unknowns required; chemicals need documents ---------
EVT = """INSERT INTO events (event_id, site_id, geometry_id, supersedes_event_id, event_type, summary, occurred_from,
         date_precision, evidence_class, provenance_class, known_json, unknown_json, published_at, published_by,
         publisher_kind, publisher_organisation_id, actor_kind) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"""
UNK = '["Whether the bed was accessible during the work is not stated."]'
base = ('site_bed14', 'geom_1', None, 'MULCH_REPLACEMENT', 'Mulch replaced across bed 014 (work order).', '2026-09-23', 'DAY',
        'DOCUMENT', 'LAND_MANAGER_SUPPLIED', '["Work order records mulch replacement."]', UNK, NOW, 'u-pub', 'ORGANISATION_PUBLISHER', 'org-v', 'HUMAN')
ok(EVT, ('evt_1',) + base)
refused(EVT, ('evt_obs',) + base[:8] + ('COMMUNITY_OBSERVATION',) + base[9:], 'CHECK')
refused(EVT, ('evt_nounk',) + base[:10] + ('[]',) + base[11:], 'CHECK')
refused(EVT, ('evt_herb',) + base[:3] + ('HERBICIDE_APPLICATION',) + base[4:7] + ('WITNESS',) + base[8:], 'CHECK')
refused(EVT, ('evt_absence',) + base[:3] + ('NOT_TREATED',) + base[4:], 'CHECK')
refused(EVT, ('evt_bot',) + base[:15] + ('MACHINE',), 'CHECK')
refused(EVT, ('evt_research',) + base[:8] + ('SUBSTRIVA_RESEARCH',) + base[9:], 'CHECK')  # orgs publish only their own records
refused(EVT, ('evt_nogrant',) + base[:12] + ('u-nogrant',) + base[13:], 'PUBLISHER')
refused(EVT, ('evt_unver',) + base[:12] + ('u-unverified', 'ORGANISATION_PUBLISHER', 'org-u', 'HUMAN'), 'PUBLISHER')
ok(EVT, ('evt_herb_doc', 'site_far', 'geom_far', None, 'HERBICIDE_APPLICATION', 'Council spray register lists an application.',
         '2026-08-01', 'DAY', 'DOCUMENT', 'THIRD_PARTY_PUBLIC_RECORD', '["The register lists an application on this date."]',
         '["Product, rate and exact extent are not stated."]', NOW, 'reviewer@substriva', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'))

# An event is not public until it has a source.
def public_event_ids():
    return {r[0] for r in DB.execute('SELECT event_id FROM public_events')}
assert public_event_ids() == set(), 'sourceless events must not be public'
SRC = """INSERT INTO event_sources (event_id, source_id, role, source_title, source_url, content_sha256, originating_source_id,
         retrieved_at, added_at) VALUES (?,?,?,?,?,?,?,?,?)"""
ok(SRC, ('evt_1', 'src-wo-1', 'PRIMARY', 'Work order 4411', 'https://example.gov.au/wo/4411', 'a' * 64, 'src-wo-1', NOW, NOW))
ok(SRC, ('evt_herb_doc', 'src-reg', 'PRIMARY', 'Spray register', 'https://example.gov.au/register.pdf', None, 'src-reg', NOW, NOW))
refused(SRC, ('evt_1', 'src-http', 'PRIMARY', 'x', 'http://insecure.example', None, 'x', NOW, NOW), 'CHECK')
refused(SRC, ('evt_1', 'src-hash', 'PRIMARY', 'x', None, 'NOT-A-HASH', 'x', NOW, NOW), 'CHECK')
assert public_event_ids() == {'evt_1', 'evt_herb_doc'}

# --- append-only ------------------------------------------------------------------------------
for statement in ("UPDATE events SET summary='edited' WHERE event_id='evt_1'", "DELETE FROM events WHERE event_id='evt_1'",
                  "UPDATE site_geometries SET area_m2=1 WHERE geometry_id='geom_1'", "DELETE FROM site_geometries",
                  "UPDATE sites SET name='x'", "DELETE FROM sites", "UPDATE event_sources SET role='CORROBORATING'",
                  "DELETE FROM event_sources", "UPDATE partner_publisher_grants SET user_id='u-other'", "DELETE FROM partner_publisher_grants"):
    refused(statement, (), 'append-only' if 'grant' in statement or 'sources' in statement or 'sites' in statement else '')

# --- supersession and withdrawal --------------------------------------------------------------
ok(EVT, ('evt_1b', 'site_bed14', 'geom_1', 'evt_1', 'MULCH_REPLACEMENT', 'Mulch replaced across bed 014; quantity corrected.',
         '2026-09-23', 'DAY', 'DOCUMENT', 'LAND_MANAGER_SUPPLIED', '["Work order records mulch replacement."]', UNK, NOW,
         'u-pub', 'ORGANISATION_PUBLISHER', 'org-v', 'HUMAN'))
ok(SRC, ('evt_1b', 'src-wo-1', 'PRIMARY', 'Work order 4411 (rev 2)', 'https://example.gov.au/wo/4411', None, 'src-wo-1', NOW, NOW))
assert public_event_ids() == {'evt_1b', 'evt_herb_doc'}, 'superseded event must leave the public view'
refused(EVT, ('evt_1c', 'site_bed14', 'geom_1', 'evt_1', 'MULCH_REPLACEMENT', 'Second attempt to supersede evt_1.', '2026-09-23', 'DAY',
              'DOCUMENT', 'LAND_MANAGER_SUPPLIED', '[]', UNK, NOW, 'u-pub', 'ORGANISATION_PUBLISHER', 'org-v', 'HUMAN'), 'UNIQUE')
refused(EVT, ('evt_cross', 'site_bed14', 'geom_1', 'evt_herb_doc', 'OTHER', 'Cross-site supersede attempt.', None, 'UNKNOWN',
              'DOCUMENT', 'THIRD_PARTY_PUBLIC_RECORD', '[]', UNK, NOW, 'reviewer', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'), 'same site')
ok("INSERT INTO event_withdrawals VALUES ('evt_herb_doc','Register entry was for a different reserve.',?,'reviewer@substriva','HUMAN')", (NOW,))
assert public_event_ids() == {'evt_1b'}, 'withdrawn event must leave the public view'

# Revoking the grant stops further publication by that person.
ok("INSERT INTO partner_publisher_revocations VALUES ('pgr_1','orgadmin@example.gov.au',?,'Role change','HUMAN')", (NOW,))
refused(EVT, ('evt_after_revoke',) + base[:15] + ('HUMAN',), 'PUBLISHER')

# --- revision chain ---------------------------------------------------------------------------
REV = """INSERT INTO site_revisions (revision_id, site_id, sequence, entity_type, entity_id, change_kind, previous_hash, new_hash,
         snapshot_json, actor_ref, actor_kind, organisation_id, recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"""
ok(REV, ('rev_1', 'site_bed14', 1, 'SITE', 'site_bed14', 'CREATED', None, '1' * 64, '{}', 'u-pub', 'HUMAN', 'org-v', NOW))
ok(REV, ('rev_2', 'site_bed14', 2, 'GEOMETRY', 'geom_1', 'PUBLISHED', '1' * 64, '2' * 64, '{}', 'u-pub', 'HUMAN', 'org-v', NOW))
refused(REV, ('rev_3', 'site_bed14', 3, 'EVENT', 'evt_1', 'PUBLISHED', 'f' * 64, '3' * 64, '{}', 'u-pub', 'HUMAN', 'org-v', NOW), 'chain broken')
refused(REV, ('rev_1x', 'site_far', 1, 'SITE', 'site_far', 'CREATED', '0' * 64, '4' * 64, '{}', 'x', 'HUMAN', None, NOW), 'CHECK')
refused("UPDATE site_revisions SET reason='x'", (), 'append-only')

# --- geometry supersession and the viewport query ---------------------------------------------
bed2 = '{"type":"Polygon","coordinates":[[[145.12345,-37.76545],[145.1237,-37.76545],[145.1237,-37.7652],[145.12345,-37.7652],[145.12345,-37.76545]]]}'
ok(GEOM, ('geom_2', 'site_bed14', 'geom_1', 'MANAGED_ASSET', 'THIRD_PARTY_PUBLIC_RECORD', 'Polygon', bed2,
          145.12345, -37.76545, 145.1237, -37.7652, 200.0, 'src-gis-2', NOW, 'reviewer@substriva', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'))
refused(GEOM, ('geom_x', 'site_far', 'geom_2', 'PUBLIC_LAND_PARCEL', 'THIRD_PARTY_PUBLIC_RECORD', 'Point', '{"type":"Point","coordinates":[146.5,-38.1]}',
               146.5, -38.1, 146.5, -38.1, None, 's', NOW, 'reviewer', 'SUBSTRIVA_REVIEWER', None, 'HUMAN'), 'same site')

DB.execute("""INSERT INTO partner_submissions (submission_id, record_key, organisation_id, stage, record_version, record_type, title,
              submitted_by, submitted_at) VALUES ('sub-draft','rk','org-v','DRAFT',1,'EVENT','Draft: unpublished spray note','u-pub',?)""", (NOW,))

def numbered(*values):
    # D1 binds ?1..?N positionally; Python binds numbered placeholders by name.
    return {str(i + 1): v for i, v in enumerate(values)}


def viewport(w, s, e, n, limit=500):
    return [r[1] for r in DB.execute(VIEWPORT_SQL, numbered(w, s, e, n, limit))]
assert viewport(145.0, -37.9, 145.3, -37.6) == ['site_bed14'], viewport(145.0, -37.9, 145.3, -37.6)
assert DB.execute(VIEWPORT_SQL, numbered(145.0, -37.9, 145.3, -37.6, 500)).fetchone()[0] == 'geom_2', 'only the current geometry is served'
assert viewport(146.4, -38.2, 146.6, -38.0) == ['site_far']
assert viewport(140.0, -36.0, 141.0, -35.0) == []
passed += 4

events = DB.execute(SITE_EVENTS_SQL, numbered('site_bed14')).fetchall()
assert [e[0] for e in events] == ['evt_1b'], events
assert all('spray note' not in str(row) for row in events), 'draft submission text must never reach a public query'
passed += 2

plan = ' '.join(str(r) for r in DB.execute('EXPLAIN QUERY PLAN ' + VIEWPORT_SQL, numbered(145.0, -37.9, 145.3, -37.6, 500)))
assert 'idx_geom_bbox' in plan, f'viewport query must use a bbox index: {plan}'
passed += 1

# --- export: public views only, organisation names only, deterministic -------------------------
import subprocess, sys, tempfile, json as _json
with tempfile.TemporaryDirectory() as tmp:
    db_path, out_path = Path(tmp) / 'd1.sqlite', Path(tmp) / 'sites.json'
    DB.commit()
    backup_db = sqlite3.connect(db_path)
    try:
        DB.backup(backup_db)
    finally:
        backup_db.close()
    run = lambda: subprocess.run([sys.executable, str(ROOT / 'tools/export_sites.py'), '--sqlite', str(db_path), '--output', str(out_path)],
                                 capture_output=True, text=True, check=True)
    run(); first = out_path.read_bytes(); run()
    assert out_path.read_bytes() == first, 'export must be deterministic'
    exported = _json.loads(first)
    by_slug = {site['slug']: site for site in exported['sites']}
    assert set(by_slug) == {'hillcrest-reserve-bed-014', 'far-reserve'}
    assert [e['event_id'] for e in by_slug['hillcrest-reserve-bed-014']['events']] == ['evt_1b']
    assert by_slug['hillcrest-reserve-bed-014']['geometry']['geometry_id'] == 'geom_2', 'only the current geometry is exported'
    assert by_slug['far-reserve']['events'] == [], 'withdrawn events are not exported'
    assert by_slug['hillcrest-reserve-bed-014']['events'][0]['publisher_organisation_name'] == 'Org org-v'
    text = first.decode('utf-8')
    for leak in ('published_by', 'u-pub', 'reviewer@substriva', 'orgadmin', 'spray note', '@example.gov.au'):
        assert leak not in text, f'export leaked {leak}'
    passed += 6

print(f'SUBSTRIVA SITES SQL: PASS ({passed} checks)')
