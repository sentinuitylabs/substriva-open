/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Dataset loading and the fixture firewall.
 *
 * Two datasets exist. `data/` is live verified evidence and ships empty until a
 * human has actually ingested and checked a record. `data/fixtures/` exists so
 * the interface can be developed and reviewed, and is loaded only when
 * VITE_DATA_MODE=fixture. A production build with fixtures enabled fails the
 * verifier, and when fixtures are on, every surface carries a fixture marker
 * that cannot be dismissed.
 */

import type { Dataset, Place, EvidenceRecord, Source, LandManager } from './types';
import { reasonsRecordIsNotPublishable } from './invariant';
import { orderRecordsForDisplay } from './ordering';

import liveManagers from '../../data/managers.json';
import livePlaces from '../../data/places.json';
import liveSources from '../../data/sources.json';
import liveRecords from '../../data/records.json';
import livePilot from '../../data/pilot.json';

import fixtureManagers from '../../data/fixtures/managers.json';
import fixturePlaces from '../../data/fixtures/places.json';
import fixtureSources from '../../data/fixtures/sources.json';
import fixtureRecords from '../../data/fixtures/records.json';
import fixturePilot from '../../data/fixtures/pilot.json';

// vite.config.ts defines VITE_DATA_MODE as a lower-case literal, so this comparison is constant at build time and a live
// build carries no fixture data at all.
const useFixtures = import.meta.env.VITE_DATA_MODE === 'fixture';

export const dataset: Dataset = useFixtures
  ? {
      mode: 'FIXTURE',
      generated_at: fixturePilot.generated_at,
      pilot: fixturePilot.pilot as Dataset['pilot'],
      managers: fixtureManagers as LandManager[],
      places: fixturePlaces as Place[],
      sources: fixtureSources as Source[],
      records: fixtureRecords as EvidenceRecord[],
    }
  : {
      mode: 'LIVE_VERIFIED',
      generated_at: livePilot.generated_at,
      pilot: livePilot.pilot as Dataset['pilot'],
      managers: liveManagers as LandManager[],
      places: livePlaces as Place[],
      sources: liveSources as Source[],
      records: liveRecords as EvidenceRecord[],
    };

export const isFixtureMode = dataset.mode === 'FIXTURE';

export const sourcesById = new Map(dataset.sources.map((s) => [s.id, s]));
export const managersById = new Map(dataset.managers.map((m) => [m.id, m]));
export const placesBySlug = new Map(dataset.places.map((p) => [p.slug, p]));

/**
 * Records safe to render publicly. Anything failing the publishability gate is
 * dropped rather than downgraded, and the drop is surfaced to the console in
 * dev so it cannot pass unnoticed.
 */
export const publishableRecords: EvidenceRecord[] = dataset.records.filter((record) => {
  if (record.status !== 'published') return false;
  const failures = reasonsRecordIsNotPublishable(record, sourcesById);
  if (failures.length > 0 && import.meta.env.DEV) {
    console.warn(`[substriva] record ${record.id} withheld:`, failures.map((f) => f.reason));
  }
  return failures.length === 0;
});

export function recordsForPlace(placeId: string): EvidenceRecord[] {
  return orderRecordsForDisplay(publishableRecords.filter((r) => r.place_id === placeId));
}

export function recordsForManager(managerId: string): EvidenceRecord[] {
  return orderRecordsForDisplay(publishableRecords.filter((r) => r.manager_id === managerId));
}

export function placesForManager(managerId: string): Place[] {
  return dataset.places.filter(
    (p) => p.primary_manager_id === managerId || p.secondary_manager_ids.includes(managerId),
  );
}

export function sourcesForRecord(record: EvidenceRecord): Source[] {
  return record.source_ids
    .map((id) => sourcesById.get(id))
    .filter((s): s is Source => s !== undefined);
}

/** Sources searched for a place that produced no published record. */
export function sourcesCheckedWithoutResult(place: Place): Source[] {
  const producedRecords = new Set(
    recordsForPlace(place.id).flatMap((r) => r.source_ids),
  );
  const relevantPublishers = new Set(
    [place.primary_manager_id, ...place.secondary_manager_ids]
      .map((id) => (id ? managersById.get(id)?.display_name : undefined))
      .filter((n): n is string => n !== undefined),
  );
  return dataset.sources.filter(
    (s) => relevantPublishers.has(s.publisher) && !producedRecords.has(s.id),
  );
}
