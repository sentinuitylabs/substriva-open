#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Sign-off for migrations/0009_source_versions_policies.sql (live PROVISIONAL 0005)."""
import sqlite3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
NOW = '2026-10-04T00:00:00.000Z'
passed = 0
def apply(db, rel): db.executescript('BEGIN;\n' + (ROOT / rel).read_text(encoding='utf-8-sig') + '\nCOMMIT;')
def refused(db, sql, params, needle):
    global passed
    try: db.execute(sql, params)
    except sqlite3.IntegrityError as e:
        assert needle.lower() in str(e).lower(), e; passed += 1; return
    raise AssertionError('expected refusal: ' + needle)
for chain, files in (('bootstrap', [f'migrations/{m}.sql' for m in ('0002_community_evidence','0003_partner_network','0004_operator_work_log','0005_admin_auth','0006_sites_events','0007_source_provenance_registry','0008_managed_identity','0009_source_versions_policies')]),
                     ('historical', [f'migrations/{m}.sql' for m in ('0002_community_evidence','0003_partner_network','0004_operator_work_log','0005_admin_auth')] +
                                    [f'migrations_live/{m}.sql' for m in ('0001_live_baseline_20260925','0002_sites_events','0003_source_provenance_registry',)] + ['migrations_pending/managed_identity.PROVISIONAL.sql','migrations_pending/source_versions_policies.PROVISIONAL.sql'])):
    db = sqlite3.connect(':memory:', isolation_level=None); db.execute('PRAGMA foreign_keys=ON')
    for f in files: apply(db, f)
    db.execute("""INSERT INTO source_licences VALUES ('lic_ccby','CC BY 4.0','https://creativecommons.org/licenses/by/4.0/',NULL,NULL,'ALLOWED','ALLOWED','ALLOWED',?, 'test','HUMAN',NULL)""", (NOW,))
    db.execute("""INSERT INTO source_licences VALUES ('lic_mirror','Mirror terms',NULL,NULL,NULL,'RESTRICTED','RESTRICTED','UNKNOWN',?, 'test','HUMAN',NULL)""", (NOW,))
    for sid in ('src_test_lga', 'src_test_other'):
        db.execute("""INSERT INTO source_registry (source_id, source_title, source_kind, publisher_name, access_method, update_cadence,
                      licence_id, rights_summary, source_status, first_registered_at, registered_by, actor_kind)
                      VALUES (?, 'TEST LGA BOUNDARIES', 'OFFICIAL_DATASET', 'TEST PUBLISHER', 'DOWNLOAD', 'ANNUAL', 'lic_ccby', 'CC BY 4.0', 'ACTIVE', ?, 'test', 'HUMAN')""", (sid, NOW))
    ver = """INSERT INTO source_versions (version_id, source_id, version_label, retrieved_at, supersedes_version_id, registered_by, registered_at, actor_kind)
             VALUES (?, ?, ?, ?, ?, 'test', ?, 'HUMAN')"""
    db.execute(ver, ('srv_2025', 'src_test_lga', '2025', NOW, None, NOW))
    db.execute(ver, ('srv_2026', 'src_test_lga', '2026', NOW, 'srv_2025', NOW))
    cur = [r[0] for r in db.execute("SELECT version_id FROM current_source_versions WHERE source_id='src_test_lga'")]
    assert cur == ['srv_2026'], cur; passed += 1
    refused(db, ver, ('srv_2027', 'src_test_lga', '2027', NOW, 'srv_2025', NOW), 'UNIQUE')          # no forked supersession
    refused(db, ver, ('srv_x', 'src_test_other', 'x', NOW, 'srv_2026', NOW), 'same source')
    refused(db, "UPDATE source_versions SET version_label='z'", (), 'immutable')
    refused(db, "DELETE FROM source_versions", (), 'immutable')
    pol = """INSERT INTO source_policies (policy_id, source_id, share_alike, storage_policy, publication_policy, legal_truth_disclaimer,
             custodian_licence_id, mirror_licence_id, licence_conflict_note, reviewed_at, reviewed_by, actor_kind)
             VALUES (?, 'src_test_lga', 'NO', ?, ?, 'Boundaries are administrative, not legal title.', ?, ?, ?, ?, 'test', 'HUMAN')"""
    db.execute(pol, ('pol_1', 'STORE_FULL', 'PUBLISH_DERIVED', 'lic_ccby', 'lic_ccby', None, NOW))
    refused(db, pol, ('pol_2', 'LINK_ONLY', 'PUBLISH_FULL', None, None, None, NOW), 'CHECK')        # restricted storage cannot publish full
    refused(db, pol, ('pol_3', 'STORE_FULL', 'PUBLISH_FULL', 'lic_ccby', 'lic_mirror', None, NOW), 'CHECK')  # undocumented licence conflict
    db.execute(pol, ('pol_4', 'STORE_FULL', 'PUBLISH_METADATA_ONLY', 'lic_ccby', 'lic_mirror', 'Mirror adds restrictive terms; custodian licence governs.', NOW)); passed += 1
    assert db.execute('PRAGMA foreign_key_check').fetchall() == []; passed += 1
print(f'source versions/policies SQL sign-off: {passed} checks passed (bootstrap + historical)')
