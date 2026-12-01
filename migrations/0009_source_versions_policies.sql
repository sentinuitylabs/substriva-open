-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- Substriva 0009 (bootstrap) / live PROVISIONAL 0005 - source versions and policies.
-- Supplementary, immutable tables. Nothing in 0007 (live 0003) is altered.
--
-- source_versions: one row per dataset release of a registered source. A new
--   release supersedes the previous one (e.g. ABS LGA 2025 -> 2026) instead of
--   becoming an unrelated source.
-- source_policies: what Substriva may store and publish from a source, its
--   share-alike / paging / legal-truth facts, and any custodian-vs-mirror
--   licence conflict. Revised by inserting a superseding policy row.

CREATE TABLE IF NOT EXISTS source_versions (
  version_id              TEXT PRIMARY KEY CHECK (version_id LIKE 'srv_%'),
  source_id               TEXT NOT NULL REFERENCES source_registry (source_id),
  version_label           TEXT NOT NULL CHECK (length(trim(version_label)) > 0),
  released_at             TEXT,
  retrieved_at            TEXT NOT NULL,
  content_sha256          TEXT CHECK (content_sha256 IS NULL OR (length(content_sha256) = 64 AND content_sha256 NOT GLOB '*[^0-9a-f]*')),
  record_count            INTEGER CHECK (record_count IS NULL OR record_count >= 0),
  supersedes_version_id   TEXT UNIQUE REFERENCES source_versions (version_id),
  registered_by           TEXT NOT NULL,
  registered_at           TEXT NOT NULL,
  actor_kind              TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  UNIQUE (source_id, version_label),
  CHECK (supersedes_version_id IS NULL OR supersedes_version_id <> version_id)
);
CREATE INDEX IF NOT EXISTS idx_source_versions_source ON source_versions (source_id, retrieved_at);

CREATE TABLE IF NOT EXISTS source_policies (
  policy_id               TEXT PRIMARY KEY CHECK (policy_id LIKE 'pol_%'),
  source_id               TEXT NOT NULL REFERENCES source_registry (source_id),
  supersedes_policy_id    TEXT UNIQUE REFERENCES source_policies (policy_id),
  share_alike             TEXT NOT NULL CHECK (share_alike IN ('YES','NO','UNKNOWN')),
  max_api_records         INTEGER CHECK (max_api_records IS NULL OR max_api_records > 0),
  paging_method           TEXT CHECK (paging_method IS NULL OR paging_method IN ('OFFSET','CURSOR','RESULT_OFFSET','NONE')),
  storage_policy          TEXT NOT NULL CHECK (storage_policy IN ('STORE_FULL','STORE_DERIVED_ONLY','LINK_ONLY','DO_NOT_STORE')),
  publication_policy      TEXT NOT NULL CHECK (publication_policy IN ('PUBLISH_FULL','PUBLISH_DERIVED','PUBLISH_METADATA_ONLY','DO_NOT_PUBLISH')),
  legal_truth_disclaimer  TEXT NOT NULL CHECK (length(trim(legal_truth_disclaimer)) > 0),
  custodian_licence_id    TEXT REFERENCES source_licences (licence_id),
  mirror_licence_id       TEXT REFERENCES source_licences (licence_id),
  licence_conflict_note   TEXT,
  reviewed_at             TEXT NOT NULL,
  reviewed_by             TEXT NOT NULL,
  actor_kind              TEXT NOT NULL CHECK (actor_kind = 'HUMAN'),
  -- A source may not be published beyond what it may be stored as.
  CHECK (storage_policy <> 'DO_NOT_STORE' OR publication_policy IN ('PUBLISH_METADATA_ONLY','DO_NOT_PUBLISH')),
  CHECK (storage_policy <> 'LINK_ONLY' OR publication_policy IN ('PUBLISH_METADATA_ONLY','DO_NOT_PUBLISH')),
  -- Two differing licences for the same data must say why.
  CHECK (custodian_licence_id IS NULL OR mirror_licence_id IS NULL OR custodian_licence_id = mirror_licence_id
         OR length(trim(coalesce(licence_conflict_note, ''))) > 0)
);

CREATE TRIGGER IF NOT EXISTS source_versions_supersede_same_source BEFORE INSERT ON source_versions
WHEN NEW.supersedes_version_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM source_versions v WHERE v.version_id = NEW.supersedes_version_id AND v.source_id = NEW.source_id)
BEGIN SELECT RAISE(ABORT, 'a source version may only supersede a version of the same source'); END;
CREATE TRIGGER IF NOT EXISTS source_policies_supersede_same_source BEFORE INSERT ON source_policies
WHEN NEW.supersedes_policy_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM source_policies p WHERE p.policy_id = NEW.supersedes_policy_id AND p.source_id = NEW.source_id)
BEGIN SELECT RAISE(ABORT, 'a source policy may only supersede a policy of the same source'); END;
CREATE TRIGGER IF NOT EXISTS source_versions_no_update BEFORE UPDATE ON source_versions
BEGIN SELECT RAISE(ABORT, 'source versions are immutable; register a superseding version'); END;
CREATE TRIGGER IF NOT EXISTS source_versions_no_delete BEFORE DELETE ON source_versions
BEGIN SELECT RAISE(ABORT, 'source versions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS source_policies_no_update BEFORE UPDATE ON source_policies
BEGIN SELECT RAISE(ABORT, 'source policies are immutable; insert a superseding policy'); END;
CREATE TRIGGER IF NOT EXISTS source_policies_no_delete BEFORE DELETE ON source_policies
BEGIN SELECT RAISE(ABORT, 'source policies are immutable'); END;

CREATE VIEW IF NOT EXISTS current_source_versions AS
  SELECT v.* FROM source_versions v
  WHERE NOT EXISTS (SELECT 1 FROM source_versions n WHERE n.supersedes_version_id = v.version_id);
CREATE VIEW IF NOT EXISTS current_source_policies AS
  SELECT p.* FROM source_policies p
  WHERE NOT EXISTS (SELECT 1 FROM source_policies n WHERE n.supersedes_policy_id = p.policy_id);
