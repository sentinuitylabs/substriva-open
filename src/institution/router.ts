/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * HTTP boundary for institutional (authenticated) and public registry routes.
 *
 * Institutional routes: /api/institution/*  - Access JWT verified here, always,
 *   even behind a Cloudflare Access application (defence in depth: a preview
 *   hostname or a mis-scoped Access policy still gets no data). No CORS headers,
 *   no-store, same-origin enforced for writes. Missing configuration fails closed.
 * Public routes: /api/sources, /api/coverage, /api/public/events - cacheable,
 *   read-only, wildcard CORS is acceptable because nothing private is reachable.
 */
import { accessConfigFrom, Refusal, resolvePrincipal, verifyAccessJwt, type D1Like, type JwksFetcher } from './identity';
import { coveragePayload, listPublicEvents, sourcesPayload } from './public';
import { TenantScope, type EventDraft } from './tenant';
import { WorkspaceScope } from './workspace';
import type { Fetcher } from './remote';
import { deploymentHealth, enforceRateLimit, institutionLimitClass, requireEnvironmentMarker } from './guards';

export interface InstitutionEnv {
  PARTNERS_DB?: D1Like;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  BUILD_REF?: string;
  /** 'staging' | 'production' | 'local'. When set, the bound D1 must carry the same environment marker. */
  SUBSTRIVA_ENV?: string;
  /** 'true' on staging: a missing rate-limit binding fails closed. */
  RATE_LIMITS_REQUIRED?: string;
  /** Organisation credentials are deployment secrets named ORGSECRET_<ORG>__*; read by name only. */
  [secret: string]: unknown;
}
/** fetchUpstream is injectable for tests; production uses the platform fetch. */
export interface Deps { now?: () => number; fetchJwks?: JwksFetcher; fetchUpstream?: Fetcher }

const MAX_JSON_BODY = 64_000;
const MAX_UPLOAD_BODY = 1_200_000;

const PRIVATE_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
                          'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
const PUBLIC_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300',
                         'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' };

const json = (body: unknown, status: number, headers: Record<string, string>) =>
  new Response(JSON.stringify(body, null, 2), { status, headers });

function ledgerError(error: unknown): Refusal | null {
  const message = error instanceof Error ? error.message : String(error);
  if (/publisher|reviewed by the person|immutable|append-only|CHECK constraint|UNIQUE constraint|FOREIGN KEY|same site/i.test(message)) {
    return new Refusal(409, 'LEDGER_CONSTRAINT', message.replace(/^.*?:\s*/, '').slice(0, 200));
  }
  return null;
}

/** Read at most `limit` bytes. A chunked body (no Content-Length) is cut off at the cap, never buffered whole. */
async function readCapped(request: Request, limit: number): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); throw new Refusal(413, 'BODY_TOO_LARGE'); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(all);
}

async function body(request: Request, limit = MAX_JSON_BODY): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > limit) throw new Refusal(413, 'BODY_TOO_LARGE');
  const text = await readCapped(request, limit);
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as Record<string, unknown>;
  } catch { throw new Refusal(400, 'INVALID_JSON'); }
}

