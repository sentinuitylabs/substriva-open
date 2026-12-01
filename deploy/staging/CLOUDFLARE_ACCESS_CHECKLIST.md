# Cloudflare Access: account-owner checklist (staging)

Cloudflare Access and the organisation identity provider are the only authority for who someone is. Substriva stores
no passwords and no Substriva-managed credentials for land managers. The application refuses anything it cannot verify.

| Item | Value for staging | Where it comes from / where it goes |
| --- | --- | --- |
| Access application | `Substriva STAGING - workspace` (self-hosted) | Zero Trust > Access controls > Applications > Create new application > Self-hosted and private |
| Staging hostname / path | `<staging hostname>`, path **empty** (whole host) | Same hostname as the Pages custom domain (step P3) |
| Callback / redirect | **None to configure in Substriva.** Access handles its own callback at `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`. That URL must be registered as a redirect URI **in the IdP** (for example the Entra app registration) when the IdP is added to Zero Trust, a one-time step per IdP. | Your IdP admin console |
| Logout | `https://<staging hostname>/cdn-cgi/access/logout` (already wired to "Sign out") | n/a |
| Team domain (= issuer) | `https://<team>.cloudflareaccess.com`, with no trailing slash | Zero Trust > Settings > Team name and domain. Script parameter `-AccessTeamDomain`, then secret `ACCESS_TEAM_DOMAIN` |
| Issuer (`iss`) checked by code | exactly the team domain | `src/institution/identity.ts` (`ACCESS_TOKEN_ISSUER` if different) |
| Audience (AUD) | 64 hexadecimal characters of the **staging** application | Application > Configure > Additional settings > Application Audience (AUD) Tag. Script parameter `-AccessAud`, then secret `ACCESS_AUD` |
| Signing keys | fetched by code from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, RS256 only, refreshed on rotation (at most once per 30 s on unknown key ids) | nothing to configure |
| Token header | `Cf-Access-Jwt-Assertion` (injected by Access) | nothing to configure |
| Required secrets | `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` on Pages project `substriva-staging` | set by the script, verified by name, values never read back |
| Required generated vars | `SUBSTRIVA_ENV=staging`, `RATE_LIMITS_REQUIRED=true`, `BUILD_REF` | generated staging `wrangler.toml` |
| Recommended session duration | **6 hours** application session (one working day of testing; never above 12 h) | application > Session Duration |
| Identity providers on the app | **only** the organisation IdP; **Apply instant authentication** on | application > Identity providers |

## Identity policy for the first land-manager test user

Create exactly one **Allow** policy on the staging application:

| Field | Value |
| --- | --- |
| Policy name | `Staging - named testers` |
| Action | Allow |
| Include | **Emails**: `<zaak's address>`, `<first land-manager test user's exact address>` |
| Require | **Login Methods**: `<organisation IdP>` (for example Microsoft Entra ID) |
| Optional require | **Authentication method**: `mfa` if the IdP passes it (Entra does) |
| Do NOT use | **Everyone**, **Emails ending in**, **One-time PIN**, IP-only rules, service tokens |

Why it is this narrow: Access decides who may *reach* staging. Substriva then decides what they may *see*, from
(issuer, subject) to an active membership. A person who passes Access but is not provisioned sees
`UNKNOWN_PRINCIPAL` and their own sign-in subject, with no data. That subject is what you provision them with.

## Sign-in subject: provisioning without guessing

1. The test user opens `https://<staging hostname>/app` and signs in through the IdP.
2. They see **Workspace unavailable**, with their **Sign-in subject** and **Issuer**. They send you the subject.
3. You put it in `config/staging/pilot.config.json` as `access_subject`. Email is recorded but is never the key.
4. `npm run pilot:sql -- …`, then the script with `-PilotSqlFile`. On the next sign-in they land in their organisation's workspace.

## Fail-closed behaviour you can check (all automated in the deploy report)

| Situation | Result |
| --- | --- |
| `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` missing | every `/api/institution/*` returns 503 `EXTERNAL_CONFIGURATION_REQUIRED`; `/app` returns 503 |
| No token (for example the raw `*.pages.dev` URL) | API returns 401 `ACCESS_TOKEN_MISSING`; `/app` returns 403 with the shell not served |
| Token for another Access application, or another team | 401 `ACCESS_TOKEN_AUDIENCE` / `ACCESS_TOKEN_ISSUER` |
| Expired token, bad signature, unknown key, non-RS256, service token | 401 |
| Valid token, not provisioned | 403 `UNKNOWN_PRINCIPAL` plus their own sign-in reference |
| Membership suspended, organisation suspended | 403 |
| Staging deployment bound to an unmarked (for example production) database | 503 `ENVIRONMENT_MISMATCH` on every data route |

## Production later (not now)

Production gets its **own** Access application (path-scoped to `/app*` and `/api/institution/*` on the production
hostname, per `DEPLOY_INSTITUTIONAL.md`), its own AUD and its own policy. Never reuse the staging application. If you
did, every production request would fail closed, because the AUD and hostname would not match.
