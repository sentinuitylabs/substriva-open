#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Open Substriva's GeoPackage export with GDAL (pyogrio) and check what GIS software will see.
Run after `npx vitest run tests/gpkg_export.test.ts`. Needs: pip install pyogrio pyproj.
"""
import sys, warnings
from pathlib import Path
import pyogrio

path = Path(__file__).resolve().parent / ".artifacts" / "workspace_export.gpkg"
warnings.simplefilter("error")          # any GDAL warning while opening fails the check
layers = pyogrio.list_layers(path)
names = [l[0] for l in layers]
assert "managed_areas_gda2020" in names, names
info = pyogrio.read_info(path, layer="managed_areas_gda2020")
assert info["crs"] == "EPSG:7844", info["crs"]
assert info["features"] == 3, info["features"]
assert info["geometry_type"] in ("Polygon", "Unknown"), info["geometry_type"]
meta, geom = pyogrio.read_dataframe(path, layer="managed_areas_gda2020", read_geometry=True).pipe(lambda d: (d, d.geometry))
assert set(meta["evidence_status"]) == {"UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD"}
assert geom.isna().sum() == 1 and geom.notna().sum() == 2
bounds = geom.dropna().total_bounds
assert 145.21 < bounds[0] < 145.22 and -37.78 < bounds[1] < -37.77, bounds
print(f"GDAL {pyogrio.__gdal_version_string__}: GeoPackage OK - layers {names}, CRS {info['crs']}, {info['features']} features, bounds {bounds.round(6).tolist()}")
