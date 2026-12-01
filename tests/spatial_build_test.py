#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Spatial build: reproducible, fail-closed, and exercises the full (fetched) path offline.

The full path (Vicmap LGA + PLM25 for the municipality + PLM25 Generalised) cannot be
fetched from the authoring sandbox, so it is exercised with small synthetic fixtures in a
temporary directory. The fixtures never touch public/.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_spatial", ROOT / "tools/spatial/build_spatial.py")
bs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bs)  # type: ignore[union-attr]
sys.modules["build_spatial"] = bs
sys.path.insert(0, str(ROOT / "tools/spatial"))
import build_tiles as bt  # noqa: E402

FAILS: list[str] = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


def refuses(fn) -> bool:
    try:
        fn()
    except SystemExit as e:
        return str(e).startswith("REFUSED")
    return False


def write_raw(tmp: Path, sid: str, features: list, when: str):
    body = json.dumps({"type": "FeatureCollection", "features": features}, sort_keys=True, separators=(",", ":")).encode()
    (tmp / "raw").mkdir(exist_ok=True)
    (tmp / "rec").mkdir(exist_ok=True)
    (tmp / "raw" / f"{sid}.json").write_bytes(body)
    (tmp / "rec" / f"{sid}.json").write_text(json.dumps({"id": sid, "retrieved_at": when,
                                                         "raw_sha256": hashlib.sha256(body).hexdigest(),
                                                         "custodian_version_dates": {"max": "2026-09-26"}}))


def square(x, y, d):
    return {"type": "Polygon", "coordinates": [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]]}


