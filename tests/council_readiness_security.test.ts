/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Adversarial checks on everything added in the council-readiness pass. Org B must never learn anything about
 * Org A; nobody can approve their own work or publish without the grant; secrets never leave the server.
 * ALL DATA IS SYNTHETIC TEST DATA.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { pilotHarness, ORIGIN } from './helpers/pilot_harness';
import { fixtureFetch, GIS_TOKEN_SECRET_NAME, GIS_TOKEN_VALUE, IMAGERY_SECRET_VALUE } from './fixtures/pilot/council';
import { VICMAP_WFS } from '../src/institution/parcels';
import { workspaceCsp } from '../src/institution/appGate';
import { readShapefileZip } from '../src/import/shapefile';
import { suggestMapping } from '../src/import/schema';
import { buildUploadRequest } from '../src/import/upload';
import { sha256HexOf } from '../src/import/model';

const RING = [[145.2140, -37.7781], [145.2146, -37.7781], [145.2146, -37.7786], [145.2140, -37.7786], [145.2140, -37.7781]];
async function fetcher(input: string, init?: RequestInit) {
  if (!input.startsWith(VICMAP_WFS)) return fixtureFetch(input, init);
  return new Response(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [RING] },
    properties: { parcel_spi: '12\\LP12345', parcel_lot_number: '12', parcel_plan_number: 'LP12345' } }] }), { headers: { 'content-type': 'application/json' } });
}

let h: Awaited<ReturnType<typeof pilotHarness>>;
let siteId = '';
const draft = (over: Record<string, unknown> = {}) => ({
  site_id: siteId, event_type: 'MULCH_REPLACEMENT', summary: 'Mulch replaced (TEST)', occurred_from: '2026-09-30', date_precision: 'DAY',
  evidence_class: 'DOCUMENT', known: ['A works order records it'], unknown: ['Depth applied'],
  sources: [{ source_id: 'src_wo_1', role: 'PRIMARY', title: 'Works order (TEST)', retrieved_at: '2026-10-01T00:00:00Z' }], ...over,
});

beforeAll(async () => {
  h = await pilotHarness({ fetchUpstream: fetcher, env: { VICMAP_PARCEL_SEARCH: 'enabled', [GIS_TOKEN_SECRET_NAME]: GIS_TOKEN_VALUE } });
  const bytes = new Uint8Array(readFileSync('tests/fixtures/import/beds_mga2020_z55.shp.zip'));
  const layer = await readShapefileZip(bytes);
  const up = await h.call('POST', '/api/institution/connections/geojson', 'alpha_admin', buildUploadRequest(layer,
    { declaredWkid: 7855, fromFileMetadata: true, mapping: suggestMapping(layer), displayName: 'Alpha beds (TEST)' }, { name: 'a.zip', bytes: bytes.length, sha256: await sha256HexOf(bytes) }));
  const s = await h.call('POST', '/api/institution/sites/from-feature', 'alpha_admin',
    { connection_id: up.body.id, source_feature_id: 'GB-2001', name: 'Alpha secret bed (TEST)', slug: 'alpha-secret-bed', site_kind: 'GARDEN_BED' });
  siteId = s.body.site_id;
});

describe('Org B learns nothing about Org A', () => {
  it('parcel results for Org B never mention Org A managed areas', async () => {
    const a = await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_ro');
    expect(a.body.parcels[0].substriva_records.state).toBe('ORGANISATION_RECORDS_NEARBY');
    const b = await h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'beta_admin');
    expect(b.body.parcels[0].substriva_records.state).toBe('UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD');
    expect(b.text).not.toContain('Alpha secret bed');
    expect(b.text).not.toContain(siteId);
  });
  it("Org B cannot export, record against, or read evidence for Org A's site by id", async () => {
    expect((await h.call('POST', '/api/institution/submissions', 'beta_admin', draft())).status).toBe(404);
    expect((await h.call('GET', `/api/institution/sites/${siteId}/evidence`, 'beta_admin')).status).toBe(404);
    const exp = await h.call('GET', '/api/institution/export/workspace?format=csv', 'beta_admin');
    expect(exp.text).not.toContain('Alpha secret bed');
  });
  it('an organisation_id or can_publish smuggled into a body is ignored', async () => {
    const r = await h.call('POST', '/api/institution/submissions', 'alpha_ops', { ...draft(), organisation_id: 'org_test_beta', can_publish: true });
    expect(r.status).toBe(201);
    expect(r.body.organisation_id).toBe('org_test_alpha');
    const pub = await h.call('POST', `/api/institution/submissions/${r.body.submission_id}/publish`, 'alpha_ops', { can_publish: true });
    expect(pub.status).toBe(403);
  });
});

