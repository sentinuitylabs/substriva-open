/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Council pilot workspace: what an authenticated officer sees and can do in /app.
 *
 * Same discipline as TenantScope: constructed only from a verified Principal; every query binds the
 * principal's organisation; another organisation's ids read as NOT_FOUND. Connections are read-only.
 */
import { canonical, newId, Refusal, requireCapability, sha256Hex, type D1Like, type Principal } from './identity';
import { FIXTURE_REFUSED_REASON, fixturesAllowed, listImagery, proxyTile } from './imagery';
import { parseArcgisLayerUrl, parseBbox, prepareSnapshot, probeArcgisLayer, queryArcgis, querySnapshot, snapshotImportRecord, snapshotTransformNote,
         type ConnectionRow, type SourceFeature } from './gis';
import type { ServerImportRecord } from '../import/schema';
import { checkRemoteUrl, requireApprovedHost, resolveOrgSecret, type Fetcher } from './remote';
import { crsProvenance } from '../spatial/crs';
import { addressFilter, ADDRESS_LAYER, CADASTRE_IS_NOT_MANAGEMENT, contains, fetchParcels, PARCEL_DATASET, parcelFilter, parcelUrl,
         parseParcelQuery, pointFilter, type ParcelResult } from './parcels';
import { guardedFetchJson } from './remote';
import { bboxOf, validateGeoJsonGeometry, type Geometry } from '../spatial/geometry';

type Row = Record<string, unknown>;

/** Static authority layers shipped with the site. Their CRS state is what the fetch record establishes. */
export const AUTHORITY_LAYERS = [{
  id: 'plm25_eastern_benchmark',
  label: 'Public Land Management (PLM25) - eastern benchmark extent',
  url: '/atlas/eastern_benchmark.geojson',
  geometry_class: 'AUTHORITATIVE_SOURCE',
  custodian: 'State of Victoria (DEECA)',
  licence: 'CC BY 4.0',
  source_scale: '1:25,000',
  crs: { storage_crs: 'EPSG:4326', horizontal_datum: null, source_crs: 'Vicmap WFS native CRS (not recorded)',
         transform_method: 'SERVER_SIDE_UNRECORDED' },
  caveat: 'Requested from Vicmap WFS as EPSG:4326; the server-side datum transformation was not recorded. 1:25,000 source scale: boundaries are not survey-accurate and must not be judged against garden-bed imagery. DEECA advises the PLM25 manager attribute has known issues.',
}] as const;

export class WorkspaceScope {
  constructor(private readonly db: D1Like, readonly p: Principal, private readonly env: Record<string, unknown>,
              private readonly fetcher: Fetcher, private readonly now: () => string, private readonly build: string) {}

