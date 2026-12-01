/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Deployment guards shared by every server entry point (institutional API, /app gate, community evidence).
 *
 *   1. ENVIRONMENT MARKER. When a deployment declares SUBSTRIVA_ENV (staging sets it; the current production
 *      configuration does not), the bound D1 database must carry the same value in `_substriva_environment`.
 *      A staging deployment accidentally bound to the production database (which has no marker) therefore
 *      refuses every request instead of reading or writing production data. The marker is written once by
 *      deploy/staging/Deploy-SubstrivaStaging.ps1, never by application code.
 *
 *   2. RATE LIMITS BY FUNCTION. The code supports four Workers rate-limit bindings when the runtime can
 *      provide them. Cloudflare Pages does not accept native [[ratelimits]] bindings in its project config.
 *      The production Pages posture therefore sets RATE_LIMITS_REQUIRED="false" explicitly. Institution
 *      routes remain protected by Cloudflare Access/JWT verification and active-membership checks; the
 *      anonymous community-evidence POST additionally requires the canonical production host, Turnstile,
 *      and a zone-level Cloudflare WAF rate-limiting rule.
 *
 *      RATE_LIMITS_REQUIRED="true" still means a missing/failed in-app limiter is a hard 503.
 *
 * Nothing here returns a secret value, a database id or the Access audience.
 */
import { Refusal, type D1Like } from './identity';

export type LimitClass = 'READ' | 'WRITE' | 'TILE' | 'COMMUNITY_EVIDENCE';
export const LIMIT_BINDING: Record<LimitClass, string> = {
  READ: 'RL_INSTITUTION_READ',
  WRITE: 'RL_INSTITUTION_WRITE',
  TILE: 'RL_IMAGERY_TILES',
  COMMUNITY_EVIDENCE: 'RL_COMMUNITY_EVIDENCE',
};
export const ENVIRONMENTS = ['staging', 'production', 'local'] as const;
export type DeploymentEnvironment = (typeof ENVIRONMENTS)[number];

interface RateLimiter { limit(input: { key: string }): Promise<{ success: boolean }> }
const isLimiter = (v: unknown): v is RateLimiter => Boolean(v) && typeof (v as RateLimiter).limit === 'function';

/** The declared environment, or null when the deployment does not declare one (today's production). */
export function declaredEnvironment(env: Record<string, unknown>): DeploymentEnvironment | null {
  const raw = env.SUBSTRIVA_ENV;
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !(ENVIRONMENTS as readonly string[]).includes(raw)) {
    throw new Refusal(503, 'ENVIRONMENT_MISMATCH', 'SUBSTRIVA_ENV is not a recognised environment');
  }
  return raw as DeploymentEnvironment;
}

const markerCache = new WeakMap<object, { at: number; value: string | null }>();
const MARKER_TTL_MS = 60_000;

async function readMarker(db: D1Like): Promise<string | null> {
  try {
    const row = await db.prepare("SELECT value FROM _substriva_environment WHERE key = 'environment'").first<{ value: string }>();
    return row?.value ?? null;
  } catch {
    return null;                                   // table absent: not a marked database
  }
}

/** Refuse unless the bound database belongs to the declared environment. No-op when nothing is declared. */
export async function requireEnvironmentMarker(env: Record<string, unknown>, db: D1Like | undefined, now = Date.now()): Promise<void> {
  const declared = declaredEnvironment(env);
  if (declared === null) return;
  if (!db) throw new Refusal(503, 'EXTERNAL_CONFIGURATION_REQUIRED', 'database binding absent');
  const cached = markerCache.get(db as object);
  let value: string | null;
  if (cached && now - cached.at < MARKER_TTL_MS) value = cached.value;
  else {
    value = await readMarker(db);
    markerCache.set(db as object, { at: now, value });
  }
  if (value !== declared) {
    throw new Refusal(503, 'ENVIRONMENT_MISMATCH', 'The bound database does not belong to this deployment environment');
  }
}

export const rateLimitsRequired = (env: Record<string, unknown>) => env.RATE_LIMITS_REQUIRED === 'true';

/** Apply one class of limit. Throws 429 RATE_LIMITED, or 503 when limits are required but unavailable. */
export async function enforceRateLimit(env: Record<string, unknown>, cls: LimitClass, key: string): Promise<void> {
  const binding = env[LIMIT_BINDING[cls]];
  if (!isLimiter(binding)) {
    if (rateLimitsRequired(env)) throw new Refusal(503, 'RATE_LIMITER_UNAVAILABLE', LIMIT_BINDING[cls]);
    return;
  }
  let ok: boolean;
  try {
    ok = (await binding.limit({ key: `${cls}:${key}` })).success;
  } catch {
    if (rateLimitsRequired(env)) throw new Refusal(503, 'RATE_LIMITER_UNAVAILABLE', LIMIT_BINDING[cls]);
    return;
  }
  if (!ok) throw new Refusal(429, 'RATE_LIMITED', cls);
}

/** Which limit an institutional request falls under. Tiles are their own class so map navigation is never
 *  counted against (or starved by) ordinary reads. */
export function institutionLimitClass(method: string, pathSegments: string[]): LimitClass {
  if (method !== 'GET' && method !== 'HEAD') return 'WRITE';
  return pathSegments[0] === 'imagery' ? 'TILE' : 'READ';
}

/** Deployment health for the post-deploy check. Booleans and labels only: no ids, no audience, no secrets. */
export async function deploymentHealth(env: Record<string, unknown>, db: D1Like | undefined) {
  let environment: string;
  let marker: 'OK' | 'MISMATCH' | 'NOT_REQUIRED';
  try {
    const declared = declaredEnvironment(env);
    environment = declared ?? 'undeclared';
    if (declared === null) marker = 'NOT_REQUIRED';
    else {
      try { await requireEnvironmentMarker(env, db); marker = 'OK'; } catch { marker = 'MISMATCH'; }
    }
  } catch {
    environment = 'invalid';
    marker = 'MISMATCH';
  }
  const team = typeof env.ACCESS_TEAM_DOMAIN === 'string' ? env.ACCESS_TEAM_DOMAIN.trim().replace(/\/+$/, '') : '';
  const aud = typeof env.ACCESS_AUD === 'string' ? env.ACCESS_AUD.trim() : '';
  const limiters = Object.fromEntries(Object.entries(LIMIT_BINDING).map(([k, name]) => [k.toLowerCase(), isLimiter(env[name])]));
  const required = rateLimitsRequired(env);
  const allLimiters = Object.values(limiters).every(Boolean);
  const accessConfigured = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) && aud.length >= 16;
  return {
    schema: 'substriva.health/1',
    environment,
    build_ref: typeof env.BUILD_REF === 'string' ? env.BUILD_REF : 'unknown',
    checks: {
      partners_db_bound: Boolean(db),
      environment_marker: marker,
      access_configured: accessConfigured,
      rate_limits_required: required,
      rate_limits_enforced_in_app: allLimiters,
      rate_limit_posture: required ? (allLimiters ? 'IN_APP_ENFORCED' : 'REQUIRED_BUT_UNAVAILABLE') : 'EXTERNAL_OR_NOT_REQUIRED',
      rate_limiters: limiters,
    },
    ready: Boolean(db) && marker !== 'MISMATCH' && accessConfigured && (!required || allLimiters),
  };
}
