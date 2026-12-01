-- Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
-- This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
-- If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
-- TEMPLATE - provision ONE managed member of an existing, verified organisation.
-- Replace every <...> deliberately. Review, then run with:
--   npx wrangler d1 execute substriva-partners --remote --file <your-filled-copy>.sql
-- Never commit a filled copy. Never set password_hash for a managed member.
--
-- <SUBJECT> is the person's Cloudflare Access `sub` claim (stable id), NOT their
-- email. Obtain it from the Access audit log / the identity provider.

INSERT INTO partner_users (user_id, organisation_id, email, role, status, created_at, auth_method)
VALUES ('<usr_...>', '<org_...>', '<work email>', '<ORG_ADMIN|CONTRIBUTOR|REVIEWER|READ_ONLY>', 'ACTIVE',
        strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'MANAGED_ACCESS');

INSERT INTO partner_identities (identity_id, user_id, provider, issuer, subject, verified_email, bound_by, bound_at)
VALUES ('idn_<...>', '<usr_...>', 'CLOUDFLARE_ACCESS', 'https://<team>.cloudflareaccess.com', '<SUBJECT>',
        '<work email>', '<your admin reference>', strftime('%Y-%m-%dT%H:%M:%fZ','now'));

-- Publisher capability is separate, named and revocable (only if this person publishes):
-- INSERT INTO partner_publisher_grants (grant_id, user_id, organisation_id, granted_by, granted_at, actor_kind)
-- VALUES ('pgr_<...>', '<usr_...>', '<org_...>', '<your admin reference>', strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'HUMAN');
