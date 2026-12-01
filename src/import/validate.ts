/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Geometry validity checks run on every imported feature, in the browser preview AND again on the server.
 * Problems are FLAGGED, never silently repaired: the officer sees them before committing, and the flags are
 * stored with the import record so they travel with the data.
 *
 * Checks: unclosed polygon ring, ring with fewer than 3 distinct points, self-intersecting ring (non-adjacent
 * segments crossing), repeated consecutive vertices. Rings with more than MAX_CHECK_VERTICES vertices are
 * marked SELF_INTERSECTION_NOT_CHECKED rather than skipped quietly. Crossings BETWEEN rings are not checked.
 */
import type { Geometry, Position } from '../spatial/geometry';

export type ValidationFlag = 'UNCLOSED_RING' | 'TOO_FEW_DISTINCT_POINTS' | 'SELF_INTERSECTION' | 'REPEATED_VERTEX' | 'SELF_INTERSECTION_NOT_CHECKED';
export const MAX_CHECK_VERTICES = 2000;

export const FLAG_TEXT: Record<ValidationFlag, string> = {
  UNCLOSED_RING: 'A polygon ring does not end where it starts.',
  TOO_FEW_DISTINCT_POINTS: 'A polygon ring has fewer than three distinct points.',
  SELF_INTERSECTION: 'A polygon ring crosses itself. Areas and containment may be wrong until it is fixed in the source GIS.',
  REPEATED_VERTEX: 'Consecutive duplicate vertices (harmless, noted for completeness).',
  SELF_INTERSECTION_NOT_CHECKED: 'A ring is too complex to check for self-intersection in the browser; not checked.',
};

const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];
const orient = (a: Position, b: Position, c: Position) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const onSeg = (a: Position, b: Position, p: Position) =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

function segmentsIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onSeg(a, b, c)) || (o2 === 0 && onSeg(a, b, d)) || (o3 === 0 && onSeg(c, d, a)) || (o4 === 0 && onSeg(c, d, b));
}

function ringFlags(ring: Position[], out: Set<ValidationFlag>) {
  if (!same(ring[0], ring[ring.length - 1])) out.add('UNCLOSED_RING');
  const pts: Position[] = [];
  for (const p of ring) {
    if (pts.length && same(pts[pts.length - 1], p)) { out.add('REPEATED_VERTEX'); continue; }
    pts.push(p);
  }
  const distinct = new Set(pts.map((p) => `${p[0]},${p[1]}`));
  if (distinct.size < 3) { out.add('TOO_FEW_DISTINCT_POINTS'); return; }
  const closed = same(pts[0], pts[pts.length - 1]) ? pts : [...pts, pts[0]];
  const n = closed.length - 1;                       // segment count
  if (n > MAX_CHECK_VERTICES) { out.add('SELF_INTERSECTION_NOT_CHECKED'); return; }
  for (let i = 0; i < n; i++) {
    const [a, b] = [closed[i], closed[i + 1]];
    const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]), minY = Math.min(a[1], b[1]), maxY = Math.max(a[1], b[1]);
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;          // first and last segments share the closing vertex
      const [c, d] = [closed[j], closed[j + 1]];
      if (Math.max(c[0], d[0]) < minX || Math.min(c[0], d[0]) > maxX || Math.max(c[1], d[1]) < minY || Math.min(c[1], d[1]) > maxY) continue;
      if (segmentsIntersect(a, b, c, d)) { out.add('SELF_INTERSECTION'); return; }
    }
  }
}

export function validationFlags(g: Geometry): ValidationFlag[] {
  const out = new Set<ValidationFlag>();
  if (g.type === 'Polygon') g.coordinates.forEach((r) => ringFlags(r, out));
  else if (g.type === 'MultiPolygon') g.coordinates.forEach((p) => p.forEach((r) => ringFlags(r, out)));
  else if (g.type === 'LineString' || g.type === 'MultiLineString') {
    const paths = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
    for (const path of paths) for (let i = 1; i < path.length; i++) if (same(path[i - 1], path[i])) out.add('REPEATED_VERTEX');
  }
  return [...out].sort();
}

/** Flags that make a geometry unsafe to rely on until fixed at source (shown as warnings, not just notes). */
export const SERIOUS_FLAGS: readonly ValidationFlag[] = ['UNCLOSED_RING', 'TOO_FEW_DISTINCT_POINTS', 'SELF_INTERSECTION'];
