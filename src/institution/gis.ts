/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Read-only council GIS connections.
 *
 * ArcGIS REST FeatureServer / MapServer LAYER urls (one layer per connection) and uploaded GeoJSON
 * snapshots. Substriva only ever issues GET requests for layer metadata and `query`; there is no code
 * path that edits, applies edits, or deletes in a council service.
 *
 * Every geometry leaves this module with: the CRS the source declared, the CRS it was requested in,
 * the transformation applied (if any), and a SHA-256 of its canonical stored form.
 */
import { Refusal, sha256Hex, type D1Like } from './identity';
import { checkRemoteUrl, guardedFetchJson, requireApprovedHost, resolveOrgSecret, type Fetcher } from './remote';
import { classifyWkid, gda94ToGda2020, requestCrsFor, TRANSFORM_NOTE, type Datum, type StorageCrs, type TransformMethod } from '../spatial/crs';
import { bboxOf, canonicalGeometry, esriToGeoJson, isAustralianLonLat, mapPositions, validateGeoJsonGeometry, type Geometry } from '../spatial/geometry';
import { DECLARABLE_UPLOAD_WKIDS, PROJECTION_STEP_NOTE, plausibleForProjected, projectionStepFor, toGeographicSameDatum, type ProjectionStep } from '../spatial/project';
import { MAX_ATTRIBUTE_CHARS, MAX_RETAINED_FIELDS, type FieldMapping, type ImportManifest, type ServerImportRecord } from '../import/schema';
import { validationFlags, type ValidationFlag } from '../import/validate';

const LAYER_PATH = /^((?:\/[A-Za-z0-9_.~-]+)*\/rest\/services(?:\/[A-Za-z0-9_.~-]+)+)\/(FeatureServer|MapServer)\/(\d{1,4})\/?$/;
const META_LIMITS = { timeoutMs: 8000, maxBytes: 512_000 };
const QUERY_LIMITS = { timeoutMs: 12000, maxBytes: 6_000_000 };
export const MAX_FEATURES_PER_VIEW = 1000;
export const MAX_BBOX_SPAN_DEG = 0.06;                  // about 5 km: a viewport, not a council-wide dump
export const MAX_SNAPSHOT_BYTES = 1_000_000;
export const MAX_SNAPSHOT_FEATURES = 2000;

export interface ConnectionRow {
  connection_id: string; organisation_id: string; kind: string; display_name: string; layer_url: string | null;
  hostname: string | null; source_layer_name: string | null; geometry_type: string | null; object_id_field: string | null;
  global_id_field: string | null; display_field: string | null; edit_date_field: string | null; source_wkid: number | null;
  source_crs_label: string; crs_declaration_basis: string; horizontal_datum: Datum; request_wkid: number | null;
  storage_crs: StorageCrs; transform_method: TransformMethod; copyright_text: string | null; max_record_count: number | null;
  credential_secret_ref: string | null; snapshot_geojson: string | null; snapshot_sha256: string | null;
  snapshot_feature_count: number | null; id_property: string | null; access: string; created_by: string; created_at: string;
}

/** Normalise a pasted ArcGIS layer URL. Anything but a plain layer URL is refused. */
export function parseArcgisLayerUrl(raw: string): { url: URL; layerUrl: string; kind: 'ARCGIS_FEATURE_LAYER' | 'ARCGIS_MAPSERVER_LAYER'; layerId: number } {
  const u = checkRemoteUrl(raw.trim());
  if (u.search && u.search !== '?') throw new Refusal(422, 'URL_QUERY_NOT_ALLOWED', 'Paste the layer URL without parameters');
  if (u.hash) throw new Refusal(422, 'URL_QUERY_NOT_ALLOWED');
  const m = LAYER_PATH.exec(u.pathname);
  if (!m) throw new Refusal(422, 'URL_NOT_AN_ARCGIS_LAYER', 'Expected …/rest/services/…/FeatureServer/<layer> or …/MapServer/<layer>');
  const layerUrl = `https://${u.hostname}${m[1]}/${m[2]}/${Number(m[3])}`;
  return { url: u, layerUrl, kind: m[2] === 'FeatureServer' ? 'ARCGIS_FEATURE_LAYER' : 'ARCGIS_MAPSERVER_LAYER', layerId: Number(m[3]) };
}

