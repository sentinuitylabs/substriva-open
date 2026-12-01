# Substriva authentication and authorisation

**This is the only authentication model.** The earlier invitation / password / session partner model is retired;
its documents are kept under `docs/history/` as a record and are marked SUPERSEDED. No code implements them.
The dormant `partner_sessions`, `partner_invitations` and `partner_api_credentials` tables from migration 0003 are
not read or written by any code path.

## Path a council officer takes

```
Public site  --"Land manager sign in" (full page load to /app)-->
Cloudflare Access (edge)  --redirects to-->  the organisation's own identity provider (e.g. Microsoft Entra ID, MFA there)
        |  success: Access sets its cookie and, on every request to a protected path, injects cf-access-jwt-assertion
        v
/app (SPA)  --same-origin fetch-->  /api/institution/*  (Pages Function)
        |
        v
src/institution/identity.ts   verify RS256 JWT against the team JWKS; iss, aud, exp, nbf, iat; person subject only
        |                     (issuer, subject) -> active managed identity -> ACTIVE membership -> organisation not suspended
        v
Principal {user, organisation, role, capabilities, publisher grant}
        |
        +--> TenantScope     (sites, submissions, review, publish, audit, export)
        +--> WorkspaceScope  (workspace, imagery proxy, read-only GIS connections, feature links, evidence)
```

There are no shared council logins, no Substriva-issued passwords, and no credentials in email.

## Protected paths (Cloudflare Access application)

| Path | Why |
| --- | --- |
| `/app*` | The council workspace shell. Unauthenticated visitors are sent to the IdP before any app code loads. |
| `/api/institution/*` | Every institutional API call. The API **also** verifies the JWT itself (defence in depth: a preview hostname or mis-scoped Access policy still yields nothing). |

Session duration: 8 h or less. Policy: allow only provisioned members' identities or IdP groups. MFA is enforced at
the organisation's IdP. Preview deployments (`*.pages.dev`) get their own Access application.

## Fail-closed states (what the officer sees)

| Condition | API result | Workspace shows |
| --- | --- | --- |
| `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` not set | 503 `EXTERNAL_CONFIGURATION_REQUIRED` | "Sign-in is not configured on this deployment yet." No data. |
| No / bad / expired token | 401 `ACCESS_TOKEN_*` | "You are not signed in / sign-in expired." No data. |
| Signed in at the IdP but not provisioned | 403 `UNKNOWN_PRINCIPAL` | "Not linked to an organisation in Substriva." No data. |
| Membership suspended / identity revoked / org suspended | 403 | Explained. No data. |

## Roles and capabilities

| Role | Capabilities |
| --- | --- |
| `ORG_ADMIN` | READ, CAPTURE, REVIEW, MANAGE_SITES, EXPORT, **MANAGE_SOURCES** (add/revoke read-only GIS connections on hosts Substriva has approved for the organisation) |
| `CONTRIBUTOR` | READ, CAPTURE |
| `REVIEWER` | READ, REVIEW, EXPORT |
| `READ_ONLY` | READ |

PUBLISH is not a role capability. It is a separately granted, revocable, append-only grant, re-checked by database
triggers at insert time. A reviewer can never review their own submission (application check and DB trigger).
Authenticating grants nothing beyond the role: the workspace hides admin controls, and the API refuses them
(`CAPABILITY_REQUIRED`) regardless of what the browser sends.

## Tenant isolation

Scopes are constructed only from a verified Principal. Every private query binds `principal.organisationId`; no
organisation id is ever read from a request body or URL. Another organisation's ids return 404 (never 403), so
existence cannot be probed. This covers sites, submissions, audit, exports, imagery sources and tiles, GIS
connections and their features, feature links and evidence. Tested in `tests/institution.test.ts` and
`tests/workspace.test.ts`.

## Remote hosts, credentials and SSRF

- Remote GIS and imagery hosts are reachable only if Substriva has approved the exact hostname for that organisation
  and purpose (`org_allowed_hosts`, provisioning). Org admins can then add connections on those hosts only.
- URLs: https, default port, no userinfo, no IP literals, no internal-looking names, ArcGIS layer URLs only, no
  query strings. Redirects are refused. Timeouts and byte caps on every request. Error text never contains URLs or
  credentials. See `src/institution/remote.ts`.
