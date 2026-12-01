#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""
Build data/partner_organisations.json.

The rule this file exists to enforce: every populated contact field must be
traceable to a source Substriva already fetched, hashed and stored. Nothing is
recalled from memory, inferred from a naming convention, or guessed from a
pattern that "usually" holds for Victorian councils.

Official domains are therefore derived only from data/sources.json entries that
data/source_checks.json links to a specific council, and each one records the
source id it came from. A council with no fetched source gets null and
NEEDS_VERIFICATION, which is a true statement about what Substriva knows.
tools/verify_partner_contacts.py is the network pass that fills those in later,
under a human's supervision.

Run:  python3 tools/build_partner_registry.py
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

# A .vic.gov.au registrable domain is the last four labels. engage.alpineshire.
# vic.gov.au and www.alpineshire.vic.gov.au both reduce to alpineshire.vic.gov.au.
# This is a deterministic reduction of a URL that was actually retrieved, not a
# guess about what a council's domain might be.
GOV_SUFFIXES = (".vic.gov.au", ".gov.au", ".org.au", ".com.au", ".net.au")


def registrable_domain(host: str) -> str | None:
    host = host.lower().strip().rstrip(".")
    if not host:
        return None
    for suffix in GOV_SUFFIXES:
        if host.endswith(suffix):
            labels_in_suffix = suffix.count(".")
            parts = host.split(".")
            keep = labels_in_suffix + 1
            if len(parts) < keep:
                return None
            return ".".join(parts[-keep:])
    return None


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return re.sub(r"-{2,}", "-", slug)


def load(name: str):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# Non-council public-land managers.
#
# Names only. These are stable public facts about which organisations exist.
# Domains and contact addresses are deliberately null: Substriva has not fetched
# a source for them yet, and an outreach file is the last place to start
# asserting things it has not checked.
# ---------------------------------------------------------------------------
STATE_MANAGERS: list[dict[str, str]] = [
    {"name": "Parks Victoria", "type": "state_agency", "node": "vic-state-parks-victoria"},
    {
        "name": "Department of Energy, Environment and Climate Action",
        "type": "state_agency",
        "node": "vic-state-deeca",
    },
    {
        "name": "Department of Transport and Planning",
        "type": "transport_authority",
        "node": "vic-state-dtp",
    },
    {"name": "VicTrack", "type": "transport_authority", "node": "vic-state-victrack"},
    {"name": "Melbourne Water", "type": "water_authority", "node": "vic-water-melbourne-water"},
    {"name": "Greater Western Water", "type": "water_authority", "node": "vic-water-gww"},
    {"name": "South East Water", "type": "water_authority", "node": "vic-water-sew"},
    {"name": "Yarra Valley Water", "type": "water_authority", "node": "vic-water-yvw"},
    {"name": "Barwon Water", "type": "water_authority", "node": "vic-water-barwon"},
    {"name": "Coliban Water", "type": "water_authority", "node": "vic-water-coliban"},
    {"name": "Goulburn Valley Water", "type": "water_authority", "node": "vic-water-gvw"},
    {"name": "North East Water", "type": "water_authority", "node": "vic-water-new"},
    {"name": "Gippsland Water", "type": "water_authority", "node": "vic-water-gippsland"},
    {"name": "Wannon Water", "type": "water_authority", "node": "vic-water-wannon"},
    {"name": "Central Highlands Water", "type": "water_authority", "node": "vic-water-chw"},
    {"name": "Lower Murray Water", "type": "water_authority", "node": "vic-water-lmw"},
    {"name": "Westernport Water", "type": "water_authority", "node": "vic-water-westernport"},
    {"name": "East Gippsland Water", "type": "water_authority", "node": "vic-water-egw"},
    {"name": "South Gippsland Water", "type": "water_authority", "node": "vic-water-sgw"},
    {"name": "Grampians Wimmera Mallee Water", "type": "water_authority", "node": "vic-water-gwmwater"},
    {
        "name": "North East Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-north-east",
    },
    {
        "name": "Goulburn Broken Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-goulburn-broken",
    },
    {
        "name": "North Central Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-north-central",
    },
    {
        "name": "Mallee Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-mallee",
    },
    {
        "name": "Wimmera Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-wimmera",
    },
    {
        "name": "Glenelg Hopkins Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-glenelg-hopkins",
    },
    {
        "name": "Corangamite Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-corangamite",
    },
    {
        "name": "Port Phillip and Westernport Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-port-phillip-westernport",
    },
    {
        "name": "West Gippsland Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-west-gippsland",
    },
    {
        "name": "East Gippsland Catchment Management Authority",
        "type": "catchment_authority",
        "node": "vic-cma-east-gippsland",
    },
]