function withToken(url: string, token: string | null): string {
  return token ? `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}` : url;
}

const GEOMETRY_TYPES = new Set(['esriGeometryPolygon', 'esriGeometryPolyline', 'esriGeometryPoint', 'esriGeometryMultipoint']);
const safeName = (v: unknown) => (typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_.]{0,63}$/.test(v) ? v : null);

/** Read the layer's own metadata and decide, from what it DECLARES, how its geometry will be requested. */
export async function probeArcgisLayer(fetcher: Fetcher, layerUrl: string, token: string | null) {
  const meta = await guardedFetchJson(fetcher, withToken(`${layerUrl}?f=json`, token), META_LIMITS);
  if (meta.type !== 'Feature Layer') throw new Refusal(422, 'LAYER_NOT_A_FEATURE_LAYER');
  if (!GEOMETRY_TYPES.has(String(meta.geometryType))) throw new Refusal(422, 'LAYER_GEOMETRY_UNSUPPORTED');
  const caps = String(meta.capabilities ?? 'Query');
  if (!/query/i.test(caps)) throw new Refusal(422, 'LAYER_NOT_QUERYABLE');
  const fields = Array.isArray(meta.fields) ? (meta.fields as { name?: string; type?: string }[]) : [];
  const objectIdField = safeName(meta.objectIdField) ?? safeName(fields.find((f) => f.type === 'esriFieldTypeOID')?.name);
  if (!objectIdField) throw new Refusal(422, 'LAYER_HAS_NO_OBJECT_ID');
  const sr = ((meta.extent as { spatialReference?: { wkid?: number; latestWkid?: number } })?.spatialReference)
    ?? (meta.sourceSpatialReference as { wkid?: number; latestWkid?: number } | undefined);
  const declared = sr?.latestWkid ?? sr?.wkid;
  const crs = classifyWkid(typeof declared === 'number' ? declared : null);
  if (!crs) throw new Refusal(422, 'SOURCE_CRS_UNRECOGNISED', `The layer declares wkid ${String(declared ?? 'none')}; Substriva will not guess its datum.`);
  const plan = requestCrsFor(crs);
  const edit = (meta.editFieldsInfo as { editDateField?: unknown } | undefined)?.editDateField;
  return {
    name: String(meta.name ?? '').slice(0, 200) || 'Unnamed layer',
    geometryType: String(meta.geometryType),
    objectIdField,
    globalIdField: safeName(meta.globalIdField) ?? safeName(fields.find((f) => f.type === 'esriFieldTypeGlobalID')?.name),
    displayField: safeName(meta.displayField),
    editDateField: safeName(edit),
    copyright: typeof meta.copyrightText === 'string' ? meta.copyrightText.slice(0, 500) : null,
    maxRecordCount: typeof meta.maxRecordCount === 'number' ? meta.maxRecordCount : null,
    crs, plan,
  };
}

export interface SourceFeature {
  type: 'Feature';
  id: string;
  geometry: Geometry;
  properties: Record<string, unknown>;
  substriva: {
    geometry_class: 'AUTHORITATIVE_SOURCE';
    connection_id: string; source_feature_id: string; source_global_id: string | null; source_edited_at: string | null;
    source_crs: string; horizontal_datum: Datum; storage_crs: StorageCrs; transform_method: TransformMethod; transform_note: string;
    geometry_sha256: string; positional_accuracy: 'NOT_STATED_BY_SOURCE';
    /** Attributes not passed to the browser for display, and values shortened for display. Never silent. */
    attributes_omitted: number; attribute_values_shortened: number;
    /** Geometry validity flags recorded at import (snapshots only; [] for live services, which are not re-validated). */
    validation_flags: ValidationFlag[];
  };
}

