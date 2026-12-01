/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Treatment / context records, public evidence states, and correction by supersession.
 *
 * The rules here reuse the existing Substriva model rather than inventing a new one:
 *   - activity types are src/sites/types.ts EVENT_TYPES;
 *   - herbicide and pesticide may only be asserted from a DOCUMENT or INSTRUMENT record
 *     (DOCUMENTARY_ONLY_EVENT_TYPES; the same rule src/sites/validate.ts and the D1 schema enforce);
 *   - public display states use the sign-off vocabulary OFFICIAL / CORROBORATED / LOCATION-RECORDED,
 *     plus UNKNOWN and CAUTION. src/sites/labels.ts notes that this display layer "is derived from
 *     these [stored classes] in Phase 5"; this file is the candidate derivation for that phase;
 *   - corrections never edit a published record: a new record supersedes it (supersedes_event_id).
 *
 * A state is only derived when the stored facts support it. Unpublished records have no public
 * state at all: they are shown as "Not public", and demo records can never be published.
 */
import { DOCUMENTARY_ONLY_EVENT_TYPES, EVENT_TYPE_LABEL, type EventType } from '../sites/types';
import type { EvidenceClass } from '../evidence/types';

export type Provenance = 'LAND_MANAGER_SUPPLIED' | 'SUBSTRIVA_RESEARCH' | 'THIRD_PARTY_PUBLIC_RECORD';

export interface RecordSource {
  id: string;
  title: string;
  role: 'PRIMARY' | 'CORROBORATING';
  evidenceClass: EvidenceClass;
  originatingSourceId: string;     // two copies of one document are one origin, not two
  sha256: string | null;
  sample: boolean;                 // DEMO / SAMPLE document
}

export interface ContextRecord {
  id: string;
  siteId: string;
  activity: EventType;
  summary: string;
  occurredMonth: string;           // shown publicly to month precision only
  provenance: Provenance;
  sources: RecordSource[];
  known: string[];
  unknown: string[];
  demo: boolean;
  published: boolean;
  supersedesId: string | null;
  geometryReviewed: boolean;       // a location trace passed geometry review
  openAnomalies: number;
  sourceAgeDays: number | null;
}

export interface RecordIssue { field: string; message: string }

/** Validation at record creation. Mirrors src/sites/validate.ts for the documentary-only rule. */
export function validateRecord(r: ContextRecord): RecordIssue[] {
  const issues: RecordIssue[] = [];
  if (!r.sources.some((s) => s.role === 'PRIMARY')) issues.push({ field: 'sources', message: 'A record needs a primary source.' });
  if (DOCUMENTARY_ONLY_EVENT_TYPES.includes(r.activity) && !r.sources.some((s) => s.role === 'PRIMARY' && (s.evidenceClass === 'DOCUMENT' || s.evidenceClass === 'INSTRUMENT'))) {
    issues.push({ field: 'activity', message: `${EVENT_TYPE_LABEL[r.activity]} can only be recorded from a document or instrument record (for example a spray record or works order), never from an observation.` });
  }
  if (!/^\d{4}-\d{2}$/.test(r.occurredMonth)) issues.push({ field: 'occurredMonth', message: 'Give the month the work happened (YYYY-MM).' });
  if (r.unknown.length === 0) issues.push({ field: 'unknown', message: 'Say what the record does not establish. An empty "unknown" list is almost never true.' });
  return issues;
}

export type PublicState = 'OFFICIAL' | 'CORROBORATED' | 'LOCATION-RECORDED' | 'UNKNOWN' | 'CAUTION';
export const STATE_MEANING: Record<PublicState, string> = {
  OFFICIAL: 'From the land manager’s own record or an official public record, published through an authorised publisher.',
  CORROBORATED: 'Two independent sources agree (different origins, not two copies of one document).',
  'LOCATION-RECORDED': 'Where the work was recorded by GPS and checked by a reviewer. Says where, not what was applied.',
  UNKNOWN: 'Nothing published says either way. Unknown is not safe, and not untreated.',
  CAUTION: 'Something is unresolved, conflicting or out of date. Read the details before relying on it.',
};
export const STATE_SHORT: Record<PublicState, string> = {
  OFFICIAL: 'Official record', CORROBORATED: 'Corroborated', 'LOCATION-RECORDED': 'Location recorded', UNKNOWN: 'Unknown', CAUTION: 'Caution',
};

export interface Derivation { state: PublicState | 'NOT_PUBLIC'; applies: PublicState[]; reasons: string[] }

