#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Resolve a raw PLM25 snapshot into a public, caveat-preserving Atlas layer.

This script deliberately does *not* turn LGA containment into management.
PLM25's manager attribute is carried as a caveated source assertion because the
custodian warns that the manager field has known issues and should be checked.

Outputs:
  public/atlas/<name>.geojson
  data/atlas/benchmarks/<name>_benchmark.json

No evidence record is published by this tool.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

CUSTODIAN_CAVEAT = (
    "DEECA advises that PLM25 land-manager attributes have known issues and should be checked where possible."
)
LIMITATIONS = [
    "This layer identifies what PLM25 records about public land and its manager attribute. It does not establish a treatment, chemical application, current ground condition or safety status.",
    "LGA containment is shown only as geographic context and is never used to infer the manager.",
    "Map scale is not measured positional accuracy; these are not survey boundaries.",
]

MANAGER_CLASS_MAP = {
    "PARKS VICTORIA": "PARKS_VICTORIA",
    "DEECA": "OTHER_STATE_AGENCY",
    "DEPT OF EDUCATION": "OTHER_STATE_AGENCY",
    "Dept of Education": "OTHER_STATE_AGENCY",
    "Dept of Health": "OTHER_STATE_AGENCY",
    "Dept of Justice and Community": "OTHER_STATE_AGENCY",
    "STATUTORY AUTHORITY": "OTHER_STATE_AGENCY",
}