export const MAX_DISPLAY_ATTRIBUTES = 200;
export const MAX_DISPLAY_CHARS = 2000;

/** Display copy of one attribute value. Shortening is counted by the caller and reported, never hidden. */
function attributeValue(v: unknown): { value: unknown; shortened: boolean } {
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return { value: v, shortened: false };
  const text = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
  return text.length > MAX_DISPLAY_CHARS ? { value: text.slice(0, MAX_DISPLAY_CHARS), shortened: true } : { value: text, shortened: false };
}

async function finishFeature(conn: ConnectionRow, rawGeom: Geometry, attrs: Record<string, unknown>, id: string,
                             globalId: string | null, editedAt: string | null, flags: ValidationFlag[] = [],
                             noteOverride?: string): Promise<SourceFeature | null> {
  if (!isAustralianLonLat(rawGeom)) return null;          // projected metres, swapped axes or wrong CRS: drop, do not move
  const geometry = conn.transform_method === 'HELMERT_7P_EPSG_8048' ? mapPositions(rawGeom, ([x, y]) => gda94ToGda2020(x, y)) : rawGeom;
  const props: Record<string, unknown> = {};
  const entries = Object.entries(attrs);
  let shortened = 0;
  for (const [k, v] of entries.slice(0, MAX_DISPLAY_ATTRIBUTES)) {
    const a = attributeValue(v);
    if (a.shortened) shortened++;
    props[k] = a.value;
  }
  return {
    type: 'Feature', id: `${conn.connection_id}:${id}`, geometry, properties: props,
    substriva: {
      geometry_class: 'AUTHORITATIVE_SOURCE', connection_id: conn.connection_id, source_feature_id: id,
      source_global_id: globalId, source_edited_at: editedAt, source_crs: conn.source_crs_label,
      horizontal_datum: conn.transform_method === 'HELMERT_7P_EPSG_8048' ? 'GDA2020' : conn.horizontal_datum,
      storage_crs: conn.storage_crs, transform_method: conn.transform_method, transform_note: noteOverride ?? TRANSFORM_NOTE[conn.transform_method],
      geometry_sha256: await sha256Hex(canonicalGeometry(geometry)), positional_accuracy: 'NOT_STATED_BY_SOURCE',
      attributes_omitted: Math.max(0, entries.length - MAX_DISPLAY_ATTRIBUTES), attribute_values_shortened: shortened,
      validation_flags: flags,
    },
  };
}

export function parseBbox(raw: string | null): [number, number, number, number] {
  const parts = (raw ?? '').split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) throw new Refusal(422, 'BBOX_INVALID');
  const [w, s, e, n] = parts;
  if (!(w < e && s < n) || w < 96 || e > 169 || s < -56 || n > -8) throw new Refusal(422, 'BBOX_INVALID');
  if (e - w > MAX_BBOX_SPAN_DEG || n - s > MAX_BBOX_SPAN_DEG) throw new Refusal(422, 'BBOX_TOO_LARGE', 'Zoom in to load council features');
  return [w, s, e, n];
}

const editedIso = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? new Date(v).toISOString() : typeof v === 'string' ? v.slice(0, 40) : null);

