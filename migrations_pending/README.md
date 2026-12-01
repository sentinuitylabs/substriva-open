# Pending production migrations - NOT YET NUMBERED

These files are deliberately OUTSIDE `migrations_live/`, because
`wrangler d1 migrations apply` applies every `.sql` file in that directory.

Production history ends at `migrations_live/0003_source_provenance_registry.sql`
in the supplied tree, but a `0004_research_provenance.sql` may already have been
applied remotely. Do not number these files until the remote list is confirmed:

    npx wrangler d1 migrations list substriva-partners --remote --config wrangler.migrations.toml

Then copy (do not rename history) each file into `migrations_live/` as the next
free number, in this order:

1. managed_identity.PROVISIONAL.sql          (== migrations/0008_managed_identity.sql)
2. source_versions_policies.PROVISIONAL.sql  (== migrations/0009_source_versions_policies.sql)
3. council_workspace.PROVISIONAL.sql        (== migrations/0010_council_workspace.sql; additive only;
   tests/workspace.test.ts asserts byte identity)

Each file is byte-identical to its bootstrap twin; tests/managed_identity_sql.py
and tests/source_versions_sql.py assert that and prove both chains.