def main() -> int:
    # 1. committed outputs are reproducible from committed inputs. Raw inputs are git-ignored (large),
    #    so a fresh clone cannot check this until `npm run spatial:fetch` (or VERIFY) restores them.
    raws = [ROOT / "data/spatial/raw" / f"{s}.json" for s in ("ne_admin1_v5_1_2", "vicmap_admin_lga_polygon", "plm25")]
    if all(r.exists() for r in raws):
        check("committed levels rebuild byte-identically (--check)",
              __import__("subprocess").run([sys.executable, str(ROOT / "tools/spatial/build_spatial.py"), "--check"]).returncode == 0)
    else:
        print("SKIP committed-level reproducibility: raw inputs not present (run npm run spatial:fetch); not counted as a pass")

    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        ne_raw = ROOT / "data/spatial/raw/ne_admin1_v5_1_2.json"
        if ne_raw.exists():
            shutil.copy(ne_raw, tmp / "ne.json")
        else:   # synthetic stand-in: one square per jurisdiction code (exercises the code path only)
            codes = ["AU-WA", "AU-NT", "AU-SA", "AU-QLD", "AU-NSW", "AU-ACT", "AU-VIC", "AU-TAS"]
            (tmp / "ne.json").write_text(json.dumps({"type": "FeatureCollection", "features": [
                {"type": "Feature", "properties": {"iso_3166_2": c, "name": c}, "geometry": square(115 + i * 4, -40 + i, 3)}
                for i, c in enumerate(codes)]}))
        bs.RAW, bs.RECORDS, bs.OUT = tmp / "raw", tmp / "rec", tmp / "out"
        bs.TILES_MANIFEST = tmp / "public/atlas/tiles/manifest.json"
        (tmp / "raw").mkdir()
        (tmp / "rec").mkdir()

        # 2. no Natural Earth -> refuse
        check("missing national outline refuses", refuses(lambda: bs.main()))

        # 3. tampered raw file -> refuse
        ne = json.loads((tmp / "ne.json").read_text())
        write_raw(tmp, "ne_admin1_v5_1_2", ne["features"], "2026-09-30T00:50:37+00:00")
        write_raw(tmp, "vicmap_admin_lga_polygon", [{"type": "Feature", "properties": {"lga_name": "MAROONDAH"},
                                                     "geometry": square(145.24, -37.84, 0.08)}], "2026-09-30T01:00:00+00:00")
        raw = tmp / "raw" / "vicmap_admin_lga_polygon.json"
        good = raw.read_bytes()
        raw.write_bytes(good.replace(b"MAROONDAH", b"MAROONDAX"))
        check("raw file not matching its fetch record refuses", refuses(lambda: bs.main()))
        raw.write_bytes(good)

        # 4. two LGA polygons -> refuse (ambiguous boundary)
        write_raw(tmp, "vicmap_admin_lga_polygon", [{"type": "Feature", "properties": {}, "geometry": square(145.24, -37.84, 0.08)}] * 2,
                  "2026-09-30T01:00:00+00:00")
        check("ambiguous municipal boundary refuses", refuses(lambda: bs.main()))

        # 5. full path
        write_raw(tmp, "vicmap_admin_lga_polygon", [{"type": "Feature", "properties": {"lga_name": "MAROONDAH"},
                                                     "geometry": square(145.24, -37.84, 0.08)}], "2026-09-30T01:00:00+00:00")
        write_raw(tmp, "plm25", [{"type": "Feature", "properties": {"plm_id": i, "name": f"P{i}", "mng_group": "COM COUNCIL",
                                                                    "mng_spec": "COM COUNCIL", "lga_name": "MAROONDAH", "area_ha": 1.0,
                                                                    "vers_date": "2026-09-26T00:00:00Z"},
                                   "geometry": square(145.25 + i * 0.001, -37.83, 0.0005)} for i in range(5)],
                  "2026-09-30T01:05:00+00:00")
        write_raw(tmp, "plm25_generalised", [{"type": "Feature", "properties": {"mmtgen": "PARKS", "mng_group": "PARKS VICTORIA"},
                                              "geometry": square(145.0, -37.5, 0.2)}], "2026-09-30T01:10:00+00:00")
        check("full path builds", bs.main() == 0)
        m = json.loads((tmp / "out/manifest.json").read_text())
        lv = {x["level"]: x for x in m["levels"]}
        check("full path: australia and municipality READY", all(lv[k]["status"] == "READY" for k in ("australia", "maroondah")))
        vic = json.loads((tmp / "out/victoria.geojson").read_text())
        check("guardrail kept: statewide plmgen is never embedded in victoria.geojson",
              not any(f["properties"]["layer"] == "public_land_generalised" for f in vic["features"]) and lv["victoria"]["bytes"] < 100_000)
        check("victoria PARTIAL until statewide tiles exist", lv["victoria"]["status"] == "PARTIAL" and lv["victoria"]["pending"] == ["tiles:plm25_generalised"])
        # Build statewide tiles from the plmgen fixture, register them, and the Victoria level becomes READY.
        archive, entry = bt.build("plm25_generalised", "victoria_public_land", 5, 9, 256_000, 24_000_000, 20_000)
        (tmp / "public/atlas/tiles").mkdir(parents=True)
        (tmp / "public/atlas/tiles/victoria_public_land.pmtiles").write_bytes(archive)
        bs.TILES_MANIFEST.write_text(json.dumps({"manifest": "substriva-atlas-tiles", "version": 1, "archives": [entry]}))
        bs.main()
        lv = {x["level"]: x for x in json.loads((tmp / "out/manifest.json").read_text())["levels"]}
        check("victoria READY + STATEWIDE_TILED once the statewide archive is registered",
              lv["victoria"]["status"] == "READY" and lv["victoria"]["coverage"] == "STATEWIDE_TILED" and lv["victoria"]["tiles"]["sha256"] == entry["sha256"])
        (tmp / "public/atlas/tiles/victoria_public_land.pmtiles").write_bytes(archive[:-5] + b"xxxxx")
        check("tampered tile archive refuses the level build", refuses(lambda: bs.main()))
        bs.TILES_MANIFEST.unlink()
        bs.main()   # back to the untiled state before the determinism check
        check("full path: municipality FULL_MUNICIPALITY", lv["maroondah"]["coverage"] == "FULL_MUNICIPALITY")
        mar = json.loads((tmp / "out/maroondah.geojson").read_text())
        check("full path: boundary present and authoritative",
              any(f["properties"]["layer"] == "municipal_boundary" and
                  f["properties"]["geometry_class"] == "ADMINISTRATIVE_BOUNDARY_ALIGNED_TO_PROPERTY" for f in mar["features"]))
        check("full path: COM COUNCIL never resolved to the containing council",
              all(f["properties"].get("resolution_state") == "SPECIFIC_MANAGER_UNRESOLVED"
                  for f in mar["features"] if f["properties"]["layer"] == "public_land_parcel"))
        check("full path: no interim extent frame", not any(f["properties"]["layer"] == "fetched_extent" for f in mar["features"]))
        first = {p.name: p.read_bytes() for p in (tmp / "out").iterdir()}
        bs.main()
        check("full path: deterministic", first == {p.name: p.read_bytes() for p in (tmp / "out").iterdir()})

        # 6. over-budget national level refuses rather than shipping heavy geometry
        bs.BUDGET_BYTES["australia"] = 1000
        check("over-budget level refuses", refuses(lambda: bs.main()))
    print(f"\n{'OK' if not FAILS else 'FAILED'}: {len(FAILS)} failure(s)")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
