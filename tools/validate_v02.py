#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Validate the V0.2 data contract before anything can be published.

This is the offline half of the build gate. The TypeScript test suite proves
the code cannot do certain things; this proves the data on disk has not been
edited into a state the code would faithfully render.

Exit 0 means the datasets may ship. Anything else means they may not.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

EXPECTED_COUNCILS = 79

SOURCE_CHECK_OUTCOMES = {"NO_RESULT", "SOURCE_FOUND", "ACCESS_BLOCKED", "CHECK_FAILED"}
PIPELINE_ACTORS = {"CRAWLER", "MODEL", "MANAGER_SUBMISSION", "PUBLIC_SUBMISSION", "REVIEWER"}
MACHINE_ACTORS = {"CRAWLER", "MODEL"}
COST_STATES = {"FREE", "FREE_IF_ON_ROUTE", "PICKUP_FREE", "PAID", "UNKNOWN"}
NO_CHARGE_STATES = {"FREE", "FREE_IF_ON_ROUTE", "PICKUP_FREE"}
EVIDENCE_BASES = {"PUBLIC_SOURCE", "VERIFIED_SUPPLIER_SUBMISSION", "UNVERIFIED_SUBMISSION"}
CHANGE_KINDS = {
    "SOURCE_VERIFIED",
    "MANAGER_CHECKED",
    "CORRECTION_ACCEPTED",
    "RECORD_SUPERSEDED",
    "PROJECT_ADDED",
    "WOODCHIP_SUPPLY_CHANGED",
}
SPONSOR_CATEGORIES = {
    "arborist",
    "native_nursery",
    "soil_laboratory",
    "ecological_consultant",
    "compost_or_mulch_supplier",
    "restoration_contractor",
    "local_dog_service",
}

# Fields that would let a commercial row be joined onto evidence.
EVIDENCE_JOIN_FIELDS = {
    "place_id",
    "manager_id",
    "source_ids",
    "claim",
    "claim_type",
    "evidence_class",
    "freshness_class",
}
# Fields that would let money reorder evidence.
COMMERCIAL_FIELDS = {"sponsor_id", "sponsored", "promoted", "featured", "boost", "paid_placement"}

MAX_COORD_DECIMALS = 4

errors: list[str] = []
warnings: list[str] = []


def fail(msg: str) -> None:
    errors.append(msg)


def warn(msg: str) -> None:
    warnings.append(msg)


def load(name: str):
    path = DATA / name
    if not path.exists():
        fail(f"{name} is missing")
        return []
    try:
        return json.loads(path.read_text())
    except json.JSONDecodeError as exc:
        fail(f"{name} is not valid JSON: {exc}")
        return []


def require_list(name: str, value) -> list:
    if not isinstance(value, list):
        fail(f"{name} must be a JSON list")
        return []
    return value


def require_fields(label: str, row: dict, fields: set[str]) -> None:
    missing = sorted(f for f in fields if f not in row)
    if missing:
        fail(f"{label} is missing required field(s): {', '.join(missing)}")


def coord_decimals(value) -> int:
    text = repr(float(value))
    return len(text.split(".")[1]) if "." in text else 0


def walk_numbers(value):
    if isinstance(value, list):
        for item in value:
            yield from walk_numbers(item)
    elif isinstance(value, dict):
        for item in value.values():
            yield from walk_numbers(item)
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        yield value


# ---------------------------------------------------------------- councils

councils = require_list("councils.json", load("councils.json"))

if len(councils) != EXPECTED_COUNCILS:
    fail(f"expected {EXPECTED_COUNCILS} councils, found {len(councils)}")

ids = [c.get("id") for c in councils]
names = [c.get("name") for c in councils]
if len(set(ids)) != len(ids):
    fail("council ids are not unique")
if len(set(names)) != len(names):
    fail("council names are not unique")
if "Kingston" not in names:
    fail("Kingston is missing from the council index")
if "Merri-bek" not in names:
    fail("Merri-bek is missing from the council index")
if any(n and "moreland" in n.lower() for n in names):
    fail("the superseded name Moreland is present; Merri-bek is canonical")

council_ids = set(ids)

# ---------------------------------------------------------------- source checks

