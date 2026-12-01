#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""
Export the published site layer from D1 into data/sites.json.

Reads only the public views (current_site_geometries, public_events) plus the
sites, event_sources and organisation-name columns they need. Never reads
partner_submissions. Never exports a person: publisher identity is reduced to
the organisation name (or "Substriva reviewer").

Sources:
  --remote            run `npx wrangler d1 execute substriva-partners --remote --json`
  --sqlite FILE       read a local SQLite copy (used by tests and local review)

Output is deterministic (sorted keys and rows), so a re-export with no new
publications produces a byte-identical file and an empty diff. Review the diff,
run `npm run verify` (which validates every site and event), then deploy.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "data" / "sites.json"

Q_SITES = """SELECT site_id, slug, name, site_kind, parent_site_id, manager_display, lga_context FROM sites
WHERE EXISTS (SELECT 1 FROM current_site_geometries g WHERE g.site_id = sites.site_id)
   OR EXISTS (SELECT 1 FROM public_events e WHERE e.site_id = sites.site_id)
ORDER BY slug"""
Q_GEOMETRY = """SELECT g.geometry_id, g.site_id, g.supersedes_geometry_id, g.geometry_class, g.provenance_class, g.geojson,
  g.bbox_west, g.bbox_south, g.bbox_east, g.bbox_north, g.area_m2, g.perimeter_m, g.source_scale, g.positional_accuracy_m,
  g.source_id, g.source_version_date, g.published_at, g.publisher_kind, o.organisation_name AS publisher_organisation_name
FROM current_site_geometries g LEFT JOIN partner_organisations o ON o.organisation_id = g.publisher_organisation_id
ORDER BY g.site_id, g.published_at DESC, g.geometry_id"""
Q_EVENTS = """SELECT e.event_id, e.site_id, e.supersedes_event_id, e.event_type, e.summary, e.occurred_from, e.occurred_to,
  e.date_precision, e.evidence_class, e.provenance_class, e.known_json, e.unknown_json, e.quantity_value, e.quantity_unit,
  e.published_at, e.publisher_kind, o.organisation_name AS publisher_organisation_name
FROM public_events e LEFT JOIN partner_organisations o ON o.organisation_id = e.publisher_organisation_id
ORDER BY e.site_id, e.event_id"""
Q_SOURCES = """SELECT s.event_id, s.source_id, s.role, s.source_title, s.source_url, s.content_sha256, s.originating_source_id,
  s.source_published_at, s.retrieved_at FROM event_sources s
WHERE s.event_id IN (SELECT event_id FROM public_events) ORDER BY s.event_id, s.role DESC, s.source_id"""

for query in (Q_SITES, Q_GEOMETRY, Q_EVENTS, Q_SOURCES):
    assert "partner_submissions" not in query and "published_by" not in query


def run_sqlite(path: str):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    return lambda q: [dict(r) for r in db.execute(q)]


def run_wrangler(database: str):
    def query(q: str):
        out = subprocess.run(["npx", "wrangler@4.140.0", "d1", "execute", database, "--remote", "--json", "--command", q],
                             capture_output=True, text=True, check=True, shell=False)
        return json.loads(out.stdout)[0]["results"]
    return query


def build(query) -> dict:
    geometries: dict[str, dict] = {}
    for g in query(Q_GEOMETRY):
        if g["site_id"] in geometries:
            continue  # one current geometry per site; the newest wins deterministically
        geometries[g["site_id"]] = {
            "geometry_id": g["geometry_id"], "supersedes_geometry_id": g["supersedes_geometry_id"],
            "geometry_class": g["geometry_class"], "provenance_class": g["provenance_class"],
            "geometry": json.loads(g["geojson"]),
            "bbox": [g["bbox_west"], g["bbox_south"], g["bbox_east"], g["bbox_north"]],
            "area_m2": g["area_m2"], "perimeter_m": g["perimeter_m"], "source_scale": g["source_scale"],
            "positional_accuracy_m": g["positional_accuracy_m"], "source_id": g["source_id"],
            "source_version_date": g["source_version_date"], "published_at": g["published_at"],
            "publisher_kind": g["publisher_kind"], "publisher_organisation_name": g["publisher_organisation_name"],
        }
    sources: dict[str, list] = {}
    for s in query(Q_SOURCES):
        event_id = s.pop("event_id")
        sources.setdefault(event_id, []).append(s)
    events: dict[str, list] = {}
    for e in query(Q_EVENTS):
        events.setdefault(e["site_id"], []).append({
            "event_id": e["event_id"], "site_id": e["site_id"], "supersedes_event_id": e["supersedes_event_id"],
            "event_type": e["event_type"], "summary": e["summary"], "occurred_from": e["occurred_from"],
            "occurred_to": e["occurred_to"], "date_precision": e["date_precision"], "evidence_class": e["evidence_class"],
            "provenance_class": e["provenance_class"], "known": json.loads(e["known_json"]), "unknown": json.loads(e["unknown_json"]),
            "quantity": {"value": e["quantity_value"], "unit": e["quantity_unit"]} if e["quantity_value"] is not None else None,
            "published_at": e["published_at"], "publisher_kind": e["publisher_kind"],
            "publisher_organisation_name": e["publisher_organisation_name"], "sources": sources.get(e["event_id"], []),
        })
    sites = [{**s, "geometry": geometries.get(s["site_id"]), "events": events.get(s["site_id"], [])} for s in query(Q_SITES)]
    return {
        "schema": "substriva.sites.v1",
        "exported_at": max([x["published_at"] for x in geometries.values()] +
                           [e["published_at"] for evs in events.values() for e in evs], default=None),
        "source": "PARTNERS_DB public views (current_site_geometries, public_events) via tools/export_sites.py.",
        "sites": sites,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--remote", action="store_true")
    group.add_argument("--sqlite")
    parser.add_argument("--database", default="substriva-partners")
    parser.add_argument("--output", default=str(OUTPUT))
    args = parser.parse_args()
    data = build(run_sqlite(args.sqlite) if args.sqlite else run_wrangler(args.database))
    text = json.dumps(data, indent=2, ensure_ascii=False, sort_keys=False) + "\n"
    Path(args.output).write_text(text, encoding="utf-8", newline="\n")
    print(f"exported {len(data['sites'])} site(s), {sum(len(s['events']) for s in data['sites'])} public event(s) -> {args.output}")


if __name__ == "__main__":
    main()