def build() -> list[dict]:
    councils = load("councils.json")
    sources = {s["id"]: s for s in load("sources.json")}
    checks = load("source_checks.json")

    # council id -> (registrable domain, publisher name, evidencing source id)
    resolved: dict[str, tuple[str, str, str]] = {}
    for check in checks:
        manager_id = check.get("manager_id")
        for source_id in check.get("source_ids") or []:
            source = sources.get(source_id)
            if not source:
                continue
            domain = registrable_domain(urlparse(source["url"]).netloc)
            if domain and manager_id not in resolved:
                resolved[manager_id] = (domain, source.get("publisher") or "", source_id)

    organisations: list[dict] = []

    for council in councils:
        council_id = council["id"]
        lga_name = council["name"]
        hit = resolved.get(council_id)
        legal_name = hit[1] if hit and hit[1] else None
        domain = hit[0] if hit else None
        evidence = hit[2] if hit else None

        slug_basis = "VERIFIED_PUBLISHER_NAME" if legal_name else "LGA_NAME_ONLY"
        slug = slugify(legal_name or lga_name)

        organisations.append(
            {
                "organisation_id": f"org-{slug}",
                "organisation_name": legal_name or lga_name,
                "organisation_legal_name": legal_name,
                "organisation_legal_name_status": "VERIFIED" if legal_name else "UNKNOWN",
                "organisation_type": "local_council",
                "organisation_slug": slug,
                "slug_basis": slug_basis,
                "node_id": f"vic-lga-{slugify(lga_name)}",
                "council_id": council_id,
                "lga_name": lga_name,
                "official_domain": domain,
                "official_domain_source": (
                    f"derived_from_verified_source:{evidence}" if evidence else None
                ),
                "allowed_email_domains": [domain] if domain else [],
                "official_website": None,
                "general_contact_email": None,
                "records_or_environment_email": None,
                "preferred_contact_email": None,
                "phone": None,
                "postal_address": None,
                "lga_code": None,
                "source_url": (sources[evidence]["url"] if evidence else None),
                "source_checked_at": (sources[evidence]["retrieved_at"] if evidence else None),
                "contact_status": "NEEDS_VERIFICATION",
                "invitation_status": "UNCONTACTED",
                "verification_status": "UNVERIFIED",
                "connection_status": "UNCONTACTED",
                "first_contact_at": None,
                "last_contact_at": None,
                "response_at": None,
                "verified_at": None,
                "first_record_at": None,
                "live_feed_at": None,
                "notes_internal": None,
            }
        )

    for manager in STATE_MANAGERS:
        slug = slugify(manager["name"])
        organisations.append(
            {
                "organisation_id": f"org-{slug}",
                "organisation_name": manager["name"],
                "organisation_legal_name": None,
                "organisation_legal_name_status": "UNKNOWN",
                "organisation_type": manager["type"],
                "organisation_slug": slug,
                "slug_basis": "ORGANISATION_NAME",
                "node_id": manager["node"],
                "council_id": None,
                "lga_name": None,
                "official_domain": None,
                "official_domain_source": None,
                "allowed_email_domains": [],
                "official_website": None,
                "general_contact_email": None,
                "records_or_environment_email": None,
                "preferred_contact_email": None,
                "phone": None,
                "postal_address": None,
                "lga_code": None,
                "source_url": None,
                "source_checked_at": None,
                "contact_status": "NEEDS_VERIFICATION",
                "invitation_status": "UNCONTACTED",
                "verification_status": "UNVERIFIED",
                "connection_status": "UNCONTACTED",
                "first_contact_at": None,
                "last_contact_at": None,
                "response_at": None,
                "verified_at": None,
                "first_record_at": None,
                "live_feed_at": None,
                "notes_internal": None,
            }
        )

    return organisations



PUBLIC_FIELDS = [
    'organisation_id','organisation_name','organisation_type','organisation_slug','node_id','council_id','lga_name',
    'official_domain','allowed_email_domains','official_website','source_url','source_checked_at','contact_status',
    'invitation_status','verification_status','connection_status','first_contact_at','last_contact_at','response_at',
    'verified_at','first_record_at','live_feed_at',
]

def write_public_registry(organisations: list[dict]) -> None:
    public = [{key: row.get(key) for key in PUBLIC_FIELDS} for row in organisations]
    out = DATA / 'partner_organisations.public.json'
    out.write_text(json.dumps(public, indent=2) + '\n', encoding='utf-8')


def main() -> int:
    organisations = build()

    councils = [o for o in organisations if o["organisation_type"] == "local_council"]
    if len(councils) != 79:
        print(f"FAIL: expected 79 councils, built {len(councils)}", file=sys.stderr)
        return 1

    slugs = [o["organisation_slug"] for o in organisations]
    if len(set(slugs)) != len(slugs):
        dupes = sorted({s for s in slugs if slugs.count(s) > 1})
        print(f"FAIL: duplicate slugs: {dupes}", file=sys.stderr)
        return 1

    nodes = [o["node_id"] for o in organisations]
    if len(set(nodes)) != len(nodes):
        print("FAIL: duplicate node ids", file=sys.stderr)
        return 1

    out = DATA / "partner_organisations.json"
    out.write_text(json.dumps(organisations, indent=2) + "\n", encoding="utf-8")
    write_public_registry(organisations)

    with_domain = sum(1 for o in organisations if o["official_domain"])
    print(f"wrote {out.relative_to(ROOT)}")
    print(f"  organisations         {len(organisations)}")
    print(f"  councils              {len(councils)}")
    print(f"  non-council managers  {len(organisations) - len(councils)}")
    print(f"  official domain from verified source   {with_domain}")
    print(f"  awaiting contact verification          {len(organisations) - with_domain}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
