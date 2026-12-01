#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Stored source text — the foundation for diff-native policy tracking.

THE PROBLEM THIS SOLVES

Today a source carries a sha256 of the bytes we retrieved. That proves a page
changed. It cannot show *what* changed, because the bytes themselves were never
kept. So the single most valuable thing Substriva could offer a journalist —
"this council quietly edited its weed policy on 14 March, here is the before and
after" — is currently impossible, and a reviewer working a claim has to re-open
the URL and hope the page still says what it said.

THE CONSTRAINT

Existing verified-byte provenance must not be weakened or invalidated. So text
capture is a strictly additive layer:

  * A capture is keyed to (source_id, content_hash). It never replaces the hash
    and never becomes a substitute for it.
  * A capture is written once and never edited. A changed page produces a new
    capture, not a mutation of the old one.
  * The extracted text carries its own hash, so the artifact can be checked
    independently of the bytes it came from.
  * parser_version is recorded, because extracted text is a function of the
    parser as well as the page. Two captures with different parser versions are
    not directly comparable and the diff tool says so rather than pretending.

WHAT A CAPTURE IS NOT — READ THIS BEFORE RELYING ON IT

The authoritative provenance identifier is the hash of the retrieved response
bytes. A capture is a review and diff artifact associated with that hash.

**The original response bytes are not archived.** This system stores a hash of
them and a text rendering of them; it does not keep the bytes themselves. Three
consequences follow, and none of them should be discovered later by a journalist:

  * Extraction cannot be re-run against a historical version. If the parser is
    improved, older captures cannot be regenerated — only re-fetched, and by
    then the page may have changed.
  * A capture proves only that this text was extracted from bytes matching the
    recorded hash at capture time. It does not independently prove what the
    publisher served.
  * A diff between two captures shows how our renderings differ. That is strong
    evidence a page changed, and it is not the same thing as holding both
    versions of the page.

A private immutable raw-response archive would close all three, and is the right
next step if storage and licensing allow. Until it exists, do not describe
Substriva as retaining historical source bytes, because it does not.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TEXT_DIR = DATA / "source_text"
INDEX = DATA / "source_text_index.json"

# Bump when extraction changes in a way that alters output. Diffs across
# different parser versions are flagged rather than silently shown.
PARSER_VERSION = "substriva-text/1"


def sha256_hex(payload: bytes) -> str:
    return "sha256:" + hashlib.sha256(payload).hexdigest()


@dataclass(frozen=True)
class Capture:
    source_id: str
    """The byte hash this text was extracted from. The join key, and the proof."""
    content_hash: str
    text_sha256: str
    parser_version: str
    retrieved_at: str
    extracted_at: str
    byte_length: int
    text_length: int
    artifact: str
    url: str


# ---------------------------------------------------------------- extraction

_SCRIPT = re.compile(r"<(script|style|noscript)\b.*?</\1>", re.S | re.I)
_TAG = re.compile(r"<[^>]+>")
_WS = re.compile(r"[ \t\f\v]+")
_BLANKS = re.compile(r"\n{3,}")

_ENTITIES = {
    "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">",
    "&quot;": '"', "&#39;": "'", "&rsquo;": "'", "&lsquo;": "'",
    "&ldquo;": '"', "&rdquo;": '"', "&mdash;": "—", "&ndash;": "–",
}


def extract_text(raw: bytes, content_type: str = "") -> str:
    """Deterministic, dependency-free extraction.

    Determinism matters more than elegance here. The same bytes must always
    produce the same text on any machine, or the text hash is meaningless and
    diffs become unreliable.
    """
    if "pdf" in content_type.lower() or raw[:5] == b"%PDF-":
        raise ValueError(
            "PDF extraction is not implemented in parser "
            f"{PARSER_VERSION}. Capture the PDF separately rather than storing "
            "a partial or reordered rendering as if it were the document."
        )

    text = raw.decode("utf-8", errors="replace")
    text = _SCRIPT.sub(" ", text)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    text = re.sub(r"</(p|div|li|tr|h[1-6]|section|article)>", "\n", text, flags=re.I)
    text = _TAG.sub(" ", text)
    for entity, char in _ENTITIES.items():
        text = text.replace(entity, char)
    text = re.sub(r"&#(\d+);", lambda m: chr(int(m.group(1))), text)
    lines = [_WS.sub(" ", line).strip() for line in text.split("\n")]
    return _BLANKS.sub("\n\n", "\n".join(lines)).strip()


