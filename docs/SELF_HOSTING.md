# Self-hosting Substriva

Substriva runs on Cloudflare: Pages (static site + Functions), D1 (SQLite) databases, R2 object storage and Cloudflare Access for staff sign-in. The public site works without the institutional workspace; the workspace stays closed (HTTP 503) until Access is configured.

## 1. Prerequisites

- A Cloudflare account with Pages, D1 and R2 enabled, and a domain you control.
- Node.js 20+ and npm; `npx wrangler login`.
- For staff sign-in: a Cloudflare Zero Trust team and an identity provider (for example your organisation's Microsoft Entra ID or Google Workspace).

## 2. Build and verify

```bash
npm ci
npm run verify      # must pass before any deployment
```

`npm run verify` runs lint, typecheck, the test suite, SQL checks, the production build, prerendering and the bundle budget.

## 3. Create storage

```bash
npx wrangler d1 create substriva-community-evidence
npx wrangler d1 create substriva-partners
npx wrangler d1 create substriva-corrections      # optional: corrections intake
npx wrangler r2 bucket create substriva-community-media
```

Paste each returned `database_id` into `wrangler.toml` (and `wrangler.migrations.toml`), replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`. Then apply migrations in order (see `DEPLOY_INSTITUTIONAL.md` and `migrations*/`). Migrations are additive; there are no down-migrations.

## 4. Configuration

**Bindings (`wrangler.toml`):** `COMMUNITY_EVIDENCE_DB`, `PARTNERS_DB`, `CORRECTIONS_DB` (optional), `COMMUNITY_MEDIA` (R2).

**Server variables and secrets (Pages project settings):**

| Name | Purpose |
|---|---|
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | Cloudflare Access team and application audience. Without both, `/app` and `/api/institution/*` fail closed (503). |
| `TURNSTILE_SECRET` (secret) | Bot check for community-evidence uploads |
| `SUBSTRIVA_ENV`, `PUBLIC_CANONICAL_HOST`, `BUILD_REF` | Environment marker, canonical host, release identifier |
| `RATE_LIMITS_REQUIRED` | Set to require the WAF rate-limit marker before accepting uploads |
| `VICMAP_PARCEL_SEARCH`, `VICMAP_ADDRESS_SEARCH` | Feature flags; leave address search off until its licence is verified |

**Build-time variables (`VITE_*`):** `VITE_CONTACT_EMAIL`, `VITE_PILOT_CONTACT_EMAIL`, `VITE_PRIVACY_CONTACT_EMAIL`, `VITE_TURNSTILE_SITE_KEY`, `VITE_CORRECTIONS_ENDPOINT_ENABLED`, `VITE_DATA_MODE`, basemap settings (`VITE_BASEMAP_*`), and the operator identity (`VITE_OPERATOR_ENTITY`, `VITE_OPERATOR_ABN`). **Replace the operator identity and contact addresses with your own**; the defaults in `src/config/operator.ts` describe the original operator.

## 5. Deploy

Connect the repository to a Cloudflare Pages project (build command `npm run verify`, output `dist`), or deploy with `npx wrangler pages deploy dist`. Protect preview deployments (`*.pages.dev`) with their own Access application.

## 6. Harden before going live

- Add a **WAF rate-limit rule** for `POST /api/community-evidence` and `POST /api/corrections` (see `deploy/staging/WAF_RATE_LIMIT_SETUP.md`). The corrections endpoint has length limits but no in-code rate limit or bot check.
- Configure Access policies so only named staff can reach `/app`; give the publisher role only to people who should publish.
- Replace the brand assets and name (`TRADEMARKS.md`), and supply your own films or remove the film components.
- Keep dependencies patched (`npm audit`); upgrade `wrangler` to the latest 4.x.

## 7. Rollback

- **Code:** Pages > Deployments > previous deployment > *Rollback to this deployment*.
- **Close the workspace immediately:** remove `ACCESS_AUD`; the workspace returns 503 and the public site keeps working.
- **Data:** see `docs/BACKUP_RECOVERY.md`.
