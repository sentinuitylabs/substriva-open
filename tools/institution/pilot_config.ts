/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * First-pilot provisioning: one reviewed JSON file -> one reviewed SQL file. No architecture change is needed to
 * connect the first real council: this is configuration, validated by the SAME functions the running system uses
 * (host rules, ArcGIS layer URL rules, imagery-source rules, the per-organisation secret prefix).
 *
 *   npm run pilot:sql -- config/staging/pilot.config.json deploy/staging/out/pilot.sql
 *
 * What it will not do:
 *   - invent imagery metadata. Unknown values must be written as null with basis NOT_STATED.
 *   - register imagery without a recorded licence confirmation (who, role, date, document).
 *   - accept a credential VALUE. Only a secret NAME; the value is set with `wrangler pages secret put`.
 *   - provision a person without their Access sign-in subject (from their own refusal page).
 *   - insert GIS connections: the council's ORG_ADMIN connects layers in /app so the layer's own CRS and fields
 *     are read and recorded at that moment.
 *   - mark anything as a test fixture. is_test_fixture is always 0 here.
 */
import { checkRemoteUrl, hostIsAcceptable, orgSecretPrefix } from '../../src/institution/remote';
import { parseArcgisLayerUrl } from '../../src/institution/gis';
import { validateImagerySource, type ImagerySourceRow } from '../../src/institution/imagery';
import { Refusal } from '../../src/institution/identity';

export interface PilotConfig {
  operator: string;
  provisioned_at?: string;
  access: { team_domain: string };
  organisation: {
    id: string; name: string; slug: string; type: string; lga_name?: string | null; official_domain?: string | null;
    official_website?: string | null; verification: { verified_by: string; verified_at: string; method: string; official_contact_source: string };
  };
  pilot: { name: string; bbox: [number, number, number, number] };
  gis: { allowed_hosts: string[]; layer_urls: string[]; credential_secret_name?: string | null };
  imagery: ImageryConfig;
  members: MemberConfig[];
}
export type ImageryConfig = { provider_selected: false; note?: string } | {
  provider_selected: true; source_id: string; label: string; provider: string;
  service_type: 'XYZ' | 'WMTS_REST_WEBMERCATOR' | 'ARCGIS_TILE_WEBMERCATOR'; url_template: string; access_mode: 'PROXY' | 'PUBLIC_DIRECT';
  credential: null | { secret_name: string; placement: 'HEADER' | 'QUERY'; name: string; prefix?: string | null };
  tile_min_zoom: number; tile_max_zoom: number; native_gsd_m: number | null;
  capture_date: string | null; capture_date_basis: 'PROVIDER_METADATA' | 'LICENCE_DOCUMENT' | 'NOT_STATED';
  positional_accuracy_m: number | null; accuracy_basis: string | null; source_crs: string | null;
  horizontal_datum: 'GDA2020' | 'GDA94' | 'WGS84_UNSPECIFIED_REALISATION' | null;
  coverage: [number, number, number, number] | null; attribution: string; licence_basis: string; limitations: string[];
  licence_confirmation: { confirmed_by: string; role: string; date: string; document_ref: string; permits_server_side_proxy_display: boolean; permits_private_browser_cache_seconds: number };
};
export interface MemberConfig { email: string; role: 'ORG_ADMIN' | 'CONTRIBUTOR' | 'REVIEWER' | 'READ_ONLY'; access_subject: string | null; publisher?: boolean }

export interface PilotPlan { sql: string; summary: string[]; pendingMembers: string[]; secretNames: string[]; errors: string[] }