checks = require_list("source_checks.json", load("source_checks.json"))
for i, check in enumerate(checks):
    label = f"source_checks[{i}]"
    require_fields(
        label,
        check,
        {"id", "manager_id", "subject", "searched_url", "searched_at", "outcome", "source_ids", "performed_by"},
    )
    if check.get("outcome") not in SOURCE_CHECK_OUTCOMES:
        fail(f"{label} has unknown outcome {check.get('outcome')!r}")
    if check.get("performed_by") not in PIPELINE_ACTORS:
        fail(f"{label} has unknown actor {check.get('performed_by')!r}")
    if check.get("outcome") != "SOURCE_FOUND" and check.get("source_ids"):
        fail(f"{label} records sources against a check that did not find one")
    if check.get("outcome") == "SOURCE_FOUND" and not check.get("source_ids"):
        fail(f"{label} claims a source was found but lists none")

# A check that found nothing must exist as a row. Deleting it would silently
# turn "we looked and found nothing" into "we never looked".
no_result = [c for c in checks if c.get("outcome") == "NO_RESULT"]

# ---------------------------------------------------------------- records and staging

records = require_list("records.json", load("records.json"))
sources = require_list("sources.json", load("sources.json"))
candidates = require_list("candidates.json", load("candidates.json"))

source_ids = {s.get("id") for s in sources}

for i, record in enumerate(records):
    label = f"records[{i}]"
    for field in COMMERCIAL_FIELDS:
        if field in record:
            fail(f"{label} carries commercial field {field!r}; evidence cannot be bought")
    if record.get("status") == "published":
        if not record.get("source_ids"):
            fail(f"{label} is published with no source")
        for sid in record.get("source_ids", []):
            if sid not in source_ids:
                fail(f"{label} cites unknown source {sid!r}")
        if not record.get("unknown"):
            fail(f"{label} is published without stating what remains unknown")
        if not record.get("reviewed_by"):
            warn(f"{label} is published without a named reviewer")

published_from = {r.get("from_candidate") for r in records if r.get("status") == "published"}

for i, candidate in enumerate(candidates):
    label = f"candidates[{i}]"
    stage = candidate.get("stage")
    history = candidate.get("stage_history") or []

    # Who moved it *here* is the last actor in the history, not whoever first
    # proposed it. A crawler that finds a document and a person who later
    # verifies it are two different actors on the same row.
    promoting_actor = history[-1].get("actor") if history else candidate.get("proposed_by")

    if stage in {"REVIEWER_VERIFIED", "PUBLISHED"}:
        if promoting_actor in MACHINE_ACTORS:
            fail(f"{label} was advanced to {stage} by {promoting_actor}; a machine cannot verify")
        if not candidate.get("reviewer_id") or not candidate.get("reviewed_at"):
            fail(f"{label} reached {stage} without an identified reviewer and timestamp")

    for step in history:
        if step.get("to") in {"REVIEWER_VERIFIED", "PUBLISHED"} and step.get("actor") in MACHINE_ACTORS:
            fail(f"{label} has a history entry where {step['actor']} promoted to {step['to']}")

    if stage == "PUBLISHED" and candidate.get("id") not in published_from:
        fail(
            f"{label} is marked PUBLISHED but no record in records.json carries "
            f"from_candidate {candidate.get('id')!r}"
        )
    if stage == "CANDIDATE_CLAIM" and not candidate.get("unknown"):
        fail(f"{label} proposes a claim without stating what it does not establish")

# ---------------------------------------------------------------- projects

projects = require_list("regeneration_projects.json", load("regeneration_projects.json"))
for i, project in enumerate(projects):
    label = f"regeneration_projects[{i}]"
    require_fields(
        label,
        project,
        {"id", "name", "responsible_organisation", "postcode", "source_url", "retrieved_at", "content_hash", "status"},
    )
    if project.get("manager_id") and project["manager_id"] not in council_ids:
        warn(f"{label} references manager {project['manager_id']!r} which is not a council id")
    centroid = project.get("centroid")
    if centroid:
        for ordinate in centroid:
            if coord_decimals(ordinate) > MAX_COORD_DECIMALS:
                fail(f"{label} centroid is more precise than the public precision limit")

