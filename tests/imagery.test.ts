/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { groundResolution, nativeZoomForGsd, resolutionMessage, resolutionStatus } from '../src/spatial/resolution';
import { validateImagerySource, type ImagerySourceRow } from '../src/institution/imagery';

const LAT = -37.78;
const base: ImagerySourceRow = {
  source_id: 'img_t', organisation_id: 'org_t', label: 'T', provider: 'P', service_type: 'XYZ',
  url_template: 'https://tiles.council.example/ortho/{z}/{x}/{y}.png', access_mode: 'PROXY', credential_secret_ref: null,
  credential_placement: null, credential_name: null, credential_prefix: null, tile_min_zoom: 0, tile_max_zoom: 21, native_gsd_m: 0.075,
  capture_date: '2026-03-12', capture_date_basis: 'PROVIDER_METADATA', positional_accuracy_m: null, accuracy_basis: null, source_crs: null,
  horizontal_datum: 'GDA2020', coverage_west: null, coverage_south: null, coverage_east: null, coverage_north: null,
  attribution: 'A', licence_basis: 'L', limitations: '[]', is_test_fixture: 0,
};

describe('native resolution and over-zoom', () => {
  it('computes Melbourne ground resolution per zoom', () => {
    expect(groundResolution(19, LAT)).toBeCloseTo(0.236, 2);
    expect(groundResolution(21, LAT)).toBeCloseTo(0.059, 3);
    expect(nativeZoomForGsd(0.075, LAT)).toBe(20);
    expect(nativeZoomForGsd(0.5, LAT)).toBe(17);
  });
  it('is within native resolution while a screen pixel covers at least a source pixel', () => {
    expect(resolutionStatus(20, LAT, 0.075, 21).kind).toBe('WITHIN_NATIVE');
  });
  it('warns ENLARGED when a screen pixel is smaller than a source pixel, even before the tiles run out', () => {
    const s = resolutionStatus(21, LAT, 0.075, 21);
    expect(s.kind).toBe('ENLARGED');
    expect(resolutionMessage(s)).toMatchObject({ tone: 'warn' });
    expect(resolutionMessage(s).text).toMatch(/No additional ground detail/);
  });
  it('warns TILES_STRETCHED past the provider\'s deepest tiles', () => {
    expect(resolutionStatus(22, LAT, 0.075, 21).kind).toBe('TILES_STRETCHED');
    expect(resolutionMessage(resolutionStatus(23, LAT, 0.075, 21)).text).toMatch(/no additional ground detail/);
  });
  it('says it cannot assess when the provider states no resolution', () => {
    expect(resolutionStatus(19, LAT, null, 21).kind).toBe('GSD_NOT_STATED');
    expect(resolutionMessage(resolutionStatus(19, LAT, null, 21)).tone).toBe('unknown');
  });
  it('treats 50 cm satellite as enlarged from zoom 18 in Melbourne', () => {
    expect(resolutionStatus(17, LAT, 0.5, 20).kind).toBe('WITHIN_NATIVE');
    expect(resolutionStatus(18, LAT, 0.5, 20).kind).toBe('ENLARGED');
  });
});

describe('imagery source validation', () => {
  it('accepts a complete proxied source and exposes only the same-origin tile path', () => {
    const v = validateImagerySource(base, true);
    expect(v.ok).toBe(true);
    if (v.ok) { expect(v.view.tile_url).toBe('/api/institution/imagery/img_t/{z}/{x}/{y}'); expect(JSON.stringify(v.view)).not.toContain('council.example'); }
  });
  it.each([
    [{ url_template: 'http://tiles.council.example/{z}/{x}/{y}.png' }, 'acceptable https'],
    [{ url_template: 'https://tiles.council.example/{z}/{x}/{y}.png?apikey=abc' }, 'embeds a credential'],
    [{ url_template: 'https://{z}.tiles.council.example/a/{z}/{x}/{y}.png' }, 'host must be fixed'],
    [{ url_template: 'https://tiles.council.example/ortho/{z}/{x}.png' }, 'placeholders'],
    [{ service_type: 'WMTS_REST_WEBMERCATOR' }, 'placeholders'],
    [{ access_mode: 'PUBLIC_DIRECT', credential_secret_ref: 'ORGSECRET_ORG_T__K' }, 'public-direct'],
    [{ attribution: '  ' }, 'Attribution'],
    [{ native_gsd_m: -1 }, 'positive'],
    [{ service_type: 'WMS' }, 'Unsupported'],
    [{ url_template: 'https://127.0.0.1/{z}/{x}/{y}.png' }, 'acceptable https'],
  ])('rejects %j', (patch, reason) => {
    const v = validateImagerySource({ ...base, ...patch } as ImagerySourceRow, true);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain(reason);
  });
  it('rejects a source whose host is not approved for the organisation', () => {
    const v = validateImagerySource(base, false);
    expect(v.ok).toBe(false);
  });
  it('maps WMTS REST placeholders for public-direct delivery', () => {
    const v = validateImagerySource({ ...base, access_mode: 'PUBLIC_DIRECT', service_type: 'WMTS_REST_WEBMERCATOR',
      url_template: 'https://tiles.council.example/wmts/ortho/GoogleMapsCompatible/{TileMatrix}/{TileRow}/{TileCol}.png' }, true);
    expect(v.ok && v.view.tile_url).toBe('https://tiles.council.example/wmts/ortho/GoogleMapsCompatible/{z}/{y}/{x}.png');
  });
});
