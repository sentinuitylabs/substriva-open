/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * The statewide coverage surface.
 *
 * This module answers one question per manager: what have we actually done
 * here? It does not answer "how good is this council", and it is built so that
 * question cannot be asked of it. There is no score, no percentage complete
 * against an invented denominator, and no ordering that puts one manager above
 * another on anything except the alphabet or a property the manager itself
 * published.
 *
 * Counts are derived from the data files at load time rather than read from the
 * denormalised counters in councils.json, so a stale counter cannot inflate the
 * front page.
 */

import type { EvidenceRecord, FreshnessClass, Source, SourceType } from './types';
import type { CouncilNode, RegenerationProject, SourceCheck } from './v02types';
import { classifyFreshness } from './freshness';

import councilsJson from '../../data/councils.json';
import sourceChecksJson from '../../data/source_checks.json';
import projectsJson from '../../data/regeneration_projects.json';

import { dataset, publishableRecords, sourcesById } from './dataset';

export const councils = councilsJson as unknown as CouncilNode[];
export const sourceChecks = sourceChecksJson as unknown as SourceCheck[];
export const regenerationProjects = (projectsJson as unknown as RegenerationProject[]).filter(
  (p) => p.status === 'published',
);

/**
 * Ingestion state for one manager. The distance between them is the distance
 * between "exists", "an automated search could not read the site", "an
 * automated search ran and found nothing", "found something" and "a person
 * checked it". SEARCH_BLOCKED is kept apart from CHECKED (gate repair,
 * 20 Oct 2026) so a blocked search is never presented as a completed one.
 */
export const INGESTION_STATES = ['INDEXED', 'SEARCH_BLOCKED', 'CHECKED', 'SOURCES_FOUND', 'VERIFIED'] as const;
export type IngestionState = (typeof INGESTION_STATES)[number];

export const INGESTION_STATE_LABEL: Record<IngestionState, string> = {
  INDEXED: 'Indexed',
  SEARCH_BLOCKED: 'Retrieval not completed',
  CHECKED: 'Searched, no source found',
  SOURCES_FOUND: 'Sources found',
  VERIFIED: 'Reviewer-checked records',
};

export const INGESTION_STATE_MEANING: Record<IngestionState, string> = {
  INDEXED: 'A node exists because the council exists. Nothing has been searched here yet.',
  SEARCH_BLOCKED:
    'Automated retrieval could not be completed; the reason has not been established. Nothing was inspected here, and this says nothing about the council or its records.',
  CHECKED:
    'An automated discovery search ran and found no candidate source. This is not a claim that no source exists, and a search is not a review.',
  SOURCES_FOUND: 'Documents were located and are awaiting or undergoing human review.',
  VERIFIED: 'At least one claim has been checked by a person against a dated source and published.',
};

export interface ManagerCoverage {
  id: string;
  name: string;
  managerType: string;
  state: IngestionState;
  checksPerformed: number;
  noResultChecks: number;
  blockedChecks: number;
  sourcesFound: number;
  publishedRecords: number;
  projects: number;
  lastCheckedAt: string | null;
  /** When the latest search was due to be run again. Never altered to look current. */
  recheckDue: string | null;
  /** Freshness of the most recently published source we hold for this manager. */
  freshestSource: FreshnessClass | null;
  sourceTypes: SourceType[];
  postcodes: string[];
  /** True where the manager publishes something a machine can read directly. */
  machineReadable: boolean;
}

function latest(dates: (string | null)[]): string | null {
  const usable = dates.filter((d): d is string => Boolean(d)).sort();
  return usable.length ? usable[usable.length - 1] : null;
}

const FRESHNESS_ORDER: FreshnessClass[] = ['current', 'recent', 'ageing', 'stale', 'undated'];

function freshest(classes: FreshnessClass[]): FreshnessClass | null {
  for (const candidate of FRESHNESS_ORDER) {
    if (classes.includes(candidate)) return candidate;
  }
  return null;
}

/**
 * Records are linked to a manager either directly or through the place they
 * describe, so a record attached to a reserve counts toward the council that
 * manages the reserve.
 */
