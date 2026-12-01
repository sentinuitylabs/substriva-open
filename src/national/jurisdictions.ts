/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * National front door: what Substriva can truthfully say about each jurisdiction, computed from
 * the data the site is built from. Nothing here is typed in by hand.
 *
 * Two different things are kept apart on purpose:
 *   - MATURITY describes Substriva's own work in a jurisdiction (how far we have got);
 *   - each LAYER's evidence state comes from data/coverage.json (what is established).
 * Neither says anything about the land, its condition or its managers. There is no function here
 * that reduces jurisdictions to one national figure.
 */
import schematic from './australia-schematic.json';
import benchmark from '../../data/atlas/benchmarks/eastern_benchmark_benchmark.json';
import { COVERAGE_LABEL, JURISDICTION_NAME, displayState, rowsFor, type CoverageRow, type JurisdictionCode } from '../coverage/states';
import { councilsSearched, publishedRecordCount, VICTORIAN_COUNCILS } from '../evidence/counts';
import { coverageTotals } from '../evidence/coverage';

export type MapCode = 'WA' | 'NT' | 'SA' | 'QLD' | 'NSW' | 'ACT' | 'VIC' | 'TAS';
export const MAP_ORDER: readonly MapCode[] = ['WA', 'NT', 'SA', 'QLD', 'NSW', 'ACT', 'VIC', 'TAS'];
/** Listed but not drawn: Commonwealth datasets and the Other Territories. */
export const LIST_ONLY: readonly JurisdictionCode[] = ['AU', 'OT'];

export type Maturity = 'FIRST_WORKBENCH' | 'SOURCE_DISCOVERY' | 'NOT_YET_ASSESSED';

export const MATURITY_LABEL: Record<Maturity, string> = {
  FIRST_WORKBENCH: 'First workbench',
  SOURCE_DISCOVERY: 'Source discovery',
  NOT_YET_ASSESSED: 'Not yet assessed',
};

export const MATURITY_MEANING: Record<Maturity, string> = {
  FIRST_WORKBENCH: 'Where Substriva is deepest today: every council indexed with a logged search, a reference corridor, and official sources connected but not yet reconciled into published records. Public-land manager geometry covers a partial eastern-metropolitan extent only.',
  SOURCE_DISCOVERY: 'Candidate official sources have been identified. None is connected, so nothing is published from them yet.',
  NOT_YET_ASSESSED: 'No sources assessed yet.',
};

export interface JurisdictionView {
  code: JurisdictionCode;
  name: string;
  maturity: Maturity;
  layers: (CoverageRow & { shown: CoverageRow['state'] })[];
  facts: string[];
  path: string | null;       // schematic outline (drawn jurisdictions only)
  label: [number, number] | null;
  leader: [number, number] | null;
}

type SchematicEntry = { d: string; label: [number, number]; leader?: [number, number] };
const shapes = (schematic as unknown as { jurisdictions: Record<MapCode, SchematicEntry> }).jurisdictions;
export const MAP_VIEWBOX = (schematic as unknown as { viewBox: number[] }).viewBox.join(' ');
export const MAP_ATTRIBUTION = (schematic as unknown as { attribution: string }).attribution;

export function maturityOf(code: JurisdictionCode, rows: CoverageRow[] = rowsFor(code)): Maturity {
  if (code === 'VIC' && coverageTotals.indexed > 0) return 'FIRST_WORKBENCH';
  return rows.length > 0 ? 'SOURCE_DISCOVERY' : 'NOT_YET_ASSESSED';
}

export function jurisdictionView(code: JurisdictionCode, today: Date = new Date()): JurisdictionView {
  const rows = rowsFor(code);
  const maturity = maturityOf(code, rows);
  const layers = rows.map((r) => ({ ...r, shown: displayState(r, today) }));
  const facts: string[] = [];
  if (code === 'VIC') {
    facts.push(`${coverageTotals.indexed === VICTORIAN_COUNCILS ? `All ${VICTORIAN_COUNCILS}` : `${coverageTotals.indexed} of ${VICTORIAN_COUNCILS}`} councils listed; ${councilsSearched} with a completed automated search, ${coverageTotals.searchBlocked} where automated retrieval could not be completed (reason not established).`);
    facts.push(`${(benchmark as { feature_count: number }).feature_count} public-land manager (PLM25) polygons in the eastern benchmark, with manager evidence and unresolved roles shown.`);
    facts.push('Gardiners Creek reference corridor: the documented metropolitan example used to test the method at depth.');
    facts.push(`Published records today: ${publishedRecordCount}.`);
  } else if (rows.length) {
    facts.push(`Candidate official sources identified for ${rows.length} layer${rows.length === 1 ? '' : 's'}; none connected.`);
  }
  const shape = (MAP_ORDER as readonly string[]).includes(code) ? shapes[code as MapCode] : null;
  return { code, name: JURISDICTION_NAME[code], maturity, layers, facts, path: shape?.d ?? null, label: shape?.label ?? null, leader: shape?.leader ?? null };
}

export function stateLabel(state: CoverageRow['state']): string {
  return COVERAGE_LABEL[state];
}
