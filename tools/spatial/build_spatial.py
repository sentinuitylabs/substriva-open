#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Build the multi-scale Atlas levels: Australia -> Victoria -> municipality.

Deterministic: the same raw bytes always produce the same output bytes. The
manifest carries no wall-clock "built at"; it records the retrieval times of
its inputs instead, so a rebuild cannot make old data look fresh.

    python tools/spatial/build_spatial.py            # build what the fetched inputs allow
    python tools/spatial/build_spatial.py --check    # rebuild in memory, fail on any byte difference

Outputs (public/atlas/levels/):
    australia.geojson     states/territories, navigation outline only (~20 km tolerance)
    victoria.geojson      Victoria outline + PLM25 Generalised (if fetched) + Maroondah locator (if fetched)
    maroondah.geojson     Vicmap LGA boundary + PLM25 parcels (if fetched), else the
                          interim eastern-benchmark parcels, marked PARTIAL
    manifest.json         per level: status, sha256, bytes, features, sources, freshness

Every level states its geometry class, so nothing cartographic or statistical is
ever presented as a legal or cadastral boundary. A level whose authoritative input
is missing is written as PENDING_SOURCE, never approximated.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from resolve_atlas import manager_resolution, CUSTODIAN_CAVEAT  # noqa: E402

REGISTRY = json.loads((ROOT / "tools/spatial/sources.json").read_text(encoding="utf-8"))
SRC = {s["id"]: s for s in REGISTRY["sources"]}
RAW = ROOT / "data/spatial/raw"
RECORDS = ROOT / "data/spatial/fetch_records"
OUT = ROOT / "public/atlas/levels"
BUILDER = "tools/spatial/build_spatial.py@1.0.0"

# Freshness policy (days after retrieval before a level must be shown as STALE).
STALE_AFTER = {"ne_admin1_v5_1_2": 3650, "vicmap_admin_lga_polygon": 90, "plm25": 90,
               "plm25_generalised": 120, "plm25_eastern_benchmark_20260907": 90}
BUDGET_BYTES = {"australia": 120_000, "victoria": 4_000_000, "maroondah": 2_500_000}


# ---------- geometry ----------

def _perp(p, a, b):
    (x, y), (x1, y1), (x2, y2) = p, a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    return ((x - (x1 + t * dx)) ** 2 + (y - (y1 + t * dy)) ** 2) ** 0.5


def douglas_peucker(pts, tol):
    if tol <= 0 or len(pts) < 3:
        return list(pts)
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        s, e = stack.pop()
        bi, bd = -1, 0.0
        for i in range(s + 1, e):
            d = _perp(pts[i], pts[s], pts[e])
            if d > bd:
                bi, bd = i, d
        if bd > tol and bi != -1:
            keep[bi] = True
            stack += [(s, bi), (bi, e)]
    return [p for p, k in zip(pts, keep) if k]


def ring(r, tol, dp):
    out = []
    for x, y in douglas_peucker([(float(a[0]), float(a[1])) for a in r], tol):
        p = [round(x, dp), round(y, dp)]
        if not out or out[-1] != p:
            out.append(p)
    if out and out[0] != out[-1]:
        out.append(out[0])
    return out if len(out) >= 4 else None


def simplify(geom, tol, dp):
    if not geom:
        return None
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    res = []
    for poly in polys:
        outer = ring(poly[0], tol, dp)
        if outer is None:
            continue
        res.append([outer] + [h for h in (ring(r, tol, dp) for r in poly[1:]) if h])
    return {"type": "MultiPolygon", "coordinates": res} if res else None


def bbox(features):
    xs, ys = [], []
    for f in features:
        g = f.get("geometry")
        if not g:
            continue
        for poly in g["coordinates"]:
            for r in poly:
                for x, y in r:
                    xs.append(x)
                    ys.append(y)
    return [round(min(xs), 5), round(min(ys), 5), round(max(xs), 5), round(max(ys), 5)] if xs else None


# ---------- inputs ----------

def load_raw(source_id):
    """Return (features, record) or (None, None). Refuses a raw file that does not match its record."""
    rec_path, raw_path = RECORDS / f"{source_id}.json", RAW / f"{source_id}.json"
    if not rec_path.exists() or not raw_path.exists():
        return None, None
    rec = json.loads(rec_path.read_text(encoding="utf-8"))
    body = raw_path.read_bytes()
    if hashlib.sha256(body).hexdigest() != rec["raw_sha256"]:
        raise SystemExit(f"REFUSED: {raw_path} does not match its fetch record hash. Refetch; nothing written.")
    doc = json.loads(body)
    feats = doc.get("features")
    if not isinstance(feats, list) or not feats:
        raise SystemExit(f"REFUSED: {raw_path} has no features. Nothing written.")
    return feats, rec


