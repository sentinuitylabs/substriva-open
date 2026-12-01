/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Victorian parcel search: SPI, Lot on Plan, plan number, and "parcel at this point".
 *
 * Source: Vicmap Property, parcel polygon with parcel detail (WFS layer open-data-platform:v_parcel_mp) on the
 * DataVic open-data GeoServer, licensed CC BY 4.0. The schema (parcel_spi, parcel_lot_number, parcel_plan_number,
 * parcel_pfi, parcel_status, parcel_crown_status, parv_horiz_pos_uncertainty, parcel_ufi_created) was read from
 * the live DescribeFeatureType on 6 October 2026.
 *
 * SECURITY. The host and layer are constants, not configuration and not input: there is no way for a caller to
 * make Substriva fetch anything else. Search text is reduced to a strict character set and quoted before it
 * reaches the CQL filter. Requests still go through guardedFetch (https, no redirects, timeout, byte cap).
 *
 * MEANING. A parcel is a title or Crown land boundary. It never establishes who manages the land, what has been
 * done on it or whether it is safe. Every response says so, and reports management as UNKNOWN unless the
 * organisation's own Substriva records say otherwise.
 *
 * Disabled unless the deployment sets VICMAP_PARCEL_SEARCH = "enabled" (after the operator has run the live check
 * in docs/pilot/PARCEL_SEARCH_VERIFICATION.md). Address search is a separate flag because its layer has not been
 * verified live: VICMAP_ADDRESS_SEARCH = "enabled".
 */
import { Refusal, sha256Hex } from './identity';
import { guardedFetchJson, type Fetcher } from './remote';
import { bboxOf, canonicalGeometry, isAustralianLonLat, validateGeoJsonGeometry, type Geometry, type Position } from '../spatial/geometry';
import { classifyWkid } from '../spatial/crs';

export const VICMAP_WFS = 'https://opendata.maps.vic.gov.au/geoserver/wfs';
export const PARCEL_LAYER = 'open-data-platform:v_parcel_mp';
export const ADDRESS_LAYER = 'open-data-platform:address';
const LIMITS = { timeoutMs: 10_000, maxBytes: 4_000_000 };
const MAX_RESULTS = 25;

export const PARCEL_DATASET = {
  name: 'Vicmap Property - Parcel polygon with parcel detail',
  layer: PARCEL_LAYER,
  service: VICMAP_WFS,
  custodian: 'State of Victoria (Vicmap Property)',
  licence: 'CC BY 4.0',
  attribution: 'Vicmap Property © State of Victoria, licensed under CC BY 4.0.',
  requested_crs: 'EPSG:7844',
  transform_method: 'SERVER_SIDE_UNRECORDED',
  transform_note: 'Requested from the Vicmap WFS as GDA2020 (EPSG:7844). If the service stores another CRS it reprojects by a method it does not state.',
  catalogue: 'https://discover.data.vic.gov.au/dataset/vicmap-property-parcel-polygon-with-parcel-detail',
} as const;

export const CADASTRE_IS_NOT_MANAGEMENT =
  'A cadastral parcel records a title or Crown land boundary. It does not establish who manages the land, what has been done on it, or its condition.';

export type ParcelQuery =
  | { kind: 'SPI'; spi: string }
  | { kind: 'LOT_PLAN'; lot: string; plan: string }
  | { kind: 'PLAN'; plan: string };

const PLAN = /^(LP|PS|TP|CP|SP|RP|PC|CS|PP|SN|CN)\s?(\d{2,7}[A-Z]?)$/i;

/** Read what the officer typed. Only SPI / lot-on-plan / plan forms are recognised; anything else returns null. */
export function parseParcelQuery(raw: string): ParcelQuery | null {
  const q = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  if (q.length === 0 || q.length > 60) return null;
  // SPI, e.g. 12\LP12345, CA12~3\PP3456, 1~4\PP2345, 2\TP123456. Slash may be typed forwards.
  const spi = /^([A-Z0-9~-]{1,20})[\\/]([A-Z]{2}\d{2,7}[A-Z]?)$/.exec(q.replace(/\s/g, ''));
  if (spi) return { kind: 'SPI', spi: `${spi[1]}\\${spi[2]}` };
  const PLAN_ID = '((?:LP|PS|TP|CP|SP|RP|PC|CS|PP)\\s?\\d{2,7}[A-Z]?)';
  const lotFirst = new RegExp(`^(?:LOT\\s*)?([A-Z0-9]{1,8})\\s*(?:ON\\s+|/\\s*)?${PLAN_ID}$`).exec(q);
  if (lotFirst) return { kind: 'LOT_PLAN', lot: lotFirst[1], plan: lotFirst[2].replace(/\s/g, '') };
  const planFirst = new RegExp(`^${PLAN_ID}\\s+LOT\\s*([A-Z0-9]{1,8})$`).exec(q);
  if (planFirst) return { kind: 'LOT_PLAN', lot: planFirst[2], plan: planFirst[1].replace(/\s/g, '') };
  const plan = PLAN.exec(q);
  if (plan) return { kind: 'PLAN', plan: `${plan[1]}${plan[2]}`.toUpperCase() };
  return null;
}

