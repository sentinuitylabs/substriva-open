/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Lambert Conformal Conic, two standard parallels (EPSG method 9802), on GRS80.
 *
 * Used for Vicgrid: EPSG:7899 (GDA2020 / Vicgrid) and EPSG:3111 (GDA94 / Vicgrid) share the projection parameters
 * lat_0 -37, lon_0 145, lat_1 -36, lat_2 -38, false origin 2,500,000 m E / 2,500,000 m N (confirmed against PROJ 9.8).
 * EPSG:3110 (AGD66 / Vicgrid66) uses a different false northing and datum and is deliberately NOT supported.
 *
 * Formulas: IOGP Guidance Note 7-2, section 3.1.1.1. Inverse latitude by fixed-point iteration.
 */
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const E = Math.sqrt(E2);
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface LccParams { lat0: number; lon0: number; lat1: number; lat2: number; fe: number; fn: number }

export const VICGRID: LccParams = { lat0: -37, lon0: 145, lat1: -36, lat2: -38, fe: 2_500_000, fn: 2_500_000 };

const mOf = (phi: number) => Math.cos(phi) / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
const tOf = (phi: number) => Math.tan(Math.PI / 4 - phi / 2) / ((1 - E * Math.sin(phi)) / (1 + E * Math.sin(phi))) ** (E / 2);

function constants(p: LccParams) {
  const phi1 = rad(p.lat1), phi2 = rad(p.lat2), phi0 = rad(p.lat0);
  const m1 = mOf(phi1), m2 = mOf(phi2);
  const t1 = tOf(phi1), t2 = tOf(phi2), t0 = tOf(phi0);
  const n = (Math.log(m1) - Math.log(m2)) / (Math.log(t1) - Math.log(t2));
  const f = m1 / (n * t1 ** n);
  const r0 = A * f * t0 ** n;
  return { n, f, r0 };
}

export function lccForward(lon: number, lat: number, p: LccParams = VICGRID): [number, number] {
  const { n, f, r0 } = constants(p);
  const r = A * f * tOf(rad(lat)) ** n;
  const theta = n * (rad(lon) - rad(p.lon0));
  return [p.fe + r * Math.sin(theta), p.fn + r0 - r * Math.cos(theta)];
}

export function lccInverse(x: number, y: number, p: LccParams = VICGRID): [number, number] {
  const { n, f, r0 } = constants(p);
  const dx = x - p.fe;
  const dy = r0 - (y - p.fn);
  const r = Math.sign(n) * Math.hypot(dx, dy);
  const t = (r / (A * f)) ** (1 / n);
  const theta = n > 0 ? Math.atan2(dx, dy) : Math.atan2(-dx, -dy);
  let phi = Math.PI / 2 - 2 * Math.atan(t);
  for (let i = 0; i < 15; i++) {
    const s = E * Math.sin(phi);
    const next = Math.PI / 2 - 2 * Math.atan(t * ((1 - s) / (1 + s)) ** (E / 2));
    if (Math.abs(next - phi) < 1e-14) { phi = next; break; }
    phi = next;
  }
  return [deg(theta / n) + p.lon0, deg(phi)];
}
