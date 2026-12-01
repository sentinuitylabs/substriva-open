/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
/**
 * Alignment / CRS acceptance tool. Independent Transverse Mercator (checked against the GDA published Flinders Peak
 * example), and the comparison report: discrepancies are reported in metres and never corrected. SYNTHETIC DATA ONLY.
 */
import { describe, expect, it } from 'vitest';
import { geographicToMga, metresBetween, mgaToGeographic, mgaZone } from '../src/spatial/tm';
import { alignmentCsv, alignmentMarkdown, runAlignmentCheck } from '../tools/institution/alignment_check';
import { fixtureFetch, LAYER_GDA2020, LAYER_GDA94, LAYER_UNKNOWN_CRS, LAYER_WEBMERC } from './fixtures/pilot/council';

const fetcher = (u: string) => fixtureFetch(u);

describe('independent Transverse Mercator (GRS80, MGA)', () => {
  // GDA Technical Manual worked example: Flinders Peak, zone 55.
  const lat = -(37 + 57 / 60 + 3.7203 / 3600), lon = 144 + 25 / 60 + 29.5244 / 3600;
  it('forward matches the published easting/northing to 0.1 mm', () => {
    const [e, n] = geographicToMga(lon, lat, 55);
    expect(Math.abs(e - 273741.2966)).toBeLessThan(0.0001);
    expect(Math.abs(n - 5796489.7769)).toBeLessThan(0.0001);
  });
  it('inverse returns the published geographic position to 0.1 mm', () => {
    expect(metresBetween(mgaToGeographic(273741.2966, 5796489.7769, 55), [lon, lat])).toBeLessThan(0.0001);
  });
  it('zones come only from MGA wkids (GDA2020 and GDA94), nothing is guessed', () => {
    expect([mgaZone(7855), mgaZone(28355), mgaZone(7899), mgaZone(3857)]).toEqual([55, 55, null, null]);
  });
});

describe('alignment check report', () => {
  it('GDA2020 MGA source: server output, Substriva path and independent conversion agree to millimetres', async () => {
    const r = await runAlignmentCheck({ layerUrl: LAYER_GDA2020, ids: ['101', '102', '103'], fetcher, toleranceM: 0.01 });
    expect(r.declared_crs).toBe('GDA2020 / MGA zone 55');
    expect(r.substriva_method).toBe('PROJECTION_ONLY_SAME_DATUM');
    for (const f of r.features) {
      for (const c of f.comparisons) {
        expect(c.verdict).toBe('WITHIN_TOLERANCE');
        expect(c.max_m!).toBeLessThan(0.002);
      }
    }
  });
  it('GDA94 source on a server with no datum transformation: the ~1.5 m disagreement is REPORTED, not corrected', async () => {
    const r = await runAlignmentCheck({ layerUrl: LAYER_GDA94, ids: ['101'], fetcher, toleranceM: 0.10 });
    expect(r.datum).toBe('GDA94');
    const [pi, sp] = r.features[0].comparisons;
    expect(pi.verdict).toBe('WITHIN_TOLERANCE');                 // Substriva path agrees with an independent EPSG:8048 conversion
    expect(sp.verdict).toBe('REVIEW');                           // the server's "GDA2020" is really GDA94
    expect(sp.max_m!).toBeGreaterThan(1.4);
    expect(sp.max_m!).toBeLessThan(1.8);
    expect(r.notes.join(' ')).toContain('do not average');
    const md = alignmentMarkdown(r);
    expect(md).toContain('REVIEW');
    expect(md).toContain('Nothing in this table was corrected');
    expect(alignmentCsv(r).split('\n')[0]).toBe('feature_id,vertices,comparison,max_m,mean_m,verdict');
  });
  it('Web Mercator / WGS 84 source: no GDA2020 claim is made, the server comparison is NOT CHECKED', async () => {
    const r = await runAlignmentCheck({ layerUrl: LAYER_WEBMERC, ids: ['101'], fetcher, toleranceM: 0.1 });
    expect(r.datum).toBe('WGS84_UNSPECIFIED_REALISATION');
    expect(r.features[0].comparisons.find((c) => c.between === 'S vs P')?.verdict).toBe('NOT_CHECKED');
    expect(r.notes.join(' ')).toContain('never calls it GDA2020');
  });
  it('unknown CRS: refused, nothing compared, stated plainly', async () => {
    const r = await runAlignmentCheck({ layerUrl: LAYER_UNKNOWN_CRS, ids: ['1'], fetcher, toleranceM: 0.1 });
    expect([r.declared_crs, r.substriva_method]).toEqual(['UNRECOGNISED', 'REFUSED']);
    expect(r.features[0].comparisons.every((c) => c.verdict === 'NOT_CHECKED')).toBe(true);
    expect(r.notes[0]).toContain('refuses such a layer rather than guess');
  });
  it('a workspace export that differs from the source is flagged', async () => {
    const ws = { features: [{ substriva: { source_feature_id: '101' }, geometry: { type: 'Polygon', coordinates: [[[145.2, -37.7], [145.21, -37.7], [145.21, -37.71], [145.2, -37.7]]] } }] };
    const r = await runAlignmentCheck({ layerUrl: LAYER_GDA2020, ids: ['101'], fetcher, toleranceM: 0.1, workspaceFeatures: ws as never });
    expect(r.features[0].comparisons.find((c) => c.between === 'W vs P')?.verdict).toBe('REVIEW');
  });
});
