#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Fetch the spatial sources listed in tools/spatial/sources.json, with provenance.

Run this on the operator machine. The candidate was authored in a sandbox that
cannot reach Victorian government hosts, so the WFS paths below have NOT been
exercised against the live service. Only the Natural Earth file (served from
GitHub) was fetched and hash-verified during authoring. Run --dry-run first.

    python tools/spatial/fetch_sources.py --dry-run
    python tools/spatial/fetch_sources.py --hits                 # counts only, no geometry
    python tools/spatial/fetch_sources.py                        # everything
    python tools/spatial/fetch_sources.py --only vicmap_admin_lga_polygon plm25

What it writes:
    data/spatial/raw/<id>.json            merged raw features (git-ignored; large)
    data/spatial/fetch_records/<id>.json  provenance record (commit this)

A fetch record holds every request URL, the SHA-256 of every raw response body,
the retrieval timestamp (UTC), numberMatched, the custodian version dates seen
in the data, and the tool version. build_spatial.py refuses any raw file whose
hash does not match its record.

Fail-closed rules:
  * Pinned files (Natural Earth) must match their pinned SHA-256 or nothing is written.
  * A WFS result with numberMatched > features received is a hard failure, never a
    silently partial layer (that is how the eastern benchmark ended up as "the map").
  * An empty result for a filtered query is a hard failure (wrong field name or value).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

TOOL_VERSION = "substriva-spatial-fetch/1.0.0"
ROOT = Path(__file__).resolve().parents[2]
REGISTRY = ROOT / "tools" / "spatial" / "sources.json"
RAW = ROOT / "data" / "spatial" / "raw"
RECORDS = ROOT / "data" / "spatial" / "fetch_records"
UA = "SubstrivaSpatialFetch/1.0 (+https://substriva.com.au)"
PAGE = 2000
# Sort key per WFS layer, so paging is stable. Unknown layers page without one and
# the record says so.
SORT_KEYS = {"open-data-platform:plm25": "plm_id"}


def now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def get(url: str, timeout: int = 180) -> tuple[bytes, dict]:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    last: Exception | None = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read(), {"status": r.status, "last_modified": r.headers.get("Last-Modified"),
                                  "content_type": r.headers.get("Content-Type")}
        except Exception as exc:  # noqa: BLE001 - network errors vary by platform
            last = exc
            time.sleep(2 * (attempt + 1))
    raise SystemExit(f"REFUSED: {url} failed after 3 attempts: {last}")


def wfs_url(endpoint: str, type_name: str, **extra: str) -> str:
    params = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": type_name,
              "outputFormat": "application/json", "srsName": "urn:ogc:def:crs:EPSG::4326"}
    params.update({k: v for k, v in extra.items() if v is not None})
    return f"{endpoint}?{urllib.parse.urlencode(params)}"


def describe_fields(endpoint: str, type_name: str) -> list[str]:
    url = f"{endpoint}?" + urllib.parse.urlencode({"service": "WFS", "version": "2.0.0",
                                                  "request": "DescribeFeatureType", "typeNames": type_name,
                                                  "outputFormat": "application/json"})
    body, _ = get(url)
    try:
        doc = json.loads(body)
        return [p["name"] for t in doc.get("featureTypes", []) for p in t.get("properties", [])]
    except json.JSONDecodeError:
        text = body.decode("utf-8", "replace")
        return [seg.split('"')[0] for seg in text.split('name="')[1:]]


def hits(endpoint: str, type_name: str, cql: str | None) -> int:
    url = wfs_url(endpoint, type_name, resultType="hits", cql_filter=cql)
    url = url.replace("outputFormat=application%2Fjson&", "")
    body, _ = get(url)
    text = body.decode("utf-8", "replace")
    marker = 'numberMatched="'
    if marker not in text:
        raise SystemExit(f"REFUSED: no numberMatched in hits response for {type_name}")
    return int(text.split(marker, 1)[1].split('"', 1)[0])


def fetch_wfs(src: dict, dry: bool, only_hits: bool) -> dict | None:
    acc = src["access"]
    endpoint, type_name = acc["endpoint"], acc["type_name"]
    cql = None
    chosen_field = None
    if acc.get("filter_value"):
        if dry:
            chosen_field = acc["filter_candidates"][0]
        else:
            fields = describe_fields(endpoint, type_name)
            chosen_field = next((f for f in acc["filter_candidates"] if f in fields), None)
            if chosen_field is None:
                raise SystemExit(f"REFUSED: none of {acc['filter_candidates']} in {type_name} fields {fields}")
        cql = f"{chosen_field}='{acc['filter_value']}'"
    print(f"[{src['id']}] {type_name} filter={cql or 'none (statewide)'}")
    if dry:
        print("   ", wfs_url(endpoint, type_name, count=str(PAGE), startIndex="0", cql_filter=cql))
        return None
    matched = hits(endpoint, type_name, cql)
    print(f"    numberMatched={matched}")
    if only_hits:
        return {"id": src["id"], "number_matched": matched, "observed_at": now(), "filter": cql}
    if matched == 0:
        raise SystemExit(f"REFUSED: {src['id']} returned 0 features for {cql}. Wrong field/value? Nothing written.")
    features, pages = [], []
    sort_key = SORT_KEYS.get(type_name)
    start = 0
    while start < matched:
        url = wfs_url(endpoint, type_name, count=str(PAGE), startIndex=str(start), cql_filter=cql,
                      sortBy=sort_key)
        body, meta = get(url)
        doc = json.loads(body)
        got = doc.get("features", [])
        pages.append({"url": url, "sha256": sha(body), "bytes": len(body), "features": len(got), **meta})
        features.extend(got)
        print(f"    page start={start} got={len(got)}")
        if not got:
            break
        start += len(got)
    if len(features) != matched:
        raise SystemExit(f"REFUSED: {src['id']} matched {matched} but received {len(features)}. "
                         "A partial layer is never written.")
    return {"features": features, "pages": pages, "number_matched": matched, "filter": cql,
            "filter_field": chosen_field, "sort_key": sort_key}


