/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Regression tests for the 11 Oct 2026 security pass. One block per finding (SEC-xx in the security report).
 * ALL DATA IS SYNTHETIC TEST DATA.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { communityPopupContent, textElement } from '../src/map/safeContent';
import { generalise, toPublicObservation } from '../src/security/communityPublic';
import { checkPublicDerivative, jpegHasMetadata, scanJpegHeaders } from '../src/security/uploads';
import { workspaceShellDirectRefusal } from '../src/institution/appGate';
import { onRequestGet as publicCommunity } from '../functions/api/community-evidence-public';
import { onRequestPost as postCorrection } from '../functions/api/corrections';
import { onRequest as workspaceShellDirect } from '../functions/workspace-shell/[[path]]';

const PAYLOAD = '<img src=x onerror="window.__pwned=1">';

// ------------------------------------------------------------------ SEC-01 stored XSS in map popups
describe('SEC-01 map popups and tooltips never parse submitted text as HTML', () => {
  const { window } = new JSDOM('<!doctype html><body></body>');
  const doc = window.document;
  it('community popup renders a script payload as inert text', () => {
    const el = communityPopupContent(doc, { place_description: PAYLOAD, public_summary: '<script>alert(1)</script>' });
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('script')).toBeNull();
    expect(el.textContent).toContain(PAYLOAD);
    expect(el.innerHTML).toContain('&lt;img');
  });
  it('falls back to neutral wording for missing or non-text values', () => {
    const el = communityPopupContent(doc, { place_description: { toString: () => PAYLOAD }, public_summary: 42 });
    expect(el.textContent).toContain('Community observation');
    expect(el.textContent).toContain('Reviewed community evidence');
    expect(el.querySelector('img')).toBeNull();
  });
  it('tooltip names from third-party GeoJSON are text', () => {
    const el = textElement(doc, `Reserve ${PAYLOAD}`, 'Unnamed');
    expect(el.children).toHaveLength(0);
    expect(el.textContent).toBe(`Reserve ${PAYLOAD}`);
  });
  it('no map component passes an interpolated string to bindPopup or bindTooltip', () => {
    for (const f of ['src/map/AtlasMap.tsx', 'src/map/PilotMap.tsx']) {
      const src = readFileSync(f, 'utf8');
      expect(src).not.toMatch(/bind(Popup|Tooltip)\(\s*`/);
      expect(src).not.toMatch(/bind(Popup|Tooltip)\(\s*(feature\.properties|place\.|observation\.)/);
    }
  });
});

// ------------------------------------------------------------------ SEC-02 public coordinates are generalised at the boundary
const exactRow = {
  id: 'obs_test_1', observation_at: '2026-09-30T07:42', place_description: 'Path verge beside a reserve (TEST)',
  activity_type: 'VEGETATION_TREATMENT', signage_state: 'UNKNOWN', public_lat: -37.8136276, public_lng: 145.2253811,
  public_summary: 'Spraying observed (TEST)', authority_name: 'Test Council', authority_status: 'UNRESOLVED',
  resolution_status: 'OPEN', published_at: '2026-10-01T00:00:00Z',
  // Private columns: must never be emitted even if a future query selects them.
  latitude_private: -37.8136276, longitude_private: 145.2253811, contact_private: 'person@test.invalid', packet_json: '{"secret":1}',
};

describe('SEC-02 community evidence public API re-generalises coordinates and allow-lists fields', () => {
  it('rounds to 3 decimal places whatever the moderator stored', () => {
    const p = toPublicObservation(exactRow)!;
    expect(p.public_lat).toBe(-37.814);
    expect(p.public_lng).toBe(145.225);
    expect(generalise(Number.NaN)).toBeNull();
  });
  it('emits only allow-listed fields, day precision, and drops unknown enum values', () => {
    const p = toPublicObservation({ ...exactRow, activity_type: '<b>x</b>' })!;
    expect(Object.keys(p).sort()).toEqual(['activity_type', 'authority_name', 'authority_status', 'id', 'observation_date',
      'place_description', 'public_lat', 'public_lng', 'public_summary', 'published_at', 'resolution_status', 'signage_state']);
    expect(p.observation_date).toBe('2026-09-30');
    expect(p.activity_type).toBeNull();
    const text = JSON.stringify(p);
    for (const leak of ['person@test.invalid', 'secret', '-37.8136276', '145.2253811', '07:42']) expect(text).not.toContain(leak);
  });
  it('refuses rows without a public summary, place or coordinates', () => {
    expect(toPublicObservation({ ...exactRow, public_summary: '' })).toBeNull();
    expect(toPublicObservation({ ...exactRow, public_lat: null })).toBeNull();
    expect(toPublicObservation({ ...exactRow, place_description: '   ' })).toBeNull();
  });
  it('the Pages Function applies it end to end and fails closed on a database error', async () => {
    const db = { prepare: () => ({ all: async () => ({ results: [exactRow] }) }) } as unknown as D1Database;
    const res = await publicCommunity({ env: { COMMUNITY_EVIDENCE_DB: db } } as never);
    const body = await res.json() as { observations: Record<string, unknown>[] };
    expect(body.observations[0].public_lat).toBe(-37.814);
    expect(JSON.stringify(body)).not.toContain('person@test.invalid');
    const broken = { prepare: () => ({ all: async () => { throw new Error('D1_ERROR: no such table: community_observations'); } }) } as unknown as D1Database;
    const r2 = await publicCommunity({ env: { COMMUNITY_EVIDENCE_DB: broken } } as never);
    expect(r2.status).toBe(503);
    expect(await r2.text()).not.toMatch(/D1_ERROR|no such table/);
  });
});

// ------------------------------------------------------------------ SEC-03 JPEG metadata check fails closed
const seg = (marker: number, payload: number[]) => [0xff, marker, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
const jpeg = (...segments: number[][]) => new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0, 2, 0xff, 0xd9]);
const APP0 = seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0]);
const EXIF = seg(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0]);

describe('SEC-03 review-copy photos must be provably free of location and identity metadata', () => {
  it('accepts a plain browser re-encode (JFIF, ICC profile, Adobe)', () => {
    expect(scanJpegHeaders(jpeg(APP0, seg(0xe2, [1, 2]), seg(0xee, [3])))).toBe('CLEAN');
    expect(checkPublicDerivative(jpeg(APP0))).toEqual({ ok: true });
  });
  it.each([
    ['EXIF / XMP (APP1)', EXIF],
    ['IPTC / Photoshop (APP13)', seg(0xed, [0x50, 0x68, 0x6f])],
    ['comment (COM)', seg(0xfe, [0x48, 0x69])],
    ['vendor APP segment (APP12)', seg(0xec, [0x44])],
  ])('rejects %s', (_label, segment) => {
    expect(jpegHasMetadata(jpeg(APP0, segment))).toBe(true);
    expect(checkPublicDerivative(jpeg(APP0, segment))).toEqual({ ok: false, reason: 'METADATA_PRESENT' });
  });
  it('rejects a structure it cannot follow instead of reporting it clean (EXIF hidden after a broken segment)', () => {
    const broken = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x05, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x00, ...EXIF, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
    expect(scanJpegHeaders(broken)).toBe('MALFORMED');
    expect(checkPublicDerivative(broken)).toEqual({ ok: false, reason: 'MALFORMED' });
  });
  it('rejects a segment length that runs past the end of the file, and a file with no image data', () => {
    expect(scanJpegHeaders(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x7f, 0xff, 0x00]))).toBe('MALFORMED');
    expect(scanJpegHeaders(new Uint8Array([0xff, 0xd8, ...APP0, 0xff, 0xd9]))).toBe('MALFORMED');
  });
});

// ------------------------------------------------------------------ SEC-04 corrections endpoint input validation
function correctionRequest(body: unknown, origin = 'https://substriva.test') {
  const text = JSON.stringify(body);
  return new Request('https://substriva.test/api/corrections', { method: 'POST', body: text,
    headers: { origin, 'content-type': 'application/json', 'content-length': String(new TextEncoder().encode(text).length) } });
}
function fakeCorrectionsDb() {
  const bound: unknown[][] = [];
  const db = { prepare: () => ({ bind: (...v: unknown[]) => { bound.push(v); return { run: async () => ({}) }; } }) } as unknown as D1Database;
  return { db, bound };
}

describe('SEC-04 corrections intake type-checks every field', () => {
  const ok = { correction_text: 'The source date shown is wrong (TEST).', supporting_url: 'https://example.test/doc' };
  it('stores only strings', async () => {
    const { db, bound } = fakeCorrectionsDb();
    const r = await postCorrection({ request: correctionRequest({ ...ok, submitter_name: 'Tester' }), env: { CORRECTIONS_DB: db } } as never);
    expect(r.status).toBe(201);
    expect(bound[0].every((v) => v === null || typeof v === 'string')).toBe(true);
  });
  it.each([
    ['an object in a text field', { ...ok, contact: { $gt: '' } }],
    ['an array body', [ok]],
    ['a non-https supporting link', { ...ok, supporting_url: 'javascript:alert(1)' }],
    ['a non-string correction', { correction_text: ['x'.repeat(20)] }],
  ])('refuses %s with 400 and writes nothing', async (_label, body) => {
    const { db, bound } = fakeCorrectionsDb();
    const r = await postCorrection({ request: correctionRequest(body), env: { CORRECTIONS_DB: db } } as never);
    expect(r.status).toBe(400);
    expect(bound).toHaveLength(0);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it('still refuses cross-origin posts before reading the body', async () => {
    const { db, bound } = fakeCorrectionsDb();
    const r = await postCorrection({ request: correctionRequest(ok, 'https://evil.test'), env: { CORRECTIONS_DB: db } } as never);
    expect(r.status).toBe(403);
    expect(bound).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ SEC-05 workspace shell only through the gate
describe('SEC-05 the workspace shell is not served outside the /app gate', () => {
  it('a direct /workspace-shell/ request gets a 404 with noindex, no-store and the workspace CSP', async () => {
    for (const res of [workspaceShellDirectRefusal(), await workspaceShellDirect()]) {
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-robots-tag')).toMatch(/noindex/);
      expect(res.headers.get('content-security-policy')).toMatch(/frame-ancestors 'none'/);
      expect(await res.text()).not.toMatch(/<script/i);
    }
  });
});

// ------------------------------------------------------------------ SEC-06 public security headers are present in config
describe('SEC-06 public/_headers carries the baseline security headers', () => {
  const h = readFileSync('public/_headers', 'utf8');
  const csp = /Content-Security-Policy:\s*(.+)/.exec(h)?.[1] ?? '';
  it.each([
    'Strict-Transport-Security: max-age=31536000', 'X-Content-Type-Options: nosniff', 'X-Frame-Options: DENY',
    'Referrer-Policy: strict-origin-when-cross-origin', 'Permissions-Policy:', 'Cross-Origin-Opener-Policy: same-origin',
  ])('has %s', (header) => expect(h).toContain(header));
  it('has a CSP with no eval, no inline script, no plugins and no framing', () => {
    expect(csp).toMatch(/default-src 'self'/);
    expect(csp).toMatch(/object-src 'none'/);
    expect(csp).toMatch(/frame-ancestors 'none'/);
    expect(csp).toMatch(/base-uri 'self'/);
    const script = /script-src ([^;]+)/.exec(csp)?.[1] ?? '';
    expect(script).not.toMatch(/unsafe-inline|unsafe-eval|wasm-unsafe-eval|\*|https:(\s|$)|data:/);
  });
  it('the only third-party script origin is Cloudflare Turnstile', () => {
    const script = /script-src ([^;]+)/.exec(csp)?.[1] ?? '';
    expect(script.split(/\s+/).filter((s) => s.startsWith('https://'))).toEqual(['https://challenges.cloudflare.com']);
  });
});

// ------------------------------------------------------------------ SEC-07 fixture data cannot reach a live bundle
describe('SEC-07 the fixture branch is removable at build time', () => {
  it('VITE_DATA_MODE is defined as a literal and dataset.ts compares it directly', () => {
    expect(readFileSync('vite.config.ts', 'utf8')).toMatch(/'import\.meta\.env\.VITE_DATA_MODE':\s*JSON\.stringify/);
    expect(readFileSync('src/evidence/dataset.ts', 'utf8')).toMatch(/const useFixtures = import\.meta\.env\.VITE_DATA_MODE === 'fixture';/);
  });
  it('the bundle checker fails a live build that contains fixture records', () => {
    expect(readFileSync('tools/check_bundle.py', 'utf8')).toMatch(/FIXTURE_MARKERS/);
  });
});
