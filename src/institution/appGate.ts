/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Edge gate for the council workspace shell (/app and /app/*), run as a Pages Function.
 *
 * Cloudflare Access is the authority and normally stops an unauthenticated browser before it gets here.
 * This gate makes /app fail closed in code as well: on a *.pages.dev URL, under a mis-scoped Access policy,
 * or with Access configuration missing, the workspace shell is not served at all. (The API already
 * re-verifies the token on every call; the shell itself holds no organisation data.)
 *
 * With a valid Access token the static SPA is served unchanged, with workspace security headers set here
 * (Pages does not apply _headers to Function responses). The image policy lists only the imagery hosts
 * Substriva approved for the signed-in person's organisation, instead of the public site's `https:`.
 */
import { accessConfigFrom, Refusal, resolvePrincipal, verifyAccessJwt, type D1Like, type JwksFetcher } from './identity';
import { requireEnvironmentMarker } from './guards';

export interface AppGateEnv {
  PARTNERS_DB?: D1Like;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  SUBSTRIVA_ENV?: string;
  [k: string]: unknown;
}

const BASE_HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(self)',
};

export function workspaceCsp(imageryHosts: string[]): string {
  const hosts = imageryHosts.filter((h) => /^[a-z0-9.-]+$/.test(h)).map((h) => `https://${h}`);
  // 'wasm-unsafe-eval' lets the GeoPackage reader/writer (sql.js, served from 'self') compile WebAssembly. It does not
  // permit JavaScript eval or any script source other than 'self'. The public site's CSP (public/_headers) does not carry it.
  return ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${hosts.length ? ' ' + hosts.join(' ') : ''}`, "connect-src 'self'", "worker-src 'self' blob:",
    "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ');
}

const PAGE = (title: string, body: string) => `<!doctype html><html lang="en-AU"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${title} · Substriva</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:12vh auto;padding:0 16px;color:#1b1d21;background:#fff}
h1{font-size:22px}code{font-size:13px}a{color:#4b2bb3}@media (prefers-color-scheme:dark){body{background:#101114;color:#e8e9ec}a{color:#b69cff}}</style>
</head><body><h1>${title}</h1>${body}<p><a href="/">Substriva public site</a></p></body></html>`;

function refusalPage(r: Refusal): Response {
  const config = r.code === 'EXTERNAL_CONFIGURATION_REQUIRED' || r.code === 'ENVIRONMENT_MISMATCH';
  const body = config
    ? `<p>The land manager workspace is not available on this deployment.</p><p>Reference: <code>${r.code}</code></p>`
    : `<p>The land manager workspace opens only through your organisation's sign-in. This address did not arrive through that sign-in, so nothing was loaded.</p><p>Use <strong>Land manager sign in</strong> on the Substriva site you were given.</p><p>Reference: <code>${r.code}</code></p>`;
  return new Response(PAGE('Workspace unavailable', body), {
    status: config ? 503 : 403,
    headers: { ...BASE_HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': workspaceCsp([]) },
  });
}

/** Hosts approved for IMAGERY for the person's organisation. Any failure (e.g. not yet provisioned) -> none. */
async function imageryHostsFor(db: D1Like, claims: Awaited<ReturnType<typeof verifyAccessJwt>>): Promise<string[]> {
  try {
    const p = await resolvePrincipal(db, claims);
    const rows = await db.prepare("SELECT hostname FROM org_allowed_hosts WHERE organisation_id = ? AND purpose = 'IMAGERY' ORDER BY hostname")
      .bind(p.organisationId).all<{ hostname: string }>();
    return rows.results.map((r) => r.hostname).slice(0, 20);
  } catch {
    return [];
  }
}

export async function handleAppGate(request: Request, env: AppGateEnv, next: () => Promise<Response>,
                                    deps: { now?: () => number; fetchJwks?: JwksFetcher } = {}): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { ...BASE_HEADERS, allow: 'GET, HEAD' } });
  }
  let hosts: string[];
  try {
    if (!env.PARTNERS_DB) throw new Refusal(503, 'EXTERNAL_CONFIGURATION_REQUIRED');
    await requireEnvironmentMarker(env, env.PARTNERS_DB, deps.now?.());
    const config = accessConfigFrom(env);
    const claims = await verifyAccessJwt(request.headers.get('cf-access-jwt-assertion'), config,
      { now: deps.now?.(), fetchJwks: deps.fetchJwks });
    hosts = await imageryHostsFor(env.PARTNERS_DB, claims);
  } catch (e) {
    return refusalPage(e instanceof Refusal ? e : new Refusal(503, 'EXTERNAL_CONFIGURATION_REQUIRED'));
  }
  const res = await next();
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(BASE_HEADERS)) headers.set(k, v);
  headers.set('content-security-policy', workspaceCsp(hosts));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** Direct request for /workspace-shell/*: never served. The shell is reachable only through the gated /app route. */
export function workspaceShellDirectRefusal(): Response {
  return new Response(PAGE('Not found', '<p>This address is not available. The land manager workspace opens from <code>/app</code> after your organisation\'s sign-in.</p>'), {
    status: 404,
    headers: { ...BASE_HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': workspaceCsp([]) },
  });
}
