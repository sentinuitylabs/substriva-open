/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Post/reel gate repair, 20 Oct 2026. Locks in:
 *  1. automated discovery is never described as human review, and blocked searches are not counted as completed;
 *  2. Victorian coverage rows are derived from the registry, and the build snapshot agrees with that derivation;
 *  3. overdue council searches are shown as overdue, computed from recheck_due, with no date altered;
 *  4. deep links are rewritten to the shell, never redirected to it.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  coverage,
  coverageTotals,
  isRecheckOverdue,
  recheckSummary,
} from '../src/evidence/coverage';
import { councilSearchSentence } from '../src/evidence/counts';
import { SOURCE_LAYERS, deriveLayerState, layerRowsFrom, mergeLayerRows } from '../src/coverage/layers';
import { rowsFor, coverageExport } from '../src/coverage/states';
import sourceChecks from '../data/source_checks.json';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
type Check = { manager_id: string; outcome: string; searched_at: string; recheck_due: string | null };
const checks = sourceChecks as unknown as Check[];

describe('1. discovery wording and SEARCH_BLOCKED', () => {
  it('separates blocked searches from completed ones', () => {
    const blocked = new Set(checks.filter((c) => c.outcome === 'ACCESS_BLOCKED').map((c) => c.manager_id));
    const blockedRows = coverage.filter((c) => c.state === 'SEARCH_BLOCKED');
    expect(blockedRows.map((r) => r.id).sort()).toEqual([...blocked].filter((id) => {
      const row = coverage.find((r) => r.id === id)!;
      return row.sourcesFound === 0 && row.publishedRecords === 0;
    }).sort());
    expect(coverageTotals.searchBlocked).toBe(blockedRows.length);
    expect(coverageTotals.checked + coverageTotals.searchBlocked).toBe(coverageTotals.searchLogged);
    expect(coverage.some((c) => c.state === 'CHECKED' && blocked.has(c.id))).toBe(false);
  });
  it('says the search is automated and counts blocked searches', () => {
    const s = councilSearchSentence();
    expect(s).toMatch(/logged automated search/);
    if (coverageTotals.searchBlocked > 0) expect(s).toContain(`${coverageTotals.searchBlocked} of those searches`);
    expect(s).not.toMatch(/recorded web search/);
  });
  it('no longer tells readers a person read the council sources', () => {
    expect(read('src/routes/HowItWorks.tsx')).not.toContain('A person reads a published document');
    expect(read('src/routes/HowItWorks.tsx')).toContain('Discovery is automated.');
    expect(read('src/routes/Correct.tsx')).not.toContain('read from published documents by a person');
    expect(read('src/routes/Correct.tsx')).toContain('are automated');
  });
});

