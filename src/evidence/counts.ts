/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Public counts, computed from the data the site is built from. Never typed in.
 * "Published records" = published evidence records + current public site events
 * exported from the D1 public views (data/sites.json).
 */
import { publishableRecords } from './dataset';
import { coverageTotals } from './coverage';
import { sites } from '../sites/dataset';

export const VICTORIAN_COUNCILS = 79;

export const publishedRecordCount: number =
  publishableRecords.length + sites.reduce((n, site) => n + site.events.length, 0);

export const councilsSearched: number = coverageTotals.checked;

/**
 * What a council "check" is, in one place (public-language review, 11 Oct 2026). Every check in
 * data/source_checks.json is a recorded web search, run by software and dated. Calling it a "completed source
 * check" or saying a council was "searched" without qualification overstated it: a search is not a review of
 * a council's records, and some searches could not reach the council's site at all.
 */
export const SEARCH_LABEL = 'with a completed automated search';

/** Councils whose automated retrieval could not be completed; the reason has not been established. */
export const councilsSearchBlocked: number = coverageTotals.searchBlocked;

/** Councils that received a first-pass automated search attempt, completed or blocked (final pass, 25 Oct 2026). */
export const councilsSearchLogged: number = coverageTotals.searchLogged;

/**
 * The factual sentence about Victorian council coverage, derived from the data. Discovery is automated, and a
 * blocked search is counted separately from a completed one, so neither is presented as a review.
 *
 * Final pass, 25 Oct 2026: the sentence now names all three numbers a reader needs (attempted, assessable,
 * blocked) and says outright that a search is not participation, so "79" cannot be read as 79 participating
 * councils, 79 records found or 79 councils publishing to Substriva.
 */
export function councilSearchSentence(
  logged = coverageTotals.searchLogged,
  listed = coverageTotals.indexed,
  blocked = coverageTotals.searchBlocked,
  completed = coverageTotals.checked,
): string {
  const listedPart = listed === VICTORIAN_COUNCILS ? `All ${VICTORIAN_COUNCILS} Victorian councils are listed` : `${listed} of ${VICTORIAN_COUNCILS} Victorian councils are listed`;
  const loggedPart = logged === listed ? 'Each received a first-pass attempt: a logged automated search' : `${logged} received a first-pass attempt: a logged automated search`;
  const outcomePart = blocked > 0
    ? `${completed} of those searches completed and could be assessed; ${blocked} of those searches ${blocked === 1 ? 'was' : 'were'} not completed. For ${blocked === 1 ? 'that search' : 'those searches'}, automated retrieval could not be completed; the reason has not been established`
    : `${completed} of those searches completed and could be assessed`;
  return `${listedPart}. ${loggedPart}. ${outcomePart}. A search is not a review of a council's records, and it does not mean a council takes part in Substriva.`;
}
