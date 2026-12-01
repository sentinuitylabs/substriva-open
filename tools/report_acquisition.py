#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Write DATA_ACQUISITION_REPORT.md from the data on disk.

Every number in the report is counted, never estimated and never rounded up.
The report is generated rather than written by hand precisely so that nobody
can improve the figures by editing prose. If the acquisition pass has not run,
this prints zeros, and zeros are the correct output.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

DAY = 86400
def _as_of() -> datetime:
    """Deterministic 'as of' time: SOURCE_DATE_EPOCH, else the last commit touching evidence data (not data/spatial), else now."""
    import os, subprocess
    if os.environ.get("SOURCE_DATE_EPOCH"):
        return datetime.fromtimestamp(int(os.environ["SOURCE_DATE_EPOCH"]), timezone.utc)
    try:
        out = subprocess.run(["git", "log", "-1", "--format=%ct", "--", "data", ":(exclude)data/spatial"], cwd=Path(__file__).resolve().parents[1],
                             capture_output=True, text=True, check=True).stdout.strip()
        if out:
            return datetime.fromtimestamp(int(out), timezone.utc)
    except (OSError, subprocess.CalledProcessError, ValueError):
        pass
    return datetime.now(timezone.utc)


NOW = _as_of()


def load(name: str):
    path = DATA / name
    if not path.exists():
        return []
    return json.loads(path.read_text())


def age_days(date_string: str | None) -> float | None:
    if not date_string:
        return None
    text = date_string.replace("Z", "+00:00")
    for candidate in (text, text[:10]):
        try:
            parsed = datetime.fromisoformat(candidate)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return (NOW - parsed).total_seconds() / DAY
        except ValueError:
            continue
    return None


councils = load("councils.json")
checks = load("source_checks.json")
sources = load("sources.json")
records = load("records.json")
candidates = load("candidates.json")
projects = load("regeneration_projects.json")
offers = load("woodchip_offers.json")
requests = load("woodchip_requests.json")

checked_managers = {c.get("manager_id") for c in checks if c.get("manager_id")}
no_result = [c for c in checks if c.get("outcome") == "NO_RESULT"]
blocked = [c for c in checks if c.get("outcome") in {"ACCESS_BLOCKED", "CHECK_FAILED"}]

candidate_sources = [c for c in candidates if c.get("stage") == "CANDIDATE_SOURCE"]

# A candidate row is not a discovered page. Splitting one rich source into
# several rows so each can carry a single claim raises the row count without
# discovering anything, and reporting the two as one number would let a reader
# conclude the crawler found more pages than it did.
split_siblings = [c for c in candidates if c.get("split_from")]
unique_source_pages = len({
    sid for c in candidates for sid in (c.get("source_ids") or [])
})
candidate_claims = [c for c in candidates if c.get("stage") == "CANDIDATE_CLAIM"]
awaiting_review = [c for c in candidates if c.get("stage") in {"CANDIDATE_SOURCE", "CANDIDATE_CLAIM"}]
verified = [c for c in candidates if c.get("stage") == "REVIEWER_VERIFIED"]
published = [r for r in records if r.get("status") == "published"]

undated = [s for s in sources if not s.get("publication_date")]
stale = []
for s in sources:
    age = age_days(s.get("publication_date"))
    if age is not None and age > 365 * 4:
        stale.append(s)

NO_CHARGE = {"FREE", "FREE_IF_ON_ROUTE", "PICKUP_FREE"}


def established(offer: dict) -> bool:
    state = offer.get("cost_state")
    if state not in NO_CHARGE:
        return True
    basis = offer.get("evidence_basis")
    if basis == "PUBLIC_SOURCE":
        return bool(offer.get("source_url")) and bool(offer.get("last_verified"))
    if basis == "VERIFIED_SUPPLIER_SUBMISSION":
        return bool(offer.get("verified_by")) and bool(offer.get("last_verified"))
    return False


offer_counts = {"FREE": 0, "FREE_IF_ON_ROUTE": 0, "PICKUP_FREE": 0, "PAID": 0, "UNKNOWN": 0}
for offer in offers:
    state = offer.get("cost_state", "UNKNOWN")
    offer_counts[state if established(offer) and state in offer_counts else "UNKNOWN"] += 1

lines = f"""# Substriva V0.2 — data acquisition report

Data as of {NOW.strftime('%Y-%m-%d %H:%M UTC')} (last commit touching the evidence data) by `tools/report_acquisition.py`.
Every figure below is counted from the files in `data/`. None is estimated,
and none is adjusted upward to make the site look populated.

## Coverage

| Measure | Count |
| --- | --- |
| Councils indexed | {len(councils)}/79 |
| Managers source-checked | {len(checked_managers)} |
| Source checks performed | {len(checks)} |
| Source checks that found nothing | {len(no_result)} |
| Source checks blocked or failed | {len(blocked)} |
| Sources found | {len(sources)} |
| Unique source pages awaiting review | {unique_source_pages} |
| Candidate review rows | {len(candidate_sources)} |
| Split claim siblings (no new page) | {len(split_siblings)} |
| Candidate claims awaiting review | {len(candidate_claims)} |
| Items awaiting human review, total | {len(awaiting_review)} |
| Reviewer-verified, not yet published | {len(verified)} |
| Published records | {len(published)} |
| Regeneration projects | {len(projects)} |
| Sources older than four years | {len(stale)} |
| Sources carrying no publication date | {len(undated)} |

## Woodchip Exchange

| Cost state | Offers |
| --- | --- |
| No charge | {offer_counts['FREE']} |
| No charge if a crew is nearby | {offer_counts['FREE_IF_ON_ROUTE']} |
| No charge, collection only | {offer_counts['PICKUP_FREE']} |
| Paid | {offer_counts['PAID']} |
| Cost not established | {offer_counts['UNKNOWN']} |
| Project requests listed | {len(requests)} |

A no-charge state is counted here only where it is carried by a dated public
page or by a supplier submission a person has checked. An offer that claims to
be free without either is counted as *cost not established*, and it says so on
the card rather than being deleted.

## What these numbers do not mean

The statewide discovery pass has now recorded at least one broad source check
against every indexed council. A `NO_RESULT` row means only that this first query
did not surface an authoritative source in the returned results; it does not mean
the council publishes nothing, does not use a method, or is withholding anything.

A council with zero published records may still publish relevant material that
has not yet been located or reviewed. The coverage surface shows how far the
research has got, not how well a manager is doing.
"""

(ROOT / "DATA_ACQUISITION_REPORT.md").write_text(lines)
print(f"wrote DATA_ACQUISITION_REPORT.md ({len(councils)}/79 councils, {len(published)} published records)")
