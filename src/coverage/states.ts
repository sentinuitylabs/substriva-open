/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Coverage vocabulary by jurisdiction and layer.
 *
 * RECONSTRUCTED 2026-10-03. The handoff archive imported this module from six files but did not
 * contain it, so typecheck, build and tests/national.test.ts could not pass. It has been rebuilt
 * from its call sites, from data/coverage.json, and from the state names already styled in
 * src/styles/app.css (live_official_data, partner_verified, source_connected,
 * infrastructure_ready, stale). If the original file is recovered, compare it with this one.
 *
 * Rules kept deliberately strict:
 *   - an unrecognised state reads as UNKNOWN, never as coverage;
 *   - a "live" state with no as_of date cannot be asserted, so it reads as UNKNOWN;
 *   - a "live" state whose as_of is older than STALE_AFTER_DAYS reads as STALE;
 *   - nothing here reduces jurisdictions to a single national figure.
 */
import coverage from '../../data/coverage.json';

export const COVERAGE_STATES = [
  'LIVE_OFFICIAL_DATA',
  'PARTNER_VERIFIED',
  'SOURCE_CONNECTED',
  'INFRASTRUCTURE_READY',
  'STALE',
  'UNKNOWN',
] as const;
export type CoverageState = (typeof COVERAGE_STATES)[number];

export const COVERAGE_LABEL: Record<CoverageState, string> = {
  LIVE_OFFICIAL_DATA: 'Live official data',
  PARTNER_VERIFIED: 'Land-manager verified',
  SOURCE_CONNECTED: 'Source connected',
  INFRASTRUCTURE_READY: 'Ready to receive data',
  STALE: 'Stale',
  UNKNOWN: 'Not yet assessed',
};

export const COVERAGE_MEANING: Record<CoverageState, string> = {
  LIVE_OFFICIAL_DATA: 'An official dataset is retrieved on a schedule and the latest retrieval succeeded.',
  PARTNER_VERIFIED: 'The responsible land manager has confirmed the layer through a verified account.',
  SOURCE_CONNECTED: 'An official source is registered and retrieved, but the layer is not yet reconciled into published records.',
  INFRASTRUCTURE_READY: 'Substriva can hold this layer, but no source is connected yet.',
  STALE: 'The last successful retrieval is older than expected. The earlier record is kept, not discarded.',
  UNKNOWN: 'Nothing has been established yet. A blank says nothing about the land.',
};

export const JURISDICTION_ORDER = ['AU', 'ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA', 'OT'] as const;
export type JurisdictionCode = (typeof JURISDICTION_ORDER)[number];

export const JURISDICTION_NAME: Record<JurisdictionCode, string> = {
  AU: 'Commonwealth',
  ACT: 'Australian Capital Territory',
  NSW: 'New South Wales',
  NT: 'Northern Territory',
  QLD: 'Queensland',
  SA: 'South Australia',
  TAS: 'Tasmania',
  VIC: 'Victoria',
  WA: 'Western Australia',
  OT: 'Other Territories',
};

export interface CoverageRow {
  jurisdiction: JurisdictionCode;
  product: string;
  layer: string;
  layer_label: string;
  state: CoverageState;
  as_of: string | null;
  evidence_note: string;
}

interface CoverageExport {
  schema: string;
  exported_at: string | null;
  source: string;
  rows: CoverageRow[];
}

export const coverageExport = coverage as unknown as CoverageExport;

/** A "live" assertion older than this is shown as stale, not silently trusted. */
export const STALE_AFTER_DAYS = 180;

const ASSERTIVE: ReadonlySet<CoverageState> = new Set(['LIVE_OFFICIAL_DATA', 'PARTNER_VERIFIED', 'SOURCE_CONNECTED']);

export function displayState(row: Pick<CoverageRow, 'state' | 'as_of'>, today: Date = new Date()): CoverageState {
  const state = (COVERAGE_STATES as readonly string[]).includes(row.state) ? row.state : 'UNKNOWN';
  if (!ASSERTIVE.has(state)) return state;
  if (!row.as_of) return 'UNKNOWN';
  const asOf = Date.parse(row.as_of);
  if (Number.isNaN(asOf)) return 'UNKNOWN';
  const ageDays = (today.getTime() - asOf) / 86_400_000;
  return ageDays > STALE_AFTER_DAYS ? 'STALE' : state;
}

export function rowsFor(code: JurisdictionCode): CoverageRow[] {
  return coverageExport.rows
    .filter((row) => row.jurisdiction === code)
    .sort((a, b) => a.layer_label.localeCompare(b.layer_label));
}

/** Names of jurisdictions with at least one layer that currently displays as live. */
export function liveJurisdictionNames(today: Date = new Date()): string[] {
  return JURISDICTION_ORDER.filter((code) =>
    rowsFor(code).some((row) => {
      const shown = displayState(row, today);
      return shown === 'LIVE_OFFICIAL_DATA' || shown === 'PARTNER_VERIFIED';
    }),
  ).map((code) => JURISDICTION_NAME[code]);
}