const q = (v: unknown): string => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NULL') : `'${String(v).replace(/'/g, "''")}'`);
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const isoTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const nonEmpty = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
async function shortHash(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildPilotSql(cfg: PilotConfig): Promise<PilotPlan> {
  const errors: string[] = [];
  const err = (m: string) => errors.push(m);
  const summary: string[] = [];
  const pendingMembers: string[] = [];
  const secretNames: string[] = [];
  // Any "<...>" left from the template is an unfilled placeholder: refuse, naming where it is.
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string' && /<[^>]*>/.test(v)) err(`placeholder not filled in at ${path}: ${v}`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!k.startsWith('_')) walk(x, path ? `${path}.${k}` : k);
  };
  walk(cfg, '');
  const at = cfg.provisioned_at ?? new Date().toISOString();
  if (!isoTime.test(at)) err('provisioned_at must be an ISO UTC timestamp');
  if (!nonEmpty(cfg.operator) || !/^substriva:/.test(cfg.operator)) err('operator must name the Substriva person, e.g. "substriva:zaak"');
  const team = String(cfg.access?.team_domain ?? '').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)) err('access.team_domain must be https://<team>.cloudflareaccess.com (the issuer of sign-in tokens)');

  // ---------------------------------------------------------------- organisation
  const o = cfg.organisation;
  if (!/^org_[a-z0-9_]{3,60}$/.test(o?.id ?? '')) err('organisation.id must match org_[a-z0-9_]+');
  if (!nonEmpty(o?.name)) err('organisation.name is required');
  if (!/^[a-z0-9][a-z0-9-]{2,79}$/.test(o?.slug ?? '')) err('organisation.slug must be lower-case words joined by hyphens');
  if (!nonEmpty(o?.type)) err('organisation.type is required (e.g. COUNCIL)');
  const v = o?.verification;
  if (!v || !nonEmpty(v.verified_by) || !isoTime.test(v.verified_at ?? '') || !nonEmpty(v.method) || !nonEmpty(v.official_contact_source)) {
    err('organisation.verification needs verified_by, verified_at (ISO UTC), method and official_contact_source (who confirmed this is really the council, and how)');
  }

  // ---------------------------------------------------------------- pilot extent
  const b = cfg.pilot?.bbox;
  if (!nonEmpty(cfg.pilot?.name)) err('pilot.name is required');
  if (!Array.isArray(b) || b.length !== 4 || b.some((n) => typeof n !== 'number' || !Number.isFinite(n))) err('pilot.bbox must be [west, south, east, north] in decimal degrees');
  else {
    const [w, s, e, n] = b;
    if (!(w < e && s < n) || w < 96 || e > 169 || s < -56 || n > -8) err('pilot.bbox must be a valid Australian lon/lat box (west < east, south < north)');
    if (e - w > 0.2 || n - s > 0.2) err('pilot.bbox is larger than about 20 km: a pilot is one reserve, not a council area');
  }

  // ---------------------------------------------------------------- GIS hosts and layers
  const gisHosts = (cfg.gis?.allowed_hosts ?? []).map((h) => String(h).trim().toLowerCase());
  if (gisHosts.length === 0) err('gis.allowed_hosts needs the council GIS hostname(s), exact names only');
  for (const h of gisHosts) if (!hostIsAcceptable(h)) err(`gis host ${h} is not acceptable (no IPs, internal names, wildcards or ports)`);
  for (const raw of cfg.gis?.layer_urls ?? []) {
    try {
      const p = parseArcgisLayerUrl(raw);
      if (!gisHosts.includes(p.url.hostname)) err(`layer ${raw}: host ${p.url.hostname} is not in gis.allowed_hosts`);
      summary.push(`GIS layer to connect in /app by the ORG_ADMIN: ${p.layerUrl} (${p.kind})`);
    } catch (e) { err(`layer ${raw}: ${e instanceof Refusal ? e.code : 'invalid'}`); }
  }
  const prefix = /^org_[a-z0-9_]+$/.test(o?.id ?? '') ? orgSecretPrefix(o.id) : 'ORGSECRET_';
  if (cfg.gis?.credential_secret_name) {
    if (!cfg.gis.credential_secret_name.startsWith(prefix) || !/^[A-Z0-9_]+$/.test(cfg.gis.credential_secret_name)) err(`gis.credential_secret_name must start with ${prefix}`);
    else secretNames.push(cfg.gis.credential_secret_name);
  }

  // ---------------------------------------------------------------- imagery
  const img = cfg.imagery;
  let imageryHost: string | null = null;
  let imageryRow: ImagerySourceRow | null = null;
  if (!img || img.provider_selected !== true) {
    summary.push('IMAGERY: no provider selected. The workspace will say "No imagery provider has been selected" and draw geometry on a plain background.');
  } else {
    try { imageryHost = checkRemoteUrl(img.url_template.replace(/\{[A-Za-z]+\}/g, '0')).hostname; } catch { err('imagery.url_template is not an acceptable https URL'); }
    const lc = img.licence_confirmation;
    if (!lc || !nonEmpty(lc.confirmed_by) || !nonEmpty(lc.role) || !isoDate.test(lc.date ?? '') || !nonEmpty(lc.document_ref)) {
      err('imagery.licence_confirmation needs confirmed_by, role, date (YYYY-MM-DD) and document_ref: written confirmation is required before registering imagery');
    } else if (lc.permits_server_side_proxy_display !== true && img.access_mode === 'PROXY') {
      err('imagery: the licence confirmation does not permit server-side proxy display; a PROXY source cannot be registered');
    }
    if (img.access_mode === 'PROXY' && lc && lc.permits_private_browser_cache_seconds < 3600) {
      err('imagery: tiles are served with Cache-Control private, max-age=3600; the confirmed licence allows less. Lower it in code first, or confirm 3600 s.');
    }
    if (img.capture_date_basis === 'NOT_STATED' && img.capture_date !== null) err('imagery.capture_date must be null when capture_date_basis is NOT_STATED');
    if (img.capture_date !== null && !isoDate.test(img.capture_date)) err('imagery.capture_date must be YYYY-MM-DD or null');
    if (img.positional_accuracy_m !== null && !nonEmpty(img.accuracy_basis)) err('imagery.accuracy_basis must say where the stated accuracy comes from');
    if (!/^img_[a-z0-9_]{3,60}$/.test(img.source_id ?? '')) err('imagery.source_id must match img_[a-z0-9_]+');
    if (img.credential) {
      if (img.access_mode !== 'PROXY') err('imagery: a credential requires access_mode PROXY');
      if (!img.credential.secret_name?.startsWith(prefix) || !/^[A-Z0-9_]+$/.test(img.credential.secret_name)) err(`imagery.credential.secret_name must start with ${prefix}`);
      else secretNames.push(img.credential.secret_name);
    }
    const licenceBasis = lc ? `${img.licence_basis.trim()} Confirmed in writing by ${lc.confirmed_by} (${lc.role}) on ${lc.date}; ref ${lc.document_ref}.` : img.licence_basis;
    imageryRow = {
      source_id: img.source_id, organisation_id: o?.id, label: img.label, provider: img.provider, service_type: img.service_type,
      url_template: img.url_template, access_mode: img.access_mode, credential_secret_ref: img.credential?.secret_name ?? null,
      credential_placement: img.credential?.placement ?? null, credential_name: img.credential?.name ?? null, credential_prefix: img.credential?.prefix ?? null,
      tile_min_zoom: img.tile_min_zoom, tile_max_zoom: img.tile_max_zoom, native_gsd_m: img.native_gsd_m, capture_date: img.capture_date,
      capture_date_basis: img.capture_date_basis, positional_accuracy_m: img.positional_accuracy_m, accuracy_basis: img.accuracy_basis,
      source_crs: img.source_crs, horizontal_datum: img.horizontal_datum,
      coverage_west: img.coverage?.[0] ?? null, coverage_south: img.coverage?.[1] ?? null, coverage_east: img.coverage?.[2] ?? null, coverage_north: img.coverage?.[3] ?? null,
      attribution: img.attribution, licence_basis: licenceBasis, limitations: JSON.stringify(img.limitations ?? []), is_test_fixture: 0,
    };
    const checked = validateImagerySource(imageryRow, true);
    if (!checked.ok) err(`imagery: ${checked.reason}`);
    if (img.credential?.placement === 'HEADER' && !/^[A-Za-z0-9_-]{1,40}$/.test(img.credential.name)) err('imagery.credential.name must be a plain header name');
    summary.push(`IMAGERY: ${img.provider} - ${img.label}; native ${img.native_gsd_m ?? 'NOT STATED'} m/px; captured ${img.capture_date ?? 'NOT STATED'} (${img.capture_date_basis}); accuracy ${img.positional_accuracy_m ?? 'NOT STATED'}; ${img.access_mode}`);
  }

  // ---------------------------------------------------------------- members
  const roles = new Set(['ORG_ADMIN', 'CONTRIBUTOR', 'REVIEWER', 'READ_ONLY']);
  const emails = new Set<string>();
  if (!Array.isArray(cfg.members) || cfg.members.length === 0) err('members: at least one person (the first land-manager test user)');
  const memberSql: string[] = [];
  for (const m of cfg.members ?? []) {
    const email = String(m.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err(`member email ${m.email} is invalid`); continue; }
    if (emails.has(email)) { err(`member ${email} listed twice`); continue; }
    emails.add(email);
    if (!roles.has(m.role)) { err(`member ${email}: role must be one of ${[...roles].join(', ')}`); continue; }
    if (!nonEmpty(m.access_subject)) { pendingMembers.push(`${email} (${m.role}): needs their sign-in subject - ask them to open /app once and send the "Sign-in subject" shown`); continue; }
    const h = await shortHash(`${o?.id}|${email}`);
    const userId = `usr_${h}`; const identityId = `idn_${h}`;
    memberSql.push(
      `INSERT INTO partner_users (user_id, organisation_id, email, role, status, created_at, auth_method) VALUES (${q(userId)}, ${q(o?.id)}, ${q(email)}, ${q(m.role)}, 'ACTIVE', ${q(at)}, 'MANAGED_ACCESS');`,
      `INSERT INTO partner_identities (identity_id, user_id, provider, issuer, subject, verified_email, bound_by, bound_at) VALUES (${q(identityId)}, ${q(userId)}, 'CLOUDFLARE_ACCESS', ${q(team)}, ${q(m.access_subject!.trim())}, ${q(email)}, ${q(cfg.operator)}, ${q(at)});`,
    );
    if (m.publisher) memberSql.push(`INSERT INTO partner_publisher_grants (grant_id, user_id, organisation_id, granted_by, granted_at, actor_kind) VALUES (${q(`pgr_${h}`)}, ${q(userId)}, ${q(o?.id)}, ${q(cfg.operator)}, ${q(at)}, 'HUMAN');`);
    summary.push(`MEMBER: ${email} as ${m.role}${m.publisher ? ' + publisher grant' : ''}`);
  }

  if (errors.length) return { sql: '', summary, pendingMembers, secretNames, errors };

  const lines: string[] = [
    `-- Substriva pilot provisioning for ${o.name} (${o.id}). GENERATED by tools/institution/pilot_config.ts at ${at}.`,
    `-- Operator: ${cfg.operator}. Review every line before applying. Apply ONCE; tables are append-only.`,
    '-- Apply to STAGING with: deploy/staging/Deploy-SubstrivaStaging.ps1 ... -Apply -PilotSqlFile <this file>',
    '',
    '-- 1. Organisation (identity verified by a named person, recorded)',
    `INSERT INTO partner_organisations (organisation_id, organisation_name, organisation_type, organisation_slug, node_id, lga_name, official_domain, official_website,
  contact_status, node_state, verification_status, verified_by, verified_at, verification_method, official_contact_source, created_at)
VALUES (${q(o.id)}, ${q(o.name)}, ${q(o.type)}, ${q(o.slug)}, ${q(`node_${o.id.slice(4)}`)}, ${q(o.lga_name ?? null)}, ${q(o.official_domain ?? null)}, ${q(o.official_website ?? null)},
  'VERIFIED', 'IDENTITY_VERIFIED', 'IDENTITY_VERIFIED', ${q(v.verified_by)}, ${q(v.verified_at)}, ${q(v.method)}, ${q(v.official_contact_source)}, ${q(at)});`,
    '',
    '-- 2. Pilot extent (one reserve)',
    `INSERT INTO org_workspaces (organisation_id, pilot_name, bbox_west, bbox_south, bbox_east, bbox_north, configured_by, configured_at)
VALUES (${q(o.id)}, ${q(cfg.pilot.name)}, ${b.map(q).join(', ')}, ${q(cfg.operator)}, ${q(at)});`,
    '',
    '-- 3. Hosts Substriva approves for this organisation (exact names)',
    ...gisHosts.map((h) => `INSERT INTO org_allowed_hosts (organisation_id, hostname, purpose, approved_by, approved_at, note) VALUES (${q(o.id)}, ${q(h)}, 'GIS', ${q(cfg.operator)}, ${q(at)}, 'Council GIS (read-only layers)');`),
  ];
  if (imageryRow && imageryHost) {
    const r = imageryRow;
    lines.push(`INSERT INTO org_allowed_hosts (organisation_id, hostname, purpose, approved_by, approved_at, note) VALUES (${q(o.id)}, ${q(imageryHost)}, 'IMAGERY', ${q(cfg.operator)}, ${q(at)}, ${q(`Imagery: ${r.provider}`)});`,
      '', '-- 4. Imagery source (credential referenced by secret NAME only; value set with wrangler pages secret put)',
      `INSERT INTO org_imagery_sources (source_id, organisation_id, label, provider, service_type, url_template, access_mode, credential_secret_ref,
  credential_placement, credential_name, credential_prefix, tile_min_zoom, tile_max_zoom, native_gsd_m, capture_date, capture_date_basis,
  positional_accuracy_m, accuracy_basis, source_crs, horizontal_datum, coverage_west, coverage_south, coverage_east, coverage_north,
  attribution, licence_basis, limitations, is_test_fixture, registered_by, registered_at)
VALUES (${[r.source_id, r.organisation_id, r.label, r.provider, r.service_type, r.url_template, r.access_mode, r.credential_secret_ref, r.credential_placement,
  r.credential_name, r.credential_prefix, r.tile_min_zoom, r.tile_max_zoom, r.native_gsd_m, r.capture_date, r.capture_date_basis, r.positional_accuracy_m,
  r.accuracy_basis, r.source_crs, r.horizontal_datum, r.coverage_west, r.coverage_south, r.coverage_east, r.coverage_north, r.attribution, r.licence_basis,
  r.limitations].map(q).join(', ')}, 0, ${q(cfg.operator)}, ${q(at)});`);
  } else lines.push('', '-- 4. Imagery: NO PROVIDER SELECTED. Nothing registered; the workspace says so.');
  lines.push('', '-- 5. Members (identity = Access issuer + subject; email is audit metadata only)', ...(memberSql.length ? memberSql : ['-- (none ready: see pending members in the generator output)']));
  if (pendingMembers.length) lines.push('', ...pendingMembers.map((p) => `-- PENDING: ${p}`));
  lines.push('', '-- 6. GIS layers are NOT inserted here. The ORG_ADMIN connects them in /app ("Connect a council layer").', '');
  return { sql: lines.join('\n'), summary, pendingMembers, secretNames, errors };
}
