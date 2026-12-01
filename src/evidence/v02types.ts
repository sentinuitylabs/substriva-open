/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Substriva V0.2 object model.
 *
 * V0.1 modelled a single pilot corridor. V0.2 models the whole state, which
 * introduces objects that did not previously exist: a canonical node for every
 * land manager whether or not anything has been found about it, a first-class
 * record of a search that found nothing, a material exchange, and a commercial
 * layer that is deliberately kept in a different shape so it cannot be mistaken
 * for evidence.
 *
 * The rule inherited from V0.1 still holds and is still enforced structurally:
 * no type in this file can express "this land is untreated", "this land is
 * clear" or "this manager is performing badly". Those states are not
 * representable.
 */

import type { FreshnessClass, SourceType } from './types';

/* ------------------------------------------------------------------ *
 * Canonical manager index
 * ------------------------------------------------------------------ */

/**
 * A council exists in the index because it exists in law, not because it has
 * agreed to anything and not because we have found a document about it. A node
 * with nothing attached is a node we have not searched yet or searched without
 * result; it is never a node with nothing to find.
 */
export interface CouncilNode {
  id: string;
  name: string;
  state: 'VIC';
  country: 'AU';
  manager_type: 'local_council';
  /** Denormalised convenience counters. Derived state is computed, not trusted. */
  ingestion_status: string;
  records_published: number;
  last_source_check: string | null;
}

/** Non-council public land managers are indexed in the same coverage surface. */
export const NON_COUNCIL_MANAGER_TYPES = [
  'state_agency',
  'water_authority',
  'transport_authority',
  'catchment_authority',
  'committee_of_management',
  'infrastructure_operator',
] as const;
export type NonCouncilManagerType = (typeof NON_COUNCIL_MANAGER_TYPES)[number];

/* ------------------------------------------------------------------ *
 * Source checks — including the ones that found nothing
 * ------------------------------------------------------------------ */

/**
 * Outcomes of looking. NO_RESULT is a first-class, storable, publishable fact
 * about *our search*. It is never a fact about the land.
 */
export const SOURCE_CHECK_OUTCOMES = [
  'NO_RESULT',
  'SOURCE_FOUND',
  'ACCESS_BLOCKED',
  'CHECK_FAILED',
] as const;
export type SourceCheckOutcome = (typeof SOURCE_CHECK_OUTCOMES)[number];

/** What kind of publication family was searched, so a reader can judge the search. */
export const SOURCE_CHECK_SUBJECTS = [
  'weed_management',
  'vegetation_management',
  'chemical_use',
  'spray_notification',
  'integrated_pest_management',
  'open_space_maintenance',
  'non_chemical_methods',
  'revegetation',
  'biodiversity',
  'mulch_and_green_waste',
  'monitoring',
  'open_data',
  'agendas_and_minutes',
  'strategy',
  'policy',
] as const;
export type SourceCheckSubject = (typeof SOURCE_CHECK_SUBJECTS)[number];

export interface SourceCheck {
  id: string;
  /** Council id or non-council manager id. */
  manager_id: string;
  subject: SourceCheckSubject;
  /** The entry point searched, so the search itself is reviewable. */
  searched_url: string;
  searched_at: string;
  outcome: SourceCheckOutcome;
  /** Populated only when outcome is SOURCE_FOUND. */
  source_ids: string[];
  /** Why a check failed or was blocked. Never used to imply concealment. */
  note: string | null;
  /** Actor that performed the check. Machines may check; they may not publish. */
  performed_by: PipelineActor;
  recheck_due: string | null;
}

/* ------------------------------------------------------------------ *
 * Pipeline actors
 * ------------------------------------------------------------------ */

export const PIPELINE_ACTORS = [
  'CRAWLER',
  'MODEL',
  'MANAGER_SUBMISSION',
  'PUBLIC_SUBMISSION',
  'REVIEWER',
] as const;
export type PipelineActor = (typeof PIPELINE_ACTORS)[number];

/** Actors that are software. They can discover and propose; they cannot verify. */
export const MACHINE_ACTORS: readonly PipelineActor[] = ['CRAWLER', 'MODEL'];

/* ------------------------------------------------------------------ *
 * Regeneration projects
 * ------------------------------------------------------------------ */

export interface RegenerationProject {
  id: string;
  name: string;
  responsible_organisation: string;
  manager_id: string | null;
  locality: string;
  postcode: string;
  description: string;
  /** Coarse only, same precision rule as places. */
  centroid: [number, number] | null;
  source_url: string;
  source_title: string;
  publication_date: string | null;
  retrieved_at: string;
  content_hash: string;
  source_type: SourceType;
  freshness_class: FreshnessClass;
  status: 'published' | 'superseded' | 'withdrawn';
  known: string[];
  unknown: string[];
}

