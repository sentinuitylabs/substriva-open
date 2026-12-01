#!/usr/bin/env python
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
from __future__ import annotations
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

def load(name):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []

sources = load("sources.json")
candidates = load("candidates.json")
checks = load("source_checks.json")
offers = load("woodchip_offers.json")
changes = load("change_log.json")
records = load("records.json")

errors=[]
warnings=[]

source_ids={s.get("id") for s in sources}
for c in checks:
    missing=[sid for sid in c.get("source_ids",[]) if sid not in source_ids]
    if missing:
        errors.append(f"{c.get('id')}: dangling source_ids {missing}")

for c in candidates:
    missing=[sid for sid in c.get("source_ids",[]) if sid not in source_ids]
    if missing:
        errors.append(f"{c.get('id')}: candidate cites missing source_ids {missing}")

for e in changes:
    if e.get("kind") == "SOURCE_VERIFIED" and not e.get("reviewer_id"):
        errors.append(f"{e.get('id')}: SOURCE_VERIFIED has no reviewer")
    if e.get("kind") == "WOODCHIP_SUPPLY_CHANGED" and not offers:
        errors.append(f"{e.get('id')}: woodchip change event is live while public offers are empty")

for s in sources:
    if not s.get("retrieved_at"):
        errors.append(f"{s.get('id')}: missing retrieved_at")
    h=s.get("content_hash")
    if not (isinstance(h,str) and h.startswith("sha256:") and len(h)==71):
        errors.append(f"{s.get('id')}: missing/invalid byte hash")

for r in records:
    if r.get("status") == "published":
        missing=[sid for sid in r.get("source_ids",[]) if sid not in source_ids]
        if missing:
            errors.append(f"{r.get('id')}: published record cites missing sources {missing}")

if not sources:
    warnings.append("No byte-verified live sources yet.")
if not records:
    warnings.append("No published records yet.")
if not offers:
    warnings.append("Woodchip public offers are withheld pending term-by-term reverification.")

print("SUBSTRIVA WHAT-YOU-SEE-IS-WHAT-YOU-GET AUDIT")
print(f"  sources live       {len(sources)}")
print(f"  candidates live    {len(candidates)}")
print(f"  source checks      {len(checks)}")
print(f"  published records  {len([r for r in records if r.get('status')=='published'])}")
print(f"  woodchip offers    {len(offers)}")
print(f"  change events      {len(changes)}")
for w in warnings:
    print("  WARN:", w)
if errors:
    print("\nFAIL")
    for e in errors:
        print(" -",e)
    sys.exit(1)
print("\nPASS: no dangling or self-contradictory public provenance detected.")
