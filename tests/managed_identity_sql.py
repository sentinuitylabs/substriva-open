#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Proof for migrations/0008_managed_identity.sql == migrations_pending/managed_identity.PROVISIONAL.sql.

Runs the migration against BOTH chains, each migration file in its own
transaction (as D1 applies them), with foreign keys enforced:

  BOOTSTRAP   migrations/0002..0008 on an empty database
  HISTORICAL  pre-baseline partner schema (migrations/0002..0005) with legacy
              data, then migrations_live/0001..0004 - i.e. production's path.
"""
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NOW = '2026-10-04T00:00:00.000Z'
passed = 0


def apply(db, relative):
    sql = (ROOT / relative).read_text(encoding='utf-8-sig')
    db.executescript('BEGIN;\n' + sql + '\nCOMMIT;')


def fresh():
    db = sqlite3.connect(':memory:', isolation_level=None)
    db.execute('PRAGMA foreign_keys=ON')
    return db


def check(cond, label):
    global passed
    assert cond, label
    passed += 1


def refused(db, sql, params, needle):
    global passed
    try:
        db.execute(sql, params)
    except sqlite3.IntegrityError as error:
        assert needle.lower() in str(error).lower(), f'wrong refusal for {needle!r}: {error}'
        passed += 1
        return
    raise AssertionError(f'expected refusal ({needle}): {sql[:70]}')


ORG = """INSERT INTO partner_organisations (organisation_id, organisation_name, organisation_type,
  organisation_slug, node_id, verification_status, verified_by, verified_at, verification_method,
  official_contact_source, created_at) VALUES (?,?,?,?,?,'IDENTITY_VERIFIED','test-verifier',?,'TEST','TEST',?)"""
USER = """INSERT INTO partner_users (user_id, organisation_id, email, password_hash, role, status, created_at, auth_method)
  VALUES (?,?,?,?,?,?,?,?)"""
LEGACY_USER = """INSERT INTO partner_users (user_id, organisation_id, email, password_hash, role, status, created_at)
  VALUES (?,?,?,?,?,?,?)"""
PBKDF2 = 'pbkdf2$sha256$600000$c2FsdA$aGFzaA'


def seed_legacy(db):
    """Data that exists BEFORE the migration, in the old schema."""
    db.execute(ORG, ('org_test_a', 'TEST ORG A', 'COUNCIL', 'test-org-a', 'node_test_a', NOW, NOW))
    db.execute(LEGACY_USER, ('usr_legacy_active', 'org_test_a', 'legacy@test.invalid', PBKDF2, 'ORG_ADMIN', 'ACTIVE', NOW))
    db.execute(LEGACY_USER, ('usr_legacy_invited', 'org_test_a', 'invited@test.invalid', None, 'CONTRIBUTOR', 'INVITED', NOW))
    db.execute("""INSERT INTO partner_sessions (session_id, user_id, token_hash, issued_at, expires_at)
                  VALUES ('ses_1','usr_legacy_active','h1',?,?)""", (NOW, '2026-10-05T00:00:00.000Z'))
    db.execute("""INSERT INTO partner_submissions (submission_id, record_key, organisation_id, record_version,
                  record_type, title, submitted_by, submitted_at) VALUES ('sub_legacy','rk_1','org_test_a',1,'EVENT','legacy',
                  'usr_legacy_invited',?)""", (NOW,))
    db.execute("""INSERT INTO partner_audit_log (audit_id, actor_user_id, organisation_id, action, timestamp)
                  VALUES ('aud_legacy','usr_legacy_active','org_test_a','LEGACY_LOGIN',?)""", (NOW,))


def seed_grant(db, grant_id, user_id):
    db.execute("""INSERT INTO partner_publisher_grants (grant_id, user_id, organisation_id, granted_by, granted_at, actor_kind)
                  VALUES (?,?, 'org_test_a', 'usr_legacy_active', ?, 'HUMAN')""", (grant_id, user_id, NOW))


def behaviour(db, chain):
    # schema integrity after the rebuild
    check(db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok', f'{chain}: integrity')
    check(db.execute('PRAGMA foreign_key_check').fetchall() == [], f'{chain}: no dangling foreign keys')
    trig = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='trigger'")}
    for t in ('events_org_publisher_scope', 'geometries_org_publisher_scope', 'publisher_grants_same_org',
              'identities_managed_only', 'submissions_reviewer_not_submitter', 'audit_no_update'):
        check(t in trig, f'{chain}: trigger {t} present')

    # 1. a managed user may be ACTIVE with no password
    db.execute(USER, ('usr_mgd_pub', 'org_test_a', 'publisher@test.invalid', None, 'REVIEWER', 'ACTIVE', NOW, 'MANAGED_ACCESS'))
    db.execute(USER, ('usr_mgd_ops', 'org_test_a', 'operator@test.invalid', None, 'CONTRIBUTOR', 'ACTIVE', NOW, 'MANAGED_ACCESS'))
    # 2. a managed user can never hold a password
    refused(db, USER, ('usr_bad1', 'org_test_a', 'bad1@test.invalid', PBKDF2, 'CONTRIBUTOR', 'ACTIVE', NOW, 'MANAGED_ACCESS'), 'CHECK')
    # 3. an active legacy user still needs a hash (old guarantee kept)
    refused(db, USER, ('usr_bad2', 'org_test_a', 'bad2@test.invalid', None, 'CONTRIBUTOR', 'ACTIVE', NOW, 'LEGACY_PASSWORD'), 'CHECK')
    # 4. identity bindings: managed only, unique subject, append-only
    bind = """INSERT INTO partner_identities (identity_id, user_id, provider, issuer, subject, verified_email, bound_by, bound_at)
              VALUES (?,?,'CLOUDFLARE_ACCESS','https://team.cloudflareaccess.com',?,?, 'usr_legacy_active', ?)"""
    db.execute(bind, ('idn_1', 'usr_mgd_pub', 'sub-pub', 'publisher@test.invalid', NOW))
    refused(db, bind, ('idn_2', 'usr_legacy_active', 'sub-legacy', None, NOW), 'MANAGED_ACCESS')
    refused(db, bind, ('idn_3', 'usr_mgd_ops', 'sub-pub', None, NOW), 'UNIQUE')
    refused(db, "UPDATE partner_identities SET subject='x' WHERE identity_id='idn_1'", (), 'append-only')
    refused(db, "DELETE FROM partner_identities WHERE identity_id='idn_1'", (), 'append-only')
    # 5. publication through the UNCHANGED 0006 trigger now works for a managed publisher
    seed_grant(db, 'pgr_mgd', 'usr_mgd_pub')
    db.execute("""INSERT INTO sites (site_id, slug, name, site_kind, manager_organisation_id, created_at, created_by, actor_kind)
                  VALUES ('site_t1','test-site','TEST SITE','RESERVE','org_test_a',?, 'usr_mgd_ops','HUMAN')""", (NOW,))
    evt = """INSERT INTO events (event_id, site_id, event_type, summary, date_precision, evidence_class, provenance_class,
             known_json, unknown_json, published_at, published_by, publisher_kind, publisher_organisation_id, actor_kind)
             VALUES (?, 'site_t1', 'MAINTENANCE', 'TEST', 'MONTH', 'DOCUMENT', 'LAND_MANAGER_SUPPLIED', '[]', '["test"]',
             ?, ?, 'ORGANISATION_PUBLISHER', 'org_test_a', 'HUMAN')"""
    db.execute(evt, ('evt_ok', NOW, 'usr_mgd_pub'))
    check(True, f'{chain}: managed publisher passes the original publication trigger')
    # 6. ...but an ungranted managed operator still cannot publish
    refused(db, evt, ('evt_bad', NOW, 'usr_mgd_ops'), 'PUBLISHER')
    # 7. suspension removes publication even with a live grant
    db.execute("UPDATE partner_users SET status='SUSPENDED' WHERE user_id='usr_mgd_pub'")
    refused(db, evt, ('evt_bad2', NOW, 'usr_mgd_pub'), 'PUBLISHER')
    db.execute("UPDATE partner_users SET status='ACTIVE' WHERE user_id='usr_mgd_pub'")
    # 8. separation of duties on review, immutability after publication
    db.execute("""INSERT INTO partner_submissions (submission_id, record_key, organisation_id, record_version,
                  record_type, title, submitted_by, submitted_at) VALUES ('sub_new','rk_2','org_test_a',1,'EVENT','t','usr_mgd_ops',?)""", (NOW,))
    refused(db, "UPDATE partner_submissions SET reviewed_by='usr_mgd_ops' WHERE submission_id='sub_new'", (), 'reviewed by the person')
    db.execute("UPDATE partner_submissions SET reviewed_by='usr_mgd_pub', reviewed_at=?, stage='PUBLISHED', published_at=? WHERE submission_id='sub_new'", (NOW, NOW))
    refused(db, "UPDATE partner_submissions SET title='edit' WHERE submission_id='sub_new'", (), 'immutable')
    refused(db, "DELETE FROM partner_submissions WHERE submission_id='sub_new'", (), 'append-only')
    # 9. audit is append-only
    db.execute("INSERT INTO partner_audit_log (audit_id, actor_user_id, organisation_id, action, timestamp) VALUES (?, 'usr_mgd_pub', 'org_test_a', 'TEST_AUDIT', ?)", ('aud_' + chain, NOW))
    refused(db, "UPDATE partner_audit_log SET action='x'", (), 'append-only')
    refused(db, "DELETE FROM partner_audit_log", (), 'append-only')


# ---------------- BOOTSTRAP chain ----------------
db = fresh()
for m in ('0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
          '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity'):
    apply(db, f'migrations/{m}.sql')
db.execute(ORG, ('org_test_a', 'TEST ORG A', 'COUNCIL', 'test-org-a', 'node_test_a', NOW, NOW))
db.execute(USER, ('usr_legacy_active', 'org_test_a', 'legacy@test.invalid', PBKDF2, 'ORG_ADMIN', 'ACTIVE', NOW, 'LEGACY_PASSWORD'))
behaviour(db, 'bootstrap')

# ---------------- HISTORICAL production chain ----------------
db = fresh()
for m in ('0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth'):
    apply(db, f'migrations/{m}.sql')          # partner schema that pre-dated tracking
seed_legacy(db)
for m in ('0001_live_baseline_20260925', '0002_sites_events', '0003_source_provenance_registry'):
    apply(db, f'migrations_live/{m}.sql')
seed_grant(db, 'pgr_legacy', 'usr_legacy_active')  # a grant that references a legacy user pre-migration
before = {t: db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0]
          for t in ('partner_users', 'partner_sessions', 'partner_submissions', 'partner_audit_log', 'partner_publisher_grants')}
trig_before = {r[0]: r[1] for r in db.execute("SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name IN ('publisher_grants_same_org','events_org_publisher_scope','geometries_org_publisher_scope')")}
legacy_row = db.execute("SELECT * FROM partner_users WHERE user_id='usr_legacy_active'").fetchone()
apply(db, 'migrations_pending/managed_identity.PROVISIONAL.sql')
after = {t: db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0] for t in before}
trig_after = {r[0]: r[1] for r in db.execute("SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name IN ('publisher_grants_same_org','events_org_publisher_scope','geometries_org_publisher_scope')")}
check(len(trig_before) == 3 and trig_before == trig_after, 'historical: 0006 publication triggers recreated byte-identical')
check(before == after, f'historical: row counts preserved {before} -> {after}')
row = db.execute("SELECT * FROM partner_users WHERE user_id='usr_legacy_active'").fetchone()
check(row[:-1] == legacy_row and row[-1] == 'LEGACY_PASSWORD', 'historical: legacy user preserved byte-for-byte, marked LEGACY_PASSWORD')
behaviour(db, 'historical')

# the two chains must end with the same schema for every partner/identity object
def schema(d):
    return sorted((r[0], r[1]) for r in d.execute(
        "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"))
boot = fresh()
for m in ('0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
          '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity'):
    apply(boot, f'migrations/{m}.sql')
check(schema(boot) == schema(db), 'bootstrap and historical chains converge on the same schema objects')
same = (ROOT / 'migrations/0008_managed_identity.sql').read_bytes() == (ROOT / 'migrations_pending/managed_identity.PROVISIONAL.sql').read_bytes()
check(same, 'pending (unnumbered) live copy is byte-identical to bootstrap 0008')

# ---------------- fail-closed preflight ----------------
def preflight_refuses(db, label):
    snapshot = sorted(db.execute("SELECT type, name, sql FROM sqlite_master").fetchall())
    try:
        apply(db, 'migrations/0008_managed_identity.sql')
    except sqlite3.IntegrityError as error:
        db.execute('ROLLBACK') if db.in_transaction else None
        assert 'CHECK' in str(error), error
        check(sorted(db.execute("SELECT type, name, sql FROM sqlite_master").fetchall()) == snapshot,
              f'preflight: {label} refused and schema unchanged')
        return
    raise AssertionError(f'preflight accepted {label}')

preflight_refuses(boot, 'second application')
extra = fresh()
for m in ('0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth'):
    apply(extra, f'migrations/{m}.sql')
extra.execute('ALTER TABLE partner_users ADD COLUMN undocumented_live_column TEXT')
for m in ('0001_live_baseline_20260925', '0002_sites_events', '0003_source_provenance_registry'):
    apply(extra, f'migrations_live/{m}.sql')
preflight_refuses(extra, 'unexpected extra production column')
no_ledger = fresh()
for m in ('0002_community_evidence', '0003_partner_network'):
    apply(no_ledger, f'migrations/{m}.sql')
preflight_refuses(no_ledger, 'database without the 0006 ledger / 0007 registry')

# legacy password identities can never become managed identities
refused(db, "UPDATE partner_users SET auth_method='MANAGED_ACCESS', password_hash=NULL WHERE user_id='usr_legacy_invited'", (), 'immutable')
refused(db, "UPDATE partner_users SET auth_method='MANAGED_ACCESS', password_hash=NULL WHERE user_id='usr_legacy_active'", (), 'immutable')


print(f'managed identity SQL sign-off: {passed} checks passed (bootstrap + historical production chains)')
