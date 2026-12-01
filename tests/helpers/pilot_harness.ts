/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Shared harness for workspace API tests: real router, real migrations (0002-0010), RS256-signed Access JWTs,
 * synthetic pilot fixture (tests/fixtures/pilot/council.ts). ALL DATA IS SYNTHETIC TEST DATA.
 */
import { openD1 } from './d1_sqlite';
import { markEnvironment } from './environment_marker';
import { handleInstitution, type InstitutionEnv } from '../../src/institution/router';
import { IMAGERY_SECRET_NAME, IMAGERY_SECRET_VALUE, fixtureFetch, seedPilot } from '../fixtures/pilot/council';
import type { Fetcher } from '../../src/institution/remote';

export const MIGRATIONS = ['0002_community_evidence', '0003_partner_network', '0004_operator_work_log', '0005_admin_auth',
  '0006_sites_events', '0007_source_provenance_registry', '0008_managed_identity', '0009_source_versions_policies',
  '0010_council_workspace'].map((m) => `migrations/${m}.sql`);
export const TEAM = 'https://substriva-test.cloudflareaccess.com';
export const AUD = 'aud-test-0123456789abcdef0123';
export const ORIGIN = 'https://substriva.test';
export const NOW_MS = Date.parse('2026-10-06T01:00:00.000Z');
const NOW_S = Math.floor(NOW_MS / 1000);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const b64u = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');
let harnessCount = 0;

export async function pilotHarness(opts: { env?: Record<string, unknown>; fetchUpstream?: Fetcher; environment?: 'local' | 'staging' | null } = {}) {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  // A distinct key id per harness: identity.ts caches verified keys by id, as it should.
  // ...and a distinct Access team per harness, because unknown-key refreshes are throttled per team (30 s).
  const n = ++harnessCount;
  const kid = `harness-kid-${n}`;
  const team = n === 1 ? TEAM : `https://substriva-test-${n}.cloudflareaccess.com`;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid };
  const db = openD1(MIGRATIONS);
  seedPilot(db.raw, team, new Date(NOW_MS).toISOString());
  const environment = opts.environment === undefined ? 'local' : opts.environment;
  if (environment) markEnvironment(db.raw, environment);
  const env: InstitutionEnv = { PARTNERS_DB: db.d1, ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: AUD, BUILD_REF: 'test',
    ...(environment ? { SUBSTRIVA_ENV: environment } : {}), [IMAGERY_SECRET_NAME]: IMAGERY_SECRET_VALUE, ...(opts.env ?? {}) };
  const deps = { now: () => NOW_MS, fetchJwks: async () => ({ keys: [jwk] }), fetchUpstream: opts.fetchUpstream ?? fixtureFetch };
  async function token(user: string) {
    const h = b64u(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
    const p = b64u(JSON.stringify({ iss: team, aud: [AUD], iat: NOW_S - 5, exp: NOW_S + 600, sub: `sub-${user}`, email: `${user}@test.invalid` }));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64u(new Uint8Array(sig))}`;
  }
  async function raw(method: string, path: string, user: string | null, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN, ...headers };
    if (user) h['cf-access-jwt-assertion'] = await token(user);
    return handleInstitution(new Request(ORIGIN + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env, deps);
  }
  async function call(method: string, path: string, user: string | null, body?: unknown) {
    const res = await raw(method, path, user, body);
    const text = await res.text();
    let parsed: Json = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    return { status: res.status, text, headers: res.headers, body: parsed as Json };
  }
  return { call, raw, env, sql: db.raw, token };
}
