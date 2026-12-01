# One-time Cloudflare setup

Run from the authoritative Substriva repo after this release is merged.

```powershell
npx wrangler d1 create substriva-community-evidence
npx wrangler r2 bucket create substriva-community-media
```

Add the returned D1 database id to `wrangler.toml`:

```toml
[[d1_databases]]
binding = "COMMUNITY_EVIDENCE_DB"
database_name = "substriva-community-evidence"
database_id = "REDACTED_D1_DATABASE_ID"

[[r2_buckets]]
binding = "COMMUNITY_MEDIA"
bucket_name = "REDACTED_R2_BUCKET_NAME"
```

Apply the schema:

```powershell
npx wrangler d1 execute substriva-community-evidence --remote --file .\migrations\0002_community_evidence.sql
```

Then deploy/push through the existing production path. Do not make the R2 bucket public. Public media delivery is intentionally absent until moderation/redaction workflow Phase 2.
