/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Substriva institutional identity boundary.
 *
 * This module is the ONLY place that turns an HTTP request into a principal.
 * Route handlers never read Cloudflare headers, email headers or a browser
 * supplied organisation id; they receive a Principal or a typed refusal.
 *
 *   1. verify the Cloudflare Access JWT (RS256, JWKS from the team domain)
 *   2. validate issuer and audience, exp / nbf / iat
 *   3. take the stable subject (sub); email is recorded, never trusted as a key
 *   4. map (issuer, subject) -> active identity binding -> partner_users row
 *   5. load role and publisher capability from Substriva storage
 *   6. fail closed on every other path
 */

// ---------------------------------------------------------------- D1 surface
export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch(statements: D1Stmt[]): Promise<unknown[]>;
}

// ---------------------------------------------------------------- utilities
export class Refusal extends Error {
  constructor(public status: number, public code: string, detail?: string) {
    super(detail ?? code);
  }
}

/** Canonical JSON: sorted keys, no whitespace. Hashes are computed over this. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).filter((k) => obj[k] !== undefined).sort()
    .map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return prefix + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64urlDecode(segment: string): Uint8Array {
  const pad = segment.length % 4 === 0 ? '' : '='.repeat(4 - (segment.length % 4));
  const bin = atob(segment.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ---------------------------------------------------------------- Access JWT
export interface AccessConfig {
  /** e.g. https://yourteam.cloudflareaccess.com  (no trailing slash) */
  teamDomain: string;
  /** The Access application's AUD tag. */
  audience: string;
}

export interface AccessClaims {
  iss: string;
  sub: string;
  aud: string[];
  email: string | null;
  exp: number;
  iat: number | null;
}

export type JwksFetcher = (url: string) => Promise<{ keys: JsonWebKey[] }>;

const CLOCK_SKEW_S = 30;
const JWKS_MIN_REFRESH_S = 30;
const jwksCache = new Map<string, { at: number; keys: (JsonWebKey & { kid?: string })[] }>();

const defaultJwksFetcher: JwksFetcher = async (url) => {
  const response = await fetch(url, { cf: { cacheTtl: 300 } } as RequestInit);
  if (!response.ok) throw new Refusal(503, 'ACCESS_JWKS_UNAVAILABLE');
  return (await response.json()) as { keys: JsonWebKey[] };
};

/** Reads configuration from the environment. Absent configuration is not an
 *  authentication failure to be worked around: it is a deployment state. */
export function accessConfigFrom(env: Record<string, unknown>): AccessConfig {
  // Trimmed: a secret piped in from Windows PowerShell can carry a trailing CR/LF.
  const teamDomain = typeof env.ACCESS_TEAM_DOMAIN === 'string' ? env.ACCESS_TEAM_DOMAIN.trim().replace(/\/+$/, '') : '';
  const audience = typeof env.ACCESS_AUD === 'string' ? env.ACCESS_AUD.trim() : '';
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain) || audience.length < 16) {
    throw new Refusal(503, 'EXTERNAL_CONFIGURATION_REQUIRED', 'ACCESS_TEAM_DOMAIN / ACCESS_AUD not configured');
  }
  return { teamDomain, audience };
}

export async function verifyAccessJwt(
  token: string | null,
  config: AccessConfig,
  options: { now?: number; fetchJwks?: JwksFetcher } = {},
): Promise<AccessClaims> {
  if (!token) throw new Refusal(401, 'ACCESS_TOKEN_MISSING');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Refusal(401, 'ACCESS_TOKEN_MALFORMED');
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw new Refusal(401, 'ACCESS_TOKEN_MALFORMED');
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Refusal(401, 'ACCESS_TOKEN_ALG');

  const certsUrl = `${config.teamDomain}/cdn-cgi/access/certs`;
  const fetchJwks = options.fetchJwks ?? defaultJwksFetcher;
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  let cached = jwksCache.get(certsUrl);
  let jwk = cached && now - cached.at < 600 ? cached.keys.find((k) => k.kid === header.kid) : undefined;
  // Unknown kid: refresh (key rotation), but at most once per JWKS_MIN_REFRESH_S while the cache is fresh,
  // so a stream of forged tokens with random kids cannot turn every request into an outbound JWKS fetch.
  const recentlyRefreshed = cached !== undefined && now - cached.at < JWKS_MIN_REFRESH_S;
  if (!jwk && !recentlyRefreshed) {
    const fetched = await fetchJwks(certsUrl);
    cached = { at: now, keys: fetched.keys as (JsonWebKey & { kid?: string })[] };
    jwksCache.set(certsUrl, cached);
    jwk = cached.keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Refusal(401, 'ACCESS_TOKEN_UNKNOWN_KEY');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(parts[2]) as BufferSource,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Refusal(401, 'ACCESS_TOKEN_SIGNATURE');

  if (payload.iss !== config.teamDomain) throw new Refusal(401, 'ACCESS_TOKEN_ISSUER');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(config.audience)) throw new Refusal(401, 'ACCESS_TOKEN_AUDIENCE');
  const exp = Number(payload.exp);
  if (!Number.isFinite(exp) || exp + CLOCK_SKEW_S < now) throw new Refusal(401, 'ACCESS_TOKEN_EXPIRED');
  if (payload.nbf !== undefined && Number(payload.nbf) - CLOCK_SKEW_S > now) throw new Refusal(401, 'ACCESS_TOKEN_NOT_YET_VALID');
  if (payload.iat !== undefined && Number(payload.iat) - CLOCK_SKEW_S > now) throw new Refusal(401, 'ACCESS_TOKEN_NOT_YET_VALID');
  // Service tokens carry no person subject; publication requires a human (actor_kind = 'HUMAN').
  if (typeof payload.sub !== 'string' || payload.sub.trim() === '') throw new Refusal(401, 'ACCESS_TOKEN_NOT_A_PERSON');

  return {
    iss: payload.iss as string,
    sub: payload.sub,
    aud: aud as string[],
    email: typeof payload.email === 'string' ? payload.email : null,
    exp,
    iat: payload.iat === undefined ? null : Number(payload.iat),
  };
}

