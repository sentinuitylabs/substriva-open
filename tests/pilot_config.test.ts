/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * First-pilot provisioning: config -> SQL -> a working organisation workspace, through the real migrations and
 * the real router. Also the refusals that stop incomplete or unlicensed configuration. SYNTHETIC DATA ONLY.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { openD1 } from './helpers/d1_sqlite';
import { markEnvironment } from './helpers/environment_marker';
import { buildPilotSql, type PilotConfig } from '../tools/institution/pilot_config';
import { handleInstitution } from '../src/institution/router';

const MIGRATIONS = ['0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
  '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity', '0009_source_versions_policies',
  '0010_council_workspace'].map((m) => `migrations/${m}.sql`);
const example = () => JSON.parse(readFileSync('config/staging/pilot.config.example.json', 'utf8')) as PilotConfig;
const template = () => JSON.parse(readFileSync('config/staging/pilot.config.template.json', 'utf8')) as PilotConfig;
const b64u = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');
interface Ws { organisation: unknown; user: { role: string }; pilot: { bbox: number[] }; imagery_status: string;
  imagery: { licence_basis: string; [k: string]: unknown }[] }

async function signIn(sub: string, team: string, aud: string) {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const kid = `k-pilot-config-${crypto.randomUUID()}`;          // fresh kid: the JWKS cache is per isolate
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid };
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: 'RS256', kid }));
  const p = b64u(JSON.stringify({ iss: team, aud: [aud], iat: now, exp: now + 300, sub, email: 'x@example-shire.example' }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return { token: `${h}.${p}.${b64u(new Uint8Array(sig))}`, jwk };
}

describe('pilot config -> SQL -> working workspace', () => {
  it('the synthetic example provisions organisation, extent, hosts, imagery and members that the router serves', async () => {
    const plan = await buildPilotSql(example());
    expect(plan.errors).toEqual([]);
    expect(plan.secretNames).toEqual(['ORGSECRET_ORG_EXAMPLE_SHIRE__GIS_TOKEN', 'ORGSECRET_ORG_EXAMPLE_SHIRE__ORTHO_KEY']);
    expect(plan.pendingMembers.join()).toContain('not.yet.signed.in@example-shire.example');
    expect(plan.sql).not.toMatch(/INSERT INTO org_gis_connections/);          // layers are connected by the ORG_ADMIN in /app
    expect(plan.sql).toMatch(/is_test_fixture.*\n?.*0, 'substriva:example-operator'/s);
    const db = openD1(MIGRATIONS);
    markEnvironment(db.raw, 'staging');
    db.raw.exec(plan.sql);
    const team = 'https://substriva-example.cloudflareaccess.com'; const aud = 'aud-pilot-config-test-0000000000';
    const { token, jwk } = await signIn('00000000-example-subject-0001', team, aud);
    const env = { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, BUILD_REF: 't', SUBSTRIVA_ENV: 'staging' };
    const res = await handleInstitution(new Request('https://staging.example/api/institution/workspace', { headers: { 'cf-access-jwt-assertion': token } }),
      env, { fetchJwks: async () => ({ keys: [jwk] }) });
    const ws = await res.json() as Ws;
    expect(res.status).toBe(200);
    expect(ws.organisation).toEqual({ id: 'org_example_shire', name: 'EXAMPLE SHIRE COUNCIL (fictional)', verified: true });
    expect(ws.user.role).toBe('ORG_ADMIN');
    expect(ws.pilot.bbox).toEqual([145.2137, -37.7792, 145.2159, -37.7779]);
    expect(ws.imagery_status).toBe('PROVIDER_CONFIGURED');
    expect(ws.imagery[0]).toMatchObject({ delivery: 'PROXY', native_gsd_m: 0.075, capture_date: '2026-03-12', positional_accuracy_m: null, test_fixture: false,
      tile_url: '/api/institution/imagery/img_example_ortho_2026/{z}/{x}/{y}' });
    expect(ws.imagery[0].licence_basis).toContain('Confirmed in writing by A. Example (fictional)');
    expect(JSON.stringify(ws)).not.toContain('ORGSECRET_');
    expect(JSON.stringify(ws)).not.toContain('tiles.example-aerial.example');
  });
  it('with no provider selected the workspace says so explicitly', async () => {
    const cfg = example();
    cfg.imagery = { provider_selected: false };
    cfg.access.team_domain = 'https://substriva-example-two.cloudflareaccess.com';   // own JWKS cache entry
    const plan = await buildPilotSql(cfg);
    expect(plan.errors).toEqual([]);
    expect(plan.sql).toContain('NO PROVIDER SELECTED');
    const db = openD1(MIGRATIONS);
    markEnvironment(db.raw, 'staging');
    db.raw.exec(plan.sql);
    const team = 'https://substriva-example-two.cloudflareaccess.com'; const aud = 'aud-pilot-config-test-0000000000';
    const { token, jwk } = await signIn('00000000-example-subject-0001', team, aud);
    const res = await handleInstitution(new Request('https://staging.example/api/institution/workspace', { headers: { 'cf-access-jwt-assertion': token } }),
      { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, SUBSTRIVA_ENV: 'staging' }, { fetchJwks: async () => ({ keys: [jwk] }) });
    const ws = await res.json() as Ws;
    expect([ws.imagery_status, ws.imagery.length]).toEqual(['NO_PROVIDER_SELECTED', 0]);
  });
});

describe('pilot config refusals (fail closed, nothing written)', () => {
  it('the untouched template is refused, naming each unfilled placeholder', async () => {
    const plan = await buildPilotSql(template());
    expect(plan.sql).toBe('');
    expect(plan.errors.some((e) => e.includes('placeholder not filled in at members[0].email'))).toBe(true);
    expect(plan.errors.some((e) => e.includes('placeholder not filled in at access.team_domain'))).toBe(true);
  });
  it('imagery without a written licence confirmation is refused', async () => {
    const cfg = example();
    if (cfg.imagery.provider_selected) (cfg.imagery as Record<string, unknown>).licence_confirmation = undefined;
    expect((await buildPilotSql(cfg)).errors.join()).toContain('written confirmation is required');
  });
  it('a licence that does not permit proxy display, or allows less browser caching, is refused for a PROXY source', async () => {
    const a = example(); if (a.imagery.provider_selected) a.imagery.licence_confirmation.permits_server_side_proxy_display = false;
    expect((await buildPilotSql(a)).errors.join()).toContain('does not permit server-side proxy display');
    const b = example(); if (b.imagery.provider_selected) b.imagery.licence_confirmation.permits_private_browser_cache_seconds = 600;
    expect((await buildPilotSql(b)).errors.join()).toContain('max-age=3600');
  });
  it('NOT_STATED capture date must be null; a stated accuracy needs its basis', async () => {
    const a = example(); if (a.imagery.provider_selected) a.imagery.capture_date_basis = 'NOT_STATED';
    expect((await buildPilotSql(a)).errors.join()).toContain('must be null when capture_date_basis is NOT_STATED');
    const b = example(); if (b.imagery.provider_selected) b.imagery.positional_accuracy_m = 0.2;
    expect((await buildPilotSql(b)).errors.join()).toContain('accuracy_basis');
  });
  it('a credential in the tile URL, or a secret name outside the organisation prefix, is refused', async () => {
    const a = example(); if (a.imagery.provider_selected) a.imagery.url_template += '?apikey=abc';
    expect((await buildPilotSql(a)).errors.join()).toContain('embeds a credential');
    const b = example(); if (b.imagery.provider_selected && b.imagery.credential) b.imagery.credential.secret_name = 'ORGSECRET_ORG_OTHER__KEY';
    expect((await buildPilotSql(b)).errors.join()).toContain('must start with ORGSECRET_ORG_EXAMPLE_SHIRE__');
  });
  it('a layer on a host that is not approved, an IP host, or a council-wide extent is refused', async () => {
    const a = example(); a.gis.layer_urls = ['https://gis.elsewhere.example/arcgis/rest/services/A/FeatureServer/0'];
    expect((await buildPilotSql(a)).errors.join()).toContain('is not in gis.allowed_hosts');
    const b = example(); b.gis.allowed_hosts = ['10.1.2.3'];
    expect((await buildPilotSql(b)).errors.join()).toContain('not acceptable');
    const c = example(); c.pilot.bbox = [144.9, -38.0, 145.5, -37.5];
    expect((await buildPilotSql(c)).errors.join()).toContain('not a council area');
  });
  it('an organisation without a recorded identity verification is refused', async () => {
    const a = example(); a.organisation.verification.method = '';
    expect((await buildPilotSql(a)).errors.join()).toContain('organisation.verification');
  });
});