/** Query one ArcGIS layer for a viewport, or for one object id. GET only. */
export async function queryArcgis(conn: ConnectionRow, fetcher: Fetcher, env: Record<string, unknown>,
                                  opts: { bbox?: [number, number, number, number]; objectId?: string }) {
  const url = checkRemoteUrl(conn.layer_url ?? '');
  void url;
  const token = resolveOrgSecret(env, conn.organisation_id, conn.credential_secret_ref);
  const q = new URLSearchParams({ f: 'json', outFields: '*', returnGeometry: 'true', outSR: String(conn.request_wkid),
                                  resultRecordCount: String(MAX_FEATURES_PER_VIEW) });
  if (opts.objectId !== undefined) {
    if (!/^\d{1,12}$/.test(opts.objectId)) throw new Refusal(422, 'FEATURE_ID_INVALID');
    q.set('objectIds', opts.objectId);
  } else if (opts.bbox) {
    q.set('where', '1=1');
    q.set('geometry', opts.bbox.join(','));
    q.set('geometryType', 'esriGeometryEnvelope');
    q.set('inSR', '4326');
    q.set('spatialRel', 'esriSpatialRelIntersects');
  } else throw new Refusal(422, 'BBOX_INVALID');
  const body = await guardedFetchJson(fetcher, withToken(`${conn.layer_url}/query?${q.toString()}`, token), QUERY_LIMITS);
  const sr = body.spatialReference as { wkid?: number; latestWkid?: number } | undefined;
  const returned = classifyWkid(sr?.latestWkid ?? sr?.wkid ?? null);
  if (!returned || returned.wkid !== classifyWkid(conn.request_wkid)?.wkid) {
    throw new Refusal(502, 'SOURCE_IGNORED_REQUESTED_CRS', 'The service did not return the coordinate system requested; nothing was drawn.');
  }
  const raw = Array.isArray(body.features) ? (body.features as { attributes?: Record<string, unknown>; geometry?: unknown }[]) : [];
  const features: SourceFeature[] = [];
  let rejected = 0;
  for (const f of raw.slice(0, MAX_FEATURES_PER_VIEW)) {
    const attrs = f.attributes ?? {};
    const oid = attrs[conn.object_id_field ?? ''];
    const geom = esriToGeoJson(f.geometry);
    if ((typeof oid !== 'number' && typeof oid !== 'string') || !geom) { rejected++; continue; }
    const gid = conn.global_id_field ? attrs[conn.global_id_field] : null;
    const out = await finishFeature(conn, geom, attrs, String(oid), typeof gid === 'string' ? gid : null,
      conn.edit_date_field ? editedIso(attrs[conn.edit_date_field]) : null);
    if (out) features.push(out); else rejected++;
  }
  return { features, rejected, truncated: body.exceededTransferLimit === true || raw.length > MAX_FEATURES_PER_VIEW };
}

/** Features from a stored GeoJSON snapshot (viewport filter by bbox overlap). */
/** The import record stored inside a snapshot (null for snapshots uploaded before import records existed). */
export function snapshotImportRecord(conn: ConnectionRow): ServerImportRecord | null {
  const text = conn.snapshot_geojson;
  if (!text) return null;
  // prepareSnapshot writes {"type":...,"substriva_import":{...},"features":[...]}, so the record can be read from the
  // prefix without parsing up to 1 MB of features on every workspace load. Anything else falls back to a full parse.
  const head = '{"type":"FeatureCollection","substriva_import":';
  const cut = text.indexOf(',"features":[');
  if (text.startsWith(head) && cut > head.length) {
    try { return (JSON.parse(`${text.slice(0, cut)}}`) as { substriva_import?: ServerImportRecord }).substriva_import ?? null; } catch { /* fall through */ }
  }
  const fc = JSON.parse(text) as { substriva_import?: ServerImportRecord };
  return fc.substriva_import ?? null;
}

export function snapshotTransformNote(conn: ConnectionRow, rec: ServerImportRecord | null): string {
  const step = rec?.projection_step as ProjectionStep | null | undefined;
  if (!step) return TRANSFORM_NOTE[conn.transform_method];
  const datumStep = conn.transform_method === 'HELMERT_7P_EPSG_8048' ? ` Then ${TRANSFORM_NOTE.HELMERT_7P_EPSG_8048}` : ' No datum change.';
  return `${PROJECTION_STEP_NOTE[step]}${datumStep}`;
}

