# Substriva

**Environmental knowledge should outlast the people who record it.**

Substriva is free, open-source environmental record technology, helping land managers preserve treatment history across sites, seasons and changing crews. It keeps each record's source, location, review and publication history attached, alongside the GIS and operational systems an organisation already uses.

> **Status: release candidate 1.0.0-rc.1, published 2 December 2026.** Licence: MPL 2.0. Source: https://github.com/sentinuitylabs/substriva-open. This repository was prepared without the private development history.

## What it does

- **Site treatment history.** Every visit to a managed site (where, when, what, on what evidence, by which role) stays with the site when crews, contractors or staff change.
- **Evidence contract.** Recorded work, observations and open questions stay distinct. A missing record is shown as `UNKNOWN`, never as untreated, safe or compliant. A recorded treatment is not a verified outcome.
- **Review and publication controls.** A field record is reviewed by a second person, and only an authorised publisher can make anything public. Corrections supersede; nothing is silently edited.
- **Private by default.** Sensitive locations are withheld from the public view by default; public geometry can be generalised or reduced to a site outline.
- **Alongside existing systems.** Read-only GIS connections, source fingerprints (SHA-256) and exports. Authoritative systems remain authoritative.
- **Public context layer.** A Victorian public-land evidence layer (Atlas), council search ledger and a 13-step synthetic demonstration, including site history and crew handover, (`/demo/sample-reserve/`).

## Repository layout

| Path | Contents |
|---|---|
| `src/` | React + TypeScript front end, evidence model, demonstration, institutional workspace client |
| `functions/` | Cloudflare Pages Functions (public APIs, corrections intake, community evidence, institutional API) |
| `src/institution/` | Identity boundary (Cloudflare Access JWT), tenant scoping, review/publish workflow |
| `migrations*/`, `schema.sql` | D1 (SQLite) schema; migrations are additive and tables append-only |
| `data/` | Public-source registry, council search ledger, coverage and atlas inputs |
| `public/atlas/` | Vector tiles and manifests derived from openly licensed Victorian datasets |
| `services/` | Optional workers: PLM25 source sync, source-health checks |
| `tools/`, `tests/` | Data pipeline, prerendering, verification gates and the test suite |
| `deploy/staging/` | Staging deployment scripts and runbooks (Cloudflare) |

## Quick start (local)

Requires Node.js 20 or later (tested on Node 22) and npm.

```bash
npm ci
npm run dev        # http://localhost:5173
npm run verify     # lint, typecheck, tests, SQL checks, build, prerender, bundle budget
```

Self-hosting, configuration and backups: [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) and [`docs/BACKUP_RECOVERY.md`](docs/BACKUP_RECOVERY.md).

## Not included

- Promotional films, posters and founder photographs (`public/media/`): not part of the software. The film components point at `/media/…`; supply your own files or remove those components.
- Internal sign-offs, handover notes, diligence records and the private git history.

## Licence

The Substriva software is licensed under the **Mozilla Public License 2.0** ([`LICENSE`](LICENSE)). Each source file carries the MPL 2.0 notice. Modifications to MPL-licensed files must be made available under the MPL when distributed; Substriva can be combined with other code in separate files under other licences.

The software licence covers the code only. It does **not** cover:

- the Substriva name, logos and marks ([`TRADEMARKS.md`](TRADEMARKS.md));
- third-party datasets, imagery and their derivatives ([`DATA_AND_CONTENT_LICENCES.md`](DATA_AND_CONTENT_LICENCES.md));
- environmental records held by any organisation using the software.

Third-party software: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Security, contributing and governance

- Report vulnerabilities privately: [`SECURITY.md`](SECURITY.md). Open source does not by itself make software secure.
- Contributions: [`CONTRIBUTING.md`](CONTRIBUTING.md).
- How the project is maintained and its limits: [`GOVERNANCE.md`](GOVERNANCE.md).

Copyright © 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA, ABN 75 323 236 742). Developed under the Sentinuity Labs project name. Substriva is not a registered charity, a nonprofit organisation or a government-endorsed system.
