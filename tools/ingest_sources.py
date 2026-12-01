#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Capture a public document as a Substriva Source, with provenance.

This tool does one narrow job: fetch a URL a person has already decided is
relevant, record what came back and when, and emit a Source entry plus a blank
Record for that person to complete by hand.

It deliberately does not read the document and decide what it says. Every claim
published by Substriva is written by a person who has read the source, because
the difference between "the plan lists this reserve" and "this reserve is
sprayed" is exactly the difference this project exists to hold.

Nothing this tool writes is public. Retrieved documents land in sources.json and
a candidate lands in candidates.json at CANDIDATE_SOURCE, which is the furthest
a machine may carry anything. A person moves it from there with tools/promote.py.

A search that finds nothing is recorded too, with --no-result. That row is the
difference between "we looked here and found nothing" and "we never looked", and
losing it would make the coverage surface dishonest.

What this tool will not do, by design:

  * crawl, spider or discover URLs on its own
  * bypass authentication, paywalls, CAPTCHAs or rate limits
  * ignore robots.txt
  * infer a claim from a document

Usage:
    python3 tools/ingest_sources.py --url https://example.gov.au/plan.pdf \\
        --publisher "Example City Council" \\
        --title "Weed Management Plan 2025-2028" \\
        --source-type policy_document \\
        --published 2025-11-03
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import datetime, timezone
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
USER_AGENT = "SubstrivaIngest/0.1 (public-land records pilot; contact in README)"
TIMEOUT = 30

SOURCE_CHECK_SUBJECTS = {
    "weed_management",
    "vegetation_management",
    "chemical_use",
    "spray_notification",
    "integrated_pest_management",
    "open_space_maintenance",
    "non_chemical_methods",
    "revegetation",
    "biodiversity",
    "mulch_and_green_waste",
    "monitoring",
    "open_data",
    "agendas_and_minutes",
    "strategy",
    "policy",
}

SOURCE_TYPES = {
    "council_publication",
    "agency_publication",
    "meeting_minutes",
    "policy_document",
    "dataset",
    "foi_release",
    "correspondence",
}


def robots_allows(url: str) -> bool:
    """Check robots.txt. A failure to read robots is treated as a refusal."""
    parts = urllib.parse.urlparse(url)
    robots_url = f"{parts.scheme}://{parts.netloc}/robots.txt"
    parser = urllib.robotparser.RobotFileParser()
    parser.set_url(robots_url)
    try:
        parser.read()
    except Exception as exc:  # noqa: BLE001 - any failure means we do not proceed
        print(f"Could not read {robots_url}: {exc}", file=sys.stderr)
        print("Treating this as 'not permitted'. Retrieve the document by hand.", file=sys.stderr)
        return False
    return parser.can_fetch(USER_AGENT, url)


def fetch(url: str) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:  # noqa: S310
        if response.status in (401, 402, 403):
            raise PermissionError(
                f"{url} returned {response.status}. This document is not openly public. "
                "Do not work around it; request it through the proper channel."
            )
        return response.read(), datetime.now(timezone.utc).isoformat(timespec="seconds")


def load(name: str) -> list[dict]:
    path = DATA_DIR / name
    return json.loads(path.read_text()) if path.exists() else []


