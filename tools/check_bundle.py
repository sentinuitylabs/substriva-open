#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""
Performance budget for the production build. Runs after `vite build`.

  1. The entry script that every page loads stays under ENTRY_BUDGET bytes.
  2. No map library is loaded on first paint: index.html must not reference a
     MapLibre, Leaflet or map-worker chunk, and the entry script must not
     statically import one.

Map code is allowed to be large because it arrives only when a map is shown.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
ENTRY_BUDGET = 500_000
MAP_CHUNK = re.compile(r"(AtlasGL|AtlasMap|maplibre|leaflet)[^\"']*\.js", re.IGNORECASE)

index = (DIST / "index.html").read_text(encoding="utf-8")
entries = re.findall(r'<script[^>]+src="/assets/([^"]+\.js)"', index)
preloads = re.findall(r'<link[^>]+rel="modulepreload"[^>]+href="/assets/([^"]+\.js)"', index)
failures = []
if len(entries) != 1:
    failures.append(f"expected one entry script in dist/index.html, found {entries}")
for name in entries + preloads:
    if MAP_CHUNK.search(name):
        failures.append(f"map chunk {name} is loaded on first paint")
for name in entries:
    path = DIST / "assets" / name
    size = path.stat().st_size
    print(f"entry {name}: {size:,} bytes (budget {ENTRY_BUDGET:,})")
    if size > ENTRY_BUDGET:
        failures.append(f"entry {name} is {size:,} bytes, over the {ENTRY_BUDGET:,} budget")
    text = path.read_text(encoding="utf-8", errors="replace")
    # Map libraries inlined into the entry (not just imported from a named chunk) also count (11 Oct 2026).
    for lib, marker in (("Leaflet", "leaflet-container"), ("MapLibre", "maplibregl")):
        if marker in text:
            failures.append(f"entry {name} inlines {lib}; load it with the map, not on first paint")
    for match in re.findall(r'import\s*[^()]*?from\s*"\./([^"]+)"', text):
        if MAP_CHUNK.search(match):
            failures.append(f"entry statically imports map chunk {match}")
# Fixture data must never ship in a live build (security pass 11 Oct 2026). The markers are ids and titles that
# exist only in data/fixtures/. A deliberate fixture preview (VITE_DATA_MODE=fixture) is exempt.
FIXTURE_MARKERS = ("rec-fixture-", "mgr-fixture-", "(fixture document)", "Sample Reserve North")
import os
if os.environ.get("VITE_DATA_MODE", "live").lower() != "fixture":
    for js in sorted((DIST / "assets").glob("*.js")):
        text = js.read_text(encoding="utf-8", errors="replace")
        for marker in FIXTURE_MARKERS:
            if marker in text:
                failures.append(f"live build {js.name} contains fixture data ({marker!r})")
    for mp in sorted(DIST.rglob("*.map")):
        failures.append(f"production source map shipped: {mp.relative_to(DIST)}")

if failures:
    print("BUNDLE BUDGET: FAIL")
    for failure in failures:
        print(f"  - {failure}")
    sys.exit(1)
print("BUNDLE BUDGET: PASS")
