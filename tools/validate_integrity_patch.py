# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
from pathlib import Path
import json, sys

ROOT = Path(__file__).resolve().parents[1]
def load(rel):
    return json.loads((ROOT / rel).read_text(encoding="utf-8"))

errors = []
sources = load("data/sources.json")
candidates = load("data/candidates.json")
offers = load("data/woodchip_offers.json")
changes = load("data/change_log.json")
quarantine = load("data/quarantine/QUARANTINE_LEDGER.json")

if sources:
    errors.append(f"expected live sources quarantine reset, found {len(sources)} live sources")
if candidates:
    errors.append(f"expected live candidates quarantine reset, found {len(candidates)} live candidates")
if offers:
    errors.append(f"expected woodchip offers withheld pending reverification, found {len(offers)}")
if any(e.get("kind") == "SOURCE_VERIFIED" and not e.get("reviewer_id") for e in changes):
    errors.append("unreviewed SOURCE_VERIFIED event remains live")
if not quarantine:
    errors.append("quarantine ledger is empty")
home = (ROOT / "src/routes/Home.tsx").read_text(encoding="utf-8")
if "<strong>{publishableRecords.length}</strong>" not in home:
    errors.append("homepage hero is not driven by published record count")
if "Not operating yet" not in home:
    errors.append("homepage does not clearly mark Woodchip Exchange as not operating")
layout = (ROOT / "src/components/Layout.tsx").read_text(encoding="utf-8")
if '<NavLink to="/woodchip">Woodchip Exchange</NavLink>' in layout:
    errors.append("Woodchip Exchange remains in primary navigation")

if errors:
    print("SUBSTRIVA V0.2.2 INTEGRITY PATCH: FAIL")
    for e in errors:
        print(" -", e)
    sys.exit(1)

print("SUBSTRIVA V0.2.2 INTEGRITY PATCH: PASS")
print(f"  quarantined ledger entries: {len(quarantine)}")
print("  live reconstructed sources: 0")
print("  live reconstructed candidates: 0")
print("  live woodchip offers: 0 pending reverification")
print("  hero truth state: published records")