  private audit(action: string, recordId: string | null, extra: Record<string, unknown> = {}) {
    return this.db.prepare(
      `INSERT INTO partner_audit_log (audit_id, actor_user_id, organisation_id, action, record_id, timestamp, security_context)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(newId('aud_'), this.p.userId, this.p.organisationId, action, recordId, this.now(),
      canonical({ identity_id: this.p.identityId, issuer: this.p.issuer, build: this.build, ...extra }));
  }

  private async connection(id: string): Promise<ConnectionRow> {
    const row = await this.db.prepare(
      'SELECT * FROM active_gis_connections WHERE connection_id = ? AND organisation_id = ?',
    ).bind(id, this.p.organisationId).first<ConnectionRow>();
    if (!row) throw new Refusal(404, 'NOT_FOUND');
    return row;
  }

  /** Host approval is re-checked on every use, so withdrawing it stops existing connections immediately. */
  private async usableConnection(id: string): Promise<ConnectionRow> {
    const row = await this.connection(id);
    if (row.kind !== 'GEOJSON_SNAPSHOT') await requireApprovedHost(this.db, this.p.organisationId, checkRemoteUrl(row.layer_url ?? ''), 'GIS');
    return row;
  }

  /** Connection metadata safe for the browser: no credential reference, no snapshot body. */
  private connectionView(c: ConnectionRow) {
    return {
      id: c.connection_id, kind: c.kind, display_name: c.display_name, host: c.hostname, layer_url: c.layer_url,
      source_layer_name: c.source_layer_name, geometry_type: c.geometry_type, object_id_field: c.object_id_field,
      display_field: c.display_field, source_crs: c.source_crs_label, crs_declaration_basis: c.crs_declaration_basis,
      horizontal_datum: c.horizontal_datum, storage_crs: c.storage_crs, transform_method: c.transform_method,
      copyright: c.copyright_text, feature_count: c.snapshot_feature_count, access: c.access,
      authenticated_source: c.credential_secret_ref !== null, created_at: c.created_at,
      transform_note: c.kind === 'GEOJSON_SNAPSHOT' ? snapshotTransformNote(c, snapshotImportRecord(c)) : undefined,
      import_record: c.kind === 'GEOJSON_SNAPSHOT' ? summariseImport(snapshotImportRecord(c)) : null,
    };
  }

  // --------------------------------------------------------------- workspace
  async workspace() {
    requireCapability(this.p, 'READ');
    const org = this.p.organisationId;
    const pilot = await this.db.prepare('SELECT * FROM org_workspaces WHERE organisation_id = ?').bind(org).first<Row>();
    const allowFixtures = fixturesAllowed(this.env);
    const imagery = (await listImagery(this.db, org)).map((v) => (v.ok && v.view.test_fixture && !allowFixtures
      ? { ok: false as const, id: v.view.id, label: v.view.label, reason: FIXTURE_REFUSED_REASON } : v));
    const served = imagery.filter((v) => v.ok);
    // Say plainly what the imagery is. Synthetic fixtures are never presented as a provider's capture.
    const imageryStatus = imagery.length === 0 ? 'NO_PROVIDER_SELECTED'
      : served.length === 0 ? 'NO_USABLE_SOURCE'
      : served.every((v) => v.ok && v.view.test_fixture) ? 'TEST_FIXTURE_ONLY' : 'PROVIDER_CONFIGURED';
    const connections = (await this.db.prepare(
      'SELECT * FROM active_gis_connections WHERE organisation_id = ? ORDER BY created_at, connection_id',
    ).bind(org).all<ConnectionRow>()).results;
    const sites = (await this.db.prepare(
      `SELECT site_id, slug, name, site_kind, manager_display, lga_context, created_at FROM sites
        WHERE manager_organisation_id = ? ORDER BY name`,
    ).bind(org).all<Row>()).results;
    const links = (await this.db.prepare(
      `SELECT link_id, site_id, connection_id, source_feature_id, source_global_id, source_edited_at, geometry_sha256,
              storage_crs, transform_method, linked_at FROM org_site_feature_links WHERE organisation_id = ? ORDER BY linked_at`,
    ).bind(org).all<Row>()).results;
    const geometries = (await this.db.prepare(
      `SELECT g.* FROM current_site_geometries g JOIN sites s ON s.site_id = g.site_id WHERE s.manager_organisation_id = ?`,
    ).bind(org).all<Row>()).results;
    await this.audit('WORKSPACE_OPENED', null).run();
    return {
      schema: 'substriva.workspace/1',
      deployment: { environment: typeof this.env.SUBSTRIVA_ENV === 'string' && this.env.SUBSTRIVA_ENV ? this.env.SUBSTRIVA_ENV : 'undeclared',
                    build_ref: this.build },
      imagery_status: imageryStatus,
      organisation: { id: org, name: this.p.organisationName, verified: this.p.organisationVerified },
      user: { user_id: this.p.userId, email: this.p.verifiedEmail, role: this.p.role, capabilities: this.p.capabilities,
              can_publish: this.p.canPublish },
      pilot: pilot ? { name: pilot.pilot_name, bbox: [pilot.bbox_west, pilot.bbox_south, pilot.bbox_east, pilot.bbox_north] } : null,
      imagery: imagery.filter((v) => v.ok).map((v) => (v.ok ? v.view : null)),
      imagery_unavailable: imagery.filter((v) => !v.ok).map((v) => (v.ok ? null : { id: v.id, label: v.label, reason: v.reason })),
      connections: connections.map((c) => this.connectionView(c)),
      authority_layers: AUTHORITY_LAYERS,
      sites: sites.map((s) => ({
        ...s,
        links: links.filter((l) => l.site_id === s.site_id),
        geometries: geometries.filter((g) => g.site_id === s.site_id).map((g) => ({
          geometry_id: g.geometry_id, geometry_class: 'OPERATIONAL', geojson: JSON.parse(String(g.geojson)),
          capture_method: g.capture_method ?? null, source_scale: g.source_scale ?? null, positional_accuracy_m: g.positional_accuracy_m ?? null,
          published_at: g.published_at, crs: crsProvenance(g),
        })),
      })),
      // Public generalised geometry is deliberately absent: the workspace never serves it as an operational layer.
      generalised_public_geometry: 'NOT_SERVED_IN_WORKSPACE',
    };
  }

  // --------------------------------------------------------------- imagery
  imageryTile(sourceId: string, z: string, x: string, y: string): Promise<Response> {
    requireCapability(this.p, 'READ');
    return proxyTile(this.db, this.p.organisationId, this.env, this.fetcher, sourceId, z, x, y);
  }

  // --------------------------------------------------------------- connections
  async listConnections() {
    requireCapability(this.p, 'READ');
    const rows = (await this.db.prepare(
      'SELECT * FROM active_gis_connections WHERE organisation_id = ? ORDER BY created_at',
    ).bind(this.p.organisationId).all<ConnectionRow>()).results;
    return rows.map((c) => this.connectionView(c));
  }

  async createArcgisConnection(input: { url?: unknown; display_name?: unknown; credential_secret_ref?: unknown }) {
    requireCapability(this.p, 'MANAGE_SOURCES');
    const parsed = parseArcgisLayerUrl(String(input.url ?? ''));
    await requireApprovedHost(this.db, this.p.organisationId, parsed.url, 'GIS');
    const ref = typeof input.credential_secret_ref === 'string' && input.credential_secret_ref ? input.credential_secret_ref : null;
    const token = resolveOrgSecret(this.env, this.p.organisationId, ref);       // refuses another org's secret name
    const probe = await probeArcgisLayer(this.fetcher, parsed.layerUrl, token);
    const id = newId('gis_');
    const name = String(input.display_name ?? '').trim().slice(0, 120) || probe.name;
    await this.db.batch([
      this.db.prepare(
        `INSERT INTO org_gis_connections (connection_id, organisation_id, kind, display_name, layer_url, hostname, source_layer_name,
            geometry_type, object_id_field, global_id_field, display_field, edit_date_field, source_wkid, source_crs_label,
            crs_declaration_basis, horizontal_datum, request_wkid, storage_crs, transform_method, copyright_text, max_record_count,
            credential_secret_ref, created_by, created_at, actor_kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SOURCE_SERVICE_METADATA', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'HUMAN')`,
      ).bind(id, this.p.organisationId, parsed.kind, name, parsed.layerUrl, parsed.url.hostname, probe.name, probe.geometryType,
        probe.objectIdField, probe.globalIdField, probe.displayField, probe.editDateField, probe.crs.wkid,
        `EPSG:${probe.crs.wkid} ${probe.crs.label}`, probe.crs.datum, probe.plan.requestWkid, probe.plan.storage, probe.plan.method,
        probe.copyright, probe.maxRecordCount, ref, this.p.userId, this.now()),
      this.audit('GIS_CONNECTION_CREATED', id, { host: parsed.url.hostname, kind: parsed.kind, source_wkid: probe.crs.wkid }),
    ]);
    return this.connectionView(await this.connection(id));
  }

  async createSnapshotConnection(input: { display_name?: unknown; declared_crs?: unknown; id_property?: unknown; display_property?: unknown;
                                         geojson?: unknown; manifest?: unknown }) {
    requireCapability(this.p, 'MANAGE_SOURCES');
    const snap = await prepareSnapshot({ geojson: input.geojson, declared_crs: input.declared_crs, id_property: input.id_property,
                                         display_property: input.display_property, manifest: input.manifest }, this.now());
    const id = newId('gis_');
    const rec = snap.record;
    const name = String(input.display_name ?? '').trim().slice(0, 120) || rec.layer_name || 'Uploaded layer';
    const evidence = rec.crs.evidence === 'FILE_METADATA_CONFIRMED_BY_UPLOADER' ? 'declared by the file, confirmed by uploader' : 'declared by uploader';
    await this.db.batch([
      this.db.prepare(
        `INSERT INTO org_gis_connections (connection_id, organisation_id, kind, display_name, source_layer_name, display_field, source_wkid,
            source_crs_label, crs_declaration_basis, horizontal_datum, request_wkid, storage_crs, transform_method, snapshot_geojson,
            snapshot_sha256, snapshot_feature_count, id_property, created_by, created_at, actor_kind)
         VALUES (?, ?, 'GEOJSON_SNAPSHOT', ?, ?, ?, ?, ?, 'DECLARED_BY_UPLOADER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'HUMAN')`,
      ).bind(id, this.p.organisationId, name, rec.layer_name || null, snap.displayProp, snap.crs.wkid,
        `EPSG:${snap.crs.wkid} ${snap.crs.label} (${evidence})`, snap.crs.datum, snap.plan.requestWkid, snap.plan.storage, snap.plan.method,
        snap.text, await sha256Hex(snap.text), snap.count, snap.idProp, this.p.userId, this.now()),
      this.audit('GIS_SNAPSHOT_UPLOADED', id, {
        features: snap.count, declared_crs: `EPSG:${snap.crs.wkid}`, crs_evidence: rec.crs.evidence, stable_ids: snap.stableIds,
        source_format: rec.source_format, file_sha256: rec.file_sha256, projection_step: rec.projection_step,
        fields_retained: rec.fields.filter((f) => f.action === 'RETAIN').length, fields_ignored: rec.ignored_fields.length,
        skipped_in_browser: rec.skipped_total, validation_flag_totals: rec.validation_flag_totals,
      }),
    ]);
    return { ...this.connectionView(await this.connection(id)), stable_ids: snap.stableIds, import_record: summariseImport(rec) };
  }

  async revokeConnection(id: string, reason: unknown) {
    requireCapability(this.p, 'MANAGE_SOURCES');
    await this.connection(id);
    const why = String(reason ?? '').trim().slice(0, 300);
    if (!why) throw new Refusal(422, 'REASON_REQUIRED');
    await this.db.batch([
      this.db.prepare('INSERT INTO org_gis_connection_revocations VALUES (?, ?, ?, ?)').bind(id, this.p.userId, this.now(), why),
      this.audit('GIS_CONNECTION_REVOKED', id),
    ]);
    return { connection_id: id, revoked: true };
  }

  async features(connectionId: string, bboxRaw: string | null) {
    requireCapability(this.p, 'READ');
    const conn = await this.usableConnection(connectionId);
    const bbox = parseBbox(bboxRaw);
    const result = conn.kind === 'GEOJSON_SNAPSHOT'
      ? await querySnapshot(conn, { bbox })
      : await queryArcgis(conn, this.fetcher, this.env, { bbox });
    return {
      type: 'FeatureCollection',
      connection: this.connectionView(conn),
      retrieved_at: this.now(),
      truncated: result.truncated,
      rejected_geometries: result.rejected,
      features: result.features,
    };
  }

  private async oneFeature(conn: ConnectionRow, featureId: string): Promise<SourceFeature> {
    const r = conn.kind === 'GEOJSON_SNAPSHOT'
      ? await querySnapshot(conn, { featureId })
      : await queryArcgis(conn, this.fetcher, this.env, { objectId: featureId });
    const f = r.features.find((x) => x.substriva.source_feature_id === featureId);
    if (!f) throw new Refusal(404, 'SOURCE_FEATURE_NOT_FOUND');
    return f;
  }

  /** Create a managed area that REFERENCES a council feature. The geometry is re-read server-side and hashed; it is not copied. */
  async siteFromFeature(input: { connection_id?: unknown; source_feature_id?: unknown; name?: unknown; site_kind?: unknown; slug?: unknown }) {
    requireCapability(this.p, 'MANAGE_SITES');
    const conn = await this.usableConnection(String(input.connection_id ?? ''));
    const f = await this.oneFeature(conn, String(input.source_feature_id ?? ''));
    const siteId = newId('site_');
    const linkId = newId('lnk_');
    const name = String(input.name ?? '').trim().slice(0, 160);
    const slug = String(input.slug ?? '').trim().toLowerCase();
    if (!name || !/^[a-z0-9][a-z0-9-]{1,79}$/.test(slug)) throw new Refusal(422, 'SITE_NAME_AND_SLUG_REQUIRED');
    const at = this.now();
    await this.db.batch([
      this.db.prepare(
        `INSERT INTO sites (site_id, slug, name, site_kind, manager_organisation_id, manager_display, lga_context, created_at, created_by, actor_kind)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 'HUMAN')`,
      ).bind(siteId, slug, name, String(input.site_kind ?? ''), this.p.organisationId, this.p.organisationName, at, this.p.userId),
      this.db.prepare(
        `INSERT INTO org_site_feature_links (link_id, site_id, organisation_id, connection_id, source_feature_id, source_global_id,
            source_edited_at, geometry_sha256, storage_crs, transform_method, linked_by, linked_at, actor_kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'HUMAN')`,
      ).bind(linkId, siteId, this.p.organisationId, conn.connection_id, f.substriva.source_feature_id, f.substriva.source_global_id,
        f.substriva.source_edited_at, f.substriva.geometry_sha256, f.substriva.storage_crs, f.substriva.transform_method, this.p.userId, at),
      this.audit('SITE_CREATED', siteId),
      this.audit('SITE_LINKED_TO_SOURCE_FEATURE', linkId, { connection_id: conn.connection_id, source_feature_id: f.substriva.source_feature_id }),
    ]);
    return { site_id: siteId, link_id: linkId, geometry_sha256: f.substriva.geometry_sha256 };
  }

  // --------------------------------------------------------------- parcel search (Vicmap Property)
  private parcelSearchEnabled() {
    if (this.env.VICMAP_PARCEL_SEARCH !== 'enabled') {
      throw new Refusal(503, 'PARCEL_SEARCH_NOT_ENABLED', 'Parcel search is built but not switched on for this deployment.');
    }
  }

  /** Organisation geometry Substriva holds, for "what do your own records say about this parcel". */
  private async heldGeometries(): Promise<{ site_id: string; name: string; basis: string; geometry: Geometry | null }[]> {
    const org = this.p.organisationId;
    const sites = (await this.db.prepare('SELECT site_id, name FROM sites WHERE manager_organisation_id = ?').bind(org).all<Row>()).results;
    const geoms = (await this.db.prepare(
      'SELECT g.site_id, g.geojson FROM current_site_geometries g JOIN sites s ON s.site_id = g.site_id WHERE s.manager_organisation_id = ?',
    ).bind(org).all<Row>()).results;
    const links = (await this.db.prepare(
      `SELECT l.site_id, l.source_feature_id, c.kind, c.connection_id FROM org_site_feature_links l
         JOIN org_gis_connections c ON c.connection_id = l.connection_id WHERE l.organisation_id = ?`,
    ).bind(org).all<Row>()).results;
    const snapshots = new Map<string, Map<string, unknown>>();
    const out: { site_id: string; name: string; basis: string; geometry: Geometry | null }[] = [];
    for (const site of sites) {
      const id = String(site.site_id);
      for (const g of geoms.filter((x) => x.site_id === id)) out.push({ site_id: id, name: String(site.name), basis: 'OPERATIONAL_GEOMETRY', geometry: validateGeoJsonGeometry(JSON.parse(String(g.geojson))) });
      for (const l of links.filter((x) => x.site_id === id)) {
        if (l.kind !== 'GEOJSON_SNAPSHOT') { out.push({ site_id: id, name: String(site.name), basis: 'LINKED_EXTERNAL_FEATURE_NOT_EVALUATED', geometry: null }); continue; }
        const cid = String(l.connection_id);
        if (!snapshots.has(cid)) {
          const row = await this.db.prepare('SELECT snapshot_geojson FROM org_gis_connections WHERE connection_id = ? AND organisation_id = ?').bind(cid, org).first<Row>();
          const fc = JSON.parse(String(row?.snapshot_geojson ?? '{"features":[]}')) as { features: { id: string; geometry: unknown }[] };
          snapshots.set(cid, new Map(fc.features.map((f) => [f.id, f.geometry])));
        }
        out.push({ site_id: id, name: String(site.name), basis: 'LINKED_UPLOADED_FEATURE', geometry: validateGeoJsonGeometry(snapshots.get(cid)!.get(String(l.source_feature_id))) });
      }
    }
    return out;
  }

  private async describeParcels(found: { parcels: ParcelResult[]; rejected: number; truncated: boolean }, query: unknown) {
    const held = await this.heldGeometries();
    const overlaps = (b: [number, number, number, number], g: Geometry) => {
      const [w, s, e, n] = bboxOf(g);
      return !(e < b[0] || w > b[2] || n < b[1] || s > b[3]);
    };
    return {
      schema: 'substriva.parcel-search/1', query, retrieved_at: this.now(), dataset: PARCEL_DATASET,
      truncated: found.truncated, rejected_geometries: found.rejected,
      parcels: found.parcels.map((p) => {
        const mine = held.filter((h) => h.geometry && overlaps(p.bbox, h.geometry));
        const notEvaluated = held.filter((h) => !h.geometry).map((h) => ({ site_id: h.site_id, name: h.name }));
        return {
          ...p,
          management: { state: 'UNKNOWN', statement: CADASTRE_IS_NOT_MANAGEMENT },
          substriva_records: mine.length
            ? { state: 'ORGANISATION_RECORDS_NEARBY', note: 'Managed areas in your organisation whose geometry overlaps this parcel’s extent. Overlap of extents is not evidence of the same land.',
                sites: [...new Map(mine.map((m) => [m.site_id, { site_id: m.site_id, name: m.name, basis: m.basis }])).values()] }
            : { state: 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD', note: 'No managed area in your organisation’s Substriva records overlaps this parcel. That is not evidence that nothing was done here.' },
          not_evaluated: notEvaluated.length ? { note: 'These managed areas reference features in your live GIS, so Substriva did not compare them with this parcel.', sites: notEvaluated } : null,
        };
      }),
    };
  }

  async parcels(q: string | null) {
    requireCapability(this.p, 'READ');
    this.parcelSearchEnabled();
    const parsed = parseParcelQuery(q ?? '');
    if (!parsed) throw new Refusal(422, 'PARCEL_QUERY_UNRECOGNISED', 'Type an SPI (12\\LP12345), a lot on plan (Lot 12 LP12345) or a plan number (PS612345).');
    return this.describeParcels(await fetchParcels(this.fetcher, parcelFilter(parsed)), parsed);
  }

  async parcelAt(lonRaw: string | null, latRaw: string | null) {
    requireCapability(this.p, 'READ');
    this.parcelSearchEnabled();
    const lon = Number(lonRaw), lat = Number(latRaw);
    if (!(lon >= 140 && lon <= 150.5 && lat >= -39.5 && lat <= -33.8)) throw new Refusal(422, 'POINT_OUTSIDE_VICTORIA');
    const found = await fetchParcels(this.fetcher, pointFilter([lon, lat]));
    return this.describeParcels({ ...found, parcels: found.parcels.filter((p) => contains(p.geometry, [lon, lat])) }, { kind: 'POINT', lon, lat });
  }

  async addressSearch(q: string | null) {
    requireCapability(this.p, 'READ');
    if (this.env.VICMAP_ADDRESS_SEARCH !== 'enabled') {
      throw new Refusal(503, 'ADDRESS_SEARCH_NOT_ENABLED', 'Address search is built but not switched on: its source layer has not yet been verified live.');
    }
    const filter = addressFilter(q ?? '');
    if (!filter) throw new Refusal(422, 'ADDRESS_QUERY_UNRECOGNISED', 'Type a street address with a number, e.g. 10 Example Street Ringwood.');
    const body = await guardedFetchJson(this.fetcher, parcelUrl(filter, ADDRESS_LAYER), { timeoutMs: 10_000, maxBytes: 2_000_000 });
    const feats = Array.isArray(body.features) ? (body.features as { geometry?: unknown; properties?: Record<string, unknown> }[]) : [];
    const addresses = feats.slice(0, 10).flatMap((f) => {
      const g = validateGeoJsonGeometry(f.geometry);
      if (!g || g.type !== 'Point' || !(g.coordinates[0] >= 140 && g.coordinates[0] <= 150.5)) return [];
      return [{ address: String(f.properties?.ezi_address ?? '').slice(0, 160), point: g.coordinates }];
    });
    return { schema: 'substriva.address-search/1', layer: ADDRESS_LAYER, licence: 'CC BY 4.0 (Vicmap Address, to be confirmed at activation)', addresses,
             note: 'An address point locates an address. It does not establish the parcel boundary or who manages the land. Use "parcel here" to look the parcel up.' };
  }

  // --------------------------------------------------------------- export (anti-lock-in)
  /** True for any deployment that is not production: everything it holds is test or demonstration material. */
  private demonstrationNotice(): string | null {
    const env = typeof this.env.SUBSTRIVA_ENV === 'string' ? this.env.SUBSTRIVA_ENV : '';
    return env === 'staging' || env === 'local' ? DEMONSTRATION_NOTICE : null;
  }

  /** Every managed area the organisation holds, with geometry, provenance and evidence status. */
  async exportWorkspace(format: string | null): Promise<{ body: string; contentType: string; filename: string }> {
    requireCapability(this.p, 'EXPORT');
    const fmt = format === 'csv' ? 'csv' : format === 'geojson' || format === null ? 'geojson' : null;
    if (!fmt) throw new Refusal(422, 'EXPORT_FORMAT_UNSUPPORTED', 'Choose geojson or csv. GeoPackage is built from the GeoJSON in your browser.');
    const org = this.p.organisationId;
    const at = this.now();
    const notice = this.demonstrationNotice();
    const sites = (await this.db.prepare(
      'SELECT site_id, slug, name, site_kind, manager_display, created_at FROM sites WHERE manager_organisation_id = ? ORDER BY name, site_id',
    ).bind(org).all<Row>()).results;
    const geoms = (await this.db.prepare(
      `SELECT g.* FROM current_site_geometries g JOIN sites s ON s.site_id = g.site_id WHERE s.manager_organisation_id = ?`,
    ).bind(org).all<Row>()).results;
    const links = (await this.db.prepare(
      `SELECT l.*, c.kind AS connection_kind, c.display_name AS connection_name, c.layer_url, c.source_crs_label, c.horizontal_datum AS conn_datum,
              c.storage_crs AS conn_storage, c.transform_method AS conn_method
         FROM org_site_feature_links l JOIN org_gis_connections c ON c.connection_id = l.connection_id WHERE l.organisation_id = ? ORDER BY l.linked_at`,
    ).bind(org).all<Row>()).results;
    const events = (await this.db.prepare(
      `SELECT e.site_id, e.event_id, e.event_type, e.summary, e.occurred_from, e.evidence_class, e.provenance_class, e.published_at,
              EXISTS (SELECT 1 FROM events n WHERE n.supersedes_event_id = e.event_id) AS superseded,
              EXISTS (SELECT 1 FROM event_withdrawals w WHERE w.event_id = e.event_id) AS withdrawn
         FROM events e JOIN sites s ON s.site_id = e.site_id WHERE s.manager_organisation_id = ? ORDER BY e.published_at DESC`,
    ).bind(org).all<Row>()).results;
    const pending = (await this.db.prepare(
      `SELECT json_extract(fields, '$.site_id') AS site_id, COUNT(*) AS n FROM partner_submissions
        WHERE organisation_id = ? AND stage IN ('SUBMITTED', 'REVIEW') GROUP BY json_extract(fields, '$.site_id')`,
    ).bind(org).all<Row>()).results;
    const snapshot = new Map<string, Map<string, unknown>>();
    const snapshotGeometry = async (connectionId: string, featureId: string) => {
      if (!snapshot.has(connectionId)) {
        const row = await this.db.prepare('SELECT snapshot_geojson FROM org_gis_connections WHERE connection_id = ? AND organisation_id = ?').bind(connectionId, org).first<Row>();
        const fc = JSON.parse(String(row?.snapshot_geojson ?? '{"features":[]}')) as { features: { id: string; geometry: unknown }[] };
        snapshot.set(connectionId, new Map(fc.features.map((f) => [f.id, f.geometry])));
      }
      return validateGeoJsonGeometry(snapshot.get(connectionId)!.get(featureId));
    };

    const features: { type: 'Feature'; geometry: Geometry | null; properties: Record<string, unknown> }[] = [];
    for (const site of sites) {
      const id = String(site.site_id);
      const live = events.filter((e) => e.site_id === id && !e.superseded && !e.withdrawn);
      const latest = live[0];
      const inReview = Number(pending.find((p) => p.site_id === id)?.n ?? 0);
      const evidence = live.length ? 'PUBLISHED_RECORDS' : inReview ? 'IN_REVIEW_ONLY' : 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD';
      const base: Record<string, unknown> = {
        substriva_site_id: id, name: site.name, short_id: site.slug, site_kind: site.site_kind,
        manager_as_recorded_by_organisation: site.manager_display,
        evidence_status: evidence,
        evidence_status_meaning: evidence === 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD' ? UNKNOWN_MEANING : null,
        published_record_count: live.length, in_review_count: inReview,
        latest_record_type: latest?.event_type ?? null, latest_record_date: latest?.occurred_from ?? null,
        latest_record_summary: latest?.summary ?? null, latest_record_evidence_class: latest?.evidence_class ?? null,
        latest_record_provenance: latest?.provenance_class ?? null, latest_record_published_at: latest?.published_at ?? null,
        classification: EXPORT_CLASSIFICATION, demonstration_notice: notice,
      };
      const siteGeoms = geoms.filter((g) => g.site_id === id);
      const siteLinks = links.filter((l) => l.site_id === id);
      for (const g of siteGeoms) {
        const crs = crsProvenance(g);
        features.push({ type: 'Feature', geometry: validateGeoJsonGeometry(JSON.parse(String(g.geojson))), properties: {
          ...base, geometry_class: 'OPERATIONAL', geometry_source: 'Substriva operational geometry (organisation only; never the public generalised view)',
          capture_method: g.capture_method ?? null, positional_accuracy_m: g.positional_accuracy_m ?? null,
          crs_state: crs.state, storage_crs: crs.storage_crs, horizontal_datum: crs.horizontal_datum, source_crs: crs.source_crs, transform_method: crs.transform_method,
          source_connection: null, source_feature_id: null, source_geometry_sha256_at_link: g.geometry_sha256 ?? null } });
      }
      for (const l of siteLinks) {
        const isSnapshot = l.connection_kind === 'GEOJSON_SNAPSHOT';
        const geometry = isSnapshot ? await snapshotGeometry(String(l.connection_id), String(l.source_feature_id)) : null;
        features.push({ type: 'Feature', geometry, properties: {
          ...base,
          geometry_class: isSnapshot ? 'LINKED_UPLOADED_FEATURE' : 'EXTERNAL_REFERENCE_ONLY',
          geometry_source: isSnapshot ? `Feature from your uploaded layer "${l.connection_name}"`
            : `Feature in your GIS layer "${l.connection_name}" (${l.layer_url}). Geometry stays in your GIS and is not copied into this export.`,
          capture_method: 'COUNCIL_GIS', positional_accuracy_m: null,
          crs_state: 'RECORDED', storage_crs: l.storage_crs, horizontal_datum: l.transform_method === 'HELMERT_7P_EPSG_8048' ? 'GDA2020' : l.conn_datum,
          source_crs: l.source_crs_label, transform_method: l.transform_method,
          source_connection: l.connection_name, source_feature_id: l.source_feature_id, source_geometry_sha256_at_link: l.geometry_sha256 } });
      }
      if (siteGeoms.length === 0 && siteLinks.length === 0) {
        features.push({ type: 'Feature', geometry: null, properties: { ...base, geometry_class: 'NONE', geometry_source: 'No geometry recorded for this managed area',
          capture_method: null, positional_accuracy_m: null, crs_state: 'UNRECORDED', storage_crs: null, horizontal_datum: null, source_crs: null, transform_method: null,
          source_connection: null, source_feature_id: null, source_geometry_sha256_at_link: null } });
      }
    }
    const header = {
      schema: 'substriva.workspace-export/1', generated_at: at, build: this.build, organisation: { id: org, name: this.p.organisationName },
      exported_by: { user_id: this.p.userId, role: this.p.role }, classification: EXPORT_CLASSIFICATION, demonstration_notice: notice,
      coordinates: 'Longitude, latitude in each feature\'s storage_crs (EPSG:7844 GDA2020 unless stated). Not RFC 7946 WGS 84: GDA2020 and WGS 84 differ by up to about 1.8 m in Victoria.',
      unknown_semantics: UNKNOWN_MEANING,
      record_classes: 'Records here are ORGANISATION-CONTRIBUTED (LAND_MANAGER_SUPPLIED). They are not official state records and are not legal, title, survey or environmental clearance. Context, not clearance.',
      feature_count: features.length, site_count: sites.length,
    };
    await this.audit('WORKSPACE_EXPORTED', null, { format: fmt, features: features.length, sites: sites.length }).run();
    const stamp = at.slice(0, 10);
    if (fmt === 'geojson') {
      return { body: JSON.stringify({ type: 'FeatureCollection', substriva_export: header, features }, null, 1),
               contentType: 'application/geo+json; charset=utf-8', filename: `substriva-workspace-${stamp}.geojson` };
    }
    return { body: toCsv(features), contentType: 'text/csv; charset=utf-8', filename: `substriva-workspace-${stamp}.csv` };
  }

  /** Evidence held against a site: published events with sources, plus the org's own submissions in flight. */
  async siteEvidence(siteId: string) {
    requireCapability(this.p, 'READ');
    const site = await this.db.prepare('SELECT * FROM sites WHERE site_id = ? AND manager_organisation_id = ?')
      .bind(siteId, this.p.organisationId).first<Row>();
    if (!site) throw new Refusal(404, 'NOT_FOUND');
    const events = (await this.db.prepare(
      `SELECT e.event_id, e.event_type, e.summary, e.occurred_from, e.occurred_to, e.date_precision, e.evidence_class,
              e.provenance_class, e.known_json, e.unknown_json, e.published_at, e.supersedes_event_id,
              EXISTS (SELECT 1 FROM events n WHERE n.supersedes_event_id = e.event_id) AS superseded,
              EXISTS (SELECT 1 FROM event_withdrawals w WHERE w.event_id = e.event_id) AS withdrawn
         FROM events e WHERE e.site_id = ? ORDER BY e.published_at DESC`,
    ).bind(siteId).all<Row>()).results;
    // D1 binds at most 100 parameters per statement, so read event sources in chunks.
    const sources: Row[] = [];
    for (let i = 0; i < events.length; i += 90) {
      const ids = events.slice(i, i + 90).map((e) => e.event_id);
      sources.push(...(await this.db.prepare(
        `SELECT event_id, source_id, role, source_title, source_url, content_sha256, retrieved_at FROM event_sources
          WHERE event_id IN (${ids.map(() => '?').join(', ')})`,
      ).bind(...ids).all<Row>()).results);
    }
    const submissions = (await this.db.prepare(
      `SELECT submission_id, record_key, record_version, stage, title, submitted_at, reviewed_at, published_at
         FROM partner_submissions WHERE organisation_id = ? AND json_extract(fields, '$.site_id') = ? ORDER BY submitted_at DESC`,
    ).bind(this.p.organisationId, siteId).all<Row>()).results;
    const links = (await this.db.prepare('SELECT * FROM org_site_feature_links WHERE site_id = ? AND organisation_id = ?')
      .bind(siteId, this.p.organisationId).all<Row>()).results;
    return {
      site,
      links,
      events: events.map((e) => ({ ...e, known: JSON.parse(String(e.known_json ?? '[]')), unknown: JSON.parse(String(e.unknown_json ?? '[]')),
                                   known_json: undefined, unknown_json: undefined, superseded: Boolean(e.superseded), withdrawn: Boolean(e.withdrawn),
                                   sources: sources.filter((s) => s.event_id === e.event_id) })),
      submissions,
    };
  }
}

