/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/** Shapes returned by /api/institution/workspace and friends (see src/institution/workspace.ts). */
import type { ImageryView } from '../institution/imagery';
import type { SourceFeature } from '../institution/gis';
import type { GeometryCrsProvenance } from '../spatial/crs';

export type { ImageryView, SourceFeature, GeometryCrsProvenance };

export interface ConnectionView {
  id: string; kind: 'ARCGIS_FEATURE_LAYER' | 'ARCGIS_MAPSERVER_LAYER' | 'GEOJSON_SNAPSHOT'; display_name: string;
  host: string | null; layer_url: string | null; source_layer_name: string | null; geometry_type: string | null;
  object_id_field: string | null; display_field: string | null; source_crs: string; crs_declaration_basis: string;
  horizontal_datum: string; storage_crs: string; transform_method: string; copyright: string | null;
  feature_count: number | null; access: 'READ_ONLY'; authenticated_source: boolean; created_at: string;
  transform_note?: string;
  import_record: ImportRecordView | null;
}

/** How an uploaded layer came in: file fingerprint, CRS evidence, field decisions, validation. */
export type ImportRecordView = { state: 'NOT_RECORDED' } | {
  state: 'RECORDED'; source_format: string; file_name: string; file_bytes: number; file_sha256: string; layer_name: string;
  crs_evidence: string; file_crs_name: string | null; projection_step: string | null;
  fields: { source: string; type: string; action: 'RETAIN' | 'IGNORE'; role: string | null }[]; ignored_fields: string[];
  skipped_total: number; skipped: { index: number; reason: string }[]; source_feature_total: number;
  validation_flag_totals: Record<string, number>; attribute_values_shortened: number; warnings: string[]; received_at: string;
  received_payload_sha256: string;
};

export interface ParcelView {
  spi: string | null; lot: string | null; plan: string | null; pfi: string | null; status: string | null; crown_status: string | null;
  horizontal_uncertainty_m: number | null; source_version_at: string | null; geometry: GeoJSON.Geometry; geometry_sha256: string;
  bbox: [number, number, number, number];
  management: { state: 'UNKNOWN'; statement: string };
  substriva_records: { state: 'ORGANISATION_RECORDS_NEARBY' | 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD'; note: string; sites?: { site_id: string; name: string; basis: string }[] };
  not_evaluated: { note: string; sites: { site_id: string; name: string }[] } | null;
}

export interface ParcelSearch {
  schema: 'substriva.parcel-search/1'; retrieved_at: string; truncated: boolean; rejected_geometries: number;
  dataset: { name: string; layer: string; custodian: string; licence: string; attribution: string; requested_crs: string; transform_note: string; catalogue: string };
  parcels: ParcelView[];
}

export interface SubmissionRow {
  submission_id: string; record_key: string; record_version: number; stage: string; title: string; submitted_by: string;
  submitted_at: string; reviewed_by: string | null; published_at: string | null;
}

export interface SiteLink {
  link_id: string; site_id: string; connection_id: string; source_feature_id: string; source_global_id: string | null;
  source_edited_at: string | null; geometry_sha256: string; storage_crs: string; transform_method: string; linked_at: string;
}

export interface SiteGeometryView {
  geometry_id: string; geometry_class: 'OPERATIONAL'; geojson: GeoJSON.Geometry; capture_method: string | null;
  source_scale: string | null; positional_accuracy_m: number | null; published_at: string; crs: GeometryCrsProvenance;
}

export interface SiteView {
  site_id: string; slug: string; name: string; site_kind: string; manager_display: string | null; lga_context: string | null;
  created_at: string; links: SiteLink[]; geometries: SiteGeometryView[];
}

export interface AuthorityLayer {
  id: string; label: string; url: string; geometry_class: 'AUTHORITATIVE_SOURCE'; custodian: string; licence: string;
  source_scale: string; caveat: string;
  crs: { storage_crs: string; horizontal_datum: string | null; source_crs: string; transform_method: string };
}

export interface Workspace {
  schema: 'substriva.workspace/1';
  /** Which deployment answered. 'staging' renders a permanent banner. */
  deployment: { environment: string; build_ref: string };
  /** What the imagery panel can honestly say. Synthetic fixtures are never presented as a provider capture. */
  imagery_status: 'NO_PROVIDER_SELECTED' | 'NO_USABLE_SOURCE' | 'TEST_FIXTURE_ONLY' | 'PROVIDER_CONFIGURED';
  organisation: { id: string; name: string; verified: boolean };
  user: { user_id: string; email: string | null; role: string; capabilities: string[]; can_publish: boolean };
  pilot: { name: string; bbox: [number, number, number, number] } | null;
  imagery: ImageryView[];
  imagery_unavailable: { id: string; label: string; reason: string }[];
  connections: ConnectionView[];
  authority_layers: AuthorityLayer[];
  sites: SiteView[];
  generalised_public_geometry: 'NOT_SERVED_IN_WORKSPACE';
}

export interface FeaturePage {
  type: 'FeatureCollection'; connection: ConnectionView; retrieved_at: string; truncated: boolean;
  rejected_geometries: number; features: SourceFeature[];
}

export interface Evidence {
  site: Record<string, unknown>;
  links: SiteLink[];
  events: { event_id: string; event_type: string; summary: string; occurred_from: string | null; occurred_to: string | null;
            date_precision: string; evidence_class: string; provenance_class: string; published_at: string; superseded: boolean;
            withdrawn: boolean; known: string[]; unknown: string[];
            sources: { source_id: string; role: string; source_title: string; source_url: string | null; content_sha256: string | null }[] }[];
  submissions: { submission_id: string; record_version: number; stage: string; title: string; submitted_at: string }[];
}

export type Selection =
  | { kind: 'council'; feature: SourceFeature; connection: ConnectionView }
  | { kind: 'authority'; layer: AuthorityLayer; properties: Record<string, unknown> }
  | { kind: 'site'; site: SiteView; geometry: SiteGeometryView | null }
  | { kind: 'parcel'; parcel: ParcelView; search: ParcelSearch };
