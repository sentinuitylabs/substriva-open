/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/** Parse "lat, lon" or "lon, lat" decimal degrees. Australian ranges make the order unambiguous. */
export function parseCoordinates(q: string): [number, number] | null {
  const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q);
  if (!m) return null;
  const a = Number(m[1]), b = Number(m[2]);
  const isLat = (v: number) => v <= -9 && v >= -45;
  const isLon = (v: number) => v >= 112 && v <= 155;
  if (isLat(a) && isLon(b)) return [a, b];
  if (isLon(a) && isLat(b)) return [b, a];
  return null;
}