def clean(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def manager_resolution(props: dict[str, Any]) -> dict[str, Any]:
    group = clean(props.get("mng_group"))
    specific = clean(props.get("mng_spec"))

    # "COM COUNCIL" is a category, not the identity of a specific body.
    # We intentionally do not substitute lga_name here.
    if group == "COM COUNCIL":
        return {
            "manager_name": None,
            "manager_class": "UNRESOLVED",
            "manager_confidence": "UNRESOLVED",
            "resolution_state": "SPECIFIC_MANAGER_UNRESOLVED",
            "source_manager_group": group,
            "source_manager_specific": specific,
            "manager_display": "Council / committee category recorded; specific manager unresolved",
            "caveat": CUSTODIAN_CAVEAT,
        }

    candidate = specific or group
    if not candidate or candidate in {"OTHER", "OTHER GOV DEPT", "STATUTORY AUTHORITY"}:
        return {
            "manager_name": None,
            "manager_class": "UNRESOLVED",
            "manager_confidence": "UNRESOLVED",
            "resolution_state": "UNRESOLVED",
            "source_manager_group": group,
            "source_manager_specific": specific,
            "manager_display": "Manager under verification",
            "caveat": CUSTODIAN_CAVEAT,
        }

    manager_class = MANAGER_CLASS_MAP.get(candidate)
    if manager_class is None:
        if candidate == "PARKS VICTORIA":
            manager_class = "PARKS_VICTORIA"
        elif candidate == "DEECA":
            manager_class = "OTHER_STATE_AGENCY"
        else:
            manager_class = "OTHER_STATE_AGENCY"

    return {
        "manager_name": candidate,
        "manager_class": manager_class,
        "manager_confidence": "SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT",
        "resolution_state": "ATTRIBUTED_CAVEATED",
        "source_manager_group": group,
        "source_manager_specific": specific,
        "manager_display": candidate,
        "caveat": CUSTODIAN_CAVEAT,
    }


def public_feature(feature: dict[str, Any], snapshot: dict[str, Any]) -> dict[str, Any]:
    props = feature.get("source_properties") or {}
    resolution = manager_resolution(props)
    name = clean(props.get("name")) or clean(props.get("label")) or "Unnamed public-land parcel"

    public_props = {
        "source_feature_id": feature.get("id"),
        "plm_id": props.get("plm_id"),
        "name": name,
        "label": clean(props.get("label")),
        "land_category": clean(props.get("rec_cat")) or clean(props.get("mmtgen")),
        "land_subcategory": clean(props.get("rec_sbcat")),
        "tenure_or_act": clean(props.get("act")),
        "lga_context": clean(props.get("lga_name")),
        "area_ha": props.get("area_ha"),
        "source_polygon_basis": clean(props.get("poly_sourc")),
        "source_name_basis": clean(props.get("name_sourc")),
        "source_version_date": props.get("vers_date"),
        "geometry_confidence": "AUTHORITATIVE_SPATIAL",
        "source_scale": snapshot.get("source_scale"),
        "positional_accuracy_m": snapshot.get("positional_accuracy_m"),
        "precision_wording": snapshot.get("precision_wording"),
        "source_ref": snapshot.get("layer"),
        **resolution,
        "limitations": LIMITATIONS,
    }
    return {"type": "Feature", "id": feature.get("id"), "geometry": feature.get("geometry"), "properties": public_props}


def pick_benchmark(features: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Pick ten deliberately diverse parcels by deterministic predicates."""
    targets = [
        ("parks_victoria", lambda p: clean(p.get("mng_spec")) == "PARKS VICTORIA" and clean(p.get("name")) == "WARRANDYTE STATE PARK"),
        ("deeca_water_frontage", lambda p: clean(p.get("mng_spec")) == "DEECA" and "MULLUM MULLUM" in clean(p.get("name"))),
        ("committee_or_council_unresolved", lambda p: clean(p.get("mng_group")) == "COM COUNCIL" and "MULLUM MULLUM" in clean(p.get("name"))),
        ("blank_manager", lambda p: not clean(p.get("mng_group")) and "MULLUM MULLUM" in clean(p.get("name"))),
        ("education", lambda p: clean(p.get("mng_spec")) == "DEPT OF EDUCATION"),
        ("justice", lambda p: clean(p.get("mng_spec")) == "Dept of Justice and Community"),
        ("health", lambda p: clean(p.get("mng_spec")) == "Dept of Health"),
        ("statutory_authority", lambda p: clean(p.get("mng_spec")) == "STATUTORY AUTHORITY"),
        ("community_use", lambda p: clean(p.get("rec_cat")) == "COMMUNITY USE AREA" and clean(p.get("mng_group")) == "COM COUNCIL"),
        ("water_frontage_other_lga", lambda p: "YARRA RIVER" in clean(p.get("name")) and clean(p.get("lga_name")) == "NILLUMBIK"),
    ]
    selected = []
    used = set()
    for label, predicate in targets:
        match = next((f for f in features if f.get("id") not in used and predicate(f.get("source_properties") or {})), None)
        if match:
            used.add(match.get("id"))
            p = match.get("source_properties") or {}
            res = manager_resolution(p)
            selected.append({
                "benchmark_case": label,
                "source_feature_id": match.get("id"),
                "name": clean(p.get("name")) or "Unnamed public-land parcel",
                "lga_context": clean(p.get("lga_name")),
                "source_manager_group": clean(p.get("mng_group")),
                "source_manager_specific": clean(p.get("mng_spec")),
                "manager_name": res["manager_name"],
                "manager_confidence": res["manager_confidence"],
                "resolution_state": res["resolution_state"],
                "why": "Tests that the resolver preserves PLM25's manager assertion without converting LGA containment into management.",
            })
    return selected


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", required=True, help="Path or filename under data/atlas/snapshots")
    parser.add_argument("--name", default=None, help="Output basename; defaults to snapshot metadata name")
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    snap_path = Path(args.snapshot)
    if not snap_path.is_absolute():
        candidate = root / "data" / "atlas" / "snapshots" / snap_path
        snap_path = candidate if candidate.exists() else root / snap_path
    snapshot = json.loads(snap_path.read_text(encoding="utf-8"))

    features = snapshot.get("features") or []
    if snapshot.get("feature_count") != len(features):
        raise SystemExit(f"feature_count mismatch: metadata={snapshot.get('feature_count')} actual={len(features)}")

    name = args.name or snapshot.get("snapshot") or snap_path.stem
    out_features = [public_feature(f, snapshot) for f in features]
    geojson = {
        "type": "FeatureCollection",
        "name": name,
        "substriva_meta": {
            "source_snapshot": snap_path.name,
            "source_hash": snapshot.get("content_hash"),
            "retrieved_at": snapshot.get("retrieved_at"),
            "source_layer": snapshot.get("layer"),
            "feature_count": len(out_features),
            "attribution": snapshot.get("attribution"),
            "source_scale": snapshot.get("source_scale"),
            "positional_accuracy_m": snapshot.get("positional_accuracy_m"),
            "precision_wording": snapshot.get("precision_wording"),
            "manager_field_status": "CAVEATED_BY_CUSTODIAN",
            "limitations": LIMITATIONS,
        },
        "features": out_features,
    }

    public_dir = root / "public" / "atlas"
    public_dir.mkdir(parents=True, exist_ok=True)
    geo_path = public_dir / f"{name}.geojson"
    geo_path.write_text(json.dumps(geojson, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    bench_dir = root / "data" / "atlas" / "benchmarks"
    bench_dir.mkdir(parents=True, exist_ok=True)
    benchmark = {
        "name": name,
        "source_snapshot": snap_path.name,
        "source_hash": snapshot.get("content_hash"),
        "feature_count": len(features),
        "benchmark_count": 0,
        "cases": pick_benchmark(features),
        "invariants": [
            "LGA containment is never used to infer a manager.",
            "COM COUNCIL does not resolve to the containing LGA council.",
            "PLM25 manager names remain caveated until corroborated by stronger evidence.",
            "Map state describes resolution/evidence only, never safety or treatment condition.",
        ],
    }
    benchmark["benchmark_count"] = len(benchmark["cases"])
    bench_path = bench_dir / f"{name}_benchmark.json"
    bench_path.write_text(json.dumps(benchmark, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"Resolved {len(out_features)} features")
    print(f"Wrote {geo_path.relative_to(root)}")
    print(f"Wrote {bench_path.relative_to(root)} ({benchmark['benchmark_count']} benchmark cases)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
