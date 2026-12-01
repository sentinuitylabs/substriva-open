/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * GeoJSON reader. RFC 7946 GeoJSON is WGS 84 longitude/latitude, but council exports often carry a legacy
 * `crs` member (e.g. GDA2020 MGA zone 55) or none at all. A legacy `crs` naming an EPSG code is the file's own
 * declaration. With no `crs` member the CRS is UNDETERMINED: the uploader confirms it (EPSG:4326 is offered,
 * because that is what RFC 7946 says, but it is not assumed).
 */
import { validateGeoJsonGeometry } from '../spatial/geometry';
import { identifyPrj, type PrjResult } from './prj';
import { ImportError, scalar, type ParsedFeature, type ParsedLayer, type SourceField } from './model';

export const MAX_GEOJSON_FEATURES = 20_000;

function declaredCrs(fc: Record<string, unknown>): PrjResult {
  const crs = fc.crs as { properties?: { name?: unknown } } | undefined;
  const name = typeof crs?.properties?.name === 'string' ? crs.properties.name : null;
  if (!name) return { state: 'UNDETERMINED', name: null, reason: 'The file has no crs member. RFC 7946 GeoJSON is WGS 84 longitude/latitude; confirm that or declare the CRS.' };
  if (/CRS84$/i.test(name)) return { state: 'IDENTIFIED', wkid: 4326, name, basis: 'EPSG_AUTHORITY' };
  const m = /EPSG:(?:[\d.]*:)?(\d{4,5})\s*$/i.exec(name);
  if (!m) return { state: 'UNDETERMINED', name, reason: `The crs member "${name}" is not an EPSG code Substriva reads.` };
  const r = identifyPrj(`GEOGCS["${name.replace(/"/g, '')}",AUTHORITY["EPSG","${m[1]}"]]`);
  return r.state === 'IDENTIFIED' ? { ...r, name, basis: 'EPSG_AUTHORITY' } : r;
}

export function readGeoJson(text: string, layerName = 'GeoJSON'): ParsedLayer {
  let parsed: unknown;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new ImportError('The file is not valid JSON.'); }
  const fc = parsed as Record<string, unknown>;
  const list = fc?.type === 'FeatureCollection' && Array.isArray(fc.features) ? fc.features
    : fc?.type === 'Feature' ? [fc] : null;
  if (!list) throw new ImportError('The file is not a GeoJSON Feature or FeatureCollection.');
  if (list.length > MAX_GEOJSON_FEATURES) throw new ImportError(`The file has ${list.length} features; at most ${MAX_GEOJSON_FEATURES} are accepted.`);
  const order: string[] = [];
  const types = new Map<string, Set<string>>();
  const features: ParsedFeature[] = [];
  const skipped: { index: number; reason: string }[] = [];
  let nested = false, idCopied = false;
  list.forEach((raw, i) => {
    const f = raw as { geometry?: unknown; properties?: unknown; id?: unknown };
    const props: Record<string, unknown> = {};
    const src = f?.properties && typeof f.properties === 'object' && !Array.isArray(f.properties) ? (f.properties as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(src)) {
      if (v !== null && typeof v === 'object') nested = true;
      props[k] = scalar(v);
    }
    if ((typeof f?.id === 'string' || typeof f?.id === 'number') && !('id' in props)) { props.id = f.id; idCopied = true; }
    for (const [k, v] of Object.entries(props)) {
      if (!types.has(k)) { types.set(k, new Set()); order.push(k); }
      if (v !== null) types.get(k)!.add(typeof v);
    }
    if (f?.geometry === null || f?.geometry === undefined) { skipped.push({ index: i, reason: 'Feature has no geometry' }); return; }
    if ((f.geometry as { type?: unknown }).type === 'GeometryCollection') { skipped.push({ index: i, reason: 'GeometryCollection is not supported' }); return; }
    const g = validateGeoJsonGeometry(f.geometry);
    if (!g) { skipped.push({ index: i, reason: 'Geometry is malformed' }); return; }
    features.push({ index: i, geometry: g, properties: props });
  });
  const fields: SourceField[] = order.map((name) => {
    const t = [...(types.get(name) ?? [])];
    return { name, type: t.length === 1 ? (t[0] === 'number' ? 'number' : t[0] === 'boolean' ? 'boolean' : 'text') : t.length === 0 ? 'empty' : 'mixed' };
  });
  const warnings: string[] = [];
  if (nested) warnings.push('Some attribute values are objects or lists; they are kept as JSON text.');
  if (idCopied) warnings.push('Feature ids were copied into an attribute named "id" so they can be mapped.');
  return { format: 'GEOJSON', layerName, fields, features, skipped, crs: declaredCrs(fc), warnings };
}
