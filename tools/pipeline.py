#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""The publication state machine, in Python.

The authoritative definition lives in `src/evidence/pipeline.ts`, because that
is what the site itself runs on. This module exists so the command-line tools
enforce exactly the same rule rather than a remembered version of it, and
`tests/v02.test.ts` fails the build if the two definitions drift apart.

  INDEXED -> SOURCE_CHECKED -> CANDIDATE_SOURCE -> CANDIDATE_CLAIM
          -> REVIEWER_VERIFIED -> PUBLISHED

A crawler or a model may reach CANDIDATE_CLAIM. Nothing further, ever.
"""

from __future__ import annotations

PIPELINE_STAGES = [
    "INDEXED",
    "SOURCE_CHECKED",
    "CANDIDATE_SOURCE",
    "CANDIDATE_CLAIM",
    "REVIEWER_VERIFIED",
    "PUBLISHED",
]

MACHINE_CEILING = "CANDIDATE_CLAIM"
MACHINE_ACTORS = {"CRAWLER", "MODEL"}
PIPELINE_ACTORS = {"CRAWLER", "MODEL", "MANAGER_SUBMISSION", "PUBLIC_SUBMISSION", "REVIEWER"}

_ORDER = {stage: index for index, stage in enumerate(PIPELINE_STAGES)}


def evaluate_promotion(
    stage_from: str,
    stage_to: str,
    actor: str,
    reviewer_id: str | None = None,
    reviewed_at: str | None = None,
) -> tuple[bool, str]:
    """Return (allowed, reason). The single gate for every stage change."""
    if stage_from not in _ORDER:
        return False, f"unknown stage {stage_from!r}"
    if stage_to not in _ORDER:
        return False, f"unknown stage {stage_to!r}"
    if _ORDER[stage_to] <= _ORDER[stage_from]:
        return False, "a stage may only move forward"
    if _ORDER[stage_to] - _ORDER[stage_from] > 1:
        return False, "stages may not be skipped"
    if actor in MACHINE_ACTORS and _ORDER[stage_to] > _ORDER[MACHINE_CEILING]:
        return (
            False,
            f"{actor} may propose up to {MACHINE_CEILING}; a person must carry it further",
        )
    if stage_to in {"REVIEWER_VERIFIED", "PUBLISHED"}:
        if actor != "REVIEWER":
            return False, f"only a REVIEWER may promote to {stage_to}"
        if not reviewer_id:
            return False, f"promotion to {stage_to} requires an identified reviewer"
        if not reviewed_at:
            return False, f"promotion to {stage_to} requires a review timestamp"
    return True, "promotion permitted"
