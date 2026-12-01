#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Offline proof for the stored-text layer. No network, no live data touched."""
import sys, tempfile, pathlib, hashlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import source_text as st

def run() -> int:
    failures = []
    def check(name, cond):
        print(("  ok   " if cond else "  FAIL ") + name)
        if not cond: failures.append(name)

    with tempfile.TemporaryDirectory() as tmp:
        st.DATA = pathlib.Path(tmp); st.TEXT_DIR = st.DATA/"source_text"; st.INDEX = st.DATA/"source_text_index.json"
        v1 = b"<html><body><p>Signs stay until dry.</p></body></html>"
        v2 = b"<html><body><p>Signs stay for 24 hours.</p></body></html>"
        st.store_capture(source_id="s1", url="https://example.test/a", raw=v1,
            expected_content_hash=st.sha256_hex(v1), retrieved_at="2026-09-01T00:00:00+00:00")
        st.store_capture(source_id="s1", url="https://example.test/a", raw=v2,
            expected_content_hash=st.sha256_hex(v2), retrieved_at="2026-09-07T00:00:00+00:00")

        d = st.diff_captures(*st.captures_for("s1")[-2:])
        check("diff detects the changed sentence", d["added"] == ["Signs stay for 24 hours."])
        check("diff detects the removed sentence", d["removed"] == ["Signs stay until dry."])
        check("same parser version is comparable", d["comparable"] is True)

        try:
            st.store_capture(source_id="s1", url="https://example.test/a", raw=v2,
                expected_content_hash=st.sha256_hex(v1), retrieved_at="x")
            check("byte-hash mismatch refused", False)
        except ValueError:
            check("byte-hash mismatch refused", True)

        try:
            st.extract_text(b"%PDF-1.4", "application/pdf"); check("PDF refused, not partially rendered", False)
        except ValueError:
            check("PDF refused, not partially rendered", True)

        rows = st.load_index()
        art = st.DATA / rows[0]["artifact"]
        art.write_text("tampered", encoding="utf-8")
        try:
            st.read_capture_text(rows[0]); check("edited artifact is rejected", False)
        except ValueError:
            check("edited artifact is rejected", True)

        check("extraction is deterministic", st.extract_text(v1) == st.extract_text(v1))

    print(f"\n{'PASS' if not failures else 'FAIL: ' + ', '.join(failures)}")
    return 1 if failures else 0

if __name__ == "__main__":
    raise SystemExit(run())
