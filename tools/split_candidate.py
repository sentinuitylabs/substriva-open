#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Split one candidate into several, so one candidate carries one claim.

A rich source often supports more than one distinct claim. The pipeline models
one claim per candidate deliberately: a reviewer accepts or rejects a single
proposition, and a record that bundled four propositions could not be corrected
or superseded cleanly.

The copies stay at CANDIDATE_SOURCE with no reviewer. Splitting is bookkeeping,
not promotion, and it does not move anything closer to publication.

    python tools/split_candidate.py --id cand-web-028 --into 4
"""
from __future__ import annotations
import argparse, json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--id", required=True)
    ap.add_argument("--into", type=int, required=True, help="total rows wanted, including the original")
    args = ap.parse_args()

    rows = json.loads((DATA / "candidates.json").read_text())
    origin = next((c for c in rows if c["id"] == args.id), None)
    if origin is None:
        print(f"No candidate {args.id!r}"); return 1
    if origin.get("stage") != "CANDIDATE_SOURCE":
        print(f"{args.id} is at {origin.get('stage')}; split before any promotion"); return 1

    made = 0
    for n in range(2, args.into + 1):
        new_id = f"{args.id}-{n}"
        if any(c["id"] == new_id for c in rows):
            continue
        copy = dict(origin)
        copy["id"] = new_id
        copy["split_from"] = args.id
        copy["review_note"] = (
            f"Split from {args.id} so this row can carry one claim. Same source, "
            "same verified bytes. Still requires human claim review before publication."
        )
        rows.append(copy)
        made += 1

    (DATA / "candidates.json").write_text(json.dumps(rows, indent=2) + "\n")
    print(f"Created {made} sibling candidate(s) from {args.id}. All at CANDIDATE_SOURCE, no reviewer.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