export async function querySnapshot(conn: ConnectionRow, opts: { bbox?: [number, number, number, number]; featureId?: string }) {
  const fc = JSON.parse(conn.snapshot_geojson ?? '{"features":[]}') as { features: { id: string; geometry: unknown; properties: Record<string, unknown> }[]; substriva_import?: ServerImportRecord };
  const rec = fc.substriva_import ?? null;
  const flagsById = new Map((rec?.validation ?? []).map((v) => [v.feature_id, v.flags]));
  const editedField = rec?.fields.find((m) => m.role === 'SOURCE_EDITED_AT')?.source ?? null;
  const note = snapshotTransformNote(conn, rec);
  const features: SourceFeature[] = [];
  let rejected = 0;
  for (const f of fc.features) {
    if (opts.featureId !== undefined && f.id !== opts.featureId) continue;
    const g = validateGeoJsonGeometry(f.geometry);
    if (!g) { rejected++; continue; }
    if (opts.bbox) {
      const [w, s, e, n] = bboxOf(g);
      const [bw, bs, be, bn] = opts.bbox;
      if (e < bw || w > be || n < bs || s > bn) continue;
    }
    const edited = editedField ? f.properties?.[editedField] : null;
    const out = await finishFeature(conn, g, f.properties ?? {}, f.id, null, edited === null || edited === undefined ? null : String(edited).slice(0, 40),
      flagsById.get(f.id) ?? [], note);
    if (out) features.push(out); else rejected++;
    if (features.length >= MAX_FEATURES_PER_VIEW) break;
  }
  return { features, rejected, truncated: features.length >= MAX_FEATURES_PER_VIEW };
}

/** Parse 'EPSG:nnnn' into a wkid Substriva accepts for upload, or null. */
export function declaredUploadWkid(raw: unknown): number | null {
  const m = /^EPSG:(\d{4,5})$/.exec(String(raw ?? ''));
  const wkid = m ? Number(m[1]) : NaN;
  return DECLARABLE_UPLOAD_WKIDS.includes(wkid) ? wkid : null;
}

function legacyManifest(fields: string[], count: number): ImportManifest {
  return {
    schema: 'substriva.import-manifest/1', source_format: 'GEOJSON', file_name: 'not recorded (direct API upload)', file_bytes: 0,
    file_sha256: 'NOT_RECORDED', layer_name: 'GeoJSON', crs: { declared_wkid: 0, evidence: 'UPLOADER_DECLARATION', file_crs_name: null, file_crs_note: null },
    fields: fields.map((f) => ({ source: f, type: 'value', action: 'RETAIN', role: null })), ignored_fields: [], skipped: [], skipped_total: 0,
    source_feature_total: count, warnings: ['No import manifest was supplied; every attribute was retained.'],
  };
}

