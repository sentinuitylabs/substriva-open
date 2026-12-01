#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Capture the readable text of an already-verified source, or diff two captures.

    # capture every source in data/sources.json that has no capture yet
    python tools/capture_source_text.py --all

    # capture one
    python tools/capture_source_text.py --source-id src-web-028

    # show what changed between the two most recent captures of a source
    python tools/capture_source_text.py --diff src-web-028

This re-fetches from the publisher and refuses to store anything whose bytes do
not hash to the value already recorded against that source. A mismatch means the
page changed, and the right response is a new source version, not a quiet
overwrite. Robots rules are honoured through the same helper the ingest tool
uses.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.robotparser import RobotFileParser
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from source_text import (  # noqa: E402
    captures_for,
    diff_captures,
    existing_capture,
    store_capture,
)

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
UA = "SubstrivaTextCapture/1.0 (+https://substriva.com.au)"


def robots_allows(url: str) -> bool:
    parts = urlparse(url)
    rp = RobotFileParser()
    rp.set_url(f"{parts.scheme}://{parts.netloc}/robots.txt")
    try:
        rp.read()
    except Exception:
        print(f"  could not read robots.txt for {parts.netloc}. Treating this as 'not permitted'.")
        return False
    return rp.can_fetch(UA, url)


def fetch(url: str) -> tuple[bytes, str, str]:
    if not robots_allows(url):
        raise PermissionError(f"robots.txt does not permit automated access to {url}")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=45) as response:
        if response.status in (401, 402, 403):
            raise PermissionError(f"HTTP {response.status} for {url}; request it through proper channels")
        raw = response.read()
        return raw, response.headers.get("Content-Type", ""), datetime.now(timezone.utc).isoformat(timespec="seconds")


def sources() -> list[dict]:
    return json.loads((DATA / "sources.json").read_text())


def capture_one(src: dict) -> int:
    sid = src["id"]
    if existing_capture(sid, src.get("content_hash", "")):
        print(f"  {sid}: capture already exists for the current bytes, skipping")
        return 0
    try:
        raw, content_type, retrieved_at = fetch(src["url"])
    except Exception as exc:
        print(f"  {sid}: FETCH FAILED — {type(exc).__name__}: {exc}")
        return 1
    try:
        capture, was_new = store_capture(
            source_id=sid,
            url=src["url"],
            raw=raw,
            expected_content_hash=src.get("content_hash"),
            retrieved_at=retrieved_at,
            content_type=content_type,
        )
    except ValueError as exc:
        print(f"  {sid}: {exc}")
        return 1
    verb = "captured" if was_new else "already stored"
    print(f"  {sid}: {verb} {capture.text_length} chars -> {capture.artifact}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source-id")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--diff", metavar="SOURCE_ID")
    args = ap.parse_args()

    if args.diff:
        rows = captures_for(args.diff)
        if len(rows) < 2:
            print(f"{args.diff} has {len(rows)} capture(s). Two are needed to diff.")
            return 1
        result = diff_captures(rows[-2], rows[-1])
        print(json.dumps({k: v for k, v in result.items() if k != "unified"}, indent=2))
        print("\n".join(result["unified"]))
        return 0

    all_sources = sources()
    if args.source_id:
        match = next((s for s in all_sources if s["id"] == args.source_id), None)
        if not match:
            print(f"No source {args.source_id!r}", file=sys.stderr)
            return 1
        targets = [match]
    elif args.all:
        targets = all_sources
    else:
        ap.error("pass --source-id, --all or --diff")

    print(f"Capturing text for {len(targets)} source(s).")
    failures = sum(capture_one(s) for s in targets)
    print(f"\n{len(targets) - failures} ok, {failures} failed.")
    print("Captures are readable renderings. The byte hash remains the source of truth.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