// ---------------------------------------------------------------- principal
export type Role = 'ORG_ADMIN' | 'CONTRIBUTOR' | 'REVIEWER' | 'READ_ONLY';
export type Capability = 'READ' | 'CAPTURE' | 'REVIEW' | 'MANAGE_SITES' | 'EXPORT' | 'MANAGE_SOURCES';

/** Role capabilities (originally from the retired partner model, docs/history/; current model: AUTHENTICATION.md). PUBLISH is NOT
 *  a role capability: it is an independently granted, revocable, append-only
 *  grant (partner_publisher_grants), checked separately and again by the
 *  database trigger at insert time. */
export const ROLE_CAPABILITIES: Record<Role, readonly Capability[]> = {
  // MANAGE_SOURCES: add or revoke read-only GIS connections, on hosts Substriva has approved for the org.
  ORG_ADMIN: ['READ', 'CAPTURE', 'REVIEW', 'MANAGE_SITES', 'EXPORT', 'MANAGE_SOURCES'],
  CONTRIBUTOR: ['READ', 'CAPTURE'],
  REVIEWER: ['READ', 'REVIEW', 'EXPORT'],
  READ_ONLY: ['READ'],
};

export interface Principal {
  userId: string;
  organisationId: string;
  organisationName: string;
  organisationVerified: boolean;
  role: Role;
  capabilities: readonly Capability[];
  canPublish: boolean;
  identityId: string;
  issuer: string;
  verifiedEmail: string | null;
}

export async function resolvePrincipal(db: D1Like, claims: AccessClaims): Promise<Principal> {
  const row = await db.prepare(
    `SELECT u.user_id, u.organisation_id, u.role, u.status, u.auth_method,
            i.identity_id, i.verified_email, o.organisation_name, o.verification_status
       FROM active_identities i
       JOIN partner_users u ON u.user_id = i.user_id
       JOIN partner_organisations o ON o.organisation_id = u.organisation_id
      WHERE i.provider = 'CLOUDFLARE_ACCESS' AND i.issuer = ? AND i.subject = ?`,
  ).bind(claims.iss, claims.sub).first<Record<string, string>>();
  if (!row) throw new Refusal(403, 'UNKNOWN_PRINCIPAL');
  if (row.auth_method !== 'MANAGED_ACCESS') throw new Refusal(403, 'NOT_A_MANAGED_IDENTITY');
  if (row.status !== 'ACTIVE') throw new Refusal(403, 'MEMBERSHIP_NOT_ACTIVE');
  if (row.verification_status === 'SUSPENDED') throw new Refusal(403, 'ORGANISATION_SUSPENDED');
  const publisher = await db.prepare(
    'SELECT 1 AS ok FROM active_publishers WHERE user_id = ? AND organisation_id = ?',
  ).bind(row.user_id, row.organisation_id).first();
  const role = row.role as Role;
  return {
    userId: row.user_id,
    organisationId: row.organisation_id,
    organisationName: row.organisation_name,
    organisationVerified: row.verification_status === 'IDENTITY_VERIFIED',
    role,
    capabilities: ROLE_CAPABILITIES[role] ?? [],
    canPublish: Boolean(publisher),
    identityId: row.identity_id,
    issuer: claims.iss,
    verifiedEmail: row.verified_email ?? null,
  };
}

export function requireCapability(principal: Principal, capability: Capability): void {
  if (!principal.capabilities.includes(capability)) throw new Refusal(403, 'CAPABILITY_REQUIRED', capability);
}