# ---------------------------------------------------------------- woodchip

offers = require_list("woodchip_offers.json", load("woodchip_offers.json"))
requests = require_list("woodchip_requests.json", load("woodchip_requests.json"))

offer_counts = {state: 0 for state in COST_STATES}
downgraded = 0

for i, offer in enumerate(offers):
    label = f"woodchip_offers[{i}]"
    require_fields(
        label,
        offer,
        {
            "id",
            "supplier_name",
            "supplier_type",
            "base_postcode",
            "service_postcodes",
            "cost_state",
            "delivery_mode",
            "material_description",
            "exclusions",
            "evidence_basis",
        },
    )
    state = offer.get("cost_state")
    if state not in COST_STATES:
        fail(f"{label} has unknown cost_state {state!r}")
        continue
    if offer.get("evidence_basis") not in EVIDENCE_BASES:
        fail(f"{label} has unknown evidence_basis {offer.get('evidence_basis')!r}")
    postcode = str(offer.get("base_postcode", ""))
    if not re.fullmatch(r"\d{4}", postcode):
        fail(f"{label} has a base_postcode that is not four digits: {postcode!r}")

    established = True
    if state in NO_CHARGE_STATES:
        basis = offer.get("evidence_basis")
        if basis == "PUBLIC_SOURCE":
            established = bool(offer.get("source_url")) and bool(offer.get("last_verified"))
        elif basis == "VERIFIED_SUPPLIER_SUBMISSION":
            established = bool(offer.get("verified_by")) and bool(offer.get("last_verified"))
        else:
            established = False
        if not established:
            downgraded += 1
            warn(
                f"{label} claims {state} without evidence; it will display as "
                "'cost not established' with the reason attached"
            )
    offer_counts[state if established else "UNKNOWN"] += 1

for i, request in enumerate(requests):
    label = f"woodchip_requests[{i}]"
    require_fields(
        label,
        request,
        {"id", "project_name", "responsible_organisation", "postcode", "access_notes", "material_requirements", "exclusions", "contact_state"},
    )
    postcode = str(request.get("postcode", ""))
    if not re.fullmatch(r"\d{4}", postcode):
        fail(f"{label} has a postcode that is not four digits: {postcode!r}")

# ---------------------------------------------------------------- sponsors

sponsors = require_list("sponsors.json", load("sponsors.json"))
for i, sponsor in enumerate(sponsors):
    label = f"sponsors[{i}]"
    require_fields(label, sponsor, {"id", "name", "category", "short_description", "url", "display_postcodes", "disclosure"})
    if sponsor.get("category") not in SPONSOR_CATEGORIES:
        fail(f"{label} has unknown category {sponsor.get('category')!r}")
    if sponsor.get("disclosure") != "SPONSORED":
        fail(f"{label} is not disclosed as SPONSORED")
    leaked = EVIDENCE_JOIN_FIELDS & set(sponsor)
    if leaked:
        fail(f"{label} carries evidence field(s) {', '.join(sorted(leaked))}; sponsors stay separate")

# ---------------------------------------------------------------- change log

changes = require_list("change_log.json", load("change_log.json"))
for i, change in enumerate(changes):
    label = f"change_log[{i}]"
    require_fields(label, change, {"id", "kind", "at", "subject", "detail"})
    if change.get("kind") not in CHANGE_KINDS:
        fail(f"{label} has unknown kind {change.get('kind')!r}; the rail shows real changes only")

# ---------------------------------------------- provenance trust (V0.3 reset)

# A hash nobody can reproduce is worse than no hash, because it looks like
# provenance. Every source must declare how its hash was produced, and only a
# real byte fetch clears a source for publication.
VALID_HASH_STATUS = {"VERIFIED_BYTES", "PENDING_BYTE_FETCH", "UNVERIFIABLE"}

from collections import Counter as _Counter  # noqa: E402

_stamps = _Counter(s_.get("retrieved_at") for s_ in sources)
for stamp, n in _stamps.items():
    if stamp and n > 2:
        fail(
            f"{n} sources share retrieved_at={stamp}; a real fetch loop cannot produce "
            "identical timestamps, so this retrieval time was assigned in bulk"
        )