function checkManifest(m: unknown, wkid: number, idProp: string | null, displayProp: string | null): ImportManifest {
  const x = m as ImportManifest;
  if (!x || x.schema !== 'substriva.import-manifest/1' || !Array.isArray(x.fields) || !x.crs) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID');
  if (x.crs.declared_wkid !== wkid) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', 'The manifest CRS does not match the declared CRS.');
  if (!/^[0-9a-f]{64}$/.test(String(x.file_sha256))) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', 'file_sha256 must be a SHA-256 hex digest.');
  const names = new Set<string>();
  for (const f of x.fields as FieldMapping[]) {
    if (typeof f?.source !== 'string' || !['RETAIN', 'IGNORE'].includes(f.action)) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', 'Every field needs RETAIN or IGNORE.');
    if (names.has(f.source)) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', `Field "${f.source}" appears twice.`);
    names.add(f.source);
    if (f.role && f.action !== 'RETAIN') throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', `"${f.source}" has a role but is ignored.`);
  }
  const roleField = (r: string) => (x.fields as FieldMapping[]).find((f) => f.role === r)?.source ?? null;
  if (roleField('STABLE_ID') !== idProp) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', 'The stable id field does not match the manifest.');
  if (roleField('DISPLAY_NAME') !== displayProp) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', 'The name field does not match the manifest.');
  return {
    schema: x.schema, source_format: x.source_format, file_name: String(x.file_name).slice(0, 200), file_bytes: Number(x.file_bytes) || 0,
    file_sha256: x.file_sha256, layer_name: String(x.layer_name ?? '').slice(0, 200),
    crs: { declared_wkid: wkid, evidence: x.crs.evidence === 'FILE_METADATA_CONFIRMED_BY_UPLOADER' ? x.crs.evidence : 'UPLOADER_DECLARATION',
           file_crs_name: x.crs.file_crs_name ? String(x.crs.file_crs_name).slice(0, 200) : null,
           file_crs_note: x.crs.file_crs_note ? String(x.crs.file_crs_note).slice(0, 300) : null },
    fields: (x.fields as FieldMapping[]).slice(0, 1000).map((f) => ({ source: f.source.slice(0, 128), type: String(f.type ?? '').slice(0, 40), action: f.action, role: f.role ?? null })),
    ignored_fields: (x.fields as FieldMapping[]).filter((f) => f.action === 'IGNORE').map((f) => f.source),
    skipped: (Array.isArray(x.skipped) ? x.skipped : []).slice(0, 200).map((s) => ({ index: Number(s.index), reason: String(s.reason).slice(0, 200) })),
    skipped_total: Number(x.skipped_total) || 0, source_feature_total: Number(x.source_feature_total) || 0,
    warnings: (Array.isArray(x.warnings) ? x.warnings : []).slice(0, 20).map((w) => String(w).slice(0, 300)),
  };
}

/**
 * Validate an uploaded layer. The uploader must declare its CRS (a file's own CRS metadata is shown to them to
 * confirm, never applied unseen). Projected Victorian CRSs are converted here, on the same datum, by a named method.
 * Every attribute must be accounted for by the manifest: retained or deliberately ignored.
 */
