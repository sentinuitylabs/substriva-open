# Staging rollback

Staging is a separate Pages project (`substriva-staging`) with a separate D1 database (`<staging D1>`). No step below
touches production. Production is rolled back with `DEPLOY_INSTITUTIONAL.md` section 5, which is unchanged.

| Situation | Action | Time |
| --- | --- | --- |
| Bad staging deploy | **Workers & Pages > substriva-staging > Deployments**, open the previous deployment, then **Rollback to this deployment**. Or re-run the script from the previous commit. | 1 min |
| Shut the workspace off immediately | `npx wrangler pages secret delete ACCESS_AUD --project-name substriva-staging`. Every `/api/institution/*` returns 503 and `/app` returns 503, fail closed. The public pages keep working. Restore by re-running the script with `-AccessAud`. | 1 min |
| Lock out a person | Remove their email from the Access policy (immediate), and/or insert a row into `partner_identity_revocations` for their identity. | 1 min |
| Stop a council layer or imagery source | In `/app` the ORG_ADMIN revokes the layer, or insert a revocation row (`org_gis_connection_revocations` / `org_imagery_source_revocations`). Withdrawing the host approval (`org_allowed_hosts`) stops every connection on that host on the next request. | 1 min |
| Bad data or a bad migration in staging D1 | Before each `-Apply` that migrates a non-empty staging database, the script writes `deploy/staging/reports/staging-d1-backup-<stamp>.sql` and records a Time Travel bookmark in the report. Restore with `npx wrangler d1 time-travel restore <staging D1> --bookmark=<bookmark>`, or create a new empty staging D1 and re-run the script. | 5 min |
| Throw staging away completely | Delete the Pages project `substriva-staging`, the D1 database `<staging D1>`, the staging Access application, and the staging WAF rules. Nothing in production refers to any of them. | 5 min |
| Free-plan WAF rule (applies zone-wide) causes a production problem | **Security > Security rules**, then disable the `Community evidence uploads (all hosts)` rule. | 1 min |

There is no down-migration for migration 0010 or the bootstrap chain. Migrations are additive and the tables are
append-only. Restoring a bookmark or recreating the staging database is the rollback.
