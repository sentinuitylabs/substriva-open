-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva correction intake.
--
-- Append-only by intent. A submission is a request for review, never a change
-- to published evidence. There is no table here that a public submission can
-- mutate, and the Pages Function contains no UPDATE or DELETE.

CREATE TABLE IF NOT EXISTS corrections (
  id                TEXT PRIMARY KEY,
  target_record_id  TEXT,
  target_place_id   TEXT,
  submitter_name    TEXT,
  organisation      TEXT,
  contact           TEXT,      -- private; never rendered publicly
  correction_text   TEXT NOT NULL,
  supporting_url    TEXT,
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','accepted','declined','superseded')),
  received_at       TEXT NOT NULL,
  reviewed_at       TEXT,
  reviewer_note     TEXT
);

CREATE INDEX IF NOT EXISTS idx_corrections_status ON corrections (status, received_at);
CREATE INDEX IF NOT EXISTS idx_corrections_place  ON corrections (target_place_id);

-- Revision history for published records. Written by the ingestion pipeline
-- when a record is superseded, so what was previously published stays visible.
CREATE TABLE IF NOT EXISTS record_revisions (
  id             TEXT PRIMARY KEY,
  record_id      TEXT NOT NULL,
  previous_hash  TEXT,
  new_hash       TEXT NOT NULL,
  reason         TEXT NOT NULL,
  timestamp      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_revisions_record ON record_revisions (record_id, timestamp);

-- ---------------------------------------------------------------------------
-- V0.2 additions.
--
-- Three tables, three different reasons for existing:
--   source_checks   so a search that found nothing is a stored fact
--   candidates      so a machine has somewhere to put a proposal that is
--                   structurally not the public record
--   supplier_submissions
--                   so a woodchip offer can be claimed by its supplier without
--                   that claim being publishable on its own
-- ---------------------------------------------------------------------------

-- Every search performed, including the ones that returned nothing. Deleting a
-- NO_RESULT row silently converts "we looked and found nothing" into "we never
-- looked", which the coverage surface cannot distinguish. Append-only.
CREATE TABLE IF NOT EXISTS source_checks (
  id            TEXT PRIMARY KEY,
  manager_id    TEXT NOT NULL,
  subject       TEXT NOT NULL,
  searched_url  TEXT NOT NULL,
  searched_at   TEXT NOT NULL,
  outcome       TEXT NOT NULL
                CHECK (outcome IN ('NO_RESULT','SOURCE_FOUND','ACCESS_BLOCKED','CHECK_FAILED')),
  note          TEXT,
  performed_by  TEXT NOT NULL
                CHECK (performed_by IN ('CRAWLER','MODEL','MANAGER_SUBMISSION','PUBLIC_SUBMISSION','REVIEWER')),
  recheck_due   TEXT
);

CREATE INDEX IF NOT EXISTS idx_checks_manager ON source_checks (manager_id, searched_at);
CREATE INDEX IF NOT EXISTS idx_checks_outcome ON source_checks (outcome, searched_at);

-- Staging. Nothing here is public.
--
-- The CHECK constraint is the database half of the publication gate: a machine
-- actor cannot hold a row at REVIEWER_VERIFIED or PUBLISHED, and neither state
-- is reachable without a named reviewer and a timestamp. The same rule is
-- enforced in src/evidence/pipeline.ts and tools/pipeline.py.
CREATE TABLE IF NOT EXISTS candidates (
  id             TEXT PRIMARY KEY,
  stage          TEXT NOT NULL
                 CHECK (stage IN ('INDEXED','SOURCE_CHECKED','CANDIDATE_SOURCE',
                                  'CANDIDATE_CLAIM','REVIEWER_VERIFIED','PUBLISHED')),
  proposed_by    TEXT NOT NULL,
  proposed_at    TEXT NOT NULL,
  manager_id     TEXT,
  place_id       TEXT,
  source_ids     TEXT NOT NULL DEFAULT '[]',
  proposed_claim TEXT,
  claim_type     TEXT,
  known          TEXT NOT NULL DEFAULT '[]',
  unknown        TEXT NOT NULL DEFAULT '[]',
  reviewer_id    TEXT,
  reviewed_at    TEXT,
  review_note    TEXT,
  CHECK (
    stage NOT IN ('REVIEWER_VERIFIED','PUBLISHED')
    OR (reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL
        AND proposed_by NOT IN ('CRAWLER','MODEL'))
  ),
  CHECK (stage <> 'CANDIDATE_CLAIM' OR unknown <> '[]')
);

CREATE INDEX IF NOT EXISTS idx_candidates_stage ON candidates (stage, proposed_at);

-- A supplier claiming their own listing. Held separately from woodchip offers
-- so that a submission cannot become an offer without a person moving it, and
-- so a no-charge claim carries a verifier's name when it goes live.
CREATE TABLE IF NOT EXISTS supplier_submissions (
  id            TEXT PRIMARY KEY,
  supplier_name TEXT NOT NULL,
  contact       TEXT,          -- private; never rendered publicly
  payload       TEXT NOT NULL, -- the proposed offer, as JSON
  received_at   TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','verified','declined','stale')),
  verified_by   TEXT,
  verified_at   TEXT,
  CHECK (status <> 'verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_submissions_status ON supplier_submissions (status, received_at);
