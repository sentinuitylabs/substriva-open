# Substriva council pilot: staging deployment

Deploys the **complete current site** (public pages, public APIs, `/app` council workspace) to a **separate** Cloudflare
Pages project bound to a **separate** D1 database. Production is never read, written or redeployed by anything here.

| File | What it is |
| --- | --- |
| `STAGING_NAMING_AND_DASHBOARD_STEPS.md` | **Start here.** Naming convention and every click or keystroke Zaak has to do |
| `Deploy-SubstrivaStaging.ps1` | The one apply/deploy script (Windows PowerShell 5.1 or PowerShell 7). PLAN by default, `-Apply` to change, `-LocalRehearsal` to run everything on this machine |
| `SubstrivaStaging.psm1` | Validation, guard and config-generation functions used by the script |
| `CLOUDFLARE_ACCESS_CHECKLIST.md` | Access application, team domain, AUD, issuer, session, test-user policy |
| `WAF_RATE_LIMIT_SETUP.md` | Rate limits split by function: four in-code policies and exact WAF rules per plan |
| `rate-limits.json` | The in-code thresholds (single source; also used by the browser acceptance) |
| `ROLLBACK.md` | How to undo anything on staging |
| `sql/environment_marker.sql` | The marker written once into the empty staging database |
| `tests/Test-SubstrivaStaging.ps1` | 61 tests of the tooling against a simulated account (no Cloudflare needed) |
| `../../config/staging/` | `staging.env.example`, `pilot.config.template.json`, `pilot.config.example.json` |
| `../../docs/pilot/` | First-pilot dataset process; alignment acceptance procedure and report template |

## The three commands

```powershell
npx wrangler login
.\deploy\staging\Deploy-SubstrivaStaging.ps1 -StagingHostname <staging host> -StagingD1Name substriva-partners-staging              # PLAN
.\deploy\staging\Deploy-SubstrivaStaging.ps1 -StagingHostname <staging host> -StagingD1Name substriva-partners-staging `
   -AccessTeamDomain https://<team>.cloudflareaccess.com -AccessAud <AUD> -Apply                                                    # APPLY
```

## What the script guarantees

| Guard | How |
| --- | --- |
| Hostname and D1 name are required | Missing or production-like values stop the script before anything runs (exit 2) |
| Staging D1 is not production | Name check; resolved UUID compared with every production UUID (repository `wrangler*.toml` plus the account's production-named databases); environment marker; a database with tables but no staging marker is refused |
| Production configuration is never used | Every Wrangler call runs from a temporary folder holding a **generated, staging-only** `wrangler.toml`; tested: no call runs in the repository root |
| The deployed code cannot drift onto production data | `SUBSTRIVA_ENV=staging`: every data route returns 503 `ENVIRONMENT_MISMATCH` unless the bound database carries the staging marker |
| Bindings, secrets and configuration are present | Checked by name (values never read), then confirmed at runtime through `/api/institution/health` (booleans only) |
| Migration 0010 is present | `d1_migrations` lists 0002-0010; the 7 workspace objects and 6 CRS columns exist; foreign-key check |
| Build quality | lint, typecheck, unit tests, SQL suites and build must pass before any Cloudflare change. The one known baseline failure (sanitised quarantine ledger absent) is reported as KNOWN, not hidden and not passed off |
| Fail-closed edges | Probes: `/app` without Access gives 403; API without a token gives 401; forged token refused; cross-origin writes refused; staging hostname redirects to Cloudflare Access |
| Report | PASS/FAIL table, final staging URL, Markdown + JSON in `deploy/staging/reports/` |