describe('separation of duties and publisher authority', () => {
  it('a person holding both capture and review cannot approve their own record', async () => {
    const r = await h.call('POST', '/api/institution/submissions', 'alpha_admin', draft({ summary: 'Admin own record (TEST)' }));
    expect(r.status).toBe(201);
    const self = await h.call('POST', `/api/institution/submissions/${r.body.submission_id}/review`, 'alpha_admin', { decision: 'APPROVE' });
    expect(self.status).toBe(403);
    expect(self.body.error).toBe('SEPARATION_OF_DUTIES');
  });
  it('publishing an unreviewed record is refused even for the publisher', async () => {
    const r = await h.call('POST', '/api/institution/submissions', 'alpha_ops', draft({ summary: 'Unreviewed (TEST)' }));
    const p = await h.call('POST', `/api/institution/submissions/${r.body.submission_id}/publish`, 'alpha_rev', {});
    expect(p.status).toBe(409);
    expect(p.body.error).toBe('NOT_APPROVED');
  });
});

describe('draft rules are enforced at submission', () => {
  it('refuses a chemical application recorded from a witness account', async () => {
    const r = await h.call('POST', '/api/institution/submissions', 'alpha_ops', draft({ event_type: 'HERBICIDE_APPLICATION', evidence_class: 'WITNESS' }));
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('DRAFT_INVALID');
  });
  it('refuses a non-https evidence link and a malformed fingerprint', async () => {
    const bad = (s: Record<string, unknown>) => draft({ sources: [{ source_id: 'src_x_1', role: 'PRIMARY', title: 'x', retrieved_at: '2026-10-01', ...s }] });
    expect((await h.call('POST', '/api/institution/submissions', 'alpha_ops', bad({ url: 'http://records.example/wo' }))).status).toBe(422);
    expect((await h.call('POST', '/api/institution/submissions', 'alpha_ops', bad({ content_sha256: 'not-a-hash' }))).status).toBe(422);
    expect((await h.call('POST', '/api/institution/submissions', 'alpha_ops', bad({ role: 'CORROBORATING' }))).status).toBe(422);
  });
});

describe('request hygiene on the new endpoints', () => {
  it('requires sign-in for export, parcels and imports', async () => {
    for (const [m, p] of [['GET', '/api/institution/export/workspace'], ['GET', '/api/institution/parcels?q=12%5CLP1'], ['POST', '/api/institution/connections/geojson']] as const) {
      expect((await h.call(m, p, null, m === 'POST' ? {} : undefined)).status, p).toBe(401);
    }
  });
  it('refuses a cross-origin import', async () => {
    const res = await h.raw('POST', '/api/institution/connections/geojson', 'alpha_admin', {}, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(ORIGIN).not.toBe('https://evil.example');
  });
  it('refuses an oversized upload before parsing it', async () => {
    const res = await h.raw('POST', '/api/institution/connections/geojson', 'alpha_admin', { pad: 'x'.repeat(1_300_000) });
    expect(res.status).toBe(413);
  });
  it('a contributor cannot export', async () => {
    expect((await h.call('GET', '/api/institution/export/workspace', 'alpha_ops')).status).toBe(403);
  });
  it('no response carries a deployment secret', async () => {
    const texts = await Promise.all([
      h.call('GET', '/api/institution/workspace', 'alpha_admin'), h.call('GET', '/api/institution/connections', 'alpha_admin'),
      h.call('GET', '/api/institution/export/workspace?format=geojson', 'alpha_admin'), h.call('GET', '/api/institution/parcels?q=12%5CLP12345', 'alpha_admin'),
    ]);
    for (const t of texts) {
      expect(t.text).not.toContain(IMAGERY_SECRET_VALUE);
      expect(t.text).not.toContain(GIS_TOKEN_VALUE);
    }
  });
});

describe('content security policy scope', () => {
  it('only the workspace may compile WebAssembly, and nowhere allows JavaScript eval', () => {
    const ws = workspaceCsp([]);
    expect(ws).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(ws).not.toMatch(/'unsafe-eval'/);
    const pub = readFileSync('public/_headers', 'utf8');
    expect(pub).not.toMatch(/wasm-unsafe-eval|'unsafe-eval'/);
    expect(pub).toMatch(/frame-ancestors 'none'/);
    expect(pub).toMatch(/Strict-Transport-Security/);
  });
});