function recordsForManagerId(managerId: string): EvidenceRecord[] {
  const placeIds = new Set(
    dataset.places
      .filter(
        (p) => p.primary_manager_id === managerId || p.secondary_manager_ids.includes(managerId),
      )
      .map((p) => p.id),
  );
  return publishableRecords.filter(
    (r) => r.manager_id === managerId || placeIds.has(r.place_id),
  );
}

function sourcesFrom(records: EvidenceRecord[], checks: SourceCheck[]): Source[] {
  const ids = new Set<string>([
    ...records.flatMap((r) => r.source_ids),
    ...checks.flatMap((c) => c.source_ids),
  ]);
  return [...ids].map((id) => sourcesById.get(id)).filter((s): s is Source => Boolean(s));
}

export function coverageFor(node: CouncilNode): ManagerCoverage {
  const checks = sourceChecks.filter((c) => c.manager_id === node.id);
  const records = recordsForManagerId(node.id);
  const sources = sourcesFrom(records, checks);
  const projects = regenerationProjects.filter((p) => p.manager_id === node.id);

  const latestCheck = [...checks].sort((a, b) => (a.searched_at ?? '').localeCompare(b.searched_at ?? '')).at(-1);

  let state: IngestionState = 'INDEXED';
  if (records.length > 0) state = 'VERIFIED';
  else if (sources.length > 0) state = 'SOURCES_FOUND';
  else if (latestCheck?.outcome === 'ACCESS_BLOCKED') state = 'SEARCH_BLOCKED';
  else if (checks.length > 0) state = 'CHECKED';

  return {
    id: node.id,
    name: node.name,
    managerType: node.manager_type,
    state,
    checksPerformed: checks.length,
    noResultChecks: checks.filter((c) => c.outcome === 'NO_RESULT').length,
    blockedChecks: checks.filter(
      (c) => c.outcome === 'ACCESS_BLOCKED' || c.outcome === 'CHECK_FAILED',
    ).length,
    sourcesFound: sources.length,
    publishedRecords: records.length,
    projects: projects.length,
    lastCheckedAt: latest(checks.map((c) => c.searched_at)),
    recheckDue: latestCheck?.recheck_due ?? null,
    freshestSource: freshest(sources.map((s) => classifyFreshness(s.publication_date))),
    sourceTypes: [...new Set(sources.map((s) => s.source_type))].sort(),
    postcodes: [...new Set(projects.map((p) => p.postcode))].sort(),
    machineReadable: sources.some((s) => s.source_type === 'dataset'),
  };
}

export const coverage: ManagerCoverage[] = councils
  .map(coverageFor)
  .sort((a, b) => a.name.localeCompare(b.name));

export interface CoverageTotals {
  indexed: number;
  /** Councils whose automated search completed (found nothing, found a source, or reached a reviewed record). */
  checked: number;
  /** Councils whose latest automated retrieval could not be completed; the reason has not been established. */
  searchBlocked: number;
  /** Councils with any logged automated search, completed or blocked. */
  searchLogged: number;
  sourcesFound: number;
  verified: number;
  checksPerformed: number;
  noResultChecks: number;
  publishedRecords: number;
  projects: number;
}

export const coverageTotals: CoverageTotals = {
  indexed: coverage.length,
  checked: coverage.filter((c) => c.state !== 'INDEXED' && c.state !== 'SEARCH_BLOCKED').length,
  searchBlocked: coverage.filter((c) => c.state === 'SEARCH_BLOCKED').length,
  searchLogged: coverage.filter((c) => c.checksPerformed > 0).length,
  sourcesFound: coverage.filter((c) => c.state === 'SOURCES_FOUND' || c.state === 'VERIFIED').length,
  verified: coverage.filter((c) => c.state === 'VERIFIED').length,
  checksPerformed: coverage.reduce((n, c) => n + c.checksPerformed, 0),
  noResultChecks: coverage.reduce((n, c) => n + c.noResultChecks, 0),
  publishedRecords: coverage.reduce((n, c) => n + c.publishedRecords, 0),
  projects: coverage.reduce((n, c) => n + c.projects, 0),
};