def load_benchmark_snapshot():
    s = SRC["plm25_eastern_benchmark_20260907"]["access"]
    doc = json.loads((ROOT / s["path"]).read_text(encoding="utf-8"))
    if doc.get("content_hash") != s["content_hash"]:
        raise SystemExit("REFUSED: eastern benchmark snapshot hash does not match the registry.")
    rec = {"id": "plm25_eastern_benchmark_20260907", "retrieved_at": doc["retrieved_at"],
           "raw_sha256": s["content_hash"].split(":", 1)[1], "bbox_4326": doc["bbox_4326"]}
    return doc["features"], rec


def src_entry(source_id, rec, role):
    s = SRC[source_id]
    retrieved = rec["retrieved_at"]
    stale = (datetime.fromisoformat(retrieved) + timedelta(days=STALE_AFTER[source_id])).isoformat()
    return {"id": source_id, "name": s["name"], "custodian": s["custodian"], "licence": s["licence"],
            "attribution": s["attribution"], "legal_status": s["legal_status"],
            "legal_status_note": s["legal_status_note"], "role": role, "retrieved_at": retrieved,
            "stale_after": stale, "input_sha256": rec["raw_sha256"],
            "service": s["access"].get("endpoint") or s["access"].get("url") or s["access"].get("path"),
            "type_name": s["access"].get("type_name"),
            "custodian_version": (rec.get("custodian_version_dates") or {}).get("max")
            or s["access"].get("source_version_date")}


# ---------- levels ----------

AU_CODES = ["AU-WA", "AU-NT", "AU-SA", "AU-QLD", "AU-NSW", "AU-ACT", "AU-VIC", "AU-TAS"]


def pick_states(ne):
    def vc(f):
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        return sum(len(r) for p in polys for r in p)
    by = {}
    for f in ne:
        c = f["properties"].get("iso_3166_2")
        if c in AU_CODES and (c not in by or vc(f) > vc(by[c])):
            by[c] = f
    missing = [c for c in AU_CODES if c not in by]
    if missing:
        raise SystemExit(f"REFUSED: Natural Earth lacks {missing}")
    return by


def build_australia(ne, ne_rec):
    by = pick_states(ne)
    feats = []
    for c in AU_CODES:
        tol = 0.004 if c == "AU-ACT" else 0.03
        feats.append({"type": "Feature", "properties": {
            "layer": "jurisdiction", "code": c.split("-")[1], "name": by[c]["properties"]["name"],
            "geometry_class": "CARTOGRAPHIC_APPROXIMATION"},
            "geometry": simplify(by[c]["geometry"], tol, 2 if c != "AU-ACT" else 3)})
    return feats, [src_entry("ne_admin1_v5_1_2", ne_rec, "State/territory navigation outline")], {
        "tolerance": "Douglas-Peucker 0.03 deg (~3 km; ACT 0.004 deg), 2-3 dp", "coverage": "NAVIGATION_ONLY",
        "coverage_note": "Outlines for navigation. There is no national land-manager dataset and none is implied."}


TILES_MANIFEST = ROOT / "public/atlas/tiles/manifest.json"


def load_tiles_manifest() -> list:
    """Tile archives built by build_tiles.py. Each archive's bytes must match the hash recorded for it."""
    if not TILES_MANIFEST.exists():
        return []
    m = json.loads(TILES_MANIFEST.read_text(encoding="utf-8"))
    out = []
    for a in m.get("archives", []):
        p = TILES_MANIFEST.parents[2] / a["file"].lstrip("/")   # <public>/atlas/tiles/manifest.json
        if not p.exists() or hashlib.sha256(p.read_bytes()).hexdigest() != a["sha256"]:
            raise SystemExit(f"REFUSED: tile archive {a['file']} missing or not matching its manifest hash.")
        out.append(a)
    return out


