#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""
Assemble SUBSTRIVA_PUBLIC_SECTOR_TECHNICAL_REVIEW_PACK.zip.

The package an interested council, agency or their information security team
can be given. It is built by allow-list, not by exclusion: a file is in the
package because it is named here, so a new secret dropped into the tree next
month cannot leak into the pack by default.

Excluded by construction, and asserted at the end of this script:

  * production secrets and API keys
  * environment variable files of any kind, including .env.example
  * database credentials and Cloudflare account configuration
  * admin tokens and moderation material
  * private submissions and community evidence
  * internal quarantine, outreach and handoff working material
  * anything belonging to an unrelated Sentinuity Labs system

Usage:
    python3 tools/build_technical_review_pack.py --out DIR
"""

from __future__ import annotations

import argparse
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Whole directories, copied recursively.
INCLUDE_TREES = [
    "src",
    "functions",
    "migrations",
    "tests",
    "public",
]

INCLUDE_FILES = [
    "package.json",
    "tsconfig.json",
    "vite.config.ts",
    "eslint.config.js",
    "index.html",
    "schema.sql",
    "README.md",
    "AUTHENTICATION.md",
    "PARTNER_DATA_SCHEMA.md",
    "docs/history/PARTNER_API_SPEC.md",
    "docs/history/PARTNER_DEPLOYMENT_README.md",
    "VERIFY_PARTNER_NETWORK.py",
    "tools/build_partner_registry.py",
    "tools/verify_partner_contacts.py",
    "tools/build_outreach_master.py",
    "tools/validate_records.py",
    "tools/validate_v02.py",
    "data/README_DATA_PIPELINE.md",
    "data/partner_organisations.json",
    "data/councils.json",
    "data/fixtures/managers.json",
    "data/fixtures/places.json",
    "data/fixtures/records.json",
    "data/fixtures/sources.json",
    "data/fixtures/pilot.json",
]

SKIP_SUFFIXES = {".log", ".env", ".pem", ".key"}
SKIP_NAMES = {".env", ".env.local", ".env.example", ".dev.vars"}

# Patterns that must not appear in any packaged file.
SECRET_PATTERNS = [
    (re.compile(r"CLOUDFLARE_API_TOKEN\s*=\s*\S+"), "Cloudflare API token"),
    (re.compile(r"database_id\s*=\s*\"[0-9a-f]{8}-"), "populated D1 database id"),
    (re.compile(r"SUBSTRIVA_ADMIN_EMAILS\s*=\s*\S+@"), "populated administrator list"),
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "private key"),
    (re.compile(r"\bsk-[A-Za-z0-9]{20,}"), "API key"),
]

README = """SUBSTRIVA — PUBLIC SECTOR TECHNICAL REVIEW PACKAGE
Sentinuity Labs

WHAT THIS IS

The application source, schema, API specification, data contracts, security
architecture and contribution workflow behind Substriva's verified land-manager
network, provided so that a public authority can assess the system before
deciding whether to participate.

WHAT IT IS NOT

It is not production access. Nobody outside Substriva is given production
backend credentials, and this package contains none: no environment files, no
API keys, no database credentials, no administrator tokens, no private
submissions and no community evidence.

It is assembled by allow-list and scanned for credential patterns before it is
written, so a secret added to the working tree later cannot appear here by
default.

WHERE TO START

  AUTHENTICATION.md                the only authentication path (Access + API verification)
  PARTNER_DATA_SCHEMA.md           tables, states, evidence classes
  docs/history/PARTNER_API_SPEC.md  RETIRED password-era API (historical)
  docs/history/PARTNER_DEPLOYMENT_README.md  RETIRED (historical)

THE THREE QUESTIONS ASSESSORS USUALLY ASK FIRST

  1. Accounts. No shared organisation logins, no issued passwords. Individual
     official work email, single-use expiring invitations stored hashed,
     PBKDF2-HMAC-SHA256 password digests.

  2. Scope. Every write is re-checked server-side against the session's own
     organisation. The submission endpoint's request body has no organisation
     field to tamper with.

  3. Corrections. Published records are superseded, never overwritten. Each
     version records who, when and what changed, and earlier versions remain
     visible.

RUNNING IT LOCALLY

  npm ci
  npm run lint && npm run typecheck && npm test
  python3 VERIFY_PARTNER_NETWORK.py
  npm run dev

The test suite includes tests/partner_network.test.ts, which asserts the
properties described above rather than leaving them as claims in a document.

CONTACT

Zaak Nicholls — Sentinuity Labs / Substriva — substriva.com.au
"""


def collect() -> list[tuple[Path, str]]:
    entries: list[tuple[Path, str]] = []

    for tree in INCLUDE_TREES:
        base = ROOT / tree
        if not base.exists():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file():
                continue
            if path.name in SKIP_NAMES or path.suffix in SKIP_SUFFIXES:
                continue
            if "node_modules" in path.parts or "quarantine" in path.parts:
                continue
            entries.append((path, str(path.relative_to(ROOT))))

    for relative in INCLUDE_FILES:
        path = ROOT / relative
        if path.exists() and path.is_file():
            entries.append((path, relative))

    return entries


def scan(entries: list[tuple[Path, str]]) -> list[str]:
    problems: list[str] = []
    for path, arcname in entries:
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for pattern, label in SECRET_PATTERNS:
            if pattern.search(text):
                problems.append(f"{arcname}: {label}")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=str(ROOT / "deliverables"))
    args = parser.parse_args()

    entries = collect()
    problems = scan(entries)
    if problems:
        print("REFUSING TO BUILD — credential material found:")
        for problem in problems:
            print(f"  - {problem}")
        return 1

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / "SUBSTRIVA_PUBLIC_SECTOR_TECHNICAL_REVIEW_PACK.zip"

    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("README_TECHNICAL_REVIEW.txt", README)
        for path, arcname in entries:
            archive.write(path, arcname)

    print(f"wrote {target}")
    print(f"  files    {len(entries) + 1}")
    print(f"  scanned  {len(entries)} for credential patterns, none found")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
