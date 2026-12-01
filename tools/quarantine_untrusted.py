#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Quarantine untrusted acquisition metadata.

Nothing here is deleted. Everything removed from live data is written to
data/quarantine/ with the reason, so the removal is auditable and reversible if
a record is later re-fetched and confirmed.

What gets quarantined and why:

  * Sources whose retrieved_at collapses onto a small set of identical
    timestamps. A real fetch loop produces distinct second-level times. A
    rounded, shared timestamp means the value was assigned in bulk, which means
    the content hash beside it has no dated baseline and cannot detect drift.

  * Content hashes that came with those sources. A hash nobody can reproduce is
    worse than no hash, because it looks like provenance.

  * Change-log events claiming SOURCE_VERIFIED while every candidate is still
    model-proposed and unreviewed. That event would tell the public that a
    person checked something when no person has.

  * Woodchip offers not independently re-confirmed against a retrievable page.

  * service_postcodes entries written as ranges ("3000-3207"). The matcher does
    exact membership, so a range string silently matches nothing.
"""

from __future__ import annotations

import json
import re
import shutil
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
QUARANTINE = DATA / "quarantine"
QUARANTINE.mkdir(parents=True, exist_ok=True)

NOW = datetime.now(timezone.utc).isoformat(timespec="seconds")

# Suppliers confirmed by an independent retrieval keep their place. Everything
# else goes to quarantine until someone opens the page.
CONFIRMED_SUPPLIERS: set[str] = set()

ledger: list[dict] = []


def load(name: str):
    p = DATA / name
    return json.loads(p.read_text()) if p.exists() else []


def save(name: str, payload) -> None:
    (DATA / name).write_text(json.dumps(payload, indent=2) + "\n")


def quarantine(kind: str, item: dict, reason: str) -> None:
    ledger.append({
        "quarantined_at": NOW,
        "kind": kind,
        "id": item.get("id"),
        "reason": reason,
        "record": item,
    })


# ---------------------------------------------------------------- sources

sources = load("sources.json")
stamp_counts = Counter(s.get("retrieved_at") for s in sources)
bulk_stamps = {stamp for stamp, n in stamp_counts.items() if n > 2}

kept_sources = []
for s in sources:
    stamp = s.get("retrieved_at")
    if stamp in bulk_stamps:
        quarantine(
            "source", s,
            f"retrieved_at={stamp} is shared by {stamp_counts[stamp]} sources; "
            "a real fetch cannot produce identical timestamps, so this retrieval "
            "time was assigned in bulk and the content hash beside it has no "
            "dated baseline",
        )
        continue
    if s.get("content_hash") and not s.get("hash_basis"):
        quarantine(
            "source", s,
            "content_hash present with no recorded hash_basis; an unreproducible "
            "hash cannot serve as provenance",
        )
        continue
    kept_sources.append(s)

quarantined_source_ids = {q["id"] for q in ledger if q["kind"] == "source"}

# ---------------------------------------------------------------- candidates

kept_candidates = []
for c in load("candidates.json"):
    orphaned = [sid for sid in c.get("source_ids", []) if sid in quarantined_source_ids]
    if orphaned:
        quarantine(
            "candidate", c,
            f"cites quarantined source(s) {', '.join(orphaned)}; a candidate cannot "
            "inherit trust from provenance that was withdrawn",
        )
        continue
    kept_candidates.append(c)

# ---------------------------------------------------------------- change log

candidates_reviewed = any(
    c.get("reviewer_id") for c in kept_candidates + load("candidates.json")
)

kept_changes = []
for e in load("change_log.json"):
    if e.get("kind") == "SOURCE_VERIFIED" and not candidates_reviewed:
        quarantine(
            "change_event", e,
            "announces SOURCE_VERIFIED while no candidate carries a reviewer_id; "
            "finding a source is not verifying it, and this event would tell the "
            "public a person checked something no person has checked",
        )
        continue
    kept_changes.append(e)

# ---------------------------------------------------------------- woodchip

RANGE = re.compile(r"^\s*\d{4}\s*-\s*\d{4}\s*$")

kept_offers = []
for o in load("woodchip_offers.json"):
    if o.get("id") not in CONFIRMED_SUPPLIERS:
        quarantine(
            "woodchip_offer", o,
            "supplier and claimed service not independently re-confirmed against a "
            "retrievable page during the provenance reset",
        )
        continue
    bad = [p for p in o.get("service_postcodes", []) if RANGE.match(str(p))]
    if bad:
        o["service_postcodes"] = []
        o["service_area_note"] = (
            f"Ranges {bad} were removed. The matcher does exact postcode membership, "
            "so a range string matches nothing. Re-enter as explicit postcodes or a polygon."
        )
    kept_offers.append(o)

# ---------------------------------------------------------------- write

for name, payload in [
    ("sources.json", kept_sources),
    ("candidates.json", kept_candidates),
    ("change_log.json", kept_changes),
    ("woodchip_offers.json", kept_offers),
]:
    shutil.copy(DATA / name, QUARANTINE / f"pre_reset_{name}")
    save(name, payload)

(QUARANTINE / "QUARANTINE_LEDGER.json").write_text(json.dumps(ledger, indent=2) + "\n")

by_kind = Counter(q["kind"] for q in ledger)
print("PROVENANCE RESET — QUARANTINE COMPLETE")
print(f"  sources quarantined         {by_kind['source']}")
print(f"  candidates quarantined      {by_kind['candidate']}")
print(f"  change events quarantined   {by_kind['change_event']}")
print(f"  woodchip offers quarantined {by_kind['woodchip_offer']}")
print(f"\n  sources remaining           {len(kept_sources)}")
print(f"  candidates remaining        {len(kept_candidates)}")
print(f"  change events remaining     {len(kept_changes)}")
print(f"  woodchip offers remaining   {len(kept_offers)}")
print(f"\nLedger: data/quarantine/QUARANTINE_LEDGER.json ({len(ledger)} entries)")
print("Originals preserved at data/quarantine/pre_reset_*.json. Nothing was deleted.")
