# First pilot: connecting a real council and imagery provider without an architecture change

The first council, reserve, GIS layer, imagery source and people are **configuration**: one reviewed JSON file
becomes one reviewed SQL file, which is applied to staging with the same fail-closed guards as the deployment. There is
no admin UI yet. That is deliberate for one pilot. The process below is the safe substitute.

```
config/staging/pilot.config.json   (copy of pilot.config.template.json; git-ignored; no credential values)
        |  npm run pilot:sql -- config/staging/pilot.config.json deploy/staging/out/pilot.sql
        v      validated by the SAME rules the running system enforces; refuses placeholders and gaps
deploy/staging/out/pilot.sql       (review it line by line)
        |  Deploy-SubstrivaStaging.ps1 ... -Apply -PilotSqlFile deploy/staging/out/pilot.sql
        v      only into the staging-marked database; the secret NAMES it references must exist on substriva-staging
/app: the ORG_ADMIN connects the council layer(s) ("Connect a council layer"), so the layer's own CRS and fields are read
```

## What you enter

| Field (in `pilot.config.json`) | What it is | Source of truth | If unknown |
| --- | --- | --- | --- |
| `organisation.*` | Council id (`org_<name>`), legal name, slug, LGA, official domain | The council | Required |
| `organisation.verification.*` | Who confirmed you are dealing with the council, when, how, and from which published contact | You | Required: a verified organisation always names its verifier |
| `pilot.name`, `pilot.bbox` | The one reserve: `[west, south, east, north]`, decimal degrees | Council GIS officer | Required. Refused if larger than about 20 km |
| `gis.allowed_hosts` | Exact council GIS hostname(s), for example `gis.council.vic.gov.au` | Council GIS officer | Required. No IPs, internal names, wildcards or ports |
| `gis.layer_urls` | Council ArcGIS **FeatureServer / MapServer layer** URL(s), for example `…/rest/services/OpenSpace/Beds/FeatureServer/0` | Council GIS officer | Listed in the generator output, then connected in `/app` by the ORG_ADMIN |
| `gis.credential_secret_name` | Only for a secured layer: the NAME `ORGSECRET_<ORG>__GIS_TOKEN` | You choose the name; the council supplies the value | `null` for a public layer |
| `imagery.provider_selected` | `false` until a provider **and** written licence confirmation exist | You | `false`: the workspace says "No imagery provider has been selected … nothing on this map is production imagery" |
| `imagery.provider`, `label`, `service_type`, `url_template`, `access_mode` | XYZ, WMTS REST (Web Mercator) or ArcGIS tile template. `PROXY` when a key is needed | Provider documentation | Required when selected |
| `imagery.credential` | Secret NAME, placement (`HEADER`/`QUERY`), header or parameter name | Provider | `null` for keyless public tiles (`PUBLIC_DIRECT`) |
| `imagery.capture_date` + `capture_date_basis` | Capture date and where it is stated (`PROVIDER_METADATA` / `LICENCE_DOCUMENT`) | Provider | `null` + `NOT_STATED`. The UI then says "date not stated" |
| `imagery.native_gsd_m` | Native ground resolution in metres per pixel (for example `0.075`) | Provider | `null`. The UI says "resolution not stated" and makes no enlargement claim |
| `imagery.positional_accuracy_m` + `accuracy_basis` | Stated positional accuracy and its basis (for example "±0.2 m RMSE, provider spec sheet v3") | Provider | `null`. Never estimate it |
| `imagery.horizontal_datum`, `source_crs` | As stated by the provider | Provider | `null` |
| `imagery.attribution`, `licence_basis`, `limitations` | Exact attribution text, licence basis, known limitations | Provider / licence | Required |
| `imagery.licence_confirmation` | Who confirmed in writing, their role, the date, the document reference; whether server-side proxy display is permitted; the permitted browser cache (code uses `private, max-age=3600`) | Council / provider, **in writing** | Required. Without it imagery is not registered |
| `members[]` | Email, role (`ORG_ADMIN`, `CONTRIBUTOR`, `REVIEWER`, `READ_ONLY`), optional publisher grant, and **`access_subject`** | The person signs in once and sends the "Sign-in subject" shown | `null`: listed as PENDING, not provisioned |

The generator refuses:

- any `<placeholder>` left in the file
- imagery without written licence confirmation, or a licence that does not cover proxy display
- a `NOT_STATED` capture date with a date
- a stated accuracy without a basis
- a credential inside a tile URL
- a secret name outside the organisation's prefix
- layers on hosts not listed
- IP or internal hosts
- an unverified organisation

It never writes `is_test_fixture = 1`.

## Real-service readiness template (staging)

`config/staging/staging.env.example` lists every staging variable and secret and where each lives. The
council/provider part is:

| Item | Where it ends up | Ever in browser JavaScript? |
| --- | --- | --- |
| Council ArcGIS FeatureServer/MapServer layer URL | `org_gis_connections.layer_url`, after the ORG_ADMIN connects it in `/app` | The URL is shown to signed-in members of that organisation, as provenance; **never a token** |
| Allowed ArcGIS host | `org_allowed_hosts` (purpose `GIS`) | No |
| Imagery provider + metadata | `org_imagery_sources` | Metadata yes (it is shown); provider URL **no** for `PROXY` sources |
| Imagery host allow-list | `org_allowed_hosts` (purpose `IMAGERY`), also the only extra host in the `/app` image policy (CSP) | Hostname only, in the CSP |
| Imagery / ArcGIS credentials | Pages **secret** `ORGSECRET_<ORG>__<NAME>` on `substriva-staging` | **Never.** Asserted by the unit tests and the browser acceptance (S4, S5) |
| Capture date, native resolution, positional accuracy, licence / provenance text | `org_imagery_sources` columns | Shown in the imagery strip exactly as stated, or "not stated" |

When no real provider is selected, the workspace states it (`imagery_status = NO_PROVIDER_SELECTED`). Synthetic
fixture imagery is refused by the server outside staging and local tests, and on staging it is labelled
"Synthetic test imagery only … not a capture of the ground".

## Order of work for the first council

1. The council confirms the reserve, the layer URL(s), whether the layer is secured, and the imagery source.
2. You obtain **written** imagery licence confirmation (proxy display to council staff in Substriva, browser cache
   3600 s). Until then, set `imagery.provider_selected: false`.
3. Add the first land-manager test user to the staging Access policy (`CLOUDFLARE_ACCESS_CHECKLIST.md`). They sign in
   once and send you their sign-in subject.
4. Fill in `pilot.config.json`, then `npm run pilot:sql`, then review the SQL. Set any secrets the generator prints.
5. Run `Deploy-SubstrivaStaging.ps1 … -Apply -PilotSqlFile deploy/staging/out/pilot.sql`.
6. The ORG_ADMIN signs in, then **Connect a council layer**, pasting the layer URL. Substriva reads the layer's declared
   CRS. An unknown CRS is refused, never guessed.
7. Run the alignment acceptance with the council GIS officer (`ALIGNMENT_ACCEPTANCE_PROCEDURE.md`).

Adding a second person later: put only that person in a new config (or re-run with only the new `members` entry and
the other sections already applied), review, then apply. Tables are append-only. A duplicate insert fails loudly
rather than overwriting.
