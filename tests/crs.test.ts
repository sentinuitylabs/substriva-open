/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { classifyWkid, crsProvenance, gda2020ToGda94, gda94ToGda2020, requestCrsFor } from '../src/spatial/crs';

const metres = (a: [number, number], b: [number, number]) => {
  const k = Math.cos((a[1] * Math.PI) / 180);
  return { e: (b[0] - a[0]) * 111320 * k, n: (b[1] - a[1]) * 110950 };
};

describe('CRS classification is declaration-only', () => {
  it('classifies GDA2020, GDA94 and Web Mercator families, including Esri aliases', () => {
    expect(classifyWkid(7855)).toMatchObject({ datum: 'GDA2020', kind: 'PROJECTED', label: 'GDA2020 / MGA zone 55' });
    expect(classifyWkid(28355)).toMatchObject({ datum: 'GDA94', label: 'GDA94 / MGA zone 55' });
    expect(classifyWkid(7899)?.datum).toBe('GDA2020');
    expect(classifyWkid(3111)?.datum).toBe('GDA94');
    expect(classifyWkid(102100)).toMatchObject({ wkid: 3857, datum: 'WGS84_UNSPECIFIED_REALISATION' });
  });
  it('returns null for anything it does not know, so callers refuse instead of guessing', () => {
    expect(classifyWkid(999999)).toBeNull();
    expect(classifyWkid(undefined)).toBeNull();
    expect(classifyWkid(2193)).toBeNull();                     // NZTM: real, but not Substriva's to assume
  });
  it('requests each source on its own datum', () => {
    expect(requestCrsFor(classifyWkid(7855)!)).toEqual({ requestWkid: 7844, storage: 'EPSG:7844', method: 'PROJECTION_ONLY_SAME_DATUM' });
    expect(requestCrsFor(classifyWkid(7844)!)).toEqual({ requestWkid: 7844, storage: 'EPSG:7844', method: 'NONE_SAME_CRS' });
    expect(requestCrsFor(classifyWkid(28355)!)).toEqual({ requestWkid: 4283, storage: 'EPSG:7844', method: 'HELMERT_7P_EPSG_8048' });
    // WGS 84 is NEVER promoted to GDA2020.
    expect(requestCrsFor(classifyWkid(3857)!)).toEqual({ requestWkid: 4326, storage: 'EPSG:4326', method: 'PROJECTION_ONLY_SAME_DATUM' });
  });
});

describe('EPSG:8048 GDA94 -> GDA2020', () => {
  it('moves Melbourne about 1.5 m north-north-east, within the published 1.5-1.8 m range', () => {
    const p: [number, number] = [145.2148, -37.7784];
    const d = metres(p, gda94ToGda2020(...p));
    expect(d.n).toBeGreaterThan(1.3); expect(d.n).toBeLessThan(1.7);
    expect(d.e).toBeGreaterThan(0.3); expect(d.e).toBeLessThan(0.8);
  });
  it('is larger in Perth than in Sydney, as the national shift pattern requires', () => {
    const per = metres([115.86, -31.95], gda94ToGda2020(115.86, -31.95));
    const syd = metres([151.2, -33.86], gda94ToGda2020(151.2, -33.86));
    expect(Math.hypot(per.e, per.n)).toBeGreaterThan(Math.hypot(syd.e, syd.n));
    expect(Math.hypot(per.e, per.n)).toBeLessThan(1.9);
  });
  it('round-trips to sub-millimetre', () => {
    const p: [number, number] = [144.9631, -37.8136];
    const back = gda2020ToGda94(...gda94ToGda2020(...p));
    const d = metres(p, back);
    expect(Math.hypot(d.e, d.n)).toBeLessThan(0.001);
  });
});

describe('stored geometry provenance', () => {
  it('legacy rows with no CRS columns read UNRECORDED and are not assigned a datum', () => {
    const p = crsProvenance({ storage_crs: null, horizontal_datum: null, source_crs: null, transform_method: null });
    expect(p.state).toBe('UNRECORDED');
    expect(p.horizontal_datum).toBeNull();
    expect(p.transform_note).toMatch(/not recorded/i);
  });
  it('a partially recorded row is still UNRECORDED (no half-assumptions)', () => {
    expect(crsProvenance({ storage_crs: 'EPSG:4326', horizontal_datum: null, transform_method: 'SERVER_SIDE_UNRECORDED' }).state).toBe('UNRECORDED');
  });
  it('a recorded WGS 84 row warns about metre-level realisation uncertainty', () => {
    const p = crsProvenance({ storage_crs: 'EPSG:4326', horizontal_datum: 'WGS84_UNSPECIFIED_REALISATION', transform_method: 'NONE_SAME_CRS' });
    expect(p.state).toBe('RECORDED');
    expect(p.display_note).toMatch(/3 m/);
  });
});
