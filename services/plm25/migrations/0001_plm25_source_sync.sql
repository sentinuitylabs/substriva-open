-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
CREATE TABLE IF NOT EXISTS source_state (
    source_key TEXT PRIMARY KEY,
    dataset_name TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    feature_type TEXT NOT NULL,

    observed_fingerprint TEXT,
    observed_feature_count INTEGER,
    observed_vers_date TEXT,

    current_fingerprint TEXT,
    current_snapshot_run_id TEXT,

    current_run_id TEXT,

    checked_at TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
    run_id TEXT PRIMARY KEY,
    source_key TEXT NOT NULL,

    status TEXT NOT NULL,

    source_fingerprint TEXT NOT NULL,
    source_feature_count INTEGER NOT NULL,
    source_vers_date TEXT,

    next_start_index INTEGER NOT NULL DEFAULT 0,
    ingested_count INTEGER NOT NULL DEFAULT 0,
    chunk_count INTEGER NOT NULL DEFAULT 0,

    snapshot_prefix TEXT NOT NULL,
    manifest_key TEXT,
    manifest_sha256 TEXT,

    started_at TEXT NOT NULL,
    completed_at TEXT,
    failed_at TEXT,
    error TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_runs_source_status
ON sync_runs(source_key, status);

CREATE TABLE IF NOT EXISTS sync_chunks (
    run_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    start_index INTEGER NOT NULL,
    feature_count INTEGER NOT NULL,

    r2_key TEXT NOT NULL,
    sha256 TEXT NOT NULL,

    first_feature_id TEXT,
    last_feature_id TEXT,

    first_plm_id REAL,
    last_plm_id REAL,

    created_at TEXT NOT NULL,

    PRIMARY KEY (run_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_sync_chunks_run
ON sync_chunks(run_id, chunk_index);
