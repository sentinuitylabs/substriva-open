/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import {
  describeAbsence,
  reasonsRecordIsNotPublishable,
  violatesAbsenceInvariant,
  NO_RECORD_HEADLINE,
  NOT_COVERED_HEADLINE,
} from '../src/evidence/invariant';
import type { Place, EvidenceRecord, Source } from '../src/evidence/types';

const source: Source = {
  id: 'src-1',
  title: 'Test document',
  publisher: 'Test Council',
  url: 'https://example.invalid/doc',
  publication_date: '2026-01-01',
  retrieved_at: '2026-09-01T00:00:00Z',
  content_hash: 'sha256:abc',
  source_type: 'policy_document',
  archived_reference: null,
};

const place: Place = {
  id: 'plc-1',
  canonical_name: 'Test Reserve',
  slug: 'test-reserve',
  centroid: [-37.85, 145.07],
  public_geometry: null,
  lga: 'Test Council',
  catchment: null,
  primary_manager_id: 'mgr-1',
  secondary_manager_ids: [],
  coverage_status: 'PILOT_VERIFIED',
};

function makeRecord(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'rec-1',
    place_id: 'plc-1',
    manager_id: 'mgr-1',
    claim: 'The council lists this reserve in its published weed management plan.',
    claim_type: 'treatment_program_published',
    evidence_class: 'DOCUMENT',
    source_ids: ['src-1'],
    valid_from: '2026-01-01',
    valid_to: null,
    observed_at: null,
    freshness_class: 'current',
    status: 'published',
    known: ['The reserve appears in the plan schedule.'],
    unknown: ['Which products were used, if any.'],
    created_at: '2026-09-01T00:00:00Z',
    superseded_by: null,
    ...overrides,
  };
}

const sources = new Map([[source.id, source]]);

/* Gate 2: a no-record state must never become "untreated". */
describe('the absence invariant', () => {
  it('describes an absence of records without asserting anything about the land', () => {
    const statement = describeAbsence(place, [source]);
    expect(statement.headline).toBe(NO_RECORD_HEADLINE);
    expect(violatesAbsenceInvariant(statement.headline)).toBe(false);
    expect(violatesAbsenceInvariant(statement.explanation)).toBe(false);
  });

  it('distinguishes "we looked and found nothing" from "we have not looked"', () => {
    const uncovered = describeAbsence({ ...place, coverage_status: 'NOT_YET_COVERED' }, [source]);
    expect(uncovered.headline).toBe(NOT_COVERED_HEADLINE);
    expect(uncovered.sourcesChecked).toHaveLength(0);
  });

  it('shows which sources were searched so the reader can judge the search', () => {
    expect(describeAbsence(place, [source]).sourcesChecked).toHaveLength(1);
  });

  it.each([
    'This land is untreated.',
    'The reserve is chemical-free.',
    'No spraying occurs here.',
    'This area is safe for children.',
    'The council is concealing its records.',
    'One of the worst performing councils in the state.',
  ])('rejects the forbidden reading: %s', (text) => {
    expect(violatesAbsenceInvariant(text)).toBe(true);
  });

  it('permits explicitly denying the forbidden reading', () => {
    expect(
      violatesAbsenceInvariant('This does not mean the land is untreated.'),
    ).toBe(false);
    expect(violatesAbsenceInvariant('We can never say a place is safe for use.')).toBe(false);
  });

  it('cannot be laundered by a negator in an earlier clause', () => {
    expect(
      violatesAbsenceInvariant(
        'The council is not publishing its schedule, and the land is untreated.',
      ),
    ).toBe(true);
    expect(
      violatesAbsenceInvariant('We found no plan. This reserve is chemical-free.'),
    ).toBe(true);
  });

  it('does not fire on legitimate document language', () => {
    expect(
      violatesAbsenceInvariant(
        'The plan describes an integrated approach combining manual removal and targeted application.',
      ),
    ).toBe(false);
  });
});

/* Gates 3, 4, 5: sourcing, provenance and evidence class. */
describe('the publishability gate', () => {
  it('passes a well-formed document record', () => {
    expect(reasonsRecordIsNotPublishable(makeRecord(), sources)).toHaveLength(0);
  });

  it('blocks a public assertion with no source', () => {
    const failures = reasonsRecordIsNotPublishable(makeRecord({ source_ids: [] }), sources);
    expect(failures.some((f) => f.reason.includes('no source'))).toBe(true);
  });

  it('blocks a source lacking retrieval provenance', () => {
    const thin = new Map([['src-1', { ...source, retrieved_at: '' }]]);
    const failures = reasonsRecordIsNotPublishable(makeRecord(), thin);
    expect(failures.some((f) => f.reason.includes('retrieval provenance'))).toBe(true);
  });

  it('blocks a source lacking a content hash', () => {
    const thin = new Map([['src-1', { ...source, content_hash: '' }]]);
    const failures = reasonsRecordIsNotPublishable(makeRecord(), thin);
    expect(failures.some((f) => f.reason.includes('content hash'))).toBe(true);
  });

  it.each(['WITNESS', 'INSTRUMENT', 'INFERENCE', 'HYPOTHESIS'] as const)(
    'keeps %s evidence off the public route in V0.1',
    (evidenceClass) => {
      const failures = reasonsRecordIsNotPublishable(
        makeRecord({ evidence_class: evidenceClass }),
        sources,
      );
      expect(failures.some((f) => f.reason.includes('not publishable'))).toBe(true);
    },
  );

  it('will not publish a record that fails to state what remains unknown', () => {
    const failures = reasonsRecordIsNotPublishable(makeRecord({ unknown: [] }), sources);
    expect(failures.some((f) => f.reason.includes('unknown'))).toBe(true);
  });

  it('blocks a claim that overreaches its evidence', () => {
    const failures = reasonsRecordIsNotPublishable(
      makeRecord({ claim: 'This reserve is chemical-free.' }),
      sources,
    );
    expect(failures.length).toBeGreaterThan(0);
  });

  it('blocks a witness photograph promoted into a treatment claim', () => {
    const failures = reasonsRecordIsNotPublishable(
      makeRecord({
        evidence_class: 'WITNESS',
        claim: 'Council sprayed glyphosate here.',
        source_ids: [],
      }),
      sources,
    );
    expect(failures.length).toBeGreaterThanOrEqual(2);
  });
});
