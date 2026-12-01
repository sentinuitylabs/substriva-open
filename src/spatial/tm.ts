/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Transverse Mercator on GRS80 (MGA zones 46-59, GDA94 and GDA2020 share the ellipsoid), Krueger n-series to 4th
 * order (GDA2020 Technical Manual, sec. 5; Karney 2011). Accurate to well under a millimetre within a zone.
 *
 * Used ONLY by the alignment acceptance tool, to check independently what a council server returns: Substriva
 * never re-projects a source itself (it asks the source for geographic coordinates on the source's own datum).
 */
const A_ = 6378137;
const F_ = 1 / 298.257222101;
const N_ = F_ / (2 - F_);
const E_ = Math.sqrt(F_ * (2 - F_));
const K0 = 0.9996;
const FE = 500000;
const FN = 10000000;
const AA = (A_ / (1 + N_)) * (1 + N_ ** 2 / 4 + N_ ** 4 / 64);
const n = N_, n2 = n * n, n3 = n2 * n, n4 = n3 * n;
const ALPHA = [n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180, (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440,
  (61 * n3) / 240 - (103 * n4) / 140, (49561 * n4) / 161280];
const BETA = [n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360, n2 / 48 + n3 / 15 - (437 * n4) / 1440,
  (17 * n3) / 480 - (37 * n4) / 840, (4397 * n4) / 161280];
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** MGA zone for a GDA2020 / GDA94 MGA wkid, or null. */
export function mgaZone(wkid: number): number | null {
  if (wkid >= 7846 && wkid <= 7859) return wkid - 7800;
  if (wkid >= 28348 && wkid <= 28358) return wkid - 28300;
  return null;
}

export function geographicToMga(lon: number, lat: number, zone: number): [number, number] {
  const phi = rad(lat);
  const dl = rad(lon - (6 * zone - 183));
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - E_ * Math.atanh(E_ * Math.sin(phi)));
  const xip = Math.atan2(t, Math.cos(dl));
  const etap = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let xi = xip, eta = etap;
  for (let j = 1; j <= 4; j++) {
    xi += ALPHA[j - 1] * Math.sin(2 * j * xip) * Math.cosh(2 * j * etap);
    eta += ALPHA[j - 1] * Math.cos(2 * j * xip) * Math.sinh(2 * j * etap);
  }
  return [FE + K0 * AA * eta, FN + K0 * AA * xi];
}

export function mgaToGeographic(easting: number, northing: number, zone: number): [number, number] {
  const xi = (northing - FN) / (K0 * AA);
  const eta = (easting - FE) / (K0 * AA);
  let xip = xi, etap = eta;
  for (let j = 1; j <= 4; j++) {
    xip -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etap -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const taup = Math.sin(xip) / Math.sqrt(Math.sinh(etap) ** 2 + Math.cos(xip) ** 2);
  let tau = taup;
  for (let i = 0; i < 10; i++) {                              // Karney's Newton iteration for tau from tau'
    const tau1 = Math.sqrt(1 + tau * tau);
    const sig = Math.sinh(E_ * Math.atanh((E_ * tau) / tau1));
    const taupa = Math.sqrt(1 + sig * sig) * tau - sig * tau1;
    const dtau = ((taup - taupa) * (1 + (1 - E_ * E_) * tau * tau)) / ((1 - E_ * E_) * tau1 * Math.sqrt(1 + taupa * taupa));
    tau += dtau;
    if (Math.abs(dtau) < 1e-14) break;
  }
  return [6 * zone - 183 + deg(Math.atan2(Math.sinh(etap), Math.cos(xip))), deg(Math.atan(tau))];
}

/** Ground distance in metres between two nearby lon/lat points (local ellipsoidal radii; sub-mm at pilot scale). */
export function metresBetween([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const phi = rad((lat1 + lat2) / 2);
  const e2 = F_ * (2 - F_);
  const w = Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const m = (A_ * (1 - e2)) / (w ** 3);
  const nn = A_ / w;
  return Math.hypot(rad(lon2 - lon1) * nn * Math.cos(phi), rad(lat2 - lat1) * m);
}
