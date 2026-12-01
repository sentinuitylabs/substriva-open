#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""SQLite sign-off for the Substriva verified-organisation work-log migration."""
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB = sqlite3.connect(':memory:')
DB.execute('PRAGMA foreign_keys=ON')

for relative in ('migrations/0003_partner_network.sql', 'migrations/0004_operator_work_log.sql'):
    DB.executescript((ROOT / relative).read_text(encoding='utf-8'))
# Additive migrations must be safe to re-run.
DB.executescript((ROOT / 'migrations/0004_operator_work_log.sql').read_text(encoding='utf-8'))

tables = {
    row[0]
    for row in DB.execute("SELECT name FROM sqlite_master WHERE type='table'")
}
required = {
    'partner_operator_profiles',
    'partner_operator_sessions',
    'partner_operator_track_points',
}
missing = sorted(required - tables)
assert not missing, f'missing work-log tables: {missing}'
assert not {'operator_profiles', 'operator_sessions', 'operator_track_points'} & tables, 'legacy Enroofe operator tables must not exist'

now = '2026-09-20T00:00:00.000Z'
DB.execute(
    """INSERT INTO partner_organisations
       (organisation_id, organisation_name, organisation_type, organisation_slug, node_id,
        allowed_email_domains, contact_status, node_state, verification_status,
        verified_by, verified_at, verification_method, official_contact_source, created_at)
       VALUES (?,?,?,?,?,'[\"example.gov.au\"]','VERIFIED','IDENTITY_VERIFIED','IDENTITY_VERIFIED',?,?,?,?,?)""",
    ('org-1', 'Example Land Manager', 'local_council', 'example-land-manager', 'node-org-1',
     'admin@example.gov.au', now, 'official-domain-and-contact', 'https://example.gov.au/contact', now),
)
DB.execute(
    """INSERT INTO partner_users
       (user_id, organisation_id, email, password_hash, role, status, email_verified_at, created_at)
       VALUES (?,?,?,?, 'CONTRIBUTOR','ACTIVE',?,?)""",
    ('u-1', 'org-1', 'worker@example.gov.au', 'pbkdf2$sha256$test', now, now),
)
DB.execute(
    """INSERT INTO partner_operator_profiles
       (user_id, organisation_id, operational_role, relationship, authority_confirmed_at,
        terms_version, terms_accepted_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)""",
    ('u-1', 'org-1', 'council_staff', 'employee', now, '2026-09-20.1', now, now, now),
)
DB.execute(
    """INSERT INTO partner_operator_sessions
       (id, organisation_id, user_id, operational_role, relationship, work_type,
        client_organisation, status, review_state, started_at, location_consent_at,
        authority_confirmed_at, terms_version, terms_accepted_at, delete_after, created_at, updated_at)
       VALUES (?,?,?,?,?,? ,?,'active','private_review',?,?,?,?,?,?,?,?)""",
    ('s-1', 'org-1', 'u-1', 'council_staff', 'employee', 'mowing_grounds',
     'Example Land Manager', now, now, now, '2026-09-20.1', now, '2026-12-19T00:00:00.000Z', now, now),
)
DB.execute(
    """INSERT INTO partner_operator_track_points
       (id, session_id, captured_at, accuracy_m, public_lat, public_lon, encrypted_fix, fix_iv, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)""",
    ('p-1', 's-1', now, 10.0, -37.800, 145.100, 'ciphertext', 'iv', now),
)

# Rounded public geometry is enforced at the database boundary.
try:
    DB.execute(
        """INSERT INTO partner_operator_track_points
           (id, session_id, captured_at, accuracy_m, public_lat, public_lon, encrypted_fix, fix_iv, created_at)
           VALUES (?,?,?,?,?,?,?,?,?)""",
        ('p-bad', 's-1', now, 10.0, -37.8004, 145.100, 'ciphertext', 'iv', now),
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError('unrounded public latitude was accepted')

# Chemical application rows must include the complete bounded context.
try:
    DB.execute(
        """INSERT INTO partner_operator_sessions
           (id, organisation_id, user_id, operational_role, relationship, work_type,
            client_organisation, status, review_state, started_at, location_consent_at,
            authority_confirmed_at, terms_version, terms_accepted_at, delete_after, created_at, updated_at)
           VALUES (?,?,?,?,?,? ,?,'submitted','private_review',?,?,?,?,?,?,?,?)""",
        ('s-bad', 'org-1', 'u-1', 'council_staff', 'employee', 'chemical_application',
         'Example Land Manager', now, now, now, '2026-09-20.1', now, '2026-12-19T00:00:00.000Z', now, now),
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError('incomplete chemical application row was accepted')

# Deleting the user must remove the profile/session and cascade through exact track points.
DB.execute("DELETE FROM partner_users WHERE user_id='u-1'")
assert DB.execute("SELECT COUNT(*) FROM partner_operator_profiles").fetchone()[0] == 0
assert DB.execute("SELECT COUNT(*) FROM partner_operator_sessions").fetchone()[0] == 0
assert DB.execute("SELECT COUNT(*) FROM partner_operator_track_points").fetchone()[0] == 0

print('SUBSTRIVA OPERATOR WORK-LOG SQL: PASS')