def save(name: str, payload: list[dict]) -> None:
    (DATA_DIR / name).write_text(json.dumps(payload, indent=2) + "\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--url", required=True)
    ap.add_argument("--publisher", default=None, help="The body that published it")
    ap.add_argument("--title", default=None)
    ap.add_argument("--source-type", default=None, choices=sorted(SOURCE_TYPES))
    ap.add_argument("--published", default=None, help="ISO date on the document, if it has one")
    ap.add_argument("--place-id", default=None, help="Place this will produce a record for")
    ap.add_argument("--archived", default=None, help="Web archive URL, if you made one")
    ap.add_argument("--manager-id", default=None, help="Council or agency id this check belongs to")
    ap.add_argument(
        "--subject",
        default=None,
        choices=sorted(SOURCE_CHECK_SUBJECTS),
        help="Subject family searched, recorded on the source check",
    )
    ap.add_argument(
        "--no-result",
        action="store_true",
        help="Record that this page was searched and produced nothing. No fetch is made.",
    )
    args = ap.parse_args()

    if args.no_result:
        return record_no_result(args)

    for required in ("publisher", "title", "source_type"):
        if not getattr(args, required):
            print(f"--{required.replace('_', '-')} is required unless --no-result is set", file=sys.stderr)
            return 2

    if not robots_allows(args.url):
        print(f"robots.txt does not permit fetching {args.url}.", file=sys.stderr)
        print("Retrieve it manually in a browser and add the Source entry by hand.", file=sys.stderr)
        return 2

    try:
        body, retrieved_at = fetch(args.url)
    except (urllib.error.URLError, PermissionError) as exc:
        print(f"Could not retrieve: {exc}", file=sys.stderr)
        return 1

    digest = "sha256:" + hashlib.sha256(body).hexdigest()

    sources = load("sources.json")
    for existing in sources:
        if existing["content_hash"] == digest:
            print(f"Already held, unchanged since {existing['retrieved_at']}: {existing['id']}")
            return 0

    source_id = f"src-{len(sources) + 1:04d}"
    sources.append(
        {
            "id": source_id,
            "title": args.title,
            "publisher": args.publisher,
            "url": args.url,
            "publication_date": args.published,
            "retrieved_at": retrieved_at,
            "content_hash": digest,
            "source_type": args.source_type,
            "archived_reference": args.archived,
        }
    )
    save("sources.json", sources)
    print(f"Stored source {source_id} ({len(body)} bytes, {digest[:23]}...)")

    if args.manager_id and args.subject:
        checks = load("source_checks.json")
        checks.append(
            {
                "id": f"chk-{len(checks) + 1:04d}",
                "manager_id": args.manager_id,
                "subject": args.subject,
                "searched_url": args.url,
                "searched_at": retrieved_at,
                "outcome": "SOURCE_FOUND",
                "source_ids": [source_id],
                "note": None,
                "performed_by": "CRAWLER",
                "recheck_due": None,
            }
        )
        save("source_checks.json", checks)
        print(f"Recorded source check {checks[-1]['id']} against {args.manager_id}.")

    candidates = load("candidates.json")
    candidate = {
        "id": f"cand-{len(candidates) + 1:04d}",
        "stage": "CANDIDATE_SOURCE",
        "proposed_by": "CRAWLER",
        "proposed_at": retrieved_at,
        "manager_id": args.manager_id,
        "place_id": args.place_id,
        "source_ids": [source_id],
        "proposed_claim": "",
        "claim_type": "",
        "known": [],
        "unknown": [],
        "reviewer_id": None,
        "reviewed_at": None,
        "review_note": None,
    }
    candidates.append(candidate)
    save("candidates.json", candidates)

    print(f"Wrote candidate {candidate['id']} at CANDIDATE_SOURCE.")
    print("Read the document, write the claim and what it does not establish, then run:")
    print(f"  python3 tools/promote.py --id {candidate['id']} --to CANDIDATE_CLAIM")
    print("Nothing above is public. Publication needs a named reviewer.")

    print("\nNow run: python3 tools/validate_records.py")
    return 0


def record_no_result(args) -> int:
    """Store a search that found nothing. This row is evidence about our search."""
    if not args.manager_id or not args.subject:
        print("--manager-id and --subject are required with --no-result", file=sys.stderr)
        return 2

    checks = load("source_checks.json")
    checks.append(
        {
            "id": f"chk-{len(checks) + 1:04d}",
            "manager_id": args.manager_id,
            "subject": args.subject,
            "searched_url": args.url,
            "searched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "outcome": "NO_RESULT",
            "source_ids": [],
            "note": None,
            "performed_by": "CRAWLER",
            "recheck_due": None,
        }
    )
    save("source_checks.json", checks)
    print(f"Recorded {checks[-1]['id']}: searched, nothing found.")
    print("This does not mean the land is untreated and it does not mean anything is withheld.")
    print("It means this page produced no relevant document on this date.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
