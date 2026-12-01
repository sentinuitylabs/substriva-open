#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Move a candidate through the publication pipeline.

This is the only path from staging into the public dataset, and it refuses to
take a shortcut. The rules it enforces are the ones in tools/pipeline.py, which
mirror src/evidence/pipeline.ts:

  * one stage at a time, forwards only
  * a crawler or a model stops at CANDIDATE_CLAIM
  * REVIEWER_VERIFIED and PUBLISHED require --reviewer, and the name goes on
    the record permanently

Publishing writes the record into records.json with its provenance intact,
leaves the candidate in place with its full stage history, and appends a change
event so the public "what changed" rail reflects something that actually
happened.

Usage:
    python3 tools/promote.py --id cand-0001 --to CANDIDATE_CLAIM \\
        --claim "The 2025-28 weed plan lists this reserve for spot treatment." \\
        --claim-type treatment_program_published \\
        --known "The plan names the reserve" \\
        --unknown "The plan does not say when treatment occurred"

    python3 tools/promote.py --id cand-0001 --to REVIEWER_VERIFIED --reviewer "A. Reviewer"
    python3 tools/promote.py --id cand-0001 --to PUBLISHED --reviewer "A. Reviewer"
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pipeline import PIPELINE_STAGES, evaluate_promotion  # noqa: E402

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

CLAIM_TYPES = {
    "management_responsibility",
    "treatment_program_published",
    "treatment_event_published",
    "notification_practice_published",
    "method_statement_published",
    "restoration_activity_published",
    "monitoring_published",
}


def load(name: str) -> list[dict]:
    path = DATA_DIR / name
    return json.loads(path.read_text()) if path.exists() else []


def save(name: str, payload: list[dict]) -> None:
    (DATA_DIR / name).write_text(json.dumps(payload, indent=2) + "\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--id", required=True, help="Candidate id")
    ap.add_argument("--to", required=True, choices=PIPELINE_STAGES, dest="stage_to")
    ap.add_argument("--actor", default="REVIEWER", help="Who is making this move")
    ap.add_argument("--reviewer", default=None, help="Name of the person taking responsibility")
    ap.add_argument("--claim", default=None, help="Plain-language statement of what the source says")
    ap.add_argument("--claim-type", default=None, choices=sorted(CLAIM_TYPES))
    ap.add_argument("--known", action="append", default=[], help="What the source establishes")
    ap.add_argument("--unknown", action="append", default=[], help="What it does not establish")
    ap.add_argument("--note", default=None, help="Review note kept with the candidate")
    args = ap.parse_args()

    candidates = load("candidates.json")
    match = next((c for c in candidates if c.get("id") == args.id), None)
    if match is None:
        print(f"No candidate {args.id!r} in candidates.json", file=sys.stderr)
        return 1

    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    allowed, reason = evaluate_promotion(
        match.get("stage", "INDEXED"),
        args.stage_to,
        args.actor,
        reviewer_id=args.reviewer,
        reviewed_at=now if args.reviewer else None,
    )
    if not allowed:
        print(f"Refused: {reason}", file=sys.stderr)
        return 2

    if args.stage_to == "CANDIDATE_CLAIM":
        claim = args.claim or match.get("proposed_claim")
        if not claim:
            print("A candidate claim needs --claim written by the person who read the source", file=sys.stderr)
            return 2
        if not (args.unknown or match.get("unknown")):
            print("A candidate claim needs at least one --unknown", file=sys.stderr)
            print("A claim with nothing unknown about it is almost always overstated.", file=sys.stderr)
            return 2
        match["proposed_claim"] = claim
        match["claim_type"] = args.claim_type or match.get("claim_type") or ""
        match["known"] = args.known or match.get("known", [])
        match["unknown"] = args.unknown or match.get("unknown", [])
        if match["claim_type"] not in CLAIM_TYPES:
            print("--claim-type is required and must be one of the canonical claim types", file=sys.stderr)
            return 2

    history = match.setdefault("stage_history", [])
    history.append(
        {"from": match.get("stage"), "to": args.stage_to, "at": now, "actor": args.actor, "reviewer": args.reviewer}
    )
    match["stage"] = args.stage_to
    if args.reviewer:
        match["reviewer_id"] = args.reviewer
        match["reviewed_at"] = now
    if args.note:
        match["review_note"] = args.note

    if args.stage_to == "PUBLISHED":
        records = load("records.json")
        record = {
            "id": f"rec-{len(records) + 1:04d}",
            "place_id": match.get("place_id"),
            "manager_id": match.get("manager_id"),
            "claim": match.get("proposed_claim", ""),
            "claim_type": match.get("claim_type", ""),
            "evidence_class": "DOCUMENT",
            "source_ids": match.get("source_ids", []),
            "valid_from": None,
            "valid_to": None,
            "observed_at": None,
            "freshness_class": "undated",
            "status": "published",
            "known": match.get("known", []),
            "unknown": match.get("unknown", []),
            "created_at": now,
            "superseded_by": None,
            "reviewed_by": args.reviewer,
            "reviewed_at": now,
            "from_candidate": match["id"],
        }
        records.append(record)
        save("records.json", records)

        changes = load("change_log.json")
        changes.append(
            {
                "id": f"chg-{len(changes) + 1:04d}",
                "kind": "SOURCE_VERIFIED",
                "at": now,
                "subject": match.get("manager_id") or match.get("place_id") or record["id"],
                "detail": "A source was checked by a person and a claim was published against it.",
                "href": None,
            }
        )
        save("change_log.json", changes)
        print(f"Published {record['id']}, reviewed by {args.reviewer}.")

    save("candidates.json", candidates)
    print(f"{match['id']}: {history[-1]['from']} -> {args.stage_to}")
    print("Now run: python3 tools/validate_v02.py && python3 tools/report_acquisition.py")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
