/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * MANAGER ATLAS — who manages this piece of land?
 *
 * The finding that shaped this module came from DEECA's own PLM25 metadata:
 *
 *   "Parks and Reserves are getting populated with their Land Manager from the
 *    PRIMS database. For remaining parcels the Land Manager is being populated
 *    from the Portal database and CL tenure dataset. These datasets have known
 *    issues, so use the land manager information with care and check where
 *    possible."
 *
 * The custodian of the authoritative dataset is telling us the manager field is
 * unreliable. So a single confidence value would be wrong in both directions at
 * once: it would understate the geometry, which is genuinely authoritative at
 * 1:25000, and overstate the manager, which the custodian flags.
 *
 * Hence two axes. A polygon can be precisely drawn and wrongly attributed, and
 * the interface has to be able to say exactly that.
 *
 * The other rule here is negative and matters more than anything positive:
 * an LGA boundary containing a point does NOT establish that the council
 * manages it. Parks Victoria, Melbourne Water, DTP, catchment authorities and
 * committees of management all hold land inside council boundaries. Resolving a
 * manager by nearest-or-containing LGA is the most plausible wrong answer this
 * system could give, and it is prohibited rather than discouraged.
 */

/* ------------------------------------------------------------------ *
 * Manager classes
 * ------------------------------------------------------------------ */

export const MANAGER_CLASSES = [
  'LOCAL_COUNCIL',
  'PARKS_VICTORIA',
  'MELBOURNE_WATER',
  'TRANSPORT_AUTHORITY',
  'CATCHMENT_AUTHORITY',
  'COMMITTEE_OF_MANAGEMENT',
  'CROWN_RESERVE_MANAGER',
  'INFRASTRUCTURE_OPERATOR',
  'OTHER_STATE_AGENCY',
  'UNRESOLVED',
] as const;
export type ManagerClass = (typeof MANAGER_CLASSES)[number];

/**
 * UNRESOLVED is a first-class answer, not a failure. "We do not know who manages
 * this" is true, useful and correctable. A guess is none of those.
 */
export const UNRESOLVED: ManagerClass = 'UNRESOLVED';

/* ------------------------------------------------------------------ *
 * Two confidence axes
 * ------------------------------------------------------------------ */

/** How well we know where the boundary is. */
export const GEOMETRY_CONFIDENCE = [
  'AUTHORITATIVE_SPATIAL',
  'DERIVED_SPATIAL',
  'APPROXIMATE',
  'NO_GEOMETRY',
] as const;
export type GeometryConfidence = (typeof GEOMETRY_CONFIDENCE)[number];

/** How well we know who manages what is inside it. */
export const MANAGER_CONFIDENCE = [
  'OFFICIAL_DOCUMENT',
  'AUTHORITATIVE_SPATIAL_ATTRIBUTE',
  'SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT',
  'WITNESS_LEAD',
  'INFERRED',
  'UNRESOLVED',
] as const;
export type ManagerConfidence = (typeof MANAGER_CONFIDENCE)[number];

/**
 * Ranked. An official document naming the manager outranks a spatial attribute
 * the custodian has warned about, which is the reverse of what you would guess
 * from "authoritative dataset".
 */
const MANAGER_CONFIDENCE_RANK: Record<ManagerConfidence, number> = {
  OFFICIAL_DOCUMENT: 0,
  AUTHORITATIVE_SPATIAL_ATTRIBUTE: 1,
  SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT: 2,
  WITNESS_LEAD: 3,
  INFERRED: 4,
  UNRESOLVED: 5,
};

/** Confidence levels at which the interface may present a manager as settled. */
export const SETTLED_MANAGER_CONFIDENCE: readonly ManagerConfidence[] = [
  'OFFICIAL_DOCUMENT',
  'AUTHORITATIVE_SPATIAL_ATTRIBUTE',
];

export function isSettled(confidence: ManagerConfidence): boolean {
  return SETTLED_MANAGER_CONFIDENCE.includes(confidence);
}

