#!/usr/bin/env python
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

def load(name):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []

def save(name, obj):
    (DATA / name).write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

sources = load("sources.json")
checks = load("source_checks.json")
report = load("REVERIFICATION_REPORT.json")

rows = {r.get("id"): r for r in report.get("council_sources", [])}
ok_ids = {sid for sid, r in rows.items() if r.get("ok")}
failed = {sid: r for sid, r in rows.items() if not r.get("ok")}

# 1. Backfill explicit provenance state ONLY for sources proven successful by
#    the latest reverification report.
fixed_sources = 0
for s in sources:
    sid = s.get("id")
    r = rows.get(sid)
    if not r or not r.get("ok"):
        continue

    # The reverifier hashed the raw HTTP response body; make that fact explicit.
    s["hash_status"] = "VERIFIED_BYTES"
    s["hash_basis"] = "RAW_HTTP_RESPONSE_BYTES"
    s["fetch_outcome"] = f"HTTP_{r.get('status', s.get('fetch_status', 'OK'))}"
    if r.get("final_url"):
        s["url"] = r["final_url"]
    if r.get("retrieved_at"):
        s["retrieved_at"] = r["retrieved_at"]
    if r.get("content_hash"):
        s["content_hash"] = r["content_hash"]
    fixed_sources += 1

# 2. The eight source checks whose discovered source failed reverification can
#    no longer truthfully remain SOURCE_FOUND with an empty source_ids array.
#    Reclassify only those rows, preserving the original discovery fact in note.
fixed_checks = 0
for c in checks:
    missing = [sid for sid in c.get("source_ids", []) if sid in failed]
    # reverify_quarantine.py may already have removed the ids, so also recover
    # source id from its appended note.
    if not missing and c.get("outcome") == "SOURCE_FOUND" and not c.get("source_ids"):
        note = c.get("note") or ""
        for sid in failed:
            if sid in note:
                missing.append(sid)
                break

    if not missing:
        continue

    sid = missing[0]
    r = failed[sid]
    status = r.get("status", "FETCH_FAILED")
    if status in {"ROBOTS_DENIED", "ROBOTS_UNAVAILABLE"}:
        c["outcome"] = "ACCESS_BLOCKED"
    else:
        c["outcome"] = "CHECK_FAILED"
    c["source_ids"] = []
    c["note"] = (
        (c.get("note") or "").strip()
        + f" Historical discovery referenced {sid}, but current provenance verification "
          f"did not succeed ({status}); the source remains quarantined and is not live."
    ).strip()
    fixed_checks += 1

save("sources.json", sources)
save("source_checks.json", checks)

print("SUBSTRIVA V0.2.4 PROVENANCE REPAIR")
print(f"  sources marked VERIFIED_BYTES from reverification report: {fixed_sources}")
print(f"  failed source checks reclassified honestly: {fixed_checks}")
print("  no records published")
print("  no woodchip offers restored")