/** What the browser is told about an import: provenance, mapping and validation, without the features. */
export function summariseImport(rec: ServerImportRecord | null) {
  if (!rec) return { state: 'NOT_RECORDED' as const };
  return {
    state: 'RECORDED' as const, source_format: rec.source_format, file_name: rec.file_name, file_bytes: rec.file_bytes, file_sha256: rec.file_sha256,
    layer_name: rec.layer_name, crs_evidence: rec.crs.evidence, file_crs_name: rec.crs.file_crs_name, projection_step: rec.projection_step,
    fields: rec.fields, ignored_fields: rec.ignored_fields, skipped_total: rec.skipped_total, skipped: rec.skipped.slice(0, 20),
    source_feature_total: rec.source_feature_total, validation_flag_totals: rec.validation_flag_totals,
    attribute_values_shortened: rec.attribute_values_shortened, warnings: rec.warnings, received_at: rec.received_at,
    received_payload_sha256: rec.received_payload_sha256,
  };
}

export const DEMONSTRATION_NOTICE = 'REPRESENTATIVE DEMONSTRATION — NOT AN OFFICIAL COUNCIL RECORD';
export const EXPORT_CLASSIFICATION = 'CONFIDENTIAL - ORGANISATION INTERNAL';
export const UNKNOWN_MEANING = 'UNKNOWN / NO CURRENT EVIDENCE ON RECORD. This never means safe, clear, untreated, no hazard or no event.';

