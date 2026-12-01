/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/** One projection for every level, so the camera can move between them continuously. */
export const LAT0 = -32;
const K = Math.cos((LAT0 * Math.PI) / 180);

export const project = (lon: number, lat: number): [number, number] => [lon * K, -lat];

export function pathFromMultiPolygon(coords: number[][][][]): string {
  let d = '';
  for (const poly of coords) for (const ring of poly) {
    ring.forEach(([lon, lat], i) => {
      const [x, y] = project(lon, lat);
      d += `${i ? 'L' : 'M'}${x.toFixed(4)} ${y.toFixed(4)}`;
    });
    d += 'Z';
  }
  return d;
}

export type Box = [number, number, number, number]; // x, y, w, h in projected units

export function boxFromBbox(b: [number, number, number, number], padFrac = 0.08, aspect = 1.4): Box {
  const [x0, y1] = project(b[0], b[1]);
  const [x1, y0] = project(b[2], b[3]);
  let w = x1 - x0, h = y1 - y0;
  const cx = x0 + w / 2, cy = y0 + h / 2;
  w *= 1 + padFrac * 2; h *= 1 + padFrac * 2;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  return [cx - w / 2, cy - h / 2, w, h];
}

export const lerpBox = (a: Box, b: Box, t: number): Box => {
  // Interpolate in log-scale for width/height so zooming feels uniform.
  const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  const w = Math.exp(Math.log(a[2]) + (Math.log(b[2]) - Math.log(a[2])) * e);
  const h = Math.exp(Math.log(a[3]) + (Math.log(b[3]) - Math.log(a[3])) * e);
  const cxa = a[0] + a[2] / 2, cya = a[1] + a[3] / 2, cxb = b[0] + b[2] / 2, cyb = b[1] + b[3] / 2;
  const cx = cxa + (cxb - cxa) * e, cy = cya + (cyb - cya) * e;
  return [cx - w / 2, cy - h / 2, w, h];
};

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
