/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Provider-neutral imagery for the council workspace.
 *
 * A source is registered by Substriva at provisioning (licence confirmed by people, not code) and is
 * immutable; changing it means revoking it and registering another. The browser receives METADATA and a
 * tile URL. For PROXY sources the tile URL is Substriva's own same-origin path; the provider URL and any
 * credential stay on the server. Credentials are named secrets, prefixed per organisation.
 */
import { Refusal, type D1Like } from './identity';
import { checkRemoteUrl, guardedFetch, hostApproved, resolveOrgSecret, type Fetcher } from './remote';

export type ServiceType = 'XYZ' | 'WMTS_REST_WEBMERCATOR' | 'ARCGIS_TILE_WEBMERCATOR';

export interface ImagerySourceRow {
  source_id: string; organisation_id: string; label: string; provider: string; service_type: string;
  url_template: string; access_mode: string; credential_secret_ref: string | null; credential_placement: string | null;
  credential_name: string | null; credential_prefix: string | null; tile_min_zoom: number; tile_max_zoom: number;
  native_gsd_m: number | null; capture_date: string | null; capture_date_basis: string; positional_accuracy_m: number | null;
  accuracy_basis: string | null; source_crs: string | null; horizontal_datum: string | null;
  coverage_west: number | null; coverage_south: number | null; coverage_east: number | null; coverage_north: number | null;
  attribution: string; licence_basis: string; limitations: string; is_test_fixture: number;
}

/** What the browser is allowed to know about a source. */
export interface ImageryView {
  id: string; label: string; provider: string; service_type: ServiceType; tile_url: string; delivery: 'PROXY' | 'PUBLIC_DIRECT';
  tile_min_zoom: number; tile_max_zoom: number; native_gsd_m: number | null;
  capture_date: string | null; capture_date_basis: string; positional_accuracy_m: number | null; accuracy_basis: string | null;
  source_crs: string | null; horizontal_datum: string | null; coverage: [number, number, number, number] | null;
  attribution: string; licence_basis: string; limitations: string[]; test_fixture: boolean;
}

const PLACEHOLDERS: Record<ServiceType, RegExp[]> = {
  XYZ: [/\{z\}/, /\{x\}/, /\{y\}/],
  WMTS_REST_WEBMERCATOR: [/\{TileMatrix\}/, /\{TileRow\}/, /\{TileCol\}/],
  ARCGIS_TILE_WEBMERCATOR: [/\/tile\/\{z\}\/\{y\}\/\{x\}/],
};
/** Credentials must come from a secret reference, never from the stored template. */
const CREDENTIAL_PARAM = /[?&](api[_-]?key|key|token|access[_-]?token|apikey|sig|signature|auth|password|secret|client[_-]?secret)=/i;

export type Validated = { ok: true; view: ImageryView; row: ImagerySourceRow } | { ok: false; id: string; label: string; reason: string };