export async function handleInstitution(request: Request, env: InstitutionEnv, deps: Deps = {}): Promise<Response> {
  let identityReference: { issuer: string; subject: string; email: string | null } | undefined;
  try {
    const url = new URL(request.url);
    // Unauthenticated deployment health: booleans only (see guards.ts). Used by the staging deploy check.
    if (request.method === 'GET' && url.pathname.replace(/\/+$/, '') === '/api/institution/health') {
      return json(await deploymentHealth(env as Record<string, unknown>, env.PARTNERS_DB), 200, PRIVATE_HEADERS);
    }
    if (!env.PARTNERS_DB) throw new Refusal(503, 'EXTERNAL_CONFIGURATION_REQUIRED', 'PARTNERS_DB binding absent');
    await requireEnvironmentMarker(env as Record<string, unknown>, env.PARTNERS_DB, deps.now?.());
    const config = accessConfigFrom(env as Record<string, unknown>);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      if (request.headers.get('origin') !== url.origin) throw new Refusal(403, 'CROSS_ORIGIN_REFUSED');
    }
    const claims = await verifyAccessJwt(request.headers.get('cf-access-jwt-assertion'), config,
      { now: deps.now?.(), fetchJwks: deps.fetchJwks });
    // The person's own verified sign-in reference. Returned ONLY with UNKNOWN_PRINCIPAL, to the person
    // themselves, so Substriva can provision them from (issuer, subject) without guessing from an email.
    identityReference = { issuer: claims.iss, subject: claims.sub, email: claims.email };
    const principal = await resolvePrincipal(env.PARTNERS_DB, claims);
    identityReference = undefined;
    const nowIso = () => new Date(deps.now?.() ?? Date.now()).toISOString();
    const scope = new TenantScope(env.PARTNERS_DB, principal, env.BUILD_REF ?? 'unknown', nowIso);
    const work = new WorkspaceScope(env.PARTNERS_DB, principal, env as Record<string, unknown>,
      deps.fetchUpstream ?? ((input, init) => fetch(input, init)), nowIso, env.BUILD_REF ?? 'unknown');

    const path = url.pathname.replace(/^\/api\/institution\/?/, '').split('/').filter(Boolean);
    const [a, b, c, d, e2] = path;
    const m = request.method;
    // Per-person, per-function limits (guards.ts). Applied after identity, before any work.
    await enforceRateLimit(env as Record<string, unknown>, institutionLimitClass(m, path), principal.userId);
    let result: unknown;
    if (m === 'GET' && a === 'me' && !b) {
      result = { user_id: principal.userId, organisation_id: principal.organisationId,
                 organisation_name: principal.organisationName, role: principal.role, email: principal.verifiedEmail,
                 capabilities: principal.capabilities, can_publish: principal.canPublish };
    }
    // ---- council pilot workspace (src/institution/workspace.ts) ----
    else if (m === 'GET' && a === 'workspace' && !b) result = await work.workspace();
    else if (m === 'GET' && a === 'imagery' && b && c && d && e2 && path.length === 5) {
      return await work.imageryTile(b, c, d, e2);                 // binary tile, same-origin, org-scoped
    }
    else if (a === 'connections' && !b && m === 'GET') result = await work.listConnections();
    else if (a === 'connections' && b === 'arcgis' && !c && m === 'POST') result = await work.createArcgisConnection(await body(request));
    else if (a === 'connections' && b === 'geojson' && !c && m === 'POST') result = await work.createSnapshotConnection(await body(request, MAX_UPLOAD_BODY));
    else if (a === 'connections' && b && c === 'revoke' && !d && m === 'POST') result = await work.revokeConnection(b, (await body(request)).reason);
    else if (a === 'connections' && b && c === 'features' && !d && m === 'GET') result = await work.features(b, url.searchParams.get('bbox'));
    else if (a === 'sites' && b === 'from-feature' && !c && m === 'POST') result = await work.siteFromFeature(await body(request));
    else if (a === 'sites' && b && c === 'evidence' && !d && m === 'GET') result = await work.siteEvidence(b); else if (a === 'sites' && !b && m === 'GET') result = await scope.listSites();
    else if (a === 'sites' && !b && m === 'POST') {
      const x = await body(request);           // any organisation_id in x is never read
      result = await scope.createSite({ slug: String(x.slug ?? ''), name: String(x.name ?? ''),
        site_kind: String(x.site_kind ?? ''), lga_context: (x.lga_context as string) ?? null });
    } else if (a === 'sites' && b && !c && m === 'GET') result = await scope.getSite(b);
    else if (a === 'submissions' && !b && m === 'GET') result = await scope.listSubmissions();
    else if (a === 'submissions' && !b && m === 'POST') result = await scope.submit((await body(request)) as unknown as EventDraft);
    else if (a === 'submissions' && b && !c && m === 'GET') result = await scope.getSubmission(b);
    else if (a === 'submissions' && b && c === 'review' && m === 'POST') {
      const x = await body(request);
      if (x.decision !== 'APPROVE' && x.decision !== 'REJECT') throw new Refusal(422, 'DECISION_REQUIRED');
      result = await scope.review(b, x.decision);
    } else if (a === 'submissions' && b && c === 'publish' && m === 'POST') result = await scope.publish(b);
    else if (a === 'records' && b && c === 'versions' && m === 'POST') result = await scope.submit((await body(request)) as unknown as EventDraft, b);
    else if (a === 'audit' && m === 'GET') result = await scope.auditTrail(url.searchParams.get('record_id') ?? undefined);
    else if (a === 'export' && b === 'workspace' && !c && m === 'GET') {
      const out = await work.exportWorkspace(url.searchParams.get('format'));
      return new Response(out.body, { status: 200, headers: { ...PRIVATE_HEADERS, 'content-type': out.contentType,
        'content-disposition': `attachment; filename="${out.filename}"` } });
    }
    else if (a === 'export' && b && !c && m === 'GET') result = await scope.exportRecord(b);
    else if (a === 'parcels' && !b && m === 'GET') result = await work.parcels(url.searchParams.get('q'));
    else if (a === 'parcels' && b === 'at' && !c && m === 'GET') result = await work.parcelAt(url.searchParams.get('lon'), url.searchParams.get('lat'));
    else if (a === 'addresses' && !b && m === 'GET') result = await work.addressSearch(url.searchParams.get('q'));
    else throw new Refusal(404, 'NOT_FOUND');
    return json(result, m === 'POST' ? 201 : 200, PRIVATE_HEADERS);
  } catch (error) {
    const refusal = error instanceof Refusal ? error : ledgerError(error);
    if (refusal) {
      const headers = refusal.status === 429 ? { ...PRIVATE_HEADERS, 'retry-after': '10' } : PRIVATE_HEADERS;
      return json({ error: refusal.code, detail: refusal.message !== refusal.code ? refusal.message : undefined,
                    identity_reference: refusal.code === 'UNKNOWN_PRINCIPAL' ? identityReference : undefined }, refusal.status, headers);
    }
    return json({ error: 'INTERNAL_ERROR' }, 500, PRIVATE_HEADERS);
  }
}

export async function handlePublic(kind: 'sources' | 'coverage' | 'events', request: Request, env: InstitutionEnv,
                                   deps: Deps = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'METHOD_NOT_ALLOWED' }, 405, PUBLIC_HEADERS);
  if (!env.PARTNERS_DB) return json({ error: 'REGISTRY_UNAVAILABLE' }, 503, { ...PUBLIC_HEADERS, 'cache-control': 'no-store' });
  try { await requireEnvironmentMarker(env as Record<string, unknown>, env.PARTNERS_DB, deps.now?.()); } catch {
    return json({ error: 'ENVIRONMENT_MISMATCH' }, 503, { ...PUBLIC_HEADERS, 'cache-control': 'no-store' });
  }
  const at = new Date(deps.now?.() ?? Date.now()).toISOString();
  if (kind === 'sources') return json(await sourcesPayload(env.PARTNERS_DB, at), 200, PUBLIC_HEADERS);
  if (kind === 'coverage') return json(await coveragePayload(env.PARTNERS_DB, at), 200, PUBLIC_HEADERS);
  return json(await listPublicEvents(env.PARTNERS_DB, new URL(request.url).searchParams.get('site_id')), 200, PUBLIC_HEADERS);
}
