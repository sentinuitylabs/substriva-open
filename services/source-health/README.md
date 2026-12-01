# Substriva Phase 1 — Source Health Worker (2026-09-26)

Purpose: establish automated source health and lightweight change detection for the authoritative source rows already registered in `substriva-partners`.

## Safety boundary

This worker:
- READS active rows from `source_registry`.
- Fetches each registered `canonical_url`.
- Appends immutable rows to `source_health_checks` and `source_ingest_runs`.
- Computes a SHA-256 hash of up to 2 MiB of the canonical response.
- Compares that hash with the previous successful/partial probe.
- Exposes a read-only `/status` endpoint.
- Has an optional authenticated `POST /run` endpoint when `MANUAL_RUN_KEY` is configured.
- Runs daily on a Cloudflare Cron trigger.

This worker DOES NOT:
- create or alter D1 schema;
- create/update/delete `sites`, `site_geometries`, `events`, `event_sources`, or `site_revisions`;
- interpret a source as a safety determination;
- parse or publish spatial geometry;
- make Enroofe claims;
- automatically promote any fetched content into public evidence.

## Why canonical URLs first

This pass checks the registered authoritative DataVic/Vicmap source pages as a conservative control-plane probe. It proves scheduling, source health, immutable run logging, and change detection before direct dataset/API adapters are allowed to ingest spatial content.

PLM25 is currently described by DataVic as quarterly. Vicmap Property REST is described as weekly. Direct service/resource adapters come in the next phase after this worker is proven.

## First run

1. Extract this ZIP.
2. Open PowerShell in the extracted package root.
3. Run:

```powershell
Set-ExecutionPolicy -Scope Process Bypass -Force
.\VERIFY_SOURCE_HEALTH_WORKER.ps1
```

This performs local tests and a Wrangler deploy dry-run only.

Do not run `DEPLOY_SOURCE_HEALTH_WORKER.ps1 -Apply` until the dry-run output has been reviewed.

## Production deployment (later, explicit)

The deploy script defaults to dry-run:

```powershell
.\DEPLOY_SOURCE_HEALTH_WORKER.ps1
```

Actual deployment requires:

```powershell
.\DEPLOY_SOURCE_HEALTH_WORKER.ps1 -Apply
```

For immediate manual execution after deploy, configure a random secret with `SET_MANUAL_RUN_KEY.ps1`, then call `POST /run` using `Authorization: Bearer <secret>`.

## Cron

`0 22 * * *` UTC, once per day. This is intentionally more frequent than the current upstream weekly/quarterly dataset cadences so outages and metadata changes are detected without aggressive polling.