/** WKT for CSV export (2D, full stored precision). */
export function toWkt(g: Geometry | null): string {
  if (!g) return '';
  const pt = (p: number[]) => `${p[0]} ${p[1]}`;
  const path = (r: number[][]) => `(${r.map(pt).join(', ')})`;
  switch (g.type) {
    case 'Point': return `POINT (${pt(g.coordinates)})`;
    case 'MultiPoint': return `MULTIPOINT (${g.coordinates.map((p) => `(${pt(p)})`).join(', ')})`;
    case 'LineString': return `LINESTRING ${path(g.coordinates)}`;
    case 'MultiLineString': return `MULTILINESTRING (${g.coordinates.map(path).join(', ')})`;
    case 'Polygon': return `POLYGON (${g.coordinates.map(path).join(', ')})`;
    case 'MultiPolygon': return `MULTIPOLYGON (${g.coordinates.map((p) => `(${p.map(path).join(', ')})`).join(', ')})`;
  }
}

const csvCell = (v: unknown) => {
  const t = v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(features: { geometry: Geometry | null; properties: Record<string, unknown> }[]): string {
  const cols = [...new Set(features.flatMap((f) => Object.keys(f.properties)))];
  const lines = [[...cols, 'wkt'].map(csvCell).join(',')];
  for (const f of features) lines.push([...cols.map((c) => csvCell(f.properties[c])), csvCell(toWkt(f.geometry))].join(','));
  return `${lines.join('\r\n')}\r\n`;
}

export { checkRemoteUrl };
