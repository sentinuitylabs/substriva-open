# Rate limiting: split by function (replaces the earlier blanket 600/min rule)

The earlier proposal, one 600 requests/minute rule over all of `/api/institution/*`, is **withdrawn**. Imagery tiles
share that namespace, and a single fast pan or zoom can request dozens of tiles. One blanket rule would either
throttle normal map navigation or be too loose to protect anything else.

There are two layers:

1. **In code (primary, every Cloudflare plan): four separate limits, keyed per signed-in person.** These are Workers
   rate-limit bindings, generated into the staging configuration from `deploy/staging/rate-limits.json`. A council
   office usually reaches the internet through one shared IP, so keying by person stops one officer throttling
   colleagues.
2. **WAF (outer backstop, per IP, coarse).** It is set in the dashboard. How many rules you get depends on the zone's plan.

## 1. In-code policies (configured automatically by the deploy script)

| Class | Routes | Binding | Limit | Key | Why this number |
| --- | --- | --- | --- | --- | --- |
| **A. Workspace reads** | `GET /api/institution/*` except imagery | `RL_INSTITUTION_READ` | **300 per 60 s** | person | A workspace load is about 5 calls. A pan at zoom 15+ is one feature query per visible layer. 300/min is 5/s sustained per officer, well above use, low enough to stop scripted scraping. |
| **B. Mutating / admin** | every non-GET `/api/institution/*` (connect, revoke, submit, review, publish, track) | `RL_INSTITUTION_WRITE` | **30 per 60 s** | person | These are human-paced actions. 30/min allows a burst of form use; anything faster is not a person. |
| **C. Imagery tiles** | `GET /api/institution/imagery/*` | `RL_IMAGERY_TILES` | **800 per 10 s** | person | **Measured:** 15 s of deliberately fast wheel-zoom and drag panning at 1440x900 peaked at **84 and 89 tiles in any 10 s** across two runs (`acceptance-output/tile-navigation-measurement.json`). A 4K screen shows about 4x the tiles (about 360), so 800 leaves about 2.2x headroom at 4K and about 9x at 1440x900. A 10 s window recovers quickly. |
| **D. Community evidence** | `POST /api/community-evidence` | `RL_COMMUNITY_EVIDENCE` | **5 per 60 s** | client IP | Anonymous photo uploads (up to 60 MB). Five submissions a minute from one connection is generous for a person. Size, origin and environment are checked before the body is read. |

Behaviour:

- **Refused with a limit:** 429 `RATE_LIMITED` with `Retry-After: 10`. The workspace explains it in plain language. A
  refused tile shows as a missing tile, not an error page.
- **Fail-closed on staging:** `RATE_LIMITS_REQUIRED=true` means a missing or failing limiter returns 503
  `RATE_LIMITER_UNAVAILABLE` instead of running unlimited. The deploy report checks all four bindings via `/api/institution/health`.
- **Order:** limits apply after identity is verified, so anonymous floods never reach the database. Those are the WAF's job.
- **Tested:** in the browser acceptance (S14), normal navigation never met a 429. 900 rapid tile requests from one
  person were limited after the ceiling, while that person's reads and a colleague's tiles kept working.