/* ------------------------------------------------------------------ *
 * Woodchip Exchange
 * ------------------------------------------------------------------ */

/**
 * Cost states. UNKNOWN is the default and the fallback: a supplier is never
 * assumed to give material away because of what industry they are in.
 */
export const COST_STATES = ['FREE', 'FREE_IF_ON_ROUTE', 'PICKUP_FREE', 'PAID', 'UNKNOWN'] as const;
export type CostState = (typeof COST_STATES)[number];

/** Cost states that assert somebody will hand over material at no charge. */
export const NO_CHARGE_STATES: readonly CostState[] = ['FREE', 'FREE_IF_ON_ROUTE', 'PICKUP_FREE'];

export const SUPPLIER_TYPES = [
  'council_program',
  'arborist',
  'chip_matching_network',
  'green_waste_facility',
  'commercial_supplier',
  'community_group',
] as const;
export type SupplierType = (typeof SUPPLIER_TYPES)[number];

export const DELIVERY_MODES = ['DELIVERY', 'PICKUP', 'DELIVERY_OR_PICKUP'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

/**
 * How we came to believe an offer exists. A no-charge state requires either a
 * citable public page or a submission from the supplier that a person checked.
 */
export const OFFER_EVIDENCE_BASIS = [
  'PUBLIC_SOURCE',
  'VERIFIED_SUPPLIER_SUBMISSION',
  'UNVERIFIED_SUBMISSION',
] as const;
export type OfferEvidenceBasis = (typeof OFFER_EVIDENCE_BASIS)[number];

export interface WoodchipOffer {
  id: string;
  supplier_name: string;
  supplier_type: SupplierType;
  base_postcode: string;
  service_postcodes: string[];
  /** Reserved for a service polygon once one is published; null until then. */
  service_area: GeoJSON.Polygon | null;
  cost_state: CostState;
  typical_load_m3: number | null;
  delivery_mode: DeliveryMode;
  /** Truck size, gate width, overhead clearance, turning circle, and so on. */
  access_constraints: string[];
  material_description: string;
  /** Species, treatment or contamination the supplier explicitly rules out. */
  exclusions: string[];
  evidence_basis: OfferEvidenceBasis;
  source_url: string | null;
  source_title: string | null;
  last_verified: string | null;
  verified_by: string | null;
  recheck_due: string | null;
  public_contact_url: string | null;
}

export interface WoodchipRequest {
  id: string;
  project_name: string;
  responsible_organisation: string;
  manager_id: string | null;
  postcode: string;
  volume_needed_m3: number | null;
  window_start: string | null;
  window_end: string | null;
  access_notes: string[];
  material_requirements: string[];
  exclusions: string[];
  contact_state: 'OPEN' | 'CONTACT_ON_REQUEST' | 'CLOSED';
  public_contact_url: string | null;
  submitted_by: PipelineActor;
  verified_at: string | null;
}

/* ------------------------------------------------------------------ *
 * Change log
 * ------------------------------------------------------------------ */

/** The only changes the interface will announce. No synthetic activity. */
export const CHANGE_KINDS = [
  'SOURCE_VERIFIED',
  'MANAGER_CHECKED',
  'CORRECTION_ACCEPTED',
  'RECORD_SUPERSEDED',
  'PROJECT_ADDED',
  'WOODCHIP_SUPPLY_CHANGED',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface ChangeEvent {
  id: string;
  kind: ChangeKind;
  at: string;
  /** Human-readable subject: a manager name, a place name, a supplier name. */
  subject: string;
  /** One factual sentence. Not commentary, not an interpretation. */
  detail: string;
  href: string | null;
}

/* ------------------------------------------------------------------ *
 * Commercial layer — shape kept deliberately incompatible with evidence
 * ------------------------------------------------------------------ */

export const SPONSOR_CATEGORIES = [
  'arborist',
  'native_nursery',
  'soil_laboratory',
  'ecological_consultant',
  'compost_or_mulch_supplier',
  'restoration_contractor',
  'local_dog_service',
] as const;
export type SponsorCategory = (typeof SPONSOR_CATEGORIES)[number];

/**
 * A sponsor has no place_id, no manager_id, no source_ids, no claim and no
 * freshness. It cannot be joined onto an evidence collection without somebody
 * writing new code to do it, and the test suite fails if that code appears.
 */
export interface Sponsor {
  id: string;
  name: string;
  category: SponsorCategory;
  short_description: string;
  url: string;
  /** Postcodes where the unit may be shown. Never used to order evidence. */
  display_postcodes: string[];
  disclosure: 'SPONSORED';
}