export async function prepareSnapshot(input: { geojson: unknown; declared_crs: unknown; id_property?: unknown; display_property?: unknown;
                                               manifest?: unknown }, receivedAt = new Date().toISOString()) {
  const wkid = declaredUploadWkid(input.declared_crs);
  if (!wkid) throw new Refusal(422, 'DECLARED_CRS_REQUIRED', 'Declare the CRS of the file: GDA2020 or GDA94 geographic, MGA zone (GDA2020 or GDA94), Vicgrid (GDA2020 or GDA94), WGS 84 or Web Mercator.');
  const crs = classifyWkid(wkid)!;
  const plan = requestCrsFor(crs);
  const step = projectionStepFor(crs);
  const fc = input.geojson as { type?: unknown; features?: unknown };
  if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Refusal(422, 'GEOJSON_INVALID');
  if (fc.features.length === 0 || fc.features.length > MAX_SNAPSHOT_FEATURES) throw new Refusal(422, 'GEOJSON_FEATURE_COUNT');
  const idProp = typeof input.id_property === 'string' && input.id_property ? input.id_property.slice(0, 128) : null;
  const displayProp = typeof input.display_property === 'string' && input.display_property ? input.display_property.slice(0, 128) : null;
  const seen = new Set<string>();
  const keys = new Set<string>();
  let shortened = 0;
  const validation: { feature_id: string; flags: ValidationFlag[] }[] = [];
  const totals: Partial<Record<ValidationFlag, number>> = {};
  const features = fc.features.map((raw, i) => {
    const f = raw as { geometry?: unknown; properties?: Record<string, unknown> | null; id?: unknown };
    const src = validateGeoJsonGeometry(f?.geometry);
    if (!src) throw new Refusal(422, 'GEOJSON_GEOMETRY_INVALID', `feature ${i}`);
    if (step && !plausibleForProjected(crs, src)) {
      throw new Refusal(422, 'GEOJSON_COORDINATES_IMPLAUSIBLE', `feature ${i}: coordinates are not ${crs.label} eastings/northings. Check the declared CRS.`);
    }
    const g = step ? toGeographicSameDatum(wkid, src).geometry : src;
    if (!isAustralianLonLat(g)) throw new Refusal(422, 'GEOJSON_NOT_LONLAT', `feature ${i}: coordinates are not longitude/latitude in Australia (projected or swapped axes?)`);
    const raw0 = f.properties && typeof f.properties === 'object' ? f.properties : {};
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw0)) {
      keys.add(k);
      if (typeof v === 'number' || typeof v === 'boolean' || v === null) { props[k] = v; continue; }
      const text = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
      if (text.length > MAX_ATTRIBUTE_CHARS) shortened++;
      props[k] = text.slice(0, MAX_ATTRIBUTE_CHARS);
    }
    if (keys.size > MAX_RETAINED_FIELDS) throw new Refusal(422, 'TOO_MANY_FIELDS', `At most ${MAX_RETAINED_FIELDS} attributes can be retained; ignore the rest explicitly.`);
    const rawId = idProp ? props[idProp] : f.id;
    const id = rawId === undefined || rawId === null || rawId === '' ? `row-${i + 1}` : String(rawId).slice(0, 80);
    if (idProp && id.startsWith('row-')) throw new Refusal(422, 'GEOJSON_ID_MISSING', `feature ${i} has no value in "${idProp}"`);
    if (seen.has(id)) throw new Refusal(422, 'GEOJSON_DUPLICATE_ID', id);
    seen.add(id);
    const flags = validationFlags(g);
    if (flags.length) {
      if (validation.length < 2000) validation.push({ feature_id: id, flags });
      for (const fl of flags) totals[fl] = (totals[fl] ?? 0) + 1;
    }
    return { type: 'Feature', id, geometry: g, properties: props };
  });
  if (idProp && !keys.has(idProp)) throw new Refusal(422, 'GEOJSON_ID_MISSING', `No feature has "${idProp}"`);
  if (displayProp && !keys.has(displayProp)) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', `No feature has "${displayProp}"`);
  const manifest = input.manifest === undefined ? legacyManifest([...keys], features.length) : checkManifest(input.manifest, wkid, idProp, displayProp);
  if (input.manifest === undefined) manifest.crs.declared_wkid = wkid;
  // Every stored attribute must be one the uploader chose to retain; every ignored one must actually be absent.
  const retained = new Set(manifest.fields.filter((m) => m.action === 'RETAIN').map((m) => m.source));
  for (const ig of manifest.ignored_fields) if (keys.has(ig)) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', `Attribute "${ig}" is marked ignored but was sent.`);
  for (const k of keys) if (!retained.has(k)) throw new Refusal(422, 'IMPORT_MANIFEST_INVALID', `Attribute "${k}" is not listed as retained in the manifest.`);
  const payloadHash = await sha256Hex(JSON.stringify(fc.features));
  const record: ServerImportRecord = {
    ...manifest, received_at: receivedAt, received_payload_sha256: payloadHash, projection_step: step,
    validation, validation_flag_totals: totals, attribute_values_shortened: shortened,
  };
  const text = JSON.stringify({ type: 'FeatureCollection', substriva_import: record, features });
  if (new TextEncoder().encode(text).byteLength > MAX_SNAPSHOT_BYTES) throw new Refusal(413, 'GEOJSON_TOO_LARGE', 'The layer is larger than one upload accepts (about 1 MB stored). Split it, or connect the ArcGIS service instead.');
  return { text, count: features.length, crs, plan, step, idProp, displayProp, record,
           stableIds: Boolean(idProp) || features.every((f) => !f.id.startsWith('row-')) };
}

export { requireApprovedHost };
export type { D1Like };
