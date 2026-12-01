#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Build a PMTiles vector-tile archive from a fetched spatial source, with provenance.

Why this exists: whole-of-Victoria PLM25 Generalised as one GeoJSON was 22.98 MB against a
4 MB guardrail. The guardrail stays. Statewide (and later national) public land is delivered as
vector tiles instead: one static .pmtiles file, read by the browser with HTTP range requests,
so a viewer only downloads the few tiles covering what is on screen.

    pip install shapely mapbox-vector-tile pmtiles          # pure Python; works on Windows
    python tools/spatial/build_tiles.py --source plm25_generalised --name victoria_public_land --minzoom 5 --maxzoom 11
    python tools/spatial/build_tiles.py --source plm25 --name maroondah_public_land --minzoom 8 --maxzoom 14
    python tools/spatial/build_tiles.py ... --check          # rebuild in memory, fail on any byte difference

Outputs:
    public/atlas/tiles/<name>.pmtiles
    public/atlas/tiles/manifest.json      (archive sha256, bytes, zooms, bounds, tile counts, per-zoom
                                           tolerance, largest tile, sources + input hashes)

Guardrails (refuse, write nothing):
    * input raw file must match its fetch record hash (same rule as build_spatial.py);
    * any single compressed tile > --max-tile-bytes (default 256 KB);
    * archive > --max-archive-bytes (default 24 MB: under the Cloudflare Pages 25 MiB per-file limit);
    * a zoom that would need more than --max-tiles-per-zoom tiles.
Deterministic: fixed feature order, gzip mtime=0, sorted tile ids, no wall-clock time in metadata.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "tools" / "spatial"))

import build_spatial as bs  # noqa: E402  (load_raw, src_entry, registry)
from resolve_atlas import manager_resolution  # noqa: E402

OUT = ROOT / "public" / "atlas" / "tiles"
EXTENT = 4096
BUILDER = "tools/spatial/build_tiles.py@1.0.0"
R = 6378137.0


def merc(lon: float, lat: float) -> tuple[float, float]:
    lat = max(min(lat, 85.05112878), -85.05112878)
    return R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def tile_bounds_m(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    size = 2 * math.pi * R / (1 << z)
    minx = -math.pi * R + x * size
    maxy = math.pi * R - y * size
    return minx, maxy - size, minx + size, maxy


def lonlat_to_tile(lon: float, lat: float, z: int) -> tuple[int, int]:
    n = 1 << z
    x = int((lon + 180.0) / 360.0 * n)
    lat_r = math.radians(max(min(lat, 85.0511), -85.0511))
    y = int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)
    return min(max(x, 0), n - 1), min(max(y, 0), n - 1)


def toolchain() -> dict:
    """Byte-level output depends on these versions (GEOS clipping/simplification). Pinned in
    tools/spatial/requirements-tiles.txt; recorded so a rebuild can be compared like for like."""
    import importlib.metadata as md
    import platform
    import shapely
    return {"python": platform.python_version(), "shapely": shapely.__version__, "geos": shapely.geos_version_string,
            "mapbox_vector_tile": md.version("mapbox-vector-tile"), "pmtiles": md.version("pmtiles")}


def feature_props(source_id: str, p: dict) -> dict:
    """Minimal public attributes only. Nothing here states treatment, condition or safety."""
    clean = lambda v: (str(v).strip() if v is not None else "")  # noqa: E731
    out = {"category": clean(p.get("mmtgen") or p.get("rec_cat") or p.get("mmgt_ongen")),
           "manager_group": clean(p.get("mng_group"))}
    if source_id == "plm25":
        res = manager_resolution(p)
        out.update({"plm_id": int(p.get("plm_id") or 0), "name": clean(p.get("name")),
                    "resolution_state": res["resolution_state"]})
    return {k: v for k, v in out.items() if v not in ("", None)}