export const MANAGER_CONFIDENCE_LABEL: Record<ManagerConfidence, string> = {
  OFFICIAL_DOCUMENT: 'Named in an official document',
  AUTHORITATIVE_SPATIAL_ATTRIBUTE: 'From authoritative spatial data',
  SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT: 'From spatial data the custodian flags as unreliable',
  WITNESS_LEAD: 'Reported to us, not yet confirmed',
  INFERRED: 'Inferred — not shown publicly',
  UNRESOLVED: 'Manager under verification',
};

export const MANAGER_CONFIDENCE_MEANING: Record<ManagerConfidence, string> = {
  OFFICIAL_DOCUMENT:
    'A published document from the manager or a responsible agency names who manages this land.',
  AUTHORITATIVE_SPATIAL_ATTRIBUTE:
    'An authoritative dataset records the manager and its custodian has not flagged that field as unreliable.',
  SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT:
    'An authoritative dataset records a manager here, but the custodian advises the manager field has known issues and should be checked. The boundary may be accurate while the name attached to it is not.',
  WITNESS_LEAD:
    'Somebody told us who manages this, including by phone or in person. It is a lead worth pursuing and it is not public verification.',
  INFERRED:
    'Derived rather than sourced. Never rendered as a manager on a public surface.',
  UNRESOLVED:
    'We have not established who manages this land. That is a gap in our work, not a gap in responsibility — somebody manages it.',
};

/* ------------------------------------------------------------------ *
 * Resolution
 * ------------------------------------------------------------------ */

export interface ManagerEvidence {
  manager_name: string;
  manager_class: ManagerClass;
  manager_id: string | null;
  confidence: ManagerConfidence;
  /** Dataset id from data/atlas/spatial_sources.json, or a source id. */
  source_ref: string;
  source_url: string | null;
  retrieved_at: string | null;
  /** Custodian's own warning, carried through rather than dropped. */
  custodian_caveat: string | null;
}

/**
 * Victorian public land routinely carries several responsibilities at once. A
 * creek reserve can be Crown land, vested in a council, with a waterway
 * authority responsible for the channel and a contractor doing the spraying.
 * Collapsing that into one manager_name loses precisely the distinction a
 * resident needs when they ask who to talk to.
 *
 * So roles are plural underneath. The UI can still answer "who manages this?"
 * with one line, but the model does not force the answer to be singular.
 */
export const MANAGER_ROLES = [
  'LAND_MANAGER',
  'LAND_OWNER',
  'COMMITTEE_OF_MANAGEMENT',
  'WATERWAY_AUTHORITY',
  'ROAD_AUTHORITY',
  'MAINTENANCE_CONTRACTOR',
  'TREATMENT_CONTRACTOR',
] as const;
export type ManagerRole = (typeof MANAGER_ROLES)[number];

export const ROLE_LABEL: Record<ManagerRole, string> = {
  LAND_MANAGER: 'Day-to-day land manager',
  LAND_OWNER: 'Owner or custodian',
  COMMITTEE_OF_MANAGEMENT: 'Committee of management',
  WATERWAY_AUTHORITY: 'Waterway or drainage authority',
  ROAD_AUTHORITY: 'Road or transport authority',
  MAINTENANCE_CONTRACTOR: 'Maintenance contractor',
  TREATMENT_CONTRACTOR: 'Treatment contractor',
};

/**
 * The role the headline answer refers to. Everything else is shown as an
 * additional responsibility rather than competing for the same slot.
 */
export const HEADLINE_ROLE: ManagerRole = 'LAND_MANAGER';

export interface RoleAssignment {
  role: ManagerRole;
  manager_name: string;
  manager_class: ManagerClass;
  confidence: ManagerConfidence;
  source_ref: string;
}

export interface ManagerResolution {
  /** Every responsibility we hold for this land, not just the headline one. */
  roles: RoleAssignment[];
  manager_name: string | null;
  manager_class: ManagerClass;
  manager_id: string | null;
  manager_confidence: ManagerConfidence;
  geometry_confidence: GeometryConfidence;
  positional_accuracy_m: number | null;
  /** Every candidate considered, including the ones that lost. */
  considered: ManagerEvidence[];
  /** Present whenever the winning evidence carries a custodian warning. */
  caveat: string | null;
  /** What this resolution does not establish. Never empty. */
  limitations: string[];
  publicly_displayable: boolean;
}

