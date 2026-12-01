#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""
Regenerate the import fixtures with GDAL (pyogrio) and PROJ (pyproj), so Substriva's readers are tested
against files written by the reference implementation, not by Substriva itself.

ALL DATA IS SYNTHETIC TEST DATA. Coordinates sit inside the synthetic test pilot extent used elsewhere.

    pip install pyogrio pyproj shapely
    python3 tests/fixtures/import/generate.py
"""
import json, os, shutil, tempfile, zipfile
from pathlib import Path
import pyogrio, shapely
from shapely.geometry import Polygon, Point, mapping
from shapely.ops import transform
from pyproj import Transformer
import geopandas  # noqa: F401  (pyogrio.write_dataframe needs it)

HERE = Path(__file__).resolve().parent
LONG_NOTE = "N" * 2500

# Truth: GDA2020 geographic (EPSG:7844), lon/lat.
def ring(cx, cy, dx=0.00012, dy=0.00008):
    return [(cx - dx, cy - dy), (cx + dx, cy - dy), (cx + dx, cy + dy), (cx - dx, cy + dy), (cx - dx, cy - dy)]
TRUTH = [
    {"ASSET_ID": "GB-2001", "NAME": "Front bed", "ASSET_TYPE": "GARDEN_BED", "LAST_EDIT": "2026-03-02", "NOTES": "plain", "AREA_M2": 112.5,
     "geom": Polygon(ring(145.2142, -37.7783))},
    {"ASSET_ID": "GB-2002", "NAME": "Bed with path cut-out", "ASSET_TYPE": "GARDEN_BED", "LAST_EDIT": "2026-03-04", "NOTES": LONG_NOTE, "AREA_M2": 220.0,
     "geom": Polygon(ring(145.2150, -37.7786, 0.0002, 0.00012), [ring(145.2150, -37.7786, 0.00004, 0.00003)[::-1]])},
    {"ASSET_ID": "GB-2003", "NAME": "Bow-tie (self-intersecting on purpose)", "ASSET_TYPE": "GARDEN_BED", "LAST_EDIT": "2026-03-05", "NOTES": "invalid", "AREA_M2": None,
     "geom": Polygon([(145.2155, -37.7790), (145.2158, -37.7787), (145.2158, -37.7790), (145.2155, -37.7787), (145.2155, -37.7790)])},
]
TARGETS = {"mga2020_z55": 7855, "mga94_z55": 28355, "vicgrid2020": 7899, "vicgrid94": 3111, "gda2020_geog": 7844}

def project(geom, wkid):
    if wkid in (28355, 3111, 4283):
        to94 = Transformer.from_crs(7844, 4283, always_xy=True)       # PROJ picks EPSG:8048 for this pair
        geom = transform(to94.transform, geom)
        if wkid == 4283: return geom
        return transform(Transformer.from_crs(4283, wkid, always_xy=True).transform, geom)
    if wkid == 7844: return geom
    return transform(Transformer.from_crs(7844, wkid, always_xy=True).transform, geom)

def frame(wkid, with_null=False):
    rows = [{k: v for k, v in t.items() if k != "geom"} for t in TRUTH]
    geoms = [project(t["geom"], wkid) for t in TRUTH]
    if with_null:
        rows.append({"ASSET_ID": "GB-2004", "NAME": "No shape recorded", "ASSET_TYPE": "GARDEN_BED", "LAST_EDIT": "2026-03-06", "NOTES": "null geometry", "AREA_M2": None})
        geoms.append(None)
    return geopandas.GeoDataFrame(rows, geometry=geoms, crs=f"EPSG:{wkid}")

def zip_dir(src: Path, dest: Path, drop=()):
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(src.iterdir()):
            if f.suffix.lower() in drop: continue
            z.write(f, f.name)

def main():
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        for label, wkid in TARGETS.items():
            if label == "gda2020_geog": continue
            d = td / label; d.mkdir()
            frame(wkid, with_null=True).to_file(d / f"beds_{label}.shp", engine="pyogrio", encoding="UTF-8")
            zip_dir(d, HERE / f"beds_{label}.shp.zip")
        d = td / "noprj"; d.mkdir()
        frame(7855).to_file(d / "beds_noprj.shp", engine="pyogrio", encoding="UTF-8")
        zip_dir(d, HERE / "beds_mga2020_z55_noprj.shp.zip", drop=(".prj",))
        gp = HERE / "beds_mga2020_z55.gpkg"
        if gp.exists(): gp.unlink()
        frame(7855).to_file(gp, engine="pyogrio", layer="garden_beds", driver="GPKG")
    # CSV: points in MGA2020 zone 55 (E/N) and WKT in GDA2020 geographic
    to55 = Transformer.from_crs(7844, 7855, always_xy=True)
    with open(HERE / "points_mga2020_z55.csv", "w", encoding="utf-8") as fh:
        fh.write("ASSET_ID,NAME,EASTING,NORTHING\n")
        for i, t in enumerate(TRUTH):
            c = t["geom"].centroid; e, n = to55.transform(c.x, c.y)
            fh.write(f'TR-{i+1},"Tree, {i+1}",{e:.4f},{n:.4f}\n')
        fh.write("TR-9,Missing coordinate,,\n")
    with open(HERE / "beds_wkt_gda2020.csv", "w", encoding="utf-8") as fh:
        fh.write("ASSET_ID;NAME;WKT\n")
        for t in TRUTH[:2]:
            fh.write(f'{t["ASSET_ID"]};{t["NAME"]};"{shapely.to_wkt(t["geom"], rounding_precision=9)}"\n')
    truth = [{"ASSET_ID": t["ASSET_ID"], "geometry": mapping(t["geom"])} for t in TRUTH]
    (HERE / "truth_gda2020.json").write_text(json.dumps({"note": "SYNTHETIC TEST DATA. True positions, GDA2020 geographic.", "features": truth}, indent=1))
    print("fixtures written:", sorted(p.name for p in HERE.iterdir() if p.name != "generate.py"))

if __name__ == "__main__":
    main()