# ---------------------------------------------------------------- index io


def load_index() -> list[dict]:
    return json.loads(INDEX.read_text()) if INDEX.exists() else []


def save_index(rows: list[dict]) -> None:
    INDEX.write_text(json.dumps(rows, indent=2) + "\n")


def artifact_path(source_id: str, content_hash: str) -> Path:
    digest = content_hash.split(":")[-1][:16]
    return TEXT_DIR / f"{source_id}__{digest}.txt"


def existing_capture(source_id: str, content_hash: str) -> dict | None:
    for row in load_index():
        if row["source_id"] == source_id and row["content_hash"] == content_hash:
            return row
    return None


def store_capture(
    *,
    source_id: str,
    url: str,
    raw: bytes,
    expected_content_hash: str | None,
    retrieved_at: str,
    content_type: str = "",
) -> tuple[Capture, bool]:
    """Write an immutable capture. Returns (capture, was_new).

    If expected_content_hash is supplied and does not match the bytes, this
    raises. A capture stored against the wrong hash would be worse than no
    capture, because it would look like provenance.
    """
    actual = sha256_hex(raw)
    if expected_content_hash and actual != expected_content_hash:
        raise ValueError(
            f"byte hash mismatch for {source_id}: the page now hashes to {actual} "
            f"but the stored source records {expected_content_hash}. The page has "
            "changed. Record it as a new source version rather than overwriting."
        )

    prior = existing_capture(source_id, actual)
    if prior:
        return Capture(**{k: prior[k] for k in Capture.__annotations__}), False

    text = extract_text(raw, content_type)
    path = artifact_path(source_id, actual)
    TEXT_DIR.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")

    capture = Capture(
        source_id=source_id,
        content_hash=actual,
        text_sha256=sha256_hex(text.encode("utf-8")),
        parser_version=PARSER_VERSION,
        retrieved_at=retrieved_at,
        extracted_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        byte_length=len(raw),
        text_length=len(text),
        artifact=str(path.relative_to(DATA)),
        url=url,
    )
    rows = load_index()
    rows.append(asdict(capture))
    save_index(rows)
    return capture, True


# ---------------------------------------------------------------- diffing


def captures_for(source_id: str) -> list[dict]:
    rows = [r for r in load_index() if r["source_id"] == source_id]
    return sorted(rows, key=lambda r: r["retrieved_at"])


def read_capture_text(row: dict) -> str:
    text = (DATA / row["artifact"]).read_text(encoding="utf-8")
    if sha256_hex(text.encode("utf-8")) != row["text_sha256"]:
        raise ValueError(
            f"artifact {row['artifact']} does not match its recorded text hash; "
            "it has been edited since capture and cannot be trusted"
        )
    return text


def diff_captures(older: dict, newer: dict) -> dict:
    """Line-level diff between two captures of the same source."""
    import difflib

    comparable = older["parser_version"] == newer["parser_version"]
    a = read_capture_text(older).splitlines()
    b = read_capture_text(newer).splitlines()
    delta = list(difflib.unified_diff(a, b, lineterm="", n=2))
    added = [l[1:] for l in delta if l.startswith("+") and not l.startswith("+++")]
    removed = [l[1:] for l in delta if l.startswith("-") and not l.startswith("---")]

    return {
        "source_id": older["source_id"],
        "from": {"retrieved_at": older["retrieved_at"], "content_hash": older["content_hash"]},
        "to": {"retrieved_at": newer["retrieved_at"], "content_hash": newer["content_hash"]},
        "comparable": comparable,
        "comparability_note": (
            ""
            if comparable
            else "These captures were produced by different parser versions. Some "
            "differences below may be extraction artefacts rather than changes "
            "the publisher made."
        ),
        "lines_added": len(added),
        "lines_removed": len(removed),
        "added": added,
        "removed": removed,
        "unified": delta,
    }
