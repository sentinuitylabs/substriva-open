/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Phase 4 — sites, geometry and management events.
 *
 * These types mirror migrations/0006_sites_events.sql. The database is the
 * enforcement layer; these types and src/sites/validate.ts give the same rules
 * to the build, the tests and the partner publishing path, so a violation is
 * caught before it reaches D1 as well as by D1 itself.
 */
import type { EvidenceClass } from '../evidence/types';

export const SITE_KINDS = [
  'RESERVE', 'PARK', 'RESERVE_SECTION', 'LANDSCAPE_BED', 'GARDEN_BED', 'MANAGEMENT_ZONE',
  'REVEGETATION_ZONE', 'PATH_VERGE', 'DRAINAGE_AREA', 'WATERWAY_FRONTAGE', 'PUBLIC_LAND_PARCEL',
] as const;
export type SiteKind = (typeof SITE_KINDS)[number];

export const SITE_KIND_LABEL: Record<SiteKind, string> = {
  RESERVE: 'Reserve', PARK: 'Park', RESERVE_SECTION: 'Reserve section', LANDSCAPE_BED: 'Landscape bed',
  GARDEN_BED: 'Garden bed', MANAGEMENT_ZONE: 'Management zone', REVEGETATION_ZONE: 'Revegetation zone',
  PATH_VERGE: 'Path verge', DRAINAGE_AREA: 'Drainage area', WATERWAY_FRONTAGE: 'Waterway frontage',
  PUBLIC_LAND_PARCEL: 'Public-land parcel',
};

/**
 * Geometry classes (sign-off D2). Only the first two are ever published as
 * site geometry, at full source precision. COMMUNITY_OBSERVER is listed so the
 * precision policy can name it; the sites schema rejects it outright.
 */
export const GEOMETRY_CLASSES = ['MANAGED_ASSET', 'PUBLIC_LAND_PARCEL', 'COMMUNITY_OBSERVER'] as const;
export type GeometryClass = (typeof GEOMETRY_CLASSES)[number];
export type SiteGeometryClass = Exclude<GeometryClass, 'COMMUNITY_OBSERVER'>;

export const EVENT_TYPES = [
  'MULCH_REPLACEMENT', 'PLANTING', 'MAINTENANCE', 'MOWING', 'SUBSTRATE_WORK', 'REHABILITATION',
  'REMOVAL', 'REVEGETATION', 'INFRASTRUCTURE_WORK', 'HERBICIDE_APPLICATION', 'PESTICIDE_APPLICATION', 'OTHER',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  MULCH_REPLACEMENT: 'Mulch replacement', PLANTING: 'Planting', MAINTENANCE: 'Maintenance', MOWING: 'Mowing',
  SUBSTRATE_WORK: 'Soil / substrate work', REHABILITATION: 'Rehabilitation', REMOVAL: 'Removal',
  REVEGETATION: 'Revegetation', INFRASTRUCTURE_WORK: 'Infrastructure work',
  HERBICIDE_APPLICATION: 'Herbicide application', PESTICIDE_APPLICATION: 'Pesticide application', OTHER: 'Other activity',
};

/** Event types asserted only from a document or instrument record. */
export const DOCUMENTARY_ONLY_EVENT_TYPES: readonly EventType[] = ['HERBICIDE_APPLICATION', 'PESTICIDE_APPLICATION'];

export type EventProvenance = 'LAND_MANAGER_SUPPLIED' | 'SUBSTRIVA_RESEARCH' | 'THIRD_PARTY_PUBLIC_RECORD';
export type GeometryProvenance = 'LAND_MANAGER_SUPPLIED' | 'THIRD_PARTY_PUBLIC_RECORD';
export type PublisherKind = 'ORGANISATION_PUBLISHER' | 'SUBSTRIVA_REVIEWER';
export type DatePrecision = 'DAY' | 'MONTH' | 'YEAR' | 'UNKNOWN';

export type SiteGeoJSON =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] };

export interface Publication {
  published_at: string;
  /** Organisation-facing only. Personal identity is never exported publicly. */
  publisher_kind: PublisherKind;
  publisher_organisation_name: string | null;
}

export interface PublicSiteGeometry extends Publication {
  geometry_id: string;
  supersedes_geometry_id: string | null;
  geometry_class: SiteGeometryClass;
  provenance_class: GeometryProvenance;
  geometry: SiteGeoJSON;
  bbox: [number, number, number, number];
  area_m2: number | null;
  perimeter_m: number | null;
  source_scale: string | null;
  positional_accuracy_m: number | null;
  source_id: string;
  source_version_date: string | null;
}

export interface PublicEventSource {
  source_id: string;
  role: 'PRIMARY' | 'CORROBORATING';
  source_title: string;
  source_url: string | null;
  content_sha256: string | null;
  originating_source_id: string;
  source_published_at: string | null;
  retrieved_at: string;
}

export interface PublicEvent extends Publication {
  event_id: string;
  site_id: string;
  supersedes_event_id: string | null;
  event_type: EventType;
  summary: string;
  occurred_from: string | null;
  occurred_to: string | null;
  date_precision: DatePrecision;
  evidence_class: EvidenceClass;
  provenance_class: EventProvenance;
  known: string[];
  unknown: string[];
  quantity: { value: number; unit: 'm2' | 'm3' | 't' | 'kg' | 'L' | 'count' } | null;
  sources: PublicEventSource[];
}

export interface PublicSite {
  site_id: string;
  slug: string;
  name: string;
  site_kind: SiteKind;
  parent_site_id: string | null;
  manager_display: string | null;
  lga_context: string | null;
  geometry: PublicSiteGeometry | null;
  events: PublicEvent[];
}

/** data/sites.json — the reviewed static export of the D1 public views. */
export interface SitesExport {
  schema: 'substriva.sites.v1';
  exported_at: string | null;
  source: string;
  sites: PublicSite[];
}
