/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { checkRemoteUrl, guardedFetch, hostIsAcceptable, orgSecretPrefix, resolveOrgSecret } from '../src/institution/remote';
import { Refusal } from '../src/institution/identity';

const code = async (p: Promise<unknown> | (() => unknown)) => {
  try { await (typeof p === 'function' ? p() : p); return 'OK'; } catch (e) { return e instanceof Refusal ? e.code : String(e); }
};

describe('host structure', () => {
  it.each(['localhost', '127.0.0.1', '10.0.0.5', '169.254.169.254', '[::1]', '0x7f000001', '2130706433', 'printer.local',
    'svc.internal', 'nas.lan', 'router.home.arpa', 'intranet', 'a..b.com', 'metadata.google.internal'])('refuses %s', (h) => {
    expect(hostIsAcceptable(h)).toBe(false);
  });
  it('accepts an ordinary public hostname', () => expect(hostIsAcceptable('gis.maroondah.vic.gov.au')).toBe(true));
});

describe('guarded fetch', () => {
  const ok = (body: BodyInit, headers: Record<string, string> = { 'content-type': 'application/json' }, status = 200) =>
    (async () => new Response(body, { status, headers })) as unknown as typeof fetch;
  it('refuses redirects, whatever their target', async () => {
    const f = (async () => new Response(null, { status: 301, headers: { location: 'https://gis.council.example/x' } })) as unknown as typeof fetch;
    expect(await code(guardedFetch(f, 'https://gis.council.example/a', { timeoutMs: 1000, maxBytes: 100, accept: /json/ }))).toBe('UPSTREAM_REDIRECT_REFUSED');
  });
  it('caps the body even when no content-length is sent', async () => {
    const stream = new ReadableStream({ start(c) { for (let i = 0; i < 10; i++) c.enqueue(new Uint8Array(100)); c.close(); } });
    expect(await code(guardedFetch(ok(stream), 'https://gis.council.example/a', { timeoutMs: 1000, maxBytes: 500, accept: /json/ }))).toBe('UPSTREAM_TOO_LARGE');
  });
  it('checks the content type', async () => {
    expect(await code(guardedFetch(ok('<html>', { 'content-type': 'text/html' }), 'https://gis.council.example/a', { timeoutMs: 1000, maxBytes: 100, accept: /json/ }))).toBe('UPSTREAM_CONTENT_TYPE');
  });
  it('times out', async () => {
    const slow = ((_u: string, init?: RequestInit) => new Promise((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch;
    expect(await code(guardedFetch(slow, 'https://gis.council.example/a', { timeoutMs: 20, maxBytes: 100, accept: /json/ }))).toBe('UPSTREAM_TIMEOUT');
  });
  it('re-checks the URL it is about to fetch', async () => {
    expect(await code(guardedFetch(ok('{}'), 'https://127.0.0.1/a', { timeoutMs: 1000, maxBytes: 100, accept: /json/ }))).toBe('URL_HOST_NOT_ALLOWED');
  });
  it('does not put the URL into error details', async () => {
    try { checkRemoteUrl('ftp://secret-host.example/?token=abc'); } catch (e) { expect(String((e as Error).message)).not.toContain('abc'); }
  });
});

describe('organisation secrets', () => {
  const env = { ORGSECRET_ORG_A__KEY: 'a-secret', ORGSECRET_ORG_AB__KEY: 'ab-secret' };
  it('prefixes by organisation', () => expect(orgSecretPrefix('org_a')).toBe('ORGSECRET_ORG_A__'));
  it('resolves only the organisation\'s own secrets', async () => {
    expect(resolveOrgSecret(env, 'org_a', 'ORGSECRET_ORG_A__KEY')).toBe('a-secret');
    expect(await code(() => resolveOrgSecret(env, 'org_a', 'ORGSECRET_ORG_AB__KEY'))).toBe('CREDENTIAL_REFERENCE_INVALID');
    expect(await code(() => resolveOrgSecret(env, 'org_a', 'ACCESS_AUD'))).toBe('CREDENTIAL_REFERENCE_INVALID');
    expect(await code(() => resolveOrgSecret(env, 'org_a', 'ORGSECRET_ORG_A__MISSING'))).toBe('CREDENTIAL_UNAVAILABLE');
    expect(resolveOrgSecret(env, 'org_a', null)).toBeNull();
  });
});
