# Partner data schema

Substriva V1 Beta — verified land-manager network

Migration: `migrations/0003_partner_network.sql`
Types: `src/partners/types.ts`
Seed registry: `data/partner_organisations.json` (generated, never hand-edited)

## Node states

Factual participation states. Nothing here expresses conduct.

| State | Displayed as |
|---|---|
| `UNCONTACTED` | Dormant |
| `INVITED` | Invitation sent |
| `IDENTITY_PENDING` | Identity check under way |
| `IDENTITY_VERIFIED` | Identity verified |
| `DATA_MAPPED` | Data mapped |
| `CONNECTED` | Data connection established |
| `LIVE_FEED` | Live authoritative feed |

Transitions advance one step at a time and never skip. Skipping is refused
rather than clamped: a caller trying to go from `INVITED` to `CONNECTED` has
lost track of an intermediate fact, and allowing it would publish a connection
that never happened.

`IDENTITY_VERIFIED` requires an administrator review. `CONNECTED` requires an
accepted record. `LIVE_FEED` requires a feed that has actually delivered.
Backwards movement is not a transition; withdrawal returns a node to
`UNCONTACTED`.

## `partner_organisations`

The reserved node for each organisation. Seeded from
`data/partner_organisations.json`, which `tools/build_partner_registry.py`
generates from council records and previously fetched, hashed sources.

Nullable contact fields are the design, not an oversight. A null with
`contact_status = NEEDS_VERIFICATION` is a true record of what Substriva has
checked. A plausible-looking address nobody confirmed is not.

Key columns:

| Column | Notes |
|---|---|
| `organisation_id` | `org-<slug>` |
| `organisation_slug` | identifier only, never a secret |
| `node_id` | `vic-lga-<lga>` for councils, `vic-<sector>-<name>` otherwise |
| `council_id` | links to the existing council registry; null for non-councils |
| `official_domain` | present only where derived from a verified retrieved source |
| `allowed_email_domains` | JSON array; empty means no account can be created |
| `contact_status` | `NEEDS_VERIFICATION` \| `VERIFIED` \| `UNREACHABLE` |
| `node_state` | as above |
| `verification_status` | `UNVERIFIED` \| `IDENTITY_PENDING` \| `IDENTITY_VERIFIED` \| `SUSPENDED` |
| `verification_notes` | internal; absent from every public projection |

Constraint: `verification_status = 'IDENTITY_VERIFIED'` requires `verified_by`,
`verified_at`, `verification_method` and `official_contact_source` all non-null.

### Provenance of the seeded registry

Of 109 organisations: 79 councils, 30 non-council public-land managers.
47 carry an `official_domain` derived from a source Substriva had already
fetched and hashed, each recording `official_domain_source`,
`source_url` and `source_checked_at`. The remaining 62 carry null and
`NEEDS_VERIFICATION`.

**No contact email is populated for any organisation.** Filling those is
`tools/verify_partner_contacts.py`, run with network access and a person
watching, which will not write an address it did not read off the
organisation's own domain and will never write a named individual's address.

## `partner_users`

One row per individual. `email` is `UNIQUE` across the whole table, which is
structurally what prevents a shared council login existing.

`password_hash` is the only credential column and is constrained to
`LIKE 'pbkdf2$sha256$%'`. There is no `password` column in this file and the
test suite asserts there never will be. An `ACTIVE` account must have a hash;
an `INVITED` one has not set a password yet.

Roles: `ORG_ADMIN`, `CONTRIBUTOR`, `REVIEWER`, `READ_ONLY`.
Statuses: `INVITED`, `ACTIVE`, `SUSPENDED`.

## `partner_invitations`

`token_hash` only, `UNIQUE`. Plus `issued_to_email`, `intended_role`,
`issued_by`, `issued_at`, `expires_at`, `redeemed_at`, `redeemed_by`,
`revoked_at`, `revoked_by`. Constraint: `expires_at > issued_at`.

## `partner_sessions`

Hashed bearer tokens with `expires_at`, `revoked_at` and a `security_context`
string. Sessions are rows so they can be revoked server-side.

## `partner_api_credentials`

`key_id` unique, `secret_hash` stored, `organisation_id` a foreign key. The
foreign key is the scope: a credential belongs to exactly one organisation and
the endpoint re-derives the organisation from this row.

## `partner_submissions`

Append-only versioned records.

| Column | Notes |
|---|---|
| `record_key` | stable across versions |
| `record_version` | starts at 1, increments by 1 |
| `supersedes_version` | `record_version - 1`, or null at v1 |
| `provenance_class` | constrained to `LAND_MANAGER_SUPPLIED` |
| `stage` | `DRAFT` → `SUBMITTED` → `VALIDATION` → `REVIEW` → `PUBLISHED`, or `WITHDRAWN` |
| `fields` | JSON map of field name to `{state, value}` |

Constraints: `UNIQUE (record_key, record_version)`;
`record_version = 1 OR supersedes_version = record_version - 1`;
`record_version <> 1 OR supersedes_version IS NULL`;
`stage <> 'PUBLISHED' OR (reviewed_by IS NOT NULL AND published_at IS NOT NULL)`.

A correction inserts a new row. Nothing overwrites, nothing deletes. There is
no `DELETE FROM partner_submissions` anywhere in `functions/`.

## Field states

Every contributed field carries its own epistemic state:

| State | Means |
|---|---|
| `KNOWN` | the organisation supplied a value |
| `NOT_APPLICABLE` | the field does not apply to this activity |
| `UNKNOWN` | the organisation does not know |
| `NOT_SUPPLIED` | the organisation did not tell us |

`UNKNOWN` and `NOT_SUPPLIED` are kept apart on purpose. A field that is not
`KNOWN` cannot carry a value, and validation rejects any attempt to give it
one.

`renderFieldForPublic()` returns null for anything not `KNOWN`.
`describeUnsuppliedField()` produces the fallback, and every sentence it can
produce describes the state of the *record*:

> The organisation did not supply this field.
> The organisation recorded this as unknown to it.
> The organisation recorded this as not applicable to this activity.

None of them describes the state of the land. That is the whole reason they are
safe to publish beside a blank field.

**No product supplied is not no chemical used. No record supplied is not no
treatment occurred.** There is no code path that converts the second column
into the third.

## Evidence classes

`LAND_MANAGER_SUPPLIED`, `COMMUNITY_OBSERVATION`, `SUBSTRIVA_RESEARCH`,
`THIRD_PARTY_PUBLIC_RECORD`. These stay distinct in storage and in display. A
partner submission is constrained to the first and cannot claim any other.

Partner endpoints touch no community evidence or correction table, and the test
suite asserts it.

## Manager attribution

An organisation node has **no** parcel field and **no** geometry field. It
cannot hold a management claim.

Council nodes may be positioned within an LGA polygon as geographic context.
The disclaimer travels with the figure:

> Council nodes represent organisational participation in Substriva. Council
> boundaries are geographic context and do not imply that the council manages
> every parcel within that boundary.

Parks Victoria, Melbourne Water, VicTrack, catchment authorities and transport
land managers are single institutional nodes connected to managed estate where
an authoritative manager relationship is known — never scattered as
council-like points.

## `partner_audit_log`

`audit_id`, `actor_user_id`, `organisation_id`, `action`, `record_id`,
`timestamp`, `security_context`, `before_version`, `after_version`.
Append-only, private.

## `partner_outreach_log`

Separate from audit because it records what Substriva did to an organisation,
not what a user did inside one. Channel, direction, timestamp, who logged it,
summary.