- **Caveat (Cloudflare's own):** Workers rate limits are counted per Cloudflare location and are eventually consistent.
  They are a strong brake, not an exact meter. That is why the WAF backstop exists.

## 2. WAF rules: exact settings by plan

Go to **<zone> > Security > Security rules > Create rule > Rate limiting rules**. For each rule: set the **Rule name**,
choose **Edit expression** and paste the expression, set **With the same characteristics**, then **When rate exceeds**
(Requests / Period), **Then take action**, and **Duration**. Choose **Deploy**.

Replace `staging.example.com.au` with your staging hostname.

Field availability by plan (Cloudflare documentation, October 2026):

| Plan | Rules | Expression fields | Counting | Period | Duration |
| --- | --- | --- | --- | --- | --- |
| Free | 1 | Path | IP | 10 s only | 10 s only |
| Pro | 2 | Host, Path | IP | up to 1 min | up to 1 h |
| Business | 5 | Host, Path, Method | IP, or IP with NAT support | up to 10 min | up to 1 day |

### Free plan (1 rule)

| Setting | Value |
| --- | --- |
| Rule name | `Community evidence uploads (all hosts)` |
| Expression | `(http.request.uri.path eq "/api/community-evidence")` |
| With the same characteristics | IP |
| When rate exceeds | **3** requests per **10 seconds** |
| Then take action | Block |
| Duration | 10 seconds |

**Production impact (decide explicitly):** the Free plan cannot match a host, so this rule also applies to the
production site. It only affects a person submitting more than 3 photo reports in 10 seconds. If production must not
change at all yet, skip WAF on Free: the in-code limit D still applies on staging.

### Pro plan (2 rules)

**Rule 1**

| Setting | Value |
| --- | --- |
| Rule name | `STAGING community evidence uploads` |
| Expression | `(http.host eq "staging.example.com.au" and http.request.uri.path eq "/api/community-evidence")` |
| With the same characteristics | IP |
| When rate exceeds | **5** requests per **1 minute** |
| Then take action | Block |
| Duration | 10 minutes |

**Rule 2**

| Setting | Value |
| --- | --- |
| Rule name | `STAGING institutional API backstop (excludes imagery)` |
| Expression | `(http.host eq "staging.example.com.au" and starts_with(http.request.uri.path, "/api/institution/") and not starts_with(http.request.uri.path, "/api/institution/imagery/"))` |
| With the same characteristics | IP |
| When rate exceeds | **600** requests per **1 minute** |
| Then take action | Block |
| Duration | 1 minute |

Rule 2 is per IP, so it must tolerate a whole office behind one address: 600 per minute is two officers at their full
in-code ceiling, or about ten typical users. Imagery is excluded on purpose.

### Business plan (5 rules)

Use Pro Rules 1 and 2, but add the method to Rule 1 (`... and http.request.method eq "POST"`) and split Rule 2 by
method. Use **IP with NAT support** for counting.

| # | Rule name | Expression | Counting | Requests / period | Action / duration |
| --- | --- | --- | --- | --- | --- |
| 1 | STAGING D community uploads | `(http.host eq "staging.example.com.au" and http.request.uri.path eq "/api/community-evidence" and http.request.method eq "POST")` | IP with NAT support | 5 / 1 min | Block / 10 min |
| 2 | STAGING A workspace reads | `(http.host eq "staging.example.com.au" and starts_with(http.request.uri.path, "/api/institution/") and not starts_with(http.request.uri.path, "/api/institution/imagery/") and http.request.method in {"GET" "HEAD"})` | IP with NAT support | 600 / 1 min | Block / 1 min |
| 3 | STAGING B mutating/admin | `(http.host eq "staging.example.com.au" and starts_with(http.request.uri.path, "/api/institution/") and not http.request.method in {"GET" "HEAD"})` | IP with NAT support | 120 / 1 min | Block / 10 min |
| 4 | STAGING C imagery tiles | `(http.host eq "staging.example.com.au" and starts_with(http.request.uri.path, "/api/institution/imagery/"))` | IP with NAT support | 6000 / 1 min | Block / 1 min |
| 5 | (spare) | keep free for an incident rule | | | |

### Testing the WAF rules (after deploying them)

Send a short burst at one rule's path from your own machine, then confirm the rule fired in
**<zone> > Security > Events** (filter on the rule name). This works whatever answers the requests (Access, the WAF or
the app), and touches no data, because the requests are unauthenticated:

```powershell
1..12 | ForEach-Object { try { (Invoke-WebRequest -Method Post -Uri "https://staging.example.com.au/api/community-evidence" -UseBasicParsing).StatusCode } catch { [int]$_.Exception.Response.StatusCode } }
```

The `*.pages.dev` addresses are not on your zone, so zone WAF rules never apply to them. That is one reason the
in-code limits are the primary control.

## 3. Workers usage alert (recommended)

Go to **Notifications > Add > Workers / Pages usage** (wording varies by account) and set an alert at, for example,
80% of the plan's daily request allowance. Every proxied tile is one Function request.