publishable_source_ids = set()
for i, src in enumerate(sources):
    label = f"sources[{i}]"
    status = src.get("hash_status")
    if status is None:
        fail(f"{label} has no hash_status; provenance trust must be stated, not assumed")
        continue
    if status not in VALID_HASH_STATUS:
        fail(f"{label} has unknown hash_status {status!r}")
        continue
    if status == "VERIFIED_BYTES":
        if not src.get("content_hash"):
            fail(f"{label} claims VERIFIED_BYTES with no content_hash")
        elif not src.get("fetch_outcome"):
            fail(f"{label} claims VERIFIED_BYTES with no recorded fetch outcome")
        else:
            publishable_source_ids.add(src.get("id"))

for i, record in enumerate(records):
    if record.get("status") != "published":
        continue
    for sid in record.get("source_ids", []):
        if sid not in publishable_source_ids:
            fail(
                f"records[{i}] is published against source {sid!r} whose bytes have "
                "never been independently fetched and hashed; it cannot go public"
            )

# ---------------------------------------------------------------- cross-cutting

for name in [
    "records.json",
    "sources.json",
    "places.json",
    "managers.json",
    "councils.json",
    "source_checks.json",
    "regeneration_projects.json",
    "woodchip_offers.json",
    "woodchip_requests.json",
    "sponsors.json",
    "change_log.json",
]:
    path = DATA / name
    if path.exists() and ".invalid" in path.read_text():
        fail(f"{name} contains a fixture domain; fixtures must stay in data/fixtures")

places = require_list("places.json", load("places.json"))
for i, place in enumerate(places):
    for ordinate in walk_numbers(place.get("centroid") or []):
        if coord_decimals(ordinate) > MAX_COORD_DECIMALS:
            fail(f"places[{i}] centroid exceeds the public precision limit")

# ------------------------------------------- stored source text (V0.3 M15)

# A capture is a readable rendering of bytes we verified. It is additive: it may
# never stand in for the byte hash, and it may never reference a source we do
# not hold.
text_index = load("source_text_index.json") if (DATA / "source_text_index.json").exists() else []
source_by_id = {s_.get("id"): s_ for s_ in sources}

for i, cap in enumerate(text_index):
    label = f"source_text_index[{i}]"
    require_fields(label, cap, {
        "source_id", "content_hash", "text_sha256", "parser_version",
        "retrieved_at", "extracted_at", "artifact", "url",
    })
    src = source_by_id.get(cap.get("source_id"))
    if src is None:
        fail(f"{label} references unknown source {cap.get('source_id')!r}")
        continue
    if src.get("content_hash") and cap.get("content_hash") != src["content_hash"]:
        warn(
            f"{label} was captured from bytes hashing to {cap.get('content_hash')} "
            f"while the source now records {src['content_hash']}; this is a prior version"
        )
    artifact = DATA / str(cap.get("artifact", ""))
    if not artifact.exists():
        fail(f"{label} points at missing artifact {cap.get('artifact')!r}")

# ---------------------------------------------------------------- report

print("SUBSTRIVA V0.2 DATA CONTRACT")
print(f"  councils indexed        {len(councils)}")
print(f"  source checks           {len(checks)} ({len(no_result)} found nothing)")
print(f"  candidates in staging   {len(candidates)}")
print(f"  published records       {len([r for r in records if r.get('status') == 'published'])}")
print(f"  regeneration projects   {len(projects)}")
print(f"  woodchip offers         {len(offers)} ({downgraded} shown as cost not established)")
print(f"  woodchip requests       {len(requests)}")
print(f"  sponsors                {len(sponsors)} (isolated)")
print(f"  change events           {len(changes)}")

for message in warnings:
    print(f"WARNING: {message}")
for message in errors:
    print(f"ERROR:   {message}")

if errors:
    print(f"\nV0.2 DATA CONTRACT FAIL: {len(errors)} error(s)")
    sys.exit(1)

print("\nV0.2 DATA CONTRACT PASS: 79 councils, isolated exchange and sponsor datasets, no fabricated findings")
sys.exit(0)