def build_victoria(ne, ne_rec, gen, gen_rec, lga, lga_rec):
    by = pick_states(ne)
    feats = [{"type": "Feature", "properties": {"layer": "jurisdiction", "code": "VIC", "name": "Victoria",
                                                "geometry_class": "CARTOGRAPHIC_APPROXIMATION"},
              "geometry": simplify(by["AU-VIC"]["geometry"], 0.002, 3)}]
    sources = [src_entry("ne_admin1_v5_1_2", ne_rec, "Victoria outline (navigation)")]
    notes = {"tolerance": "Outline 0.002 deg (~200 m), 3 dp"}
    # Statewide public land is NEVER embedded here (22.98 MB of GeoJSON against a 4 MB guardrail on
    # 30 Sep 2026). It is delivered as vector tiles built by tools/spatial/build_tiles.py and referenced
    # from the manifest; the browser range-requests only the tiles on screen.
    tiles = load_tiles_manifest()
    statewide = next((t for t in tiles if t["sources"][0]["id"] == "plm25_generalised"), None)
    partial = [t for t in tiles if t["sources"][0]["id"] == "plm25"]
    if statewide:
        notes["tiles"] = statewide
        notes["coverage"] = "STATEWIDE_TILED"
        sources.append(statewide["sources"][0])
    else:
        if partial:
            notes["tiles"] = partial[0]
            sources.append(partial[0]["sources"][0])
        notes["coverage"] = "OUTLINE_ONLY_STATEWIDE_TILES_PENDING"
        notes["pending"] = ["tiles:plm25_generalised"]
        notes["coverage_note"] = ("Statewide public land is delivered as vector tiles and the statewide archive has not been built "
                                  "into this candidate" + (" (the tile archive included here covers Maroondah only)" if partial else "")
                                  + ". Build it with tools/spatial/BUILD_STATEWIDE_TILES.ps1.")
    if lga:
        feats.append({"type": "Feature", "properties": {"layer": "municipality_locator", "name": "Maroondah",
                                                        "geometry_class": "ADMINISTRATIVE_BOUNDARY_ALIGNED_TO_PROPERTY"},
                      "geometry": simplify(lga[0]["geometry"], 0.0005, 4)})
        sources.append(src_entry("vicmap_admin_lga_polygon", lga_rec, "Maroondah locator"))
    return feats, sources, notes


def parcel_feature(f, prefix):
    p = f.get("source_properties") or f.get("properties") or {}
    res = manager_resolution(p)
    return {"type": "Feature", "properties": {
        "layer": "public_land_parcel", "id": f"{prefix}.{p.get('plm_id')}", "plm_id": p.get("plm_id"),
        "name": (p.get("name") or "").strip() or None, "category": (p.get("rec_cat") or "").strip() or None,
        "subcategory": (p.get("rec_sbcat") or "").strip() or None, "tenure_or_act": (p.get("act") or "").strip() or None,
        "area_ha": round(float(p.get("area_ha") or 0), 3), "manager_display": res["manager_display"],
        "resolution_state": res["resolution_state"], "manager_confidence": res["manager_confidence"],
        "source_version_date": p.get("vers_date"), "geometry_class": "PUBLIC_LAND_MANAGEMENT_1_25000",
        "caveat": CUSTODIAN_CAVEAT}, "geometry": simplify(f.get("geometry"), 0.0, 6)}


def build_maroondah(lga, lga_rec, plm, plm_rec):
    feats, sources, notes = [], [], {"tolerance": "No simplification; 6 dp (~0.1 m, below source accuracy)"}
    if lga:
        if len(lga) != 1:
            raise SystemExit(f"REFUSED: expected exactly 1 Maroondah LGA polygon, got {len(lga)}")
        feats.append({"type": "Feature", "properties": {"layer": "municipal_boundary", "name": "Maroondah",
                                                        "geometry_class": "ADMINISTRATIVE_BOUNDARY_ALIGNED_TO_PROPERTY"},
                      "geometry": simplify(lga[0]["geometry"], 0.0, 6)})
        sources.append(src_entry("vicmap_admin_lga_polygon", lga_rec, "Authoritative municipal boundary"))
    else:
        notes["boundary"] = "PENDING_SOURCE"
    if plm:
        feats += sorted((parcel_feature(f, "plm25") for f in plm), key=lambda x: str(x["properties"]["plm_id"]))
        sources.append(src_entry("plm25", plm_rec, "Public land parcels recorded in Maroondah (full municipality)"))
        notes["coverage"] = "FULL_MUNICIPALITY"
    else:
        snap, snap_rec = load_benchmark_snapshot()
        mine = [f for f in snap if (f.get("source_properties") or {}).get("lga_name") == "MAROONDAH"]
        feats += sorted((parcel_feature(f, "plm25") for f in mine), key=lambda x: str(x["properties"]["plm_id"]))
        w, s, e, n = [float(v) for v in snap_rec["bbox_4326"].split(",")]
        feats.append({"type": "Feature", "properties": {"layer": "fetched_extent", "name": "Eastern benchmark box (7 Sep 2026)",
                                                        "geometry_class": "EXTENT_FRAME"},
                      "geometry": {"type": "MultiPolygon", "coordinates": [[[[w, s], [e, s], [e, n], [w, n], [w, s]]]]}})
        sources.append(src_entry("plm25_eastern_benchmark_20260907", snap_rec,
                                 "Interim: PLM25 parcels inside the 7 Sep benchmark box only"))
        notes["coverage"] = "PARTIAL_BENCHMARK_BOX"
        notes["coverage_note"] = (f"Only {len(mine)} PLM25 parcels recorded in Maroondah fall inside the 7 Sep 2026 "
                                  "benchmark box, which covers only the north-west of the municipality. "
                                  "Run fetch_sources.py to replace this with the full municipality.")
        notes["pending"] = ["plm25"]
    if not lga:
        notes.setdefault("pending", []).insert(0, "vicmap_admin_lga_polygon")
    return feats, sources, notes


