# Staging: naming convention and the exact Cloudflare dashboard steps

This page is everything Zaak has to decide, click or type. Everything else is done by
`deploy/staging/Deploy-SubstrivaStaging.ps1`. Nothing here touches production.

## 1. Naming convention (recommended)

| Item | Recommended value | Rule the script enforces |
| --- | --- | --- |
| Staging hostname | `staging.<production apex>`, e.g. `staging.substriva.com.au` | Must be a custom hostname on a Cloudflare zone you control. The first label must contain `staging`. It must not be `*.pages.dev`, and must not equal a production hostname. |
| Staging D1 database | `substriva-partners-staging` | Must contain `staging`. It must not be `substriva-partners`, `substriva-community-evidence`, `substriva-corrections` or any `database_name` in the repository's `wrangler*.toml`, and its UUID must differ from every production UUID. It must be **new and empty** the first time. |
| Staging Pages project | `substriva-staging` | Must contain `staging`. It must not be the production project `substriva`. The script creates it if it does not exist. |
| Staging Access application | `Substriva STAGING - workspace` | A separate application from production, with a different AUD. |
| Staging R2 bucket (optional) | `substriva-community-media-staging` | Must contain `staging`. Leave it out and community uploads return 503 on staging (by design). |
| Rate-limit namespace ids | `7101`-`7104` (script default) | Production must use different ids later (for example `7001`-`7004`) so counters are never shared. |

Why the word `staging` is compulsory: it makes it impossible to type a production name by accident.
It is checked before anything else runs.

## 2. Exact dashboard steps, in order

Menu names are the current Cloudflare dashboard's (October 2026). Do them in this order.

### D. D1 database (2 minutes)

- **D1.** Sign in to the Cloudflare dashboard with the account that owns the production `substriva` project.
- **D2.** Go to **Storage & databases > D1 SQL database** (older layout: **Workers & Pages > D1**), then choose **Create Database**.
  - **Name:** `substriva-partners-staging`
  - **Location hint:** **Oceania (OC)**
  - Choose **Create**. Leave it empty: the script marks it and migrates it.
- **D3.** Nothing to copy. The script resolves the database id by name and checks it is not production.

### P. Pages project and staging hostname (5 minutes, after the first `-Apply` run)

- **P1.** Run the script once with `-Apply`. It creates the Pages project `substriva-staging` and deploys.
  (You can instead create it first: **Workers & Pages > Create > Pages > Direct Upload**, project name `substriva-staging`, production branch `main`.)
- **P2.** Go to **Workers & Pages > substriva-staging > Custom domains**, then choose **Set up a domain**.
- **P3.** Type the staging hostname (for example `staging.substriva.com.au`) and choose **Continue**, then **Activate domain**.
  If the zone is on Cloudflare, the CNAME is created for you. Wait until the status reads **Active**, which usually takes minutes.
- **P4.** Go to **Workers & Pages > substriva-staging > Settings > General > Access policy**, then choose **Enable access policy**.
  This protects the preview deployment URLs (`*.substriva-staging.pages.dev`). The code refuses `/app` and the API
  there anyway; this adds a second lock.

### A. Cloudflare Access (10 minutes). Full detail: `CLOUDFLARE_ACCESS_CHECKLIST.md`

- **A1.** Go to **Zero Trust > Settings > Authentication > Login methods**. Make sure your organisation identity provider is
  added (for example **Microsoft Entra ID**) and **Test** it. One-time PIN is not to be used for land managers.
- **A2.** Go to **Zero Trust > Access controls > Applications > Create new application > Self-hosted and private > Add public hostname**:
  - **Application name:** `Substriva STAGING - workspace`
  - **Public hostname:** the subdomain `staging`, the domain `<your apex>`, and an **empty** path. The whole staging host is
    protected: staging is not a public mirror.
  - **Session Duration:** **6 hours**
  - **Identity providers:** only your organisation IdP. Turn **Apply instant authentication** on.
- **A3.** Under **Policies**, add a policy:
  - **Policy name:** `Staging - named testers`
  - **Action:** **Allow**
  - **Include > Emails:** Zaak's address and the first land-manager test user's exact address. Use no domains and no **Everyone**.
  - **Require > Login Methods:** your organisation IdP.
  - Save, then save the application.
- **A4.** Open the application, then **Configure > Additional settings**, and copy the **Application Audience (AUD) Tag**
  (64 hexadecimal characters).
- **A5.** Note your **team domain**, `https://<team>.cloudflareaccess.com`. It is shown under **Zero Trust > Settings > Team name and domain**
  (older layout: **Settings > Custom Pages**).

### S. Secrets (no dashboard needed)

- **S1.** Run the script with `-AccessTeamDomain https://<team>.cloudflareaccess.com -AccessAud <AUD tag> -Apply`. It stores both as
  encrypted secrets on **substriva-staging only**. The values are passed on standard input and are never printed or logged.
- **S2.** For a secured council layer or proxied imagery only, set the named secret the pilot generator prints:
  `npx wrangler pages secret put ORGSECRET_<ORG>__<NAME> --project-name substriva-staging`, then paste the value the council or
  provider gave you. Never use production values. Never create any `VITE_*` variable for a credential.

### W. WAF rate limiting (5 minutes). Full detail and exact expressions: `WAF_RATE_LIMIT_SETUP.md`

- **W1.** Go to **<your zone> > Security > Security rules > Create rule > Rate limiting rules**.
- **W2.** Create the rules for your plan exactly as listed in `WAF_RATE_LIMIT_SETUP.md`:
  - **Free:** 1 rule.
  - **Pro:** 2 rules.
  - **Business:** 5 rules.

  On Free, the rule cannot be limited to the staging host, so it also applies to production. That is a deliberate,
  small production change: decide it explicitly or skip it.
- **W3.** Optional but recommended: go to **Notifications > Add** and set a **Workers / Pages usage** alert (every imagery tile is one Function request).

### U. First land-manager test user (after the first successful deploy)

- **U1.** Ask the test user to open `https://<staging hostname>/app`. They sign in with the organisation IdP and see
  "Workspace unavailable … Sign-in subject …". That is expected: they are not provisioned yet.
- **U2.** Put their email, role and the **Sign-in subject** into `config/staging/pilot.config.json`, then run
  `npm run pilot:sql -- config/staging/pilot.config.json deploy/staging/out/pilot.sql`.
- **U3.** Re-run the script with `-Apply -PilotSqlFile deploy/staging/out/pilot.sql`.

## 3. The command, once the names exist

```powershell
# from the repository root, Windows PowerShell 5.1 or PowerShell 7
npx wrangler login                      # once; choose the account that owns the substriva project
.\deploy\staging\Deploy-SubstrivaStaging.ps1 -StagingHostname staging.substriva.com.au -StagingD1Name substriva-partners-staging
#   PLAN (read-only). Then:
.\deploy\staging\Deploy-SubstrivaStaging.ps1 -StagingHostname staging.substriva.com.au -StagingD1Name substriva-partners-staging `
   -AccessTeamDomain https://<team>.cloudflareaccess.com -AccessAud <AUD> -Apply
```

The report ends with `VERDICT: PASS` and `STAGING URL: https://<staging hostname>/app`, or lists exactly which step failed.
