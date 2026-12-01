/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { communityEvidencePreflight, MAX_COMMUNITY_EVIDENCE_BYTES } from '../src/security/communityEvidenceGuard';
import { deploymentHealth, enforceRateLimit } from '../src/institution/guards';

const noopStmt = {
  bind: (...values: unknown[]) => { void values; return noopStmt; },
  first: async <T = Record<string, unknown>>() => null as T | null,
  all: async <T = Record<string, unknown>>() => ({ results: [] as T[] }),
  run: async () => undefined,
};

const noopDb = {
  prepare: (sql: string) => { void sql; return noopStmt; },
  batch: async (statements: typeof noopStmt[]) => { void statements; return [] as unknown[]; },
};
const request = (url: string, extra: Record<string,string> = {}) =>
  new Request(url, { method: 'POST', headers: {
    origin: new URL(url).origin,
    'content-length': '100',
    'cf-connecting-ip': '203.0.113.10',
    ...extra,
  }});

describe('Cloudflare Pages rate-limit posture', () => {
  it('production canonical host is accepted when WAF posture is declared and Turnstile is configured', async () => {
    const r = await communityEvidencePreflight(
      request('https://substriva.com.au/api/community-evidence'),
      { PUBLIC_CANONICAL_HOST: 'substriva.com.au', TURNSTILE_SECRET: 'test-secret-value', RATE_LIMITS_REQUIRED: 'false' },
      noopDb,
    );
    expect(r).toBeNull();
  });

  it('pages.dev cannot bypass the zone WAF via the anonymous evidence endpoint', async () => {
    const r = await communityEvidencePreflight(
      request('https://audit-20261011.substriva.pages.dev/api/community-evidence'),
      { PUBLIC_CANONICAL_HOST: 'substriva.com.au', TURNSTILE_SECRET: 'test-secret-value', RATE_LIMITS_REQUIRED: 'false' },
      noopDb,
    );
    expect(r).toMatchObject({ status: 403, body: { code: 'CANONICAL_HOST_REQUIRED' } });
  });

  it('fails closed if neither an in-app limiter nor canonical-host posture is configured', async () => {
    const r = await communityEvidencePreflight(
      request('https://substriva.com.au/api/community-evidence'),
      { TURNSTILE_SECRET: 'test-secret-value', RATE_LIMITS_REQUIRED: 'false' },
      noopDb,
    );
    expect(r).toMatchObject({ status: 503, body: { code: 'RATE_LIMIT_POSTURE_UNCONFIGURED' } });
  });

  it('fails before body parsing when Turnstile is not configured', async () => {
    const r = await communityEvidencePreflight(
      request('https://substriva.com.au/api/community-evidence'),
      { PUBLIC_CANONICAL_HOST: 'substriva.com.au', RATE_LIMITS_REQUIRED: 'false' },
      noopDb,
    );
    expect(r).toMatchObject({ status: 503, body: { code: 'TURNSTILE_UNAVAILABLE' } });
  });

  it('keeps the declared upload cap', () => {
    expect(MAX_COMMUNITY_EVIDENCE_BYTES).toBe(60_000_000);
  });

  it('RATE_LIMITS_REQUIRED=false skips absent in-app limiter, true still fails closed', async () => {
    await expect(enforceRateLimit({ RATE_LIMITS_REQUIRED: 'false' }, 'READ', 'u')).resolves.toBeUndefined();
    await expect(enforceRateLimit({ RATE_LIMITS_REQUIRED: 'true' }, 'READ', 'u')).rejects.toMatchObject({ code: 'RATE_LIMITER_UNAVAILABLE' });
  });

  it('health states in-app enforcement explicitly without inventing readiness', async () => {
    const h = await deploymentHealth({
      RATE_LIMITS_REQUIRED: 'false',
      ACCESS_TEAM_DOMAIN: 'https://example.cloudflareaccess.com',
      ACCESS_AUD: '0123456789abcdef',
      BUILD_REF: 'substriva-pages-security-20261011',
    }, noopDb);
    expect(h.checks.rate_limits_required).toBe(false);
    expect(h.checks.rate_limits_enforced_in_app).toBe(false);
    expect(h.checks.rate_limit_posture).toBe('EXTERNAL_OR_NOT_REQUIRED');
  });
});



