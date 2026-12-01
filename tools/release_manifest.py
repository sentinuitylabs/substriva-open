#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Attest a built dist/ as a release: commit, tree state, inputs and a hash for every shipped file.

    npm run build && npm run prerender
    python tools/release_manifest.py                  # refuses a dirty or unattributable build
    python tools/release_manifest.py --allow-dirty    # review builds only; marked UNATTESTED
    python tools/release_manifest.py --verify         # recheck dist/ against its manifest

Writes dist/release-manifest.json and dist/SHA256SUMS. Gate M runs this before any deploy, so
production can always be traced to one commit and one set of bytes. The manifest carries no
wall-clock time except `attested_at`, which is excluded from `release_id`, so the same commit
and the same bytes always give the same release id.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
OWN = {"release-manifest.json", "SHA256SUMS"}


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def git(*args: str) -> str:
    try:
        return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    except (subprocess.CalledProcessError, FileNotFoundError):
        return ""


def files() -> list[Path]:
    return sorted(p for p in DIST.rglob("*") if p.is_file() and p.relative_to(DIST).as_posix() not in OWN)


def verify() -> int:
    m = json.loads((DIST / "release-manifest.json").read_text(encoding="utf-8"))
    want = {f["path"]: f["sha256"] for f in m["files"]}
    have = {p.relative_to(DIST).as_posix(): sha(p) for p in files()}
    bad = sorted(set(want) ^ set(have)) + sorted(k for k in want.keys() & have.keys() if want[k] != have[k])
    if bad:
        print("RELEASE VERIFY: FAIL", bad[:20])
        return 1
    print(f"RELEASE VERIFY: PASS ({len(have)} files, release {m['release_id'][:16]}…)")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--allow-dirty", action="store_true")
    ap.add_argument("--verify", action="store_true")
    a = ap.parse_args()
    if a.verify:
        return verify()
    meta_p = DIST / "build-meta.json"
    if not meta_p.exists():
        sys.exit("REFUSED: dist/build-meta.json missing. Build with `npm run build` first.")
    meta = json.loads(meta_p.read_text(encoding="utf-8"))
    head = git("rev-parse", "HEAD")
    dirty_now = git("status", "--porcelain", "--untracked-files=no") != ""
    problems = []
    if meta.get("commit") != head:
        problems.append(f"dist was built from {meta.get('commit')} but HEAD is {head}")
    if meta.get("dirty") or dirty_now:
        problems.append("working tree is dirty; the build cannot be attributed to a commit")
    if meta.get("dataMode") != "live":
        problems.append(f"data mode is {meta.get('dataMode')!r}, not 'live'")
    if problems and not a.allow_dirty:
        sys.exit("REFUSED: " + "; ".join(problems))
    listed = [{"path": p.relative_to(DIST).as_posix(), "sha256": sha(p), "bytes": p.stat().st_size} for p in files()]
    inputs = {rel: sha(ROOT / rel) for rel in ("package-lock.json", "tools/spatial/sources.json", "public/atlas/levels/manifest.json",
                                               "data/councils.json", "data/coverage.json") if (ROOT / rel).exists()}
    body = {"release_schema": 1, "product": "substriva", "version": meta.get("version"), "commit": head,
            "commit_time": meta.get("sourceTime"), "tag": git("describe", "--tags", "--exact-match") or None,
            "attestation": "ATTESTED" if not problems else "UNATTESTED_REVIEW_BUILD", "problems": problems,
            "toolchain": {"node": subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip(),
                          "python": platform.python_version()},
            "inputs_sha256": inputs, "files": listed,
            "deploy_path": "release/scripts/DEPLOY_SUBSTRIVA_SITE.ps1 (gate M) is the only supported production deploy"}
    body["release_id"] = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    body["attested_at"] = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    (DIST / "release-manifest.json").write_text(json.dumps(body, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    (DIST / "SHA256SUMS").write_text("".join(f"{f['sha256']}  {f['path']}\n" for f in listed), encoding="utf-8", newline="\n")
    print(f"{body['attestation']}: {len(listed)} files, commit {head[:12]}, release {body['release_id'][:16]}…")
    for p in problems:
        print("  -", p)
    return 0


if __name__ == "__main__":
    sys.exit(main())
