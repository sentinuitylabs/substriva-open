/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Coverage layers derived from the provenance registry (gate repair, 20 Oct 2026).
 *
 * /api/coverage is the single source of truth for layer state. The homepage table and the Atlas render the
 * same rows: a dated snapshot in data/coverage.json at build time, replaced at runtime by /api/coverage.
 *
 * SOURCE_LAYERS maps each registered source_id to the layer it feeds. The ids are the ones in the live
 * registry (GET /api/sources, 20 Oct 2026); a registered source that is not mapped here is reported as
 * unmapped, never folded into an existing layer. A layer with no registered source stays UNKNOWN.
 *
 * State rules (never broader than the evidence):
 *   - SOURCE_CONNECTED only when the source is ACTIVE and its latest ingest run SUCCEEDED within the
 *     source's own update cadence;
 *   - STALE when the latest successful ingest is older than that cadence;
 *   - UNKNOWN otherwise (never retrieved, latest retrieval failed, paused or retired);
 *   - LIVE_OFFICIAL_DATA is never derived here: nothing is reconciled into published records yet.
 */
import type { CoverageRow, CoverageState, JurisdictionCode } from './states';

export interface SourceLayer {
  jurisdiction: JurisdictionCode;
  layer: string;
  layer_label: string;
  /** Plain statement of what the layer does and does not establish. */
  note: string;
}

export const SOURCE_LAYERS: Record<string, SourceLayer> = {
  // PLM25: data/atlas/spatial_sources.json records it as the dataset that answers "who manages this land".
  src_vic_plm25_20260926: {
    jurisdiction: 'VIC',
    layer: 'public_land_manager_attribute',
    layer_label: 'Public-land manager attribute',
    note: 'PLM25 is registered and retrieved; nothing from it is reconciled into published records. The custodian advises using its manager attribute with care. Map geometry covers a partial eastern-metropolitan benchmark extent only.',
  },
  src_vic_crown_tenure_rest_20260926: {
    jurisdiction: 'VIC',
    layer: 'crown_land_tenure',
    layer_label: 'Crown land tenure',
    note: 'Vicmap Crown Land Tenure is registered and retrieved; nothing from it is reconciled into published records. Tenure does not by itself establish who manages the land.',
  },
  src_vic_vicmap_property_rest_20260926: {
    jurisdiction: 'VIC',
    layer: 'property_parcels',
    layer_label: 'Property parcels (reference)',
    note: 'Vicmap Property is registered and retrieved for parcel lookup only. A parcel boundary does not establish who manages the land.',
  },
};

/** Expected interval between retrievals, in days, by registry update_cadence. */
export const CADENCE_DAYS: Record<string, number | null> = {
  DAILY: 1,
  WEEKLY: 7,
  MONTHLY: 31,
  QUARTERLY: 92,
  ANNUAL: 366,
  EVENT_DRIVEN: null,
  IRREGULAR: null,
  STATIC: null,
  UNKNOWN: null,
};

/** One day of grace so a scheduled run landing a few hours late is not reported as stale. */
const GRACE_DAYS = 1;
const DAY_MS = 86_400_000;
/** Cadences without an interval still go stale after this long. */
const FALLBACK_STALE_DAYS = 180;

export interface RegistrySourceState {
  source_id: string;
  source_status: string;
  update_cadence: string;
  ingest_status: string | null;
  ingest_completed_at: string | null;
}

export function deriveLayerState(s: RegistrySourceState, now: Date = new Date()): CoverageState {
  if (s.source_status !== 'ACTIVE') return 'UNKNOWN';
  if (s.ingest_status !== 'SUCCEEDED' || !s.ingest_completed_at) return 'UNKNOWN';
  const at = Date.parse(s.ingest_completed_at);
  if (Number.isNaN(at)) return 'UNKNOWN';
  const interval = CADENCE_DAYS[s.update_cadence] ?? FALLBACK_STALE_DAYS;
  return now.getTime() - at > (interval + GRACE_DAYS) * DAY_MS ? 'STALE' : 'SOURCE_CONNECTED';
}

export interface DerivedLayerRow extends CoverageRow {
  source_id: string;
}

export function layerRowsFrom(sources: RegistrySourceState[], now: Date = new Date()) {
  const layers: DerivedLayerRow[] = [];
  const unmapped: string[] = [];
  for (const s of sources) {
    const map = SOURCE_LAYERS[s.source_id];
    if (!map) { unmapped.push(s.source_id); continue; }
    const state = deriveLayerState(s, now);
    layers.push({
      jurisdiction: map.jurisdiction,
      product: 'SHARED',
      layer: map.layer,
      layer_label: map.layer_label,
      state,
      as_of: state === 'UNKNOWN' ? null : s.ingest_completed_at,
      evidence_note: state === 'UNKNOWN'
        ? 'Registered, but no successful retrieval is on record. Nothing can be concluded from this.'
        : map.note,
      source_id: s.source_id,
    });
  }
  return { layers, unmapped };
}

/**
 * Overlay registry-derived rows onto the static rows for the jurisdictions the registry covers. Static rows
 * for those jurisdictions that no registered source feeds (for example Victorian council boundaries) are kept
 * as they are, so they stay "Not yet assessed".
 */
export function mergeLayerRows(staticRows: CoverageRow[], live: CoverageRow[]): CoverageRow[] {
  const key = (r: CoverageRow) => `${r.jurisdiction}|${r.layer}`;
  const liveKeys = new Set(live.map(key));
  return [...staticRows.filter((r) => !liveKeys.has(key(r))), ...live];
}
