/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Substriva canonical object model.
 *
 * Every public factual statement in this application resolves through these
 * types to at least one Source with retrieval provenance. There is deliberately
 * no type in this file that can express "this land is untreated", "this land is
 * safe", or "this manager is performing poorly". Those states are not
 * representable, which is how the core invariant is enforced structurally
 * rather than only by convention.
 */

/** Where a claim comes from. Display rules differ sharply between these. */
export const EVIDENCE_CLASSES = [
  'DOCUMENT',
  'WITNESS',
  'INSTRUMENT',
  'INFERENCE',
  'HYPOTHESIS',
] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

/** Only DOCUMENT is publishable on the V0.1 public route. */
export const PUBLIC_V01_EVIDENCE_CLASSES: readonly EvidenceClass[] = ['DOCUMENT'];

/**
 * What a record asserts. Note there is no `no_treatment` member and there must
 * never be one: absence of a located record is the absence of a Record, not a
 * Record asserting absence.
 */
export const CLAIM_TYPES = [
  'management_responsibility',
  'treatment_program_published',
  'treatment_event_published',
  'notification_practice_published',
  'method_statement_published',
  'restoration_activity_published',
  'monitoring_published',
] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

export const FRESHNESS_CLASSES = ['current', 'recent', 'ageing', 'stale', 'undated'] as const;
export type FreshnessClass = (typeof FRESHNESS_CLASSES)[number];

/** Per-place ingestion state. Never conflate NOT_YET_COVERED with "nothing there". */
export const COVERAGE_STATUSES = ['PILOT_VERIFIED', 'PILOT_PARTIAL', 'NOT_YET_COVERED'] as const;
export type CoverageStatus = (typeof COVERAGE_STATUSES)[number];

/** Provenance of the dataset itself, distinct from provenance of a record. */
export const DATASET_MODES = ['LIVE_VERIFIED', 'FIXTURE'] as const;
export type DatasetMode = (typeof DATASET_MODES)[number];

export const MANAGER_TYPES = [
  'local_government',
  'state_agency',
  'water_authority',
  'transport_authority',
  'committee_of_management',
  'unknown',
] as const;
export type ManagerType = (typeof MANAGER_TYPES)[number];

export const SOURCE_TYPES = [
  'council_publication',
  'agency_publication',
  'meeting_minutes',
  'policy_document',
  'dataset',
  'foi_release',
  'correspondence',
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export interface LandManager {
  id: string;
  legal_name: string;
  display_name: string;
  manager_type: ManagerType;
  canonical_url: string;
}

export interface Place {
  id: string;
  canonical_name: string;
  slug: string;
  /**
   * Coarse public geometry only. Precise coordinates are rejected by the
   * validator: this pilot describes reserves and corridor segments, not points.
   */
  centroid: [number, number];
  public_geometry: GeoJSON.Polygon | null;
  lga: string;
  catchment: string | null;
  primary_manager_id: string | null;
  secondary_manager_ids: string[];
  coverage_status: CoverageStatus;
}

export interface Source {
  id: string;
  title: string;
  publisher: string;
  url: string;
  publication_date: string | null;
  retrieved_at: string;
  content_hash: string;
  source_type: SourceType;
  archived_reference: string | null;
}

export interface EvidenceRecord {
  id: string;
  place_id: string;
  manager_id: string | null;
  /** Plain-language statement of what the source says. Not an interpretation. */
  claim: string;
  claim_type: ClaimType;
  evidence_class: EvidenceClass;
  source_ids: string[];
  valid_from: string | null;
  valid_to: string | null;
  observed_at: string | null;
  freshness_class: FreshnessClass;
  status: 'published' | 'superseded' | 'withdrawn';
  /** What the source establishes. */
  known: string[];
  /** What the source does not establish. Required, and required non-empty. */
  unknown: string[];
  created_at: string;
  superseded_by: string | null;
}

export interface RecordRevision {
  id: string;
  record_id: string;
  previous_hash: string | null;
  new_hash: string;
  reason: string;
  timestamp: string;
}

export interface CorrectionSubmission {
  target_record_id: string | null;
  target_place_id: string | null;
  submitter_name?: string;
  organisation?: string;
  contact?: string;
  correction_text: string;
  supporting_url?: string;
}

export interface Dataset {
  mode: DatasetMode;
  generated_at: string;
  pilot: {
    name: string;
    description: string;
    bounds: [[number, number], [number, number]];
  };
  managers: LandManager[];
  places: Place[];
  sources: Source[];
  records: EvidenceRecord[];
}

/**
 * The data model calls this a Record; TypeScript reserves `Record` for its own
 * mapped-type utility, so the interface is named EvidenceRecord in code. The
 * JSON files, the validator and the documentation all use "record".
 */
export type { EvidenceRecord as RecordModel };
