-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- PLM25 FID-driven snapshot hardening
-- Apply once after 0001_plm25_source_sync.sql.

ALTER TABLE sync_runs ADD COLUMN ingestion_mode TEXT;
ALTER TABLE sync_runs ADD COLUMN catalogue_key TEXT;
ALTER TABLE sync_runs ADD COLUMN catalogue_sha256 TEXT;
ALTER TABLE sync_runs ADD COLUMN catalogue_feature_count INTEGER;

ALTER TABLE sync_chunks ADD COLUMN requested_fids_sha256 TEXT;
