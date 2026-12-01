# Substriva data pipeline

Nothing in `data/` becomes public because software put it there.

## The stages

```
INDEXED  ->  SOURCE_CHECKED  ->  CANDIDATE_SOURCE  ->  CANDIDATE_CLAIM
         ->  REVIEWER_VERIFIED  ->  PUBLISHED
```

A crawler or a model may carry an item as far as `CANDIDATE_CLAIM`. The step to
`REVIEWER_VERIFIED` requires a named person and a timestamp, and both are stored
on the record permanently. The gate is defined once in
`src/evidence/pipeline.ts`, mirrored in `tools/pipeline.py`, and the test suite
fails the build if the two definitions drift.

## The files

| File | Holds | Public? |
| --- | --- | --- |
| `councils.json` | The canonical 79-council index. A node exists because the council exists. | yes |
| `source_checks.json` | Every search performed, **including the ones that found nothing**. | yes |
| `candidates.json` | Staging. Machine-proposed sources and claims awaiting a person. | no |
| `sources.json` | Retrieved documents with URL, publisher, date, retrieval time and content hash. | yes |
| `records.json` | Claims a person wrote after reading a source. | yes |
| `regeneration_projects.json` | Restoration projects, each with its own provenance. | yes |
| `woodchip_offers.json` | Material offers. A no-charge state needs evidence behind it. | yes |
| `woodchip_requests.json` | Projects that need material. | yes |
| `sponsors.json` | Commercial. Read by exactly one module and joined to nothing. | yes, labelled |
| `change_log.json` | Real changes only. An empty log renders no rail at all. | yes |
| `fixtures/` | Invented data for interface review. Every URL is on `.invalid`. | never |

## Why no-result rows matter

A `NO_RESULT` check is the difference between *we looked here and found nothing*
and *we never looked*. Delete those rows and the coverage surface silently
converts our own gaps into apparent gaps in the world, which is the single
failure this project exists to prevent.

`NO PUBLIC RECORD LOCATED` never means untreated, chemical-free, unsprayed,
concealed or well managed. It means our search of the listed sources did not
find a document, and the sources searched are listed next to the statement.

## Running it

```bash
# record a document a person has already decided is relevant
python3 tools/ingest_sources.py --url https://example.gov.au/plan.pdf \
    --publisher "Example City Council" --title "Weed Management Plan 2025-2028" \
    --source-type policy_document --published 2025-11-03 \
    --manager-id vic-kingston --subject weed_management

# record a search that found nothing
python3 tools/ingest_sources.py --url https://example.gov.au/environment \
    --manager-id vic-kingston --subject spray_notification --no-result

# a person reads the document and proposes the claim
python3 tools/promote.py --id cand-0001 --to CANDIDATE_CLAIM \
    --claim "The 2025-28 plan lists this reserve for spot treatment." \
    --claim-type treatment_program_published \
    --known "The plan names the reserve" \
    --unknown "The plan does not say whether treatment occurred"

# and takes responsibility for it
python3 tools/promote.py --id cand-0001 --to REVIEWER_VERIFIED --reviewer "A. Reviewer"
python3 tools/promote.py --id cand-0001 --to PUBLISHED --reviewer "A. Reviewer"

# then check the whole contract and regenerate the counts
npm run verify
```

The ingest tool checks `robots.txt` and treats an unreadable robots file as a
refusal. It does not crawl, spider, discover URLs, or work around logins,
paywalls, CAPTCHAs or rate limits. A `401`, `402` or `403` stops the run and
tells you to request the document through the proper channel.