/* ------------------------------------------------------------------ *
 * Recheck status (gate repair, 20 Oct 2026)
 *
 * Computed at render time from recheck_due, never stored, so a static build
 * cannot present an overdue search as current. Search dates are not changed.
 * ------------------------------------------------------------------ */

export function isRecheckOverdue(recheckDue: string | null, now: Date = new Date()): boolean {
  if (!recheckDue) return false;
  const due = new Date(recheckDue);
  return !Number.isNaN(due.getTime()) && due.getTime() < now.getTime();
}

export interface RecheckSummary {
  overdue: number;
  withDueDate: number;
  /** Earliest due date among overdue searches (YYYY-MM-DD), or null. */
  earliestDue: string | null;
  /** Latest search date among overdue councils (YYYY-MM-DD), or null. */
  searchedAsOf: string | null;
}

export function recheckSummary(rows: ManagerCoverage[] = coverage, now: Date = new Date()): RecheckSummary {
  const overdueRows = rows.filter((r) => isRecheckOverdue(r.recheckDue, now));
  return {
    overdue: overdueRows.length,
    withDueDate: rows.filter((r) => r.recheckDue).length,
    earliestDue: overdueRows.map((r) => r.recheckDue!.slice(0, 10)).sort()[0] ?? null,
    searchedAsOf: latest(overdueRows.map((r) => r.lastCheckedAt))?.slice(0, 10) ?? null,
  };
}

/** Human date, e.g. "6 Oct 2026", fixed to en-AU so prerender and browser agree. */
export function formatDay(isoDay: string): string {
  const d = new Date(`${isoDay.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/* ------------------------------------------------------------------ *
 * Filtering
 * ------------------------------------------------------------------ */

export interface CoverageFilter {
  query: string;
  state: IngestionState | 'ANY';
  freshness: FreshnessClass | 'ANY';
  sourceType: SourceType | 'ANY';
  postcode: string;
  withProjects: boolean;
  machineReadableOnly: boolean;
}

export const EMPTY_FILTER: CoverageFilter = {
  query: '',
  state: 'ANY',
  freshness: 'ANY',
  sourceType: 'ANY',
  postcode: '',
  withProjects: false,
  machineReadableOnly: false,
};

export function applyCoverageFilter(
  rows: ManagerCoverage[],
  filter: CoverageFilter,
): ManagerCoverage[] {
  const query = filter.query.trim().toLowerCase();
  const postcode = filter.postcode.trim();
  return rows.filter((row) => {
    if (query && !row.name.toLowerCase().includes(query)) return false;
    if (filter.state !== 'ANY' && row.state !== filter.state) return false;
    if (filter.freshness !== 'ANY' && row.freshestSource !== filter.freshness) return false;
    if (filter.sourceType !== 'ANY' && !row.sourceTypes.includes(filter.sourceType)) return false;
    if (postcode && !row.postcodes.includes(postcode)) return false;
    if (filter.withProjects && row.projects === 0) return false;
    if (filter.machineReadableOnly && !row.machineReadable) return false;
    return true;
  });
}

/**
 * The only comparison the interface will draw between managers, and only ever
 * between properties of what they have chosen to publish. Every dimension here
 * is a property of a document, not a judgement of an organisation, and the
 * method is printed next to the result wherever it is shown.
 */
export const PUBLICATION_PROPERTIES = [
  {
    id: 'freshness',
    label: 'Freshness',
    method: 'Age of the most recent dated source we hold, measured from its publication date.',
  },
  {
    id: 'completeness',
    label: 'Subject completeness',
    method: 'How many of the listed subject areas have a source, out of the subjects we searched.',
  },
  {
    id: 'spatial_precision',
    label: 'Spatial precision',
    method: 'Whether a document identifies a named site, a mapped area, or neither.',
  },
  {
    id: 'machine_readability',
    label: 'Machine readability',
    method: 'Whether the same information is available as structured data rather than only as a PDF.',
  },
  {
    id: 'dated_scheduling',
    label: 'Dated scheduling',
    method: 'Whether planned works carry dates rather than a season or no date at all.',
  },
] as const;
