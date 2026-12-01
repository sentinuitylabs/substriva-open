/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Checks for the anonymous community-evidence POST that run BEFORE the multipart body is parsed.
 *
 * Cloudflare Pages cannot bind native Workers rate limiters directly. Production therefore uses:
 *   - PUBLIC_CANONICAL_HOST to refuse writes on *.pages.dev and other hosts,
 *   - Cloudflare zone-level WAF rate limiting on POST /api/community-evidence,
 *   - Turnstile configured before any multipart body is read,
 *   - same-origin and declared Content-Length checks,
 *   - the in-app limiter when one is actually bound,
 *   - environment marker protection where SUBSTRIVA_ENV is declared.
 *
 * RATE_LIMITS_REQUIRED=true still fails closed when an in-app limiter is expected.
 * On the Pages production posture RATE_LIMITS_REQUIRED=false is explicit, and the zone-level WAF is the
 * compensating rate control for this anonymous endpoint.
 */
import { Refusal, type D1Like } from '../institution/identity';
import { enforceRateLimit, requireEnvironmentMarker } from '../institution/guards';

export const MAX_COMMUNITY_EVIDENCE_BYTES = 60_000_000;

interface LimiterLike { limit(input: { key: string }): Promise<{ success: boolean }> }
const isLimiter = (v: unknown): v is LimiterLike =>
  Boolean(v) && typeof (v as LimiterLike).limit === 'function';

function canonicalHost(env: Record<string, unknown>): string | null {
  const raw = env.PUBLIC_CANONICAL_HOST;
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return value || null;
}

export async function communityEvidencePreflight(request: Request, env: Record<string, unknown>, db: unknown):
  Promise<{ status: number; body: { error: string; code: string } } | null> {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');

  if (!origin || origin !== url.origin) {
    return { status: 403, body: { error: 'Submissions are accepted only from the Substriva site.', code: 'CROSS_ORIGIN_REFUSED' } };
  }

  // Production writes must stay on the canonical host. This prevents *.pages.dev from bypassing the
  // zone-level WAF rule attached to substriva.com.au.
  const canonical = canonicalHost(env);
  const limiterBound = isLimiter(env.RL_COMMUNITY_EVIDENCE);
  if (canonical && url.hostname.toLowerCase() !== canonical) {
    return { status: 403, body: { error: 'Submissions are accepted only on the main Substriva domain.', code: 'CANONICAL_HOST_REQUIRED' } };
  }
  if (!canonical && !limiterBound) {
    return { status: 503, body: { error: 'Community evidence is not available on this deployment right now.', code: 'RATE_LIMIT_POSTURE_UNCONFIGURED' } };
  }

  // Fail before reading a potentially large multipart body when anti-bot verification is unavailable.
  if (typeof env.TURNSTILE_SECRET !== 'string' || env.TURNSTILE_SECRET.trim().length < 8) {
    return { status: 503, body: { error: 'Community evidence verification is not configured for this deployment yet.', code: 'TURNSTILE_UNAVAILABLE' } };
  }

  const declared = Number(request.headers.get('content-length') ?? 'NaN');
  if (!Number.isFinite(declared) || declared <= 0) {
    return { status: 411, body: { error: 'Submission size was not declared.', code: 'LENGTH_REQUIRED' } };
  }
  if (declared > MAX_COMMUNITY_EVIDENCE_BYTES) {
    return { status: 413, body: { error: 'That submission is too large. Send at most four photos of 12 MB or less.', code: 'BODY_TOO_LARGE' } };
  }

  try {
    await requireEnvironmentMarker(env, db as D1Like);
    await enforceRateLimit(env, 'COMMUNITY_EVIDENCE', request.headers.get('cf-connecting-ip') ?? 'unknown-ip');
  } catch (e) {
    if (e instanceof Refusal && e.status === 429) {
      return { status: 429, body: { error: 'Too many submissions from this connection. Please wait a minute and try again.', code: 'RATE_LIMITED' } };
    }
    const code = e instanceof Refusal ? e.code : 'UNAVAILABLE';
    return { status: 503, body: { error: 'Community evidence is not available on this deployment right now.', code } };
  }
  return null;
}