- Provider credentials (Nearmap, MetroMap, ArcGIS tokens) are **deployment secrets referenced by name**. The name
  must start with `ORGSECRET_<ORGANISATION ID IN CAPS>__`, so one organisation's row cannot use another's secret.
  Secrets are added server-side to proxied tile and query requests and never reach the browser, the database, logs
  or URLs returned to the client. Rotation = replace the secret value; revocation = revoke the source/connection row.

## Support and administrative access

There is no Substriva "support" role and no back door into an organisation's workspace. If Substriva staff need to
see what an officer sees, they are provisioned as a READ_ONLY member of that organisation with the organisation's
written agreement, which is visible in its member list and audit log, and revoked afterwards. Provisioning is by
reviewed SQL (`tools/institution/*.template.sql`) until an admin UI exists.

## Audit

`partner_audit_log` is append-only (DB triggers). It records workspace opens, connection creation/revocation, GeoJSON
uploads, site creation and feature links, submissions, reviews, publication and exports, each with identity id,
issuer and build. Tile and feature reads are not individually logged (volume); that is a known gap for agencies
that require read-access logging.


## Staging additions (6 Oct 2026)

- **/app gate.** `functions/app/[[path]].ts` serves the workspace shell only with a verified Access token (otherwise 403,
  or 503 when configuration is missing). The shell gets a workspace CSP whose `img-src` lists only the imagery hosts
  approved for the signed-in person's organisation.
- **Unprovisioned person.** `UNKNOWN_PRINCIPAL` now returns that person's own verified `issuer` and `subject`, so
  Substriva provisions by (issuer, subject) and never guesses from an email. No other refusal carries it.
- **Environment marker.** With `SUBSTRIVA_ENV` set, every data route requires the bound D1 to carry the same marker
  (`_substriva_environment`). Production does not set it today, so production behaviour is unchanged.
- **Rate limits** are applied per person after identity (reads, writes and tiles separately); see
  `deploy/staging/WAF_RATE_LIMIT_SETUP.md`.
- **JWKS refresh** on an unknown key id is limited to once per 30 s per team domain.
- **`GET /api/institution/health`** is unauthenticated and returns booleans only (environment, marker, Access
  configured, limiters present). It is used by the staging deploy check.


## Council-readiness additions (6-7 Oct 2026)

No change to identity. Every new route is behind the same Access verification, principal resolution and tenant binding.

| Route | Capability | Notes |
| --- | --- | --- |
| `POST /api/institution/connections/geojson` | MANAGE_SOURCES | Now also accepts projected Victorian CRSs (MGA zones and Vicgrid, GDA2020 and GDA94) and Web Mercator, converted server-side on the same datum by a named method. Every attribute must be listed as retained or deliberately ignored in the import manifest, or the upload is refused. The manifest, file SHA-256 (computed in the uploader's browser; the file is not stored), validation flags and skipped rows are stored inside the hashed snapshot. |
| `GET /api/institution/export/workspace?format=geojson\|csv` | EXPORT | All the organisation's managed areas with geometry class, CRS provenance, evidence status and the demonstration notice on non-production deployments. Audited (`WORKSPACE_EXPORTED`). GeoPackage is written in the browser from the GeoJSON. |
| `GET /api/institution/parcels?q=` and `/parcels/at?lon=&lat=` | READ | Vicmap Property via a constant host and layer (no caller-supplied URL). Off unless `VICMAP_PARCEL_SEARCH=enabled`. Management is always reported UNKNOWN; organisation records are reported only for the caller's own organisation. |
| `GET /api/institution/addresses?q=` | READ | Off unless `VICMAP_ADDRESS_SEARCH=enabled` (layer not yet verified). |
| `POST /api/institution/submissions` | CAPTURE | Unchanged authority; drafts are now checked at submission against the same rules the ledger enforces at publication (`DRAFT_INVALID`). |

**Email domains grant nothing.** A person who signs in through Access but is not provisioned gets `UNKNOWN_PRINCIPAL` and no data, whatever their email domain (including `.gov.au`). The refusal page explains this and points to the public representative demonstration (`/demo/sample-reserve`, synthetic data, cannot publish). No sandbox tenant is created automatically. Real membership is provisioned by (issuer, subject) through the reviewed SQL templates, as before.

**Workspace CSP.** `script-src 'self' 'wasm-unsafe-eval'` on `/app` only, so the GeoPackage reader/writer (sql.js, served from self) can compile WebAssembly. JavaScript `eval` remains disallowed, and the public site's CSP is unchanged.
