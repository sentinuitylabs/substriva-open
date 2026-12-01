#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""
Build the Atlas cartographic context layer from Natural Earth.

This layer is a frame, not evidence. It draws the outline of Victoria and its
neighbouring states so the Atlas has a recognisable shape at state zoom before
any council boundary or public-land package is loaded. Nothing on it says
anything about management, treatment, condition or safety.

Source: Natural Earth 1:10m admin-1 states and provinces, release v5.1.2.
Licence: public domain (https://www.naturalearthdata.com/about/terms-of-use/).

The source file is pinned by SHA-256. If the download does not match, the tool
stops rather than writing geometry from an unverified file. Output is
deterministic: the same source bytes always produce the same output bytes.

Usage:
    python tools/build_context_geometry.py                 # downloads the pinned source
    python tools/build_context_geometry.py --input FILE    # uses a local copy (still hash-checked)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "public" / "atlas" / "context" / "victoria_context.geojson"

SOURCE_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/"
    "geojson/ne_10m_admin_1_states_provinces.geojson"
)
SOURCE_SHA256 = "22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5"

# (ISO 3166-2 code, role). Victoria is the subject; neighbours are dim context.
STATES = [
    ("AU-VIC", "subject"),
    ("AU-NSW", "neighbour"),
    ("AU-SA", "neighbour"),
    ("AU-TAS", "neighbour"),
]

TOLERANCE_DEG = 0.002   # ~200 m; state-scale cartography only
DECIMALS = 4
MIN_RING_POINTS = 4


def perpendicular_distance(p, a, b):
    (x, y), (x1, y1), (x2, y2) = p, a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
    t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    px, py = x1 + t * dx, y1 + t * dy
    return ((x - px) ** 2 + (y - py) ** 2) ** 0.5


def douglas_peucker(points, tolerance):
    """Iterative Douglas-Peucker; deterministic and dependency-free."""
    if len(points) < 3:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        start, end = stack.pop()
        best_index, best_distance = -1, 0.0
        for i in range(start + 1, end):
            d = perpendicular_distance(points[i], points[start], points[end])
            if d > best_distance:
                best_index, best_distance = i, d
        if best_distance > tolerance and best_index != -1:
            keep[best_index] = True
            stack.append((start, best_index))
            stack.append((best_index, end))
    return [p for p, k in zip(points, keep) if k]


def simplify_ring(ring):
    simplified = douglas_peucker(ring, TOLERANCE_DEG)
    rounded = []
    for x, y in simplified:
        point = [round(x, DECIMALS), round(y, DECIMALS)]
        if not rounded or rounded[-1] != point:
            rounded.append(point)
    if rounded[0] != rounded[-1]:
        rounded.append(rounded[0])
    return rounded if len(rounded) >= MIN_RING_POINTS else None


def simplify_polygons(geometry):
    polygons = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    out = []
    for polygon in polygons:
        outer = simplify_ring(polygon[0])
        if outer is None:
            continue  # islands below cartographic tolerance are dropped
        holes = [h for h in (simplify_ring(r) for r in polygon[1:]) if h is not None]
        out.append([outer, *holes])
    return {"type": "MultiPolygon", "coordinates": out}


def load_source(input_path: str | None) -> bytes:
    if input_path:
        data = Path(input_path).read_bytes()
    else:
        with urllib.request.urlopen(SOURCE_URL, timeout=120) as response:
            data = response.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != SOURCE_SHA256:
        sys.exit(
            f"REFUSED: source SHA-256 {digest} does not match pinned {SOURCE_SHA256}. "
            "No geometry was written."
        )
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", help="local copy of the pinned Natural Earth file")
    args = parser.parse_args()

    source = json.loads(load_source(args.input))
    # Several features can share a code (Lord Howe Island is AU-NSW), so take
    # the feature with the most vertices: the mainland state, not an outlier.
    def vertex_count(f):
        g = f["geometry"]
        polygons = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        return sum(len(ring) for polygon in polygons for ring in polygon)

    by_code = {}
    for f in source["features"]:
        code = f["properties"].get("iso_3166_2")
        if code not in by_code or vertex_count(f) > vertex_count(by_code[code]):
            by_code[code] = f

    features = []
    for code, role in STATES:
        feature = by_code.get(code)
        if feature is None:
            sys.exit(f"REFUSED: {code} not present in source.")
        features.append({
            "type": "Feature",
            "properties": {"code": code, "name": feature["properties"]["name"], "role": role},
            "geometry": simplify_polygons(feature["geometry"]),
        })

    collection = {
        "type": "FeatureCollection",
        "substriva_meta": {
            "layer": "cartographic_context",
            "role": "Cartographic context only. Not evidence; carries no management, treatment, condition or safety meaning.",
            "source": "Natural Earth 1:10m admin-1 states and provinces v5.1.2",
            "source_url": SOURCE_URL,
            "source_sha256": SOURCE_SHA256,
            "licence": "Public domain (Natural Earth)",
            "attribution": "Natural Earth",
            "simplification": f"Douglas-Peucker {TOLERANCE_DEG} deg, {DECIMALS} decimal places",
            "generator": "tools/build_context_geometry.py",
        },
        "features": features,
    }

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(collection, separators=(",", ":"), sort_keys=True, ensure_ascii=False) + "\n"
    OUTPUT.write_text(text, encoding="utf-8", newline="\n")
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
    print(f"wrote {OUTPUT.relative_to(ROOT).as_posix()} ({len(features)} features, {len(text)} bytes)")
    print(f"sha256 {digest}")


if __name__ == "__main__":
    main()
