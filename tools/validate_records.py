#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Validate the live Substriva dataset before it can be published.

This is the offline half of the verifier. It enforces the same invariants as
the build-gate test suite, at the point where a person is editing JSON, so
mistakes are caught while the document is still in front of them.

Exit code 0 means the dataset may be published. Anything else means it may not.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

EVIDENCE_CLASSES = {"DOCUMENT", "WITNESS", "INSTRUMENT", "INFERENCE", "HYPOTHESIS"}
PUBLISHABLE_CLASSES = {"DOCUMENT"}
CLAIM_TYPES = {
    "management_responsibility",
    "treatment_program_published",
    "treatment_event_published",
    "notification_practice_published",
    "method_statement_published",
    "restoration_activity_published",
    "monitoring_published",
}
COVERAGE_STATUSES = {"PILOT_VERIFIED", "PILOT_PARTIAL", "NOT_YET_COVERED"}

FORBIDDEN = [
    "untreated", "not treated", "no treatment", "chemical-free", "chemical free",
    "pesticide-free", "pesticide free", "herbicide-free", "herbicide free",
    "spray-free", "never sprayed", "not sprayed", "no spraying", "safe to",
    "safe for", "is safe", "concealing", "concealment", "hiding", "cover-up",
    "poorly managed", "worst performing", "failing council", "negligent",
]
NEGATORS = ["not", "never", "cannot", "does not", "without", "nothing"]

MAX_COORD_DECIMALS = 4


def asserts_phrase(text: str, phrase: str) -> bool:
    """True where the phrase is asserted rather than explicitly ruled out."""
    lowered = text.lower()
    start = 0
    while True:
        at = lowered.find(phrase, start)
        if at == -1:
            return False
        boundary = max(lowered.rfind(c, 0, at) for c in ".,;:")
        clause = lowered[boundary + 1 : at]
        if not any(re.search(rf"\b{re.escape(n)}\b", clause) for n in NEGATORS):
            return True
        start = at + len(phrase)


def load(name: str):
    path = DATA_DIR / name
    if not path.exists():
        return []
    return json.loads(path.read_text())


def main() -> int:
    places = load("places.json")
    managers = load("managers.json")
    sources = load("sources.json")
    records = load("records.json")

    sources_by_id = {s["id"]: s for s in sources}
    manager_ids = {m["id"] for m in managers}
    place_ids = {p["id"] for p in places}

    errors: list[str] = []
    warnings: list[str] = []

    # Places
    slugs = set()
    for place in places:
        pid = place.get("id", "?")
        if place.get("coverage_status") not in COVERAGE_STATUSES:
            errors.append(f"{pid}: coverage_status {place.get('coverage_status')!r} is not canonical")
        if place.get("slug") in slugs:
            errors.append(f"{pid}: duplicate slug {place.get('slug')!r}")
        slugs.add(place.get("slug"))
        for ordinate in place.get("centroid", []):
            decimals = len(str(ordinate).split(".")[-1]) if "." in str(ordinate) else 0
            if decimals > MAX_COORD_DECIMALS:
                errors.append(
                    f"{pid}: centroid {ordinate} has {decimals} decimal places. "
                    f"Maximum is {MAX_COORD_DECIMALS}; this pilot describes areas, not points."
                )
        geometry = place.get("public_geometry")
        if geometry and geometry.get("type") != "Polygon":
            errors.append(f"{pid}: public_geometry must be a Polygon, not {geometry.get('type')}")
        for mid in [place.get("primary_manager_id")] + place.get("secondary_manager_ids", []):
            if mid and mid not in manager_ids:
                errors.append(f"{pid}: references unknown manager {mid}")

    # Sources
    for source in sources:
        sid = source.get("id", "?")
        if not source.get("retrieved_at"):
            errors.append(f"{sid}: no retrieval timestamp")
        if not source.get("content_hash"):
            errors.append(f"{sid}: no content hash")
        if ".invalid" in source.get("url", ""):
            errors.append(f"{sid}: points at an .invalid domain. Fixtures belong in data/fixtures/.")
        if not source.get("publication_date"):
            warnings.append(f"{sid}: no publication date; it will display as undated")

    # Records
    for record in records:
        rid = record.get("id", "?")
        status = record.get("status")
        if status == "draft":
            warnings.append(f"{rid}: still a draft, will not be published")
            continue
        if record.get("place_id") not in place_ids:
            errors.append(f"{rid}: references unknown place {record.get('place_id')}")
        if record.get("evidence_class") not in EVIDENCE_CLASSES:
            errors.append(f"{rid}: evidence_class {record.get('evidence_class')!r} is not canonical")
        if status == "published" and record.get("evidence_class") not in PUBLISHABLE_CLASSES:
            errors.append(
                f"{rid}: {record.get('evidence_class')} evidence cannot be published in V0.1"
            )
        if record.get("claim_type") not in CLAIM_TYPES:
            errors.append(f"{rid}: claim_type {record.get('claim_type')!r} is not canonical")
        if not record.get("source_ids"):
            errors.append(f"{rid}: published assertion with no source")
        for sid in record.get("source_ids", []):
            if sid not in sources_by_id:
                errors.append(f"{rid}: references unknown source {sid}")
        if not record.get("unknown"):
            errors.append(f"{rid}: does not state what remains unknown")
        if not record.get("known"):
            errors.append(f"{rid}: does not state what the source establishes")
        # The claim and every "what this establishes" line are scanned. The
        # "unknown" list is not: stating that something remains unknown is
        # exactly what we want people to write.
        for text in [record.get("claim", "")] + list(record.get("known", [])):
            for phrase in FORBIDDEN:
                if asserts_phrase(text, phrase):
                    errors.append(
                        f"{rid}: asserts {phrase!r}, which a document of this kind "
                        f"cannot establish -- {text!r}"
                    )

    print(
        f"{len(places)} places, {len(managers)} managers, "
        f"{len(sources)} sources, {len(records)} records"
    )
    for warning in warnings:
        print(f"  note: {warning}")
    for error in errors:
        print(f"  FAIL: {error}")

    if errors:
        print(f"\n{len(errors)} problem(s). This dataset must not be published.")
        return 1

    if not records:
        print("\nValid, and empty. Nothing will appear on the site until a record is ingested.")
    else:
        print(f"\nValid. {len(records)} record(s) may be published.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