def fetch_file(src: dict, dry: bool) -> dict | None:
    acc = src["access"]
    print(f"[{src['id']}] {acc['url']}")
    if dry:
        return None
    body, meta = get(acc["url"])
    digest = sha(body)
    if acc.get("pinned_sha256") and digest != acc["pinned_sha256"]:
        raise SystemExit(f"REFUSED: {src['id']} sha256 {digest} != pinned {acc['pinned_sha256']}. Nothing written.")
    return {"body": body, "pages": [{"url": acc["url"], "sha256": digest, "bytes": len(body), **meta}]}


def version_dates(features: list[dict]) -> dict:
    vals = sorted({str(f.get("properties", {}).get(k)) for f in features for k in ("vers_date", "ufi_created", "pfi_created")
                   if f.get("properties", {}).get(k)})
    return {"min": vals[0], "max": vals[-1]} if vals else {}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--hits", action="store_true", help="report feature counts only")
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--restore", action="store_true",
                    help="restore git-ignored raw files for sources that already have a committed fetch record: download, "
                         "require the recorded SHA-256, write the raw file only (the record is not touched)")
    ap.add_argument("--input", nargs=2, action="append", metavar=("ID", "FILE"),
                    help="use a local copy for a http_file source (still hash-checked)")
    args = ap.parse_args()

    registry = json.loads(REGISTRY.read_text(encoding="utf-8"))
    local = dict(args.input or [])
    RAW.mkdir(parents=True, exist_ok=True)
    RECORDS.mkdir(parents=True, exist_ok=True)
    for src in registry["sources"]:
        kind = src["access"]["kind"]
        if args.only and src["id"] not in args.only:
            continue
        if kind in ("manual_download", "repo_snapshot"):
            print(f"[{src['id']}] {kind}: skipped")
            continue
        if args.restore:
            rec_path = RECORDS / f"{src['id']}.json"
            if kind != "http_file" or not rec_path.exists():
                print(f"[{src['id']}] restore: skipped ({'no fetch record' if kind == 'http_file' else 'WFS sources are restored from the pack'})")
                continue
            want = json.loads(rec_path.read_text(encoding="utf-8"))["raw_sha256"]
            raw_path = RAW / f"{src['id']}.json"
            if raw_path.exists() and sha(raw_path.read_bytes()) == want:
                print(f"[{src['id']}] restore: already present"); continue
            body = Path(local[src["id"]]).read_bytes() if src["id"] in local else get(src["access"]["url"])[0]
            if sha(body) != want:
                raise SystemExit(f"REFUSED: restored {src['id']} sha256 {sha(body)} != recorded {want}")
            raw_path.write_bytes(body)
            print(f"[{src['id']}] restore: wrote {raw_path.relative_to(ROOT).as_posix()} (hash matches committed record)")
            continue
        retrieved = now()
        if kind == "http_file":
            if src["id"] in local:
                body = Path(local[src["id"]]).read_bytes()
                if sha(body) != src["access"].get("pinned_sha256"):
                    raise SystemExit(f"REFUSED: local {src['id']} does not match pinned hash")
                res = {"body": body, "pages": [{"url": src["access"]["url"], "sha256": sha(body), "bytes": len(body),
                                                "note": f"local copy {local[src['id']]}"}]}
            else:
                res = fetch_file(src, args.dry_run or args.hits)
            if res is None:
                continue
            raw_path = RAW / f"{src['id']}.json"
            raw_path.write_bytes(res["body"])
            record = {"id": src["id"], "retrieved_at": retrieved, "tool": TOOL_VERSION, "requests": res["pages"],
                      "raw_file": raw_path.relative_to(ROOT).as_posix(), "raw_sha256": sha(res["body"]),
                      "licence": src["licence"], "custodian": src["custodian"]}
        else:
            res = fetch_wfs(src, args.dry_run, args.hits)
            if res is None:
                continue
            if args.hits:
                print(json.dumps(res))
                continue
            body = json.dumps({"type": "FeatureCollection", "features": res["features"]}, sort_keys=True,
                              separators=(",", ":"), ensure_ascii=False).encode("utf-8")
            raw_path = RAW / f"{src['id']}.json"
            raw_path.write_bytes(body)
            record = {"id": src["id"], "retrieved_at": retrieved, "tool": TOOL_VERSION, "requests": res["pages"],
                      "number_matched": res["number_matched"], "feature_count": len(res["features"]),
                      "filter": res["filter"], "filter_field": res["filter_field"], "sort_key": res["sort_key"],
                      "custodian_version_dates": version_dates(res["features"]),
                      "raw_file": raw_path.relative_to(ROOT).as_posix(), "raw_sha256": sha(body),
                      "raw_hash_basis": "canonical JSON of merged features (sort_keys, compact); per-page raw hashes in requests[]",
                      "licence": src["licence"], "custodian": src["custodian"]}
        (RECORDS / f"{src['id']}.json").write_text(json.dumps(record, indent=2, sort_keys=True) + "\n",
                                                  encoding="utf-8", newline="\n")
        print(f"    wrote {record['raw_file']} sha256={record['raw_sha256'][:16]}…")
    return 0


if __name__ == "__main__":
    sys.exit(main())