/** Quote a value for CQL. Values have already been reduced to [A-Z0-9~\-\\]. */
const cql = (v: string) => {
  if (!/^[A-Z0-9~\\-]{1,30}$/.test(v)) throw new Refusal(422, 'PARCEL_QUERY_INVALID');
  return `'${v.replace(/'/g, "''")}'`;
};

export function parcelFilter(q: ParcelQuery): string {
  if (q.kind === 'SPI') return `parcel_spi=${cql(q.spi)}`;
  if (q.kind === 'LOT_PLAN') return `parcel_plan_number=${cql(q.plan)} AND parcel_lot_number=${cql(q.lot)}`;
  return `parcel_plan_number=${cql(q.plan)}`;
}

export function pointFilter([lon, lat]: Position): string {
  const d = 0.00002;            // ~2 m search box around the point; containment is then tested exactly
  const n = (v: number) => v.toFixed(7);
  return `BBOX(geom,${n(lon - d)},${n(lat - d)},${n(lon + d)},${n(lat + d)},'EPSG:7844')`;
}

export function parcelUrl(filter: string, layer: string = PARCEL_LAYER): string {
  const p = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: layer,
    outputFormat: 'application/json', srsName: 'EPSG:7844', count: String(MAX_RESULTS), cql_filter: filter });
  return `${VICMAP_WFS}?${p.toString()}`;
}

export interface ParcelResult {
  spi: string | null; lot: string | null; plan: string | null; pfi: string | null; status: string | null; crown_status: string | null;
  horizontal_uncertainty_m: number | null; source_version_at: string | null;
  geometry: Geometry; geometry_sha256: string; bbox: [number, number, number, number];
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : typeof v === 'number' ? String(v) : null);

function returnedCrsOk(body: Record<string, unknown>): boolean {
  const name = (body.crs as { properties?: { name?: unknown } } | undefined)?.properties?.name;
  if (name === undefined) return true;                        // GeoServer omits it when it is the request CRS default
  const m = /EPSG:{1,2}(?:[\d.]*:)?(\d{4,5})$/i.exec(String(name));
  return Boolean(m) && classifyWkid(Number(m![1]))?.wkid === 7844;
}

export async function fetchParcels(fetcher: Fetcher, filter: string): Promise<{ parcels: ParcelResult[]; rejected: number; truncated: boolean }> {
  const body = await guardedFetchJson(fetcher, parcelUrl(filter), LIMITS);
  if (body.type !== 'FeatureCollection' || !Array.isArray(body.features)) throw new Refusal(502, 'UPSTREAM_MALFORMED_JSON');
  if (!returnedCrsOk(body)) throw new Refusal(502, 'SOURCE_IGNORED_REQUESTED_CRS', 'The parcel service did not return GDA2020; nothing was drawn.');
  const parcels: ParcelResult[] = [];
  let rejected = 0;
  for (const f of (body.features as { geometry?: unknown; properties?: Record<string, unknown> }[]).slice(0, MAX_RESULTS)) {
    const g = validateGeoJsonGeometry(f.geometry);
    if (!g || !isAustralianLonLat(g)) { rejected++; continue; }   // swapped axes or projected metres: refuse, never move
    const p = f.properties ?? {};
    const unc = Number(p.parv_horiz_pos_uncertainty);
    parcels.push({
      spi: str(p.parcel_spi), lot: str(p.parcel_lot_number), plan: str(p.parcel_plan_number), pfi: str(p.parcel_pfi),
      status: str(p.parcel_status), crown_status: str(p.parcel_crown_status),
      horizontal_uncertainty_m: Number.isFinite(unc) && unc > 0 ? unc : null, source_version_at: str(p.parcel_ufi_created),
      geometry: g, geometry_sha256: await sha256Hex(canonicalGeometry(g)), bbox: bboxOf(g),
    });
  }
  return { parcels, rejected, truncated: (body.features as unknown[]).length >= MAX_RESULTS || Number(body.numberMatched ?? 0) > MAX_RESULTS };
}

// ------------------------------------------------------------------ point in polygon (parcel at point)
function inRing([x, y]: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function contains(g: Geometry, p: Position): boolean {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some((rings) => inRing(p, rings[0]) && !rings.slice(1).some((h) => inRing(p, h)));
}

// ------------------------------------------------------------------ address (separately gated, not yet verified live)
export function addressFilter(raw: string): string | null {
  const q = raw.trim().toUpperCase().replace(/[^A-Z0-9 /-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (q.length < 6 || q.length > 80 || !/\d/.test(q) || !/[A-Z]{3}/.test(q)) return null;
  return `ezi_address LIKE '${q.replace(/'/g, "''")}%'`;
}
