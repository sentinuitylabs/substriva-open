# Production migration history

This directory mirrors the migration names recorded by the live
`substriva-partners` D1 database.

It is a HISTORICAL CONTINUATION chain, not an empty-database bootstrap.

Production already contained its partner schema before Wrangler migration
tracking was baselined on 2026-09-25.

Recorded live history:

1. 0001_live_baseline_20260925.sql
2. 0002_sites_events.sql
3. 0003_source_provenance_registry.sql

The retained original copy of migration 0003 could not be located during
the 2026-09-27 reconciliation.

Its SQL was reconstructed from the hashed live Cloudflare D1 schema export
and verified by execution against local SQLite.

The recovered sites/events migration differs from the live DDL only by
SQL comments; structural comparison confirmed matching columns, foreign
keys and indexes.

Do not use this directory as a disaster-recovery bootstrap for an empty DB.

The canonical full bootstrap path is maintained separately under
`migrations/` and must be independently verified.

No production migration should be applied without explicit review,
backup/export and dry-run verification.
