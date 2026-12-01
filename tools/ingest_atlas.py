#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Ingest a bounded PLM25 subset from the Victorian Open Data Platform WFS.

Run this on a machine with direct internet access. The assistant that wrote it
could not: its sandbox reaches package registries only, and its fetch tool
normalises parameterised URLs, so no geometry was ingested during authoring.
Everything below is therefore untested against the live service and should be
run first with --dry-run.

    python tools/ingest_atlas.py --dry-run
    python tools/ingest_atlas.py --bbox 145.20,-37.80,145.30,-37.73 --name eastern_benchmark

Two deliberate choices:

  * Original source attributes are preserved verbatim under `source_properties`.
    Substriva's interpretation is written separately. If our resolution is wrong
    later, the original record is still there to re-derive from.
  * A snapshot is written to disk rather than the application calling the WFS at
    runtime. GetCapabilities declares no fees and no access constraints, but that
    is not a published acceptable-use policy, and a public site should not depend
    on a service whose terms nobody has confirmed in writing.
"""
from __future__ import annotations
import argparse, hashlib, json, sys, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "atlas" / "snapshots"
ENDPOINT = "https://opendata.maps.vic.gov.au/geoserver/wfs"
LAYER = "open-data-platform:plm25"
UA = "SubstrivaAtlasIngest/1.0 (+https://substriva.com.au)"

ATTRIBUTION = ("© The State of Victoria, Department of Energy, Environment and Climate Action. "
               "Public Land Management (PLM25), used under CC BY. "
               "The State of Victoria does not endorse Substriva or verify its conclusions.")

def build_url(bbox: str) -> str:
    west, south, east, north = [float(x) for x in bbox.split(",")]
    params = {
        "service": "WFS", "version": "2.0.0", "request": "GetFeature",
        "typeNames": LAYER, "outputFormat": "application/json",
        "srsName": "urn:ogc:def:crs:EPSG::4326",
        "bbox": f"{south},{west},{north},{east},urn:ogc:def:crs:EPSG::4326",
        "count": "5000",
    }
    return f"{ENDPOINT}?{urllib.parse.urlencode(params)}"

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--bbox", default="145.20,-37.80,145.30,-37.73",
                    help="west,south,east,north in EPSG:4326. Default covers the "
                         "EastLink / Mullum Mullum eastern benchmark corridor.")
    ap.add_argument("--name", default="eastern_benchmark")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    url = build_url(args.bbox)
    print(f"Layer:    {LAYER}\nBBox:     {args.bbox}\nRequest:  {url}\n")
    if args.dry_run:
        print("Dry run. Nothing fetched. Paste the request into a browser to inspect it first.")
        return 0

    retrieved_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        raw = r.read()

    digest = "sha256:" + hashlib.sha256(raw).hexdigest()
    fc = json.loads(raw)
    features = fc.get("features", [])
    print(f"Retrieved {len(features)} features, {len(raw)} bytes, {digest[:23]}...")
    if len(features) >= 5000:
        print("WARNING: hit the server count ceiling. Narrow the bbox or paginate; "
              "a truncated snapshot would silently under-report public land.")

    OUT.mkdir(parents=True, exist_ok=True)
    snapshot = {
        "snapshot": args.name,
        "layer": LAYER,
        "bbox_4326": args.bbox,
        "retrieved_at": retrieved_at,
        "content_hash": digest,
        "hash_basis": "RAW_HTTP_RESPONSE_BYTES",
        "feature_count": len(features),
        "attribution": ATTRIBUTION,
        "source_scale": 25000,
        # The server reprojected from its native datum; Substriva did not choose or see the method.
        # Recorded so no downstream step mistakes this for GDA2020 or a known WGS84 realisation.
        "crs": {"requested": "urn:ogc:def:crs:EPSG::4326", "axis_order_returned": "lon,lat",
                "transform_method": "SERVER_SIDE_UNKNOWN",
                "note": "Do not combine with sub-metre data until re-fetched in EPSG:7844 or the server transform is confirmed."},
        "positional_accuracy_m": None,
        "precision_wording": "Authoritative 1:25,000 source geometry",
        # Verbatim. Substriva's interpretation lives elsewhere so a wrong
        # interpretation can be re-derived without re-fetching.
        "features": [
            {"id": f.get("id"), "geometry": f.get("geometry"), "source_properties": f.get("properties", {})}
            for f in features
        ],
    }
    path = OUT / f"{args.name}_{retrieved_at[:10]}.json"
    path.write_text(json.dumps(snapshot, indent=2) + "\n")
    print(f"\nWrote {path.relative_to(ROOT)}")
    print("Original attributes preserved verbatim. Nothing has been interpreted yet.")
    print("Next: python tools/resolve_atlas.py --snapshot " + path.name)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