/**
 * Derive the public display state for a record. CAUTION is loud and wins. A record that is not
 * published has no public state. Nothing is upgraded beyond what its sources support.
 */
export function deriveState(r: ContextRecord | null, opts: { staleAfterDays?: number } = {}): Derivation {
  if (!r) return { state: 'UNKNOWN', applies: ['UNKNOWN'], reasons: ['No published record exists for this area.'] };
  const reasons: string[] = [];
  const applies: PublicState[] = [];
  const origins = new Set(r.sources.map((s) => s.originatingSourceId));
  const primaryDoc = r.sources.find((s) => s.role === 'PRIMARY' && s.evidenceClass === 'DOCUMENT');
  if (primaryDoc && (r.provenance === 'LAND_MANAGER_SUPPLIED' || r.provenance === 'THIRD_PARTY_PUBLIC_RECORD')) {
    applies.push('OFFICIAL'); reasons.push(`Primary source is a document (${primaryDoc.title}) from ${r.provenance === 'LAND_MANAGER_SUPPLIED' ? 'the land manager' : 'a public record'}.`);
  }
  if (origins.size >= 2 && r.sources.some((s) => s.role === 'CORROBORATING')) {
    applies.push('CORROBORATED'); reasons.push(`${origins.size} independent origins agree.`);
  }
  if (r.geometryReviewed) { applies.push('LOCATION-RECORDED'); reasons.push('GPS trace passed geometry review.'); }
  const caution: string[] = [];
  if (r.openAnomalies > 0) caution.push(`${r.openAnomalies} unresolved anomaly`);
  if (opts.staleAfterDays !== undefined && r.sourceAgeDays !== null && r.sourceAgeDays > opts.staleAfterDays) caution.push('source older than its refresh window');
  if (caution.length) { applies.unshift('CAUTION'); reasons.unshift(`Caution: ${caution.join('; ')}.`); }
  if (!r.published) return { state: 'NOT_PUBLIC', applies, reasons: [...reasons, r.demo ? 'DEMO / SAMPLE record: can never be published.' : 'Not published yet: no public state.'] };
  if (applies.length === 0) return { state: 'UNKNOWN', applies: ['UNKNOWN'], reasons: ['Published, but no source supports a stronger state.'] };
  const order: PublicState[] = ['CAUTION', 'CORROBORATED', 'OFFICIAL', 'LOCATION-RECORDED'];
  return { state: order.find((s) => applies.includes(s)) as PublicState, applies, reasons };
}

/** Corrections append; they never edit. Returns the current (non-superseded) records only. */
export function currentRecords(records: ContextRecord[]): ContextRecord[] {
  const superseded = new Set(records.map((r) => r.supersedesId).filter(Boolean));
  return records.filter((r) => !superseded.has(r.id));
}
export function supersede(original: ContextRecord, patch: Partial<ContextRecord>, newId: string): ContextRecord {
  return { ...original, ...patch, id: newId, supersedesId: original.id };
}

/** What the public may and may not infer. Fixed wording: this is the interpretation contract. */
export const MAY_INFER = [
  'A named land manager recorded this activity, in this month, in the marked area.',
  'A second person reviewed where it was recorded before it was published.',
  'Which sources it rests on, and when they were retrieved.',
];
export const MAY_NOT_INFER = [
  'Anything about safety. A record does not make an area safe, and neither does the absence of one.',
  'That anywhere without a record was not treated. No record means UNKNOWN.',
  'That nothing else happened here before or since.',
  'That any council, agency or dataset custodian endorses Substriva.',
];

/** The pilot model, shared by the demo and /land-managers. */
export const PILOT_STEPS: [string, string][] = [
  ['Choose one bounded reserve or corridor and one contact', 'One land manager, one place you already manage. Confirm the working boundary and the records in scope before the evaluation begins.'],
  ['Agree the scope and data handling in writing', 'Before anything is captured: what gets recorded, who reviews, who may publish, how precisely locations are shown, which sites stay hidden, how long data is kept and how it is returned. Approved evaluations carry no software licence fee; any hosting, implementation or support arrangements are agreed separately.'],
  ['Your team records works as they happen', 'A treatment or context record, plus a pocket-mode GPS walk. Nothing is public at this stage.'],
  ['Your reviewer checks, your publisher decides', 'Substriva flags problems; your people resolve them. If you publish nothing, nothing is public.'],
  ['Review together after about 6–8 weeks', 'You receive an export of the records and a short findings summary, and decide whether anything should continue. Taking part implies no endorsement.'],
];