describe('2. Victorian coverage from the registry', () => {
  const NOW = new Date('2026-10-20T12:00:00Z');
  const ok = (id: string, cadence: string, at: string) =>
    ({ source_id: id, source_status: 'ACTIVE', update_cadence: cadence, ingest_status: 'SUCCEEDED', ingest_completed_at: at });

  it('derives SOURCE_CONNECTED, STALE and UNKNOWN by the stated rules and never LIVE_OFFICIAL_DATA', () => {
    expect(deriveLayerState(ok('x', 'WEEKLY', '2026-10-19T22:00:00Z'), NOW)).toBe('SOURCE_CONNECTED');
    expect(deriveLayerState(ok('x', 'WEEKLY', '2026-10-01T00:00:00Z'), NOW)).toBe('STALE');
    expect(deriveLayerState(ok('x', 'QUARTERLY', '2026-08-01T00:00:00Z'), NOW)).toBe('SOURCE_CONNECTED');
    expect(deriveLayerState({ ...ok('x', 'WEEKLY', '2026-10-19T22:00:00Z'), ingest_status: 'FAILED' }, NOW)).toBe('UNKNOWN');
    expect(deriveLayerState({ ...ok('x', 'WEEKLY', '2026-10-19T22:00:00Z'), source_status: 'PAUSED' }, NOW)).toBe('UNKNOWN');
    expect(deriveLayerState({ ...ok('x', 'WEEKLY', '2026-10-19T22:00:00Z'), ingest_completed_at: null }, NOW)).toBe('UNKNOWN');
  });
  it('reports unmapped registry sources instead of folding them into a layer', () => {
    const { layers, unmapped } = layerRowsFrom([ok('src_unknown_x', 'WEEKLY', '2026-10-19T22:00:00Z')], NOW);
    expect(layers).toEqual([]);
    expect(unmapped).toEqual(['src_unknown_x']);
  });
  it('keeps a layer with no registered source (council boundaries) as Not yet assessed', () => {
    const vic = rowsFor('VIC');
    expect(vic.find((r) => r.layer === 'lga_boundary')?.state).toBe('UNKNOWN');
    const merged = mergeLayerRows(vic, layerRowsFrom([ok('src_vic_plm25_20260926', 'QUARTERLY', '2026-10-19T22:00:00Z')], NOW).layers);
    expect(merged.find((r) => r.layer === 'lga_boundary')?.state).toBe('UNKNOWN');
    expect(merged.filter((r) => r.layer === 'public_land_manager_attribute')).toHaveLength(1);
  });
  it('the build snapshot agrees with the registry mapping, row for row', () => {
    expect(coverageExport.exported_at).toBeTruthy();
    const snapshot = rowsFor('VIC').filter((r) => r.state !== 'UNKNOWN') as (ReturnType<typeof rowsFor>[number] & { source_id?: string })[];
    expect(snapshot.length).toBe(Object.keys(SOURCE_LAYERS).length);
    for (const row of snapshot) {
      const map = SOURCE_LAYERS[row.source_id!];
      expect(map, row.layer).toBeTruthy();
      expect(row).toMatchObject({ jurisdiction: map.jurisdiction, layer: map.layer, layer_label: map.layer_label, state: 'SOURCE_CONNECTED', evidence_note: map.note });
      expect(row.as_of).toBeTruthy();
    }
    expect(snapshot.some((r) => r.state === 'LIVE_OFFICIAL_DATA')).toBe(false);
  });
  it('the homepage no longer says no assertions are recorded while sources are connected', () => {
    expect(read('src/components/CoverageStatus.tsx')).not.toContain('with no assertions recorded yet');
    expect(read('src/national/jurisdictions.ts')).not.toContain('a reference corridor and public-land manager geometry.');
  });
});

describe('3. overdue council searches', () => {
  it('computes overdue from recheck_due without changing any date', () => {
    expect(isRecheckOverdue('2026-10-06T00:00:00Z', new Date('2026-10-20T00:00:00Z'))).toBe(true);
    expect(isRecheckOverdue('2026-10-06T00:00:00Z', new Date('2026-10-01T00:00:00Z'))).toBe(false);
    expect(isRecheckOverdue(null)).toBe(false);
    const before = recheckSummary(coverage, new Date('2026-09-10T00:00:00Z'));
    const after = recheckSummary(coverage, new Date('2026-10-20T00:00:00Z'));
    expect(before.overdue).toBe(0);
    expect(after.overdue).toBe(checks.filter((c) => c.recheck_due && c.recheck_due < '2026-10-20').length);
    expect(after.earliestDue).toBe('2026-10-06');
    expect(after.searchedAsOf).toBe('2026-09-06');
  });
  it('the search dates in the data are the original ones', () => {
    expect(checks.every((c) => c.searched_at.startsWith('2026-09-06'))).toBe(true);
    expect(checks.every((c) => !c.recheck_due || c.recheck_due.startsWith('2026-10-06'))).toBe(true);
  });
});

describe('4. deep links', () => {
  it('rewrites manager and place routes to the extensionless shell with status 200', () => {
    const rules = read('public/_redirects').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).map((l) => l.trim().split(/\s+/));
    for (const p of ['/manager/*', '/place/*']) expect(rules).toContainEqual([p, '/shell', '200']);
    expect(rules.some(([, target, status]) => status === '200' && /\.html$/.test(target))).toBe(false);
  });
});