def serialise(level, feats, sources, notes):
    doc = {"type": "FeatureCollection", "substriva_level": level, "sources": [s["id"] for s in sources],
           "features": feats}
    return (json.dumps(doc, separators=(",", ":"), sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    ne, ne_rec = load_raw("ne_admin1_v5_1_2")
    if not ne:
        raise SystemExit("REFUSED: Natural Earth not fetched. Run fetch_sources.py --only ne_admin1_v5_1_2")
    gen, gen_rec = load_raw("plm25_generalised")
    lga, lga_rec = load_raw("vicmap_admin_lga_polygon")
    plm, plm_rec = load_raw("plm25")

    levels = [
        ("australia", "Australia", *build_australia(ne, ne_rec)),
        ("victoria", "Victoria", *build_victoria(ne, ne_rec, gen, gen_rec, lga, lga_rec)),
        ("maroondah", "Maroondah (municipality)", *build_maroondah(lga, lga_rec, plm, plm_rec)),
    ]
    outputs, manifest_levels = {}, []
    for key, label, feats, sources, notes in levels:
        body = serialise(key, feats, sources, notes)
        if len(body) > BUDGET_BYTES[key]:
            raise SystemExit(f"REFUSED: {key} is {len(body)} bytes, over budget {BUDGET_BYTES[key]}. "
                             "Increase simplification or move this level to PMTiles.")
        outputs[f"{key}.geojson"] = body
        status = "READY" if not notes.get("pending") else "PARTIAL"
        manifest_levels.append({
            "level": key, "label": label, "file": f"/atlas/levels/{key}.geojson", "status": status,
            "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body), "feature_count": len(feats),
            "bbox": bbox(feats), "sources": sources, **notes,
            "stale_after": min(s["stale_after"] for s in sources),
            "retrieved_at_oldest": min(s["retrieved_at"] for s in sources)})
    manifest_levels.append({
        "level": "site", "label": "Demo site", "status": "SYNTHETIC", "file": None,
        "coverage": "SYNTHETIC_NOT_GEOREFERENCED", "publishable": False,
        "coverage_note": "The demo site is invented and drawn in a local metre grid. It is not placed on any real land."})
    manifest = {"manifest": "substriva-atlas-levels", "version": 1, "builder": BUILDER,
                "hierarchy": ["australia", "victoria", "maroondah", "site"],
                "source_registry_sha256": hashlib.sha256((ROOT / "tools/spatial/sources.json").read_bytes()).hexdigest(),
                "levels": manifest_levels}
    outputs["manifest.json"] = (json.dumps(manifest, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")

    if args.check:
        diffs = [n for n, b in outputs.items() if not (OUT / n).exists() or (OUT / n).read_bytes() != b]
        if diffs:
            print("NOT REPRODUCIBLE / OUT OF DATE:", diffs)
            return 1
        print(f"reproducible: {len(outputs)} files byte-identical")
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    for n, b in outputs.items():
        (OUT / n).write_bytes(b)
        print(f"wrote {OUT / n} {len(b):>9} bytes sha256={hashlib.sha256(b).hexdigest()[:16]}…")
    for lv in manifest_levels:
        print(f"  {lv['level']:10} {lv['status']:10} {lv.get('coverage', '')} pending={lv.get('pending', [])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