const BASE_LIMITATIONS = [
  'This identifies who appears to manage the land. It does not establish what has been done on it.',
  'Boundaries come from the source dataset at its published scale. Map scale is not measured positional accuracy, and these are not survey boundaries.',
];

/**
 * Resolve a manager from the evidence available for one polygon.
 *
 * Rules, in order:
 *  1. INFERRED evidence never wins and never displays publicly.
 *  2. Otherwise the best-ranked confidence wins.
 *  3. A tie between two different managers at the same confidence is UNRESOLVED,
 *     not a coin flip.
 *  4. No evidence at all is UNRESOLVED.
 */
export function resolveManager(
  evidence: ManagerEvidence[],
  geometry: { confidence: GeometryConfidence; positional_accuracy_m: number | null },
  roles?: RoleAssignment[],
): ManagerResolution {
  const usable = evidence.filter((e) => e.confidence !== 'INFERRED');

  const unresolved = (extra: string[] = []): ManagerResolution => ({
    manager_name: null,
    manager_class: UNRESOLVED,
    manager_id: null,
    manager_confidence: 'UNRESOLVED',
    roles: roles ?? [],
    geometry_confidence: geometry.confidence,
    positional_accuracy_m: geometry.positional_accuracy_m,
    considered: evidence,
    caveat: null,
    limitations: [...BASE_LIMITATIONS, ...extra],
    publicly_displayable: true,
  });

  if (usable.length === 0) {
    return unresolved([
      'No source we hold names a manager for this land. Somebody manages it; we have not established who.',
    ]);
  }

  const sorted = [...usable].sort(
    (a, b) => MANAGER_CONFIDENCE_RANK[a.confidence] - MANAGER_CONFIDENCE_RANK[b.confidence],
  );
  const best = sorted[0];
  const tied = sorted.filter(
    (e) => MANAGER_CONFIDENCE_RANK[e.confidence] === MANAGER_CONFIDENCE_RANK[best.confidence],
  );
  const distinct = new Set(tied.map((e) => e.manager_name));

  if (distinct.size > 1) {
    return unresolved([
      `Sources disagree about the manager at the same level of confidence: ${[...distinct].join(', ')}. Showing one of them would hide the disagreement.`,
    ]);
  }

  const limitations = [...BASE_LIMITATIONS];
  if (best.confidence === 'SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT') {
    limitations.push(
      'The custodian of this dataset advises that its land manager field has known issues. Treat the name as a strong lead requiring confirmation, not as settled.',
    );
  }
  if (best.confidence === 'WITNESS_LEAD') {
    limitations.push(
      'This came from a person rather than a document. It is recorded so it can be checked, and it is not public verification.',
    );
  }

  return {
    manager_name: best.manager_name,
    manager_class: best.manager_class,
    manager_id: best.manager_id,
    manager_confidence: best.confidence,
    roles: roles ?? [],
    geometry_confidence: geometry.confidence,
    positional_accuracy_m: geometry.positional_accuracy_m,
    considered: evidence,
    caveat: best.custodian_caveat,
    limitations,
    publicly_displayable: true,
  };
}

/* ------------------------------------------------------------------ *
 * The prohibited shortcut
 * ------------------------------------------------------------------ */

/**
 * Exists to be imported by the test suite and by nothing else.
 *
 * Resolving a manager from LGA containment is the most plausible wrong answer
 * the Atlas could give, and it would be wrong most often in exactly the places
 * people care about: creek corridors, freeway reserves, large parks. The rule is
 * enforced rather than documented.
 */
export const LGA_CONTAINMENT_IS_NOT_MANAGEMENT =
  'A point sitting inside a local government area does not establish that the council manages the land at that point. Parks Victoria, Melbourne Water, transport authorities, catchment authorities and committees of management all hold land inside council boundaries.';

export function managerFromLgaContainment(): never {
  throw new Error(LGA_CONTAINMENT_IS_NOT_MANAGEMENT);
}
