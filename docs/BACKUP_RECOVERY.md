# Backup and recovery

Substriva's tables are append-only and migrations are additive, so recovery means **restoring to a point in time or re-importing an export**, never running a down-migration.

## What to protect

| Store | Contents | Method |
|---|---|---|
| D1 `PARTNERS_DB` | Organisations, identities, sites, submissions, reviews, publications, audit ledger | Time Travel + scheduled exports |
| D1 `COMMUNITY_EVIDENCE_DB` | Community observation metadata | Time Travel + scheduled exports |
| D1 `CORRECTIONS_DB` (optional) | Correction submissions | Time Travel + scheduled exports |
| R2 `COMMUNITY_MEDIA` | Original photos and derivatives (private prefix) | Bucket replication or periodic copy to a second bucket/account |
| Repository + `data/` | Code, source registry, atlas inputs | Git remote(s) and tagged releases |

## Routine

1. **Before every migration or release:** record a D1 Time Travel bookmark and take an export:
   ```bash
   npx wrangler d1 time-travel info substriva-partners          # note the bookmark
   npx wrangler d1 export substriva-partners --remote --output=backup-partners-$(date +%Y%m%d).sql
   ```
2. **Weekly:** export each D1 database and copy new R2 objects to a second location you control. Keep at least 12 weeks.
3. **Quarterly:** run a restore drill into a new, empty database and confirm the audit ledger verifies.

Cloudflare D1 Time Travel keeps point-in-time history for a limited window (Cloudflare states up to 30 days on paid plans; check your plan). Exports are what protect you beyond that window.

## Restore

- **Point in time:** `npx wrangler d1 time-travel restore <database> --bookmark=<bookmark>`. This overwrites the database's current state.
- **From export:** create a new database, apply the export with `npx wrangler d1 execute <new-db> --remote --file=backup-....sql`, point the binding at it, redeploy.
- **Media:** copy objects back from the second bucket, keeping the same keys.

After any restore, verify the audit ledger and spot-check recent published records against their sources before reopening the workspace.

## Records belong to their organisation

Each organisation should also keep its own export of its records (`/api/institution/export/...`), so its treatment history does not depend on any one host.