export function validateImagerySource(row: ImagerySourceRow, hostIsApproved: boolean): Validated {
  const fail = (reason: string): Validated => ({ ok: false, id: row.source_id, label: row.label, reason });
  const type = row.service_type as ServiceType;
  if (!PLACEHOLDERS[type]) return fail('Unsupported service type');
  let url: URL;
  try { url = checkRemoteUrl(row.url_template.replace(/\{[A-Za-z]+\}/g, '0')); } catch { return fail('Tile URL is not an acceptable https URL'); }
  if (!/^https:\/\/[^/{}?#]+\//.test(row.url_template)) return fail('Tile URL host must be fixed (no placeholders in the host)');
  if (!hostIsApproved) return fail('Imagery host is not approved for this organisation');
  if (!PLACEHOLDERS[type].every((r) => r.test(row.url_template))) return fail('Tile URL lacks the placeholders its service type needs');
  if (CREDENTIAL_PARAM.test(row.url_template)) return fail('Tile URL embeds a credential; credentials must be secret references');
  if (row.access_mode === 'PUBLIC_DIRECT' && row.credential_secret_ref) return fail('A public-direct source cannot carry a credential');
  if (!row.attribution?.trim() || !row.licence_basis?.trim()) return fail('Attribution and licence basis are required');
  if (row.native_gsd_m !== null && !(row.native_gsd_m > 0)) return fail('Native resolution must be positive when stated');
  if (!(row.tile_max_zoom >= row.tile_min_zoom && row.tile_max_zoom <= 24)) return fail('Tile zoom range invalid');
  let limitations: string[] = [];
  try { limitations = JSON.parse(row.limitations || '[]'); } catch { return fail('Limitations are not valid JSON'); }
  const proxied = row.access_mode === 'PROXY';
  const directTemplate = row.url_template.replace('{TileMatrix}', '{z}').replace('{TileRow}', '{y}').replace('{TileCol}', '{x}');
  void url;
  return {
    ok: true, row,
    view: {
      id: row.source_id, label: row.label, provider: row.provider, service_type: type,
      tile_url: proxied ? `/api/institution/imagery/${row.source_id}/{z}/{x}/{y}` : directTemplate,
      delivery: proxied ? 'PROXY' : 'PUBLIC_DIRECT',
      tile_min_zoom: row.tile_min_zoom, tile_max_zoom: row.tile_max_zoom, native_gsd_m: row.native_gsd_m,
      capture_date: row.capture_date_basis === 'NOT_STATED' ? null : row.capture_date, capture_date_basis: row.capture_date_basis,
      positional_accuracy_m: row.positional_accuracy_m, accuracy_basis: row.accuracy_basis, source_crs: row.source_crs,
      horizontal_datum: row.horizontal_datum,
      coverage: row.coverage_west !== null && row.coverage_south !== null && row.coverage_east !== null && row.coverage_north !== null
        ? [row.coverage_west, row.coverage_south, row.coverage_east, row.coverage_north] : null,
      attribution: row.attribution, licence_basis: row.licence_basis, limitations: Array.isArray(limitations) ? limitations.map(String) : [],
      test_fixture: row.is_test_fixture === 1,
    },
  };
}

export async function listImagery(db: D1Like, organisationId: string): Promise<Validated[]> {
  const rows = (await db.prepare(
    'SELECT * FROM active_imagery_sources WHERE organisation_id = ? ORDER BY registered_at, source_id',
  ).bind(organisationId).all<ImagerySourceRow>()).results;
  const out: Validated[] = [];
  for (const row of rows) {
    let host = '';
    try { host = new URL(row.url_template.replace(/\{[A-Za-z]+\}/g, '0')).hostname; } catch { /* reported by validate */ }
    out.push(validateImagerySource(row, host ? await hostApproved(db, organisationId, host, 'IMAGERY') : false));
  }
  return out;
}

export function upstreamTileUrl(row: ImagerySourceRow, z: number, x: number, y: number): string {
  return row.url_template
    .replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
    .replace('{TileMatrix}', String(z)).replace('{TileRow}', String(y)).replace('{TileCol}', String(x));
}

const TILE_LIMITS = { timeoutMs: 8000, maxBytes: 1_500_000, accept: /^image\/(png|jpeg|jpg|webp)/ };

/** Proxy one tile for the principal's organisation. The source must be active, valid and the org's own. */
/** Synthetic test-fixture imagery is only ever served where the deployment says it is not production. */
export function fixturesAllowed(env: Record<string, unknown>): boolean {
  return env.SUBSTRIVA_ENV === 'staging' || env.SUBSTRIVA_ENV === 'local';
}
export const FIXTURE_REFUSED_REASON = 'Synthetic test imagery is never served outside a staging or local test deployment';

export async function proxyTile(db: D1Like, organisationId: string, env: Record<string, unknown>, fetcher: Fetcher,
                                sourceId: string, zs: string, xs: string, ys: string): Promise<Response> {
  if (![zs, xs, ys].every((v) => /^\d{1,8}$/.test(v))) throw new Refusal(400, 'TILE_COORDINATES_INVALID');
  const [z, x, y] = [Number(zs), Number(xs), Number(ys)];
  const row = await db.prepare(
    'SELECT * FROM active_imagery_sources WHERE source_id = ? AND organisation_id = ?',
  ).bind(sourceId, organisationId).first<ImagerySourceRow>();
  if (!row) throw new Refusal(404, 'NOT_FOUND');                       // another org's source looks absent
  const host = new URL(row.url_template.replace(/\{[A-Za-z]+\}/g, '0')).hostname;
  const v = validateImagerySource(row, await hostApproved(db, organisationId, host, 'IMAGERY'));
  if (!v.ok) throw new Refusal(409, 'IMAGERY_SOURCE_INVALID', v.reason);
  if (row.is_test_fixture === 1 && !fixturesAllowed(env)) throw new Refusal(409, 'IMAGERY_SOURCE_INVALID', FIXTURE_REFUSED_REASON);
  if (row.access_mode !== 'PROXY') throw new Refusal(409, 'IMAGERY_SOURCE_NOT_PROXIED');
  if (z < row.tile_min_zoom || z > row.tile_max_zoom || x >= 2 ** z || y >= 2 ** z) throw new Refusal(404, 'TILE_OUT_OF_RANGE');
  let url = upstreamTileUrl(row, z, x, y);
  const headers: Record<string, string> = {};
  const secret = resolveOrgSecret(env, organisationId, row.credential_secret_ref);
  if (secret !== null) {
    const name = row.credential_name ?? '';
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) throw new Refusal(503, 'CREDENTIAL_REFERENCE_INVALID');
    if (row.credential_placement === 'QUERY') url += `${url.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(secret)}`;
    else headers[name] = `${row.credential_prefix ?? ''}${secret}`;
  }
  const { bytes, contentType } = await guardedFetch(fetcher, url, { ...TILE_LIMITS, headers });
  return new Response(bytes as BodyInit, {
    status: 200,
    headers: { 'content-type': contentType, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff',
               'x-substriva-imagery-source': row.source_id },
  });
}
