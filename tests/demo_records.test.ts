/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { currentRecords, deriveState, MAY_INFER, MAY_NOT_INFER, STATE_MEANING, supersede, validateRecord, type ContextRecord } from '../src/demo/records';
import { DEMO_RECORD, SAMPLE_CONTRACTOR_NOTE, SAMPLE_FIELD_NOTE, SAMPLE_WORKS_ORDER } from '../src/demo/scenario';
import { TREATMENT_PUBLIC_LABEL } from '../src/demo/engine';

const real = (patch: Partial<ContextRecord> = {}): ContextRecord => ({ ...DEMO_RECORD, demo: false, published: true, ...patch });

describe('treatment / context record validation (reuses the sites documentary-only rule)', () => {
  it('the sample record is valid', () => { expect(validateRecord(DEMO_RECORD)).toEqual([]); });
  it('herbicide cannot be recorded from an observation', () => {
    const r = { ...DEMO_RECORD, activity: 'HERBICIDE_APPLICATION' as const, sources: [SAMPLE_FIELD_NOTE] };
    expect(validateRecord(r).map((i) => i.field)).toContain('activity');
  });
  it('herbicide from a document is allowed', () => {
    expect(validateRecord({ ...DEMO_RECORD, activity: 'HERBICIDE_APPLICATION', sources: [SAMPLE_WORKS_ORDER] })).toEqual([]);
  });
  it('pesticide follows the same rule', () => {
    expect(validateRecord({ ...DEMO_RECORD, activity: 'PESTICIDE_APPLICATION', sources: [SAMPLE_FIELD_NOTE] }).length).toBeGreaterThan(0);
  });
  it('a record must state what it does not establish', () => {
    expect(validateRecord({ ...DEMO_RECORD, unknown: [] }).map((i) => i.field)).toContain('unknown');
  });
  it('no primary source is refused', () => {
    expect(validateRecord({ ...DEMO_RECORD, sources: [SAMPLE_CONTRACTOR_NOTE] }).map((i) => i.field)).toContain('sources');
  });
  it('sample documents carry real hashes of their sample text and are marked SAMPLE', () => {
    for (const s of [SAMPLE_WORKS_ORDER, SAMPLE_CONTRACTOR_NOTE]) { expect(s.sha256).toMatch(/^[0-9a-f]{64}$/); expect(s.sample).toBe(true); expect(s.title).toMatch(/SAMPLE/); }
  });
});

describe('public labels are derived, never manufactured', () => {
  it('no record at all is UNKNOWN', () => { expect(deriveState(null).state).toBe('UNKNOWN'); });
  it('an unpublished or demo record has no public state', () => {
    expect(deriveState(DEMO_RECORD).state).toBe('NOT_PUBLIC');
    expect(deriveState({ ...DEMO_RECORD, demo: false }).state).toBe('NOT_PUBLIC');
  });
  it('a published land-manager document is OFFICIAL', () => {
    expect(deriveState(real()).state).toBe('OFFICIAL');
  });
  it('an observation alone is never OFFICIAL', () => {
    const d = deriveState(real({ sources: [SAMPLE_FIELD_NOTE] }));
    expect(d.applies).not.toContain('OFFICIAL');
    expect(d.state).toBe('UNKNOWN');
  });
  it('CORROBORATED needs two independent origins, not two copies of one document', () => {
    expect(deriveState(real({ sources: [SAMPLE_WORKS_ORDER, SAMPLE_CONTRACTOR_NOTE] })).state).toBe('CORROBORATED');
    const copy = { ...SAMPLE_CONTRACTOR_NOTE, originatingSourceId: SAMPLE_WORKS_ORDER.originatingSourceId };
    expect(deriveState(real({ sources: [SAMPLE_WORKS_ORDER, copy] })).applies).not.toContain('CORROBORATED');
  });
  it('LOCATION-RECORDED needs a reviewed geometry, and says where, not what', () => {
    expect(deriveState(real({ geometryReviewed: true })).applies).toContain('LOCATION-RECORDED');
    expect(deriveState(real({ geometryReviewed: false })).applies).not.toContain('LOCATION-RECORDED');
    expect(STATE_MEANING['LOCATION-RECORDED']).toMatch(/not what/);
  });
  it('CAUTION is loud and wins over everything (open anomaly or stale source)', () => {
    expect(deriveState(real({ openAnomalies: 1, sources: [SAMPLE_WORKS_ORDER, SAMPLE_CONTRACTOR_NOTE] })).state).toBe('CAUTION');
    expect(deriveState(real({ sourceAgeDays: 400 }), { staleAfterDays: 365 }).state).toBe('CAUTION');
  });
  it('the vocabulary is exactly the existing five states', () => {
    expect(Object.keys(STATE_MEANING).sort()).toEqual(['CAUTION', 'CORROBORATED', 'LOCATION-RECORDED', 'OFFICIAL', 'UNKNOWN']);
  });
});

describe('correction by supersession', () => {
  it('a correction appends a new record; the original is no longer current but still exists', () => {
    const v1 = real({ id: 'r1' });
    const v2 = supersede(v1, { occurredMonth: '2026-08' }, 'r2');
    expect(v2.supersedesId).toBe('r1');
    expect(v1.occurredMonth).toBe('2026-09');
    expect(currentRecords([v1, v2]).map((r) => r.id)).toEqual(['r2']);
  });
});

describe('interpretation limits', () => {
  it('absence is never a record; there is no "not treated" status', () => {
    expect(Object.keys(TREATMENT_PUBLIC_LABEL)).not.toContain('NOT_TREATED_RECORDED');
    expect(STATE_MEANING.UNKNOWN).toMatch(/not safe, and not untreated/);
  });
  it('the public may-not-infer list covers safety, absence and endorsement', () => {
    const t = MAY_NOT_INFER.join(' ');
    expect(t).toMatch(/safe/); expect(t).toMatch(/UNKNOWN/); expect(t).toMatch(/endorses/);
    expect(MAY_INFER.join(' ')).not.toMatch(/safe|untreated|clear/i);
  });
  it('the land-manager page reuses the canonical absence wording and states the principle', () => {
    const src = readFileSync(new URL('../src/routes/LandManagers.tsx', import.meta.url), 'utf8');
    expect(src).toContain('NO_RECORD_EXPLANATION');
    expect(src).toContain('Context, not clearance.');
    expect(src).toMatch(/No council is participating yet/);
  });
  it('the public sample-reserve demo does not imply council participation', () => {
    const src = readFileSync(new URL('../src/routes/DemoMaroondah.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/no council participates in this demonstration/i);
    expect(src).not.toMatch(/Maroondah City Council|partnered with Maroondah|Maroondah (has|have) (approved|endorsed)/i);
  });
});
