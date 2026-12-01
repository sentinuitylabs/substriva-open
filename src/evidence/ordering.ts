/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * The order evidence appears in.
 *
 * Ordering is where paid influence usually enters a system, because it can be
 * introduced quietly and denied plausibly. So the sort key here is built from a
 * fixed list of provenance fields, and any other property on the object is
 * ignored by construction rather than by discipline: the comparator reads named
 * fields off the record and cannot see anything else.
 *
 * The test suite injects commercial fields into evidence objects and asserts the
 * output order is byte-identical.
 */

import type { EvidenceRecord, FreshnessClass } from './types';

const FRESHNESS_RANK: Record<FreshnessClass, number> = {
  current: 0,
  recent: 1,
  ageing: 2,
  stale: 3,
  undated: 4,
};

/** The only fields the comparator is permitted to read. */
export const ORDERING_FIELDS = ['freshness_class', 'observed_at', 'created_at', 'id'] as const;

function key(record: EvidenceRecord): [number, string, string, string] {
  return [
    FRESHNESS_RANK[record.freshness_class] ?? 99,
    record.observed_at ?? '',
    record.created_at ?? '',
    record.id,
  ];
}

/**
 * Most recently evidenced first, ties broken by observation date, then by
 * creation date, then by id so the order is stable across builds.
 */
export function orderRecordsForDisplay(records: EvidenceRecord[]): EvidenceRecord[] {
  return [...records].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] !== kb[1]) return kb[1].localeCompare(ka[1]);
    if (ka[2] !== kb[2]) return kb[2].localeCompare(ka[2]);
    return ka[3].localeCompare(kb[3]);
  });
}