def build(source_id: str, name: str, minzoom: int, maxzoom: int, max_tile: int, max_archive: int, max_tiles_per_zoom: int):
    from shapely import make_valid
    from shapely.errors import GEOSException
    from shapely.geometry import box, shape
    from shapely.ops import transform
    from shapely.strtree import STRtree
    import mapbox_vector_tile
    from pmtiles.tile import Compression, TileType, zxy_to_tileid
    from pmtiles.writer import Writer

    feats, rec = bs.load_raw(source_id)
    if not feats:
        raise SystemExit(f"REFUSED: {source_id} not fetched. Run tools/spatial/fetch_sources.py --only {source_id}")
    to_m = lambda x, y, z=None: merc(x, y)  # noqa: E731
    geoms, props, lonlat_bounds = [], [], [180.0, 90.0, -180.0, -90.0]
    order = sorted(range(len(feats)), key=lambda i: json.dumps(feats[i].get("properties", {}), sort_keys=True))
    for i in order:
        f = feats[i]
        if not f.get("geometry"):
            continue
        g = shape(f["geometry"])
        if g.is_empty:
            continue
        if not g.is_valid:
            g = make_valid(g)
        if g.is_empty:
            continue
        b = g.bounds
        lonlat_bounds = [min(lonlat_bounds[0], b[0]), min(lonlat_bounds[1], b[1]), max(lonlat_bounds[2], b[2]), max(lonlat_bounds[3], b[3])]
        gm = transform(to_m, g)
        if not gm.is_valid:
            gm = make_valid(gm)
        if gm.geom_type not in ('Polygon', 'MultiPolygon'):
            gm = gm.buffer(0)
        if gm.is_empty:
            continue
        geoms.append(gm)
        props.append(feature_props(source_id, f.get("properties") or {}))
    tree = STRtree(geoms)
    tiles: list[tuple[int, bytes]] = []
    per_zoom = []
    largest = (0, None)
    adaptive: list[dict] = []
    for z in range(minzoom, maxzoom + 1):
        x0, y0 = lonlat_to_tile(lonlat_bounds[0], lonlat_bounds[3], z)
        x1, y1 = lonlat_to_tile(lonlat_bounds[2], lonlat_bounds[1], z)
        count = (x1 - x0 + 1) * (y1 - y0 + 1)
        if count > max_tiles_per_zoom:
            raise SystemExit(f"REFUSED: zoom {z} spans {count} tiles (> {max_tiles_per_zoom}). Lower --maxzoom.")
        tol = (2 * math.pi * R / (1 << z)) / EXTENT * 1.0      # ~1 tile pixel at 4096 extent
        written = 0
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                tb = tile_bounds_m(z, x, y)
                buf = (tb[2] - tb[0]) * 8 / 256                # 8 px buffer at 256 px
                clip = box(tb[0] - buf, tb[1] - buf, tb[2] + buf, tb[3] + buf)
                data, used = None, tol
                for attempt in range(4):                       # adaptive: coarsen this tile only, then refuse
                    used = tol * (2 ** attempt)
                    layer_feats = []
                    for idx in sorted(int(i) for i in tree.query(clip)):
                        base = geoms[idx]
                        try:
                            g = base.intersection(clip)
                        except GEOSException:
                            base = make_valid(base)
                            if base.geom_type not in ('Polygon', 'MultiPolygon'):
                                base = base.buffer(0)
                            g = base.intersection(clip)
                        if g.is_empty:
                            continue
                        g = g.simplify(used, preserve_topology=True)
                        if g.is_empty or g.area < used * used:
                            continue
                        layer_feats.append({"geometry": g.wkb, "properties": props[idx]})
                    if not layer_feats:
                        break
                    mvt = mapbox_vector_tile.encode([{"name": "public_land", "features": layer_feats}],
                                                    default_options={"quantize_bounds": tb, "extents": EXTENT})
                    data = gzip.compress(mvt, compresslevel=9, mtime=0)
                    if len(data) <= max_tile:
                        break
                if not layer_feats:
                    continue
                if len(data) > max_tile:
                    raise SystemExit(f"REFUSED: tile {z}/{x}/{y} is {len(data)} bytes (> {max_tile}) even at 8x simplification. Nothing written.")
                if used != tol:
                    adaptive.append({"tile": f"{z}/{x}/{y}", "simplify_tolerance_m": round(used, 2)})
                if len(data) > largest[0]:
                    largest = (len(data), f"{z}/{x}/{y}")
                tiles.append((zxy_to_tileid(z, x, y), data))
                written += 1
        per_zoom.append({"zoom": z, "tiles": written, "simplify_tolerance_m": round(tol, 2)})
    tiles.sort(key=lambda t: t[0])
    src = bs.src_entry(source_id, rec, f"Vector tiles: {name}")
    metadata = {"name": name, "format": "pbf", "builder": BUILDER,
                "vector_layers": [{"id": "public_land", "fields": {"category": "String", "manager_group": "String",
                                                                    "plm_id": "Number", "name": "String", "resolution_state": "String"},
                                   "minzoom": minzoom, "maxzoom": maxzoom}],
                "attribution": src["attribution"], "substriva_source": src, "per_zoom": per_zoom, "adaptive_tiles": adaptive,
                "limitations": ["Public-land geometry and a caveated manager attribute only.",
                                "Carries no treatment, chemical, condition or safety information.",
                                "Absence of a feature is not a statement about the land."]}
    buf = io.BytesIO()
    w = Writer(buf)
    for tid, data in tiles:
        w.write_tile(tid, data)
    e7 = lambda v: int(round(v * 1e7))  # noqa: E731
    w.finalize({"tile_type": TileType.MVT, "tile_compression": Compression.GZIP, "min_zoom": minzoom, "max_zoom": maxzoom,
                "min_lon_e7": e7(lonlat_bounds[0]), "min_lat_e7": e7(lonlat_bounds[1]),
                "max_lon_e7": e7(lonlat_bounds[2]), "max_lat_e7": e7(lonlat_bounds[3]),
                "center_zoom": minzoom, "center_lon_e7": e7((lonlat_bounds[0] + lonlat_bounds[2]) / 2),
                "center_lat_e7": e7((lonlat_bounds[1] + lonlat_bounds[3]) / 2)}, metadata)
    archive = buf.getvalue()
    if len(archive) > max_archive:
        raise SystemExit(f"REFUSED: archive {len(archive)} bytes (> {max_archive}). Nothing written.")
    entry = {"name": name, "file": f"/atlas/tiles/{name}.pmtiles", "sha256": hashlib.sha256(archive).hexdigest(),
             "bytes": len(archive), "tile_count": len(tiles), "minzoom": minzoom, "maxzoom": maxzoom,
             "bounds": [round(v, 6) for v in lonlat_bounds], "largest_tile_bytes": largest[0], "largest_tile": largest[1],
             "max_tile_bytes_budget": max_tile, "per_zoom": per_zoom, "layer": "public_land",
             "source_feature_count": len(geoms), "adaptive_tiles": adaptive, "sources": [src],
             "toolchain": toolchain()}
    return archive, entry


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", required=True, choices=["plm25_generalised", "plm25"])
    ap.add_argument("--name", required=True)
    ap.add_argument("--minzoom", type=int, default=5)
    ap.add_argument("--maxzoom", type=int, default=11)
    ap.add_argument("--max-tile-bytes", type=int, default=256_000)
    # Cloudflare Pages serves at most 25 MiB per file. Beyond this the archive belongs on R2 (see 02 report).
    ap.add_argument("--max-archive-bytes", type=int, default=24_000_000)
    ap.add_argument("--max-tiles-per-zoom", type=int, default=20_000)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    archive, entry = build(a.source, a.name, a.minzoom, a.maxzoom, a.max_tile_bytes, a.max_archive_bytes, a.max_tiles_per_zoom)
    mpath = OUT / "manifest.json"
    manifest = json.loads(mpath.read_text(encoding="utf-8")) if mpath.exists() else {"manifest": "substriva-atlas-tiles", "version": 1, "archives": []}
    manifest["archives"] = sorted([x for x in manifest["archives"] if x["name"] != a.name] + [entry], key=lambda x: x["name"])
    mtext = (json.dumps(manifest, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")
    if a.check:
        ok = (OUT / f"{a.name}.pmtiles").exists() and (OUT / f"{a.name}.pmtiles").read_bytes() == archive and mpath.read_bytes() == mtext
        print("reproducible" if ok else "NOT REPRODUCIBLE / OUT OF DATE")
        return 0 if ok else 1
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{a.name}.pmtiles").write_bytes(archive)
    mpath.write_bytes(mtext)
    print(f"wrote {a.name}.pmtiles {entry['bytes']} bytes, {entry['tile_count']} tiles z{a.minzoom}-{a.maxzoom}, "
          f"largest {entry['largest_tile_bytes']} B ({entry['largest_tile']}), sha256 {entry['sha256'][:16]}…")
    return 0


if __name__ == "__main__":
    sys.exit(main())
