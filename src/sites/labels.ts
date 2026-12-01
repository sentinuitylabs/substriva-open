/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import type { EvidenceClass } from '../evidence/types';
import type { DatePrecision, EventProvenance, GeometryProvenance, PublicEvent, PublisherKind } from './types';

/**
 * Plain-language names for the stored classes. These describe the kind of
 * source, not a verdict. The public OFFICIAL / CORROBORATED / LOCATION-RECORDED
 * display layer (sign-off D1) is derived from these in Phase 5.
 */
export const EVIDENCE_CLASS_LABEL: Record<EvidenceClass, string> = {
  DOCUMENT: 'Document',
  WITNESS: 'Witness account',
  INSTRUMENT: 'Instrument record',
  INFERENCE: 'Inference',
  HYPOTHESIS: 'Hypothesis',
};

export const PROVENANCE_LABEL: Record<EventProvenance | GeometryProvenance, string> = {
  LAND_MANAGER_SUPPLIED: 'Supplied by the land manager',
  SUBSTRIVA_RESEARCH: 'Substriva research',
  THIRD_PARTY_PUBLIC_RECORD: 'Public record',
};

export function publisherLabel(kind: PublisherKind, organisation: string | null): string {
  return kind === 'ORGANISATION_PUBLISHER' ? `Published by ${organisation ?? 'the land manager'}` : 'Published by a Substriva reviewer';
}

/** A date shown only to the precision the source gives. */
export function formatEventDate(event: Pick<PublicEvent, 'occurred_from' | 'occurred_to' | 'date_precision'>): string {
  const cut = (value: string, precision: DatePrecision) =>
    precision === 'YEAR' ? value.slice(0, 4) : precision === 'MONTH' ? value.slice(0, 7) : value.slice(0, 10);
  if (event.date_precision === 'UNKNOWN' || !event.occurred_from) return 'Date not stated by the source';
  const from = cut(event.occurred_from, event.date_precision);
  const to = event.occurred_to ? cut(event.occurred_to, event.date_precision) : null;
  return to && to !== from ? `${from} to ${to}` : from;
}
