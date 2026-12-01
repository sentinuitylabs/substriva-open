# Institutional slice - local proof, Cloudflare configuration, production steps

> **STAGING FIRST (6 Oct 2026).** Before any production step below, deploy and accept the council pilot on staging:
> `deploy/staging/README.md` (one script, a separate Pages project and a separate D1 database; production untouched).
> Rate limiting is now split by function in code (`deploy/staging/WAF_RATE_LIMIT_SETUP.md`). The earlier single
> 600/min rule over all of `/api/institution/*` is withdrawn because it would throttle imagery tiles.


Nothing in this package has been applied remotely. Run nothing marked REMOTE
until the remote migration list is confirmed and a backup bookmark exists.

## 0. Topology decision (Option A)

Institutional API = Pages Functions at `/api/institution/*`, in the existing
`substriva` Pages project, bound to the EXISTING `substriva-partners` D1
(`PARTNERS_DB`, same id as the source-health Worker). Chosen over a separate
Worker because the binding, deploy pipeline and build provenance already exist
there. Isolation does not depend on routing: the Function verifies the Access JWT
itself, so a `*.pages.dev` preview URL or a mis-scoped Access policy still
returns 401. Missing configuration returns 503 `EXTERNAL_CONFIGURATION_REQUIRED`
for `/api/institution/*` only; every public page and `/api/sources`,
`/api/coverage`, `/api/public/events` keep working.
Trade-off accepted: public and institutional code share one deployment; a
separate Worker would add an independent deploy/rollback unit. Revisit at second tenant.

## 1. Local proof (PowerShell, repo root)

```powershell
npm ci
npm run typecheck
npx vitest run --pool=forks                 # 307 tests incl. tests/institution.test.ts
python tests/managed_identity_sql.py        # bootstrap + historical-production chains
python tests/source_versions_sql.py
python tests/sites_sql.py
python tests/operator_work_log_sql.py
npm run build
```

Optional - exercise the migration on D1's own engine locally (workerd SQLite):
```powershell
npx wrangler d1 migrations apply substriva-partners --local --config wrangler.migrations.toml
Copy-Item migrations_pending\managed_identity.PROVISIONAL.sql $env:TEMP\mi.sql
npx wrangler d1 execute substriva-partners --local --config wrangler.migrations.toml --file $env:TEMP\mi.sql
```
(Local D1 has no pre-baseline partner schema, so the preflight correctly REFUSES
there unless you first load a schema-only export of production - see step 3.)

## 2. Cloudflare configuration that requires your account

1. Zero Trust > Access > Applications > Add > Self-hosted.
   Domain: your production hostname; paths `/app*` (the council workspace) and `/api/institution/*`.
   (`/institution*` was an earlier draft path; nothing is served there.)
   Session duration: 8h or less. Identity provider: your organisational IdP (not one-time PIN for publishers).
2. Policy: Allow, include the emails/groups of provisioned members only. Require MFA at the IdP.
3. Copy the application's **AUD tag**.
4. Pages > substriva > Settings > Variables (Production, encrypted):
   `ACCESS_TEAM_DOMAIN = https://<team>.cloudflareaccess.com`, `ACCESS_AUD = <AUD tag>`, `BUILD_REF = <release id>`.
5. Pages > substriva > Settings > Bindings: confirm D1 `PARTNERS_DB` -> `substriva-partners`
   (also declared in `wrangler.toml`).
6. Protect preview deployments too: Access application for `*.substriva.pages.dev`
   (defence in depth; the Function already refuses tokenless requests).

## 3. Production migration (REMOTE - only after review)

```powershell
# a. Confirm real history (read-only). If 0004_research_provenance is listed,
#    managed identity becomes 0005 and source versions 0006.
npx wrangler d1 migrations list substriva-partners --remote --config wrangler.migrations.toml

# b. Preflight the live partner_users shape (read-only). Expect exactly these 12
#    columns: user_id organisation_id email password_hash role status
#    email_verified_at mfa_enabled mfa_secret_hash failed_logins locked_until created_at
npx wrangler d1 execute substriva-partners --remote --command "SELECT name FROM pragma_table_info('partner_users')"
#    If this command is rejected by D1, the migration's preflight would also
#    refuse (fail closed) - stop and report; do not edit the preflight.

# c. Backup + restore point
npx wrangler d1 export substriva-partners --remote --output "partners-pre-identity-$(Get-Date -Format yyyyMMddHHmm).sql"
npx wrangler d1 time-travel info substriva-partners      # record the bookmark

# d. Number and copy (example assumes remote ends at 0003; adjust to step a)
Copy-Item migrations_pending\managed_identity.PROVISIONAL.sql migrations_live\0004_managed_identity.sql
Copy-Item migrations_pending\source_versions_policies.PROVISIONAL.sql migrations_live\0005_source_versions_policies.sql
npx wrangler d1 migrations apply substriva-partners --remote --config wrangler.migrations.toml

# e. Verify
npx wrangler d1 execute substriva-partners --remote --command "PRAGMA foreign_key_check"
npx wrangler d1 execute substriva-partners --remote --command "SELECT auth_method, status, COUNT(*) FROM partner_users GROUP BY 1,2"
```

## 4. Deploy and smoke tests

```powershell
npm run build
npx wrangler pages deploy dist --project-name substriva
$h = "https://<production-host>"
Invoke-RestMethod "$h/api/sources"   | Select-Object schema, count
Invoke-RestMethod "$h/api/coverage"  | Select-Object schema, ledger
Invoke-RestMethod "$h/api/public/events" | Select-Object schema, count     # expect 0 today
# Through Access, signed in as a provisioned member:  GET /api/institution/me  -> 200, your organisation
# Direct to the *.pages.dev deployment URL, no Access:  GET /api/institution/me  -> 401 ACCESS_TOKEN_MISSING
# Before ACCESS_* are set:                              GET /api/institution/me  -> 503 EXTERNAL_CONFIGURATION_REQUIRED
```
Onboard members with `tools/institution/provision_member.template.sql`.

## 5. Rollback

- Code: Pages > Deployments > previous deployment > Rollback. Public site unaffected either way.
- Disable institutional access instantly: remove `ACCESS_AUD` (route returns 503, fail closed).
- Schema: there is no down-migration (it would discard auth_method / identity bindings).
  Restore with `npx wrangler d1 time-travel restore substriva-partners --bookmark=<step 3c bookmark>`,
  or re-import the step 3c export into a new database.

## 6. Security assumptions

- Cloudflare Access is the credential authority; Substriva stores no credential for managed members.
- Identity = (issuer, sub). Email is audit metadata, never a lookup key.
- JWKS from `<team>/cdn-cgi/access/certs`, cached 10 min, refreshed once on unknown kid.
- Clock skew tolerance 30 s. RS256 only. Service tokens (no person `sub`) are refused.
- Tenant scope comes only from the resolved principal; cross-tenant ids return 404.
- Publication is re-checked by the database trigger even if application checks were bypassed.
- Legacy PBKDF2 rows remain for history; no route issues password sessions.
