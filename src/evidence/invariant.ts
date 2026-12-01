/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * THE PERMANENT DATA INVARIANT
 *
 *   NO PUBLIC RECORD LOCATED  !=  UNTREATED
 *
 * A place with zero published records means one thing only:
 *
 *   "We did not locate a relevant public record in the sources checked."
 *
 * It never means untreated, chemical-free, safe, unsprayed, concealed, or
 * poorly managed. This module is the single place that converts an absence of
 * records into user-facing language, so the invariant has exactly one door and
 * that door is guarded by tests.
 */

import type { Place, EvidenceRecord, Source } from './types';

/** Phrasings that must never describe an absence of records. */
export const FORBIDDEN_ABSENCE_CLAIMS = [
  'untreated',
  'not treated',
  'no treatment',
  'chemical-free',
  'chemical free',
  'pesticide-free',
  'pesticide free',
  'herbicide-free',
  'herbicide free',
  'spray-free',
  'never sprayed',
  'not sprayed',
  'no spraying',
  'safe to',
  'safe for',
  'is safe',
  'concealing',
  'concealment',
  'hiding',
  'cover-up',
  'coverup',
  'poorly managed',
  'worst performing',
  'failing council',
  'negligent',
] as const;

export const NO_RECORD_HEADLINE = 'No public record located';

export const NO_RECORD_EXPLANATION =
  'We did not locate a relevant public record in the sources checked. This does not mean the land is untreated, and it does not mean anything is being withheld. It means our search of the listed sources did not find a document, and the sources we checked are listed below.';

export const NOT_COVERED_HEADLINE = 'Not yet covered by the pilot';

export const NOT_COVERED_EXPLANATION =
  'This place sits outside the area we have searched so far. Nothing has been checked here, so nothing can be concluded from the blank.';

export const NO_RESULT_CHECK_HEADLINE = 'Checked, no public record located';

export const NO_RESULT_CHECK_EXPLANATION =
  'We searched this publisher for this subject on the date shown and did not locate a relevant public document. That is a statement about our search, not about the land, the chemicals used on it or the conduct of the manager. The page we searched is linked so the search can be repeated and disputed.';

export const NOT_SEARCHED_HEADLINE = 'Not yet searched';

export const NOT_SEARCHED_EXPLANATION =
  'This manager has a node in the index because it exists, not because we have looked at it. Nothing has been checked here, so nothing can be read into the blank.';

export const ACCESS_BLOCKED_HEADLINE = 'Could not be retrieved';

export const ACCESS_BLOCKED_EXPLANATION =
  'Automated retrieval could not be completed; the reason has not been established. This tells you about our retrieval on the date shown, not about the document or the manager.';

/**
 * The one door for rendering the outcome of a search that produced nothing.
 * Callers choose an outcome; they do not supply wording.
 */
export function describeCheckOutcome(
  outcome: 'NO_RESULT' | 'ACCESS_BLOCKED' | 'CHECK_FAILED' | 'NOT_SEARCHED',
): { headline: string; explanation: string } {
  switch (outcome) {
    case 'NO_RESULT':
      return { headline: NO_RESULT_CHECK_HEADLINE, explanation: NO_RESULT_CHECK_EXPLANATION };
    case 'ACCESS_BLOCKED':
    case 'CHECK_FAILED':
      return { headline: ACCESS_BLOCKED_HEADLINE, explanation: ACCESS_BLOCKED_EXPLANATION };
    case 'NOT_SEARCHED':
      return { headline: NOT_SEARCHED_HEADLINE, explanation: NOT_SEARCHED_EXPLANATION };
  }
}

export interface AbsenceStatement {
  headline: string;
  explanation: string;
  /** Sources searched without result, so the reader can judge the search itself. */
  sourcesChecked: Source[];
}

/**
 * The only sanctioned way to render "there is nothing here".
 *
 * Callers cannot supply their own wording: the copy is returned by this
 * function, not passed into it.
 */
export function describeAbsence(place: Place, sourcesChecked: Source[]): AbsenceStatement {
  if (place.coverage_status === 'NOT_YET_COVERED') {
    return {
      headline: NOT_COVERED_HEADLINE,
      explanation: NOT_COVERED_EXPLANATION,
      sourcesChecked: [],
    };
  }
  return {
    headline: NO_RECORD_HEADLINE,
    explanation: NO_RECORD_EXPLANATION,
    sourcesChecked,
  };
}

const NEGATORS = ['not', 'never', 'cannot', "can't", "doesn't", "does not", 'without', 'nothing'];

/**
 * A forbidden phrase is only a violation when it is asserted. Denying it is the
 * whole point of this module, so "this does not mean the land is untreated" must
 * pass while "the land is untreated" must fail.
 *
 * Negation is scoped to the clause containing the phrase, so a negator in an
 * earlier clause cannot launder a later assertion. This is a heuristic that
 * catches the common cases and assists human review; it does not replace it,
 * and a reviewer still reads every claim before it is published.
 */
function isAssertedNotDenied(haystack: string, phrase: string): boolean {
  let searchFrom = 0;
  for (;;) {
    const at = haystack.indexOf(phrase, searchFrom);
    if (at === -1) return false;
    const clauseStart = Math.max(
      haystack.lastIndexOf('.', at),
      haystack.lastIndexOf(',', at),
      haystack.lastIndexOf(';', at),
      haystack.lastIndexOf(':', at),
    );
    const clause = haystack.slice(clauseStart + 1, at);
    const negated = NEGATORS.some((n) => new RegExp(`\\b${n}\\b`).test(clause));
    if (!negated) return true;
    searchFrom = at + phrase.length;
  }
}

/** True when a string asserts something the absence of a record cannot support. */
export function violatesAbsenceInvariant(text: string): boolean {
  const haystack = text.toLowerCase();
  return FORBIDDEN_ABSENCE_CLAIMS.some((phrase) => isAssertedNotDenied(haystack, phrase));
}

export interface PublishabilityFailure {
  recordId: string;
  reason: string;
}

/**
 * Gate every record must pass before it can appear on a public route.
 * Returns the reasons a record is not publishable; empty array means publishable.
 */
export function reasonsRecordIsNotPublishable(
  record: EvidenceRecord,
  sourcesById: Map<string, Source>,
): PublishabilityFailure[] {
  const failures: PublishabilityFailure[] = [];
  const fail = (reason: string) => failures.push({ recordId: record.id, reason });

  if (record.evidence_class !== 'DOCUMENT') {
    fail(`evidence_class ${record.evidence_class} is not publishable on the V0.1 public route`);
  }
  if (record.source_ids.length === 0) {
    fail('public assertion has no source');
  }
  for (const sourceId of record.source_ids) {
    const source = sourcesById.get(sourceId);
    if (!source) {
      fail(`source ${sourceId} does not exist`);
      continue;
    }
    if (!source.retrieved_at) {
      fail(`source ${sourceId} lacks retrieval provenance`);
    }
    if (!source.content_hash) {
      fail(`source ${sourceId} lacks a content hash`);
    }
  }
  if (record.unknown.length === 0) {
    fail('record does not state what remains unknown');
  }
  if (violatesAbsenceInvariant(record.claim)) {
    fail(`claim asserts a state that evidence of this kind cannot establish: "${record.claim}"`);
  }
  for (const item of record.known) {
    if (violatesAbsenceInvariant(item)) {
      fail(`known[] asserts a state that evidence of this kind cannot establish: "${item}"`);
    }
  }
  return failures;
}
