/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MANAGER_CONFIDENCE,
  SETTLED_MANAGER_CONFIDENCE,
  isSettled,
  managerFromLgaContainment,
  resolveManager,
} from '../src/atlas/resolution';
import type { ManagerEvidence } from '../src/atlas/resolution';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const registry = JSON.parse(read('data/atlas/spatial_sources.json'));

const ev = (over: Partial<ManagerEvidence>): ManagerEvidence => ({
  manager_name: 'Parks Victoria',
  manager_class: 'PARKS_VICTORIA',
  manager_id: null,
  confidence: 'OFFICIAL_DOCUMENT',
  source_ref: 'plm25',
  source_url: null,
  retrieved_at: null,
  custodian_caveat: null,
  ...over,
});
const geom = { confidence: 'AUTHORITATIVE_SPATIAL' as const, positional_accuracy_m: null };

describe('manager resolution', () => {
  it('treats UNRESOLVED as an answer rather than a failure', () => {
    const r = resolveManager([], geom);
    expect(r.manager_class).toBe('UNRESOLVED');
    expect(r.publicly_displayable).toBe(true);
    expect(r.limitations.length).toBeGreaterThan(0);
  });

  it('never resolves a manager from an inferred lead', () => {
    const r = resolveManager([ev({ confidence: 'INFERRED' })], geom);
    expect(r.manager_class).toBe('UNRESOLVED');
  });

  it('ranks an official document above a caveated spatial attribute', () => {
    const r = resolveManager(
      [
        ev({ manager_name: 'Melbourne Water', confidence: 'SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT' }),
        ev({ manager_name: 'Parks Victoria', confidence: 'OFFICIAL_DOCUMENT' }),
      ],
      geom,
    );
    expect(r.manager_name).toBe('Parks Victoria');
  });

  it('returns UNRESOLVED when equally confident sources name different managers', () => {
    const r = resolveManager(
      [
        ev({ manager_name: 'Parks Victoria', confidence: 'WITNESS_LEAD' }),
        ev({ manager_name: 'Manningham City Council', confidence: 'WITNESS_LEAD' }),
      ],
      geom,
    );
    expect(r.manager_class).toBe('UNRESOLVED');
    expect(r.limitations.some((l) => l.includes('disagree'))).toBe(true);
  });

  it('carries the custodian caveat through to the resolution', () => {
    const r = resolveManager(
      [ev({ confidence: 'SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT', custodian_caveat: 'known issues' })],
      geom,
    );
    expect(r.caveat).toBe('known issues');
    expect(r.limitations.some((l) => l.includes('known issues'))).toBe(true);
  });

  it('does not treat a witness lead or a caveated attribute as settled', () => {
    expect(isSettled('WITNESS_LEAD')).toBe(false);
    expect(isSettled('SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT')).toBe(false);
    expect(SETTLED_MANAGER_CONFIDENCE).not.toContain('INFERRED');
  });

  it('keeps geometry confidence separate from manager confidence', () => {
    const r = resolveManager(
      [ev({ confidence: 'SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT' })],
      { confidence: 'AUTHORITATIVE_SPATIAL', positional_accuracy_m: null },
    );
    expect(r.geometry_confidence).toBe('AUTHORITATIVE_SPATIAL');
    expect(r.manager_confidence).toBe('SPATIAL_ATTRIBUTE_WITH_CUSTODIAN_CAVEAT');
  });

  it('always states what the resolution does not establish', () => {
    for (const c of MANAGER_CONFIDENCE) {
      if (c === 'UNRESOLVED') continue;
      const r = resolveManager([ev({ confidence: c })], geom);
      expect(r.limitations.length).toBeGreaterThan(0);
    }
  });
});

describe('LGA containment is prohibited, not discouraged', () => {
  it('throws rather than guessing a council from a boundary', () => {
    expect(() => managerFromLgaContainment()).toThrow(/does not establish/);
  });

  it('marks LGA boundaries as context only in the source registry', () => {
    const admin = registry.datasets.find((d: { id: string }) => d.id === 'vicmap_admin');
    expect(admin.role).toBe('CONTEXT ONLY');
    expect(admin.caveat_consequence).toMatch(/Never resolve a manager from LGA containment/);
  });
});

describe('spatial licensing', () => {
  it('records a licence and an attribution string for every dataset used', () => {
    for (const d of registry.datasets) {
      expect(d.licence).toBeTruthy();
      expect(d.attribution_required).toBeTruthy();
      expect(d.custodian).toBeTruthy();
    }
  });

  it('excludes all-rights-reserved products explicitly', () => {
    expect(registry.excluded.length).toBeGreaterThan(0);
    for (const e of registry.excluded) expect(e.reason).toMatch(/All rights reserved/i);
  });

  it('records the PLM25 custodian caveat that drives the confidence split', () => {
    const plm = registry.datasets.find((d: { id: string }) => d.id === 'plm25');
    expect(plm.custodian_caveat).toMatch(/known issues/);
    expect(plm.caveat_consequence).toMatch(/separate confidence values/);
  });

  it('keeps unresolved licensing questions visible rather than assumed settled', () => {
    expect(registry.unresolved_before_production.length).toBeGreaterThan(0);
  });
});

describe('scale is not accuracy', () => {
  const plm = registry.datasets.find((d: { id: string }) => d.id === 'plm25');

  it('records source scale without asserting a metre tolerance', () => {
    expect(plm.source_scale).toBe(25000);
    expect(plm.positional_accuracy_m).toBeNull();
    expect(plm).not.toHaveProperty('boundary_precision_m');
  });

  it('uses wording that does not manufacture a guarantee', () => {
    expect(plm.precision_wording).toBe('Authoritative 1:25,000 source geometry');
    expect(plm.precision_note).toMatch(/not positional accuracy/i);
  });

  it('does not describe boundaries as survey-grade anywhere in the resolver', () => {
    const src = read('src/atlas/resolution.ts');
    expect(src).toMatch(/Map scale is not measured positional accuracy/);
  });

  it('uses positional_accuracy_m consistently and does not expose the deprecated boundary_precision_m field', () => {
    const src = read('src/atlas/resolution.ts');
    expect(src).toContain('positional_accuracy_m');
    expect(src).not.toContain('boundary_precision_m');
    expect(src).not.toContain('precision_m: number');
  });
});

describe('multiple responsibilities per place', () => {
  it('models roles plurally rather than collapsing to one name', () => {
    const src = read('src/atlas/resolution.ts');
    for (const role of ['LAND_MANAGER', 'LAND_OWNER', 'COMMITTEE_OF_MANAGEMENT',
      'WATERWAY_AUTHORITY', 'ROAD_AUTHORITY', 'MAINTENANCE_CONTRACTOR', 'TREATMENT_CONTRACTOR']) {
      expect(src).toContain(role);
    }
  });

  it('carries roles through the resolution', () => {
    const r = resolveManager([ev({})], geom, [
      { role: 'WATERWAY_AUTHORITY', manager_name: 'Melbourne Water', manager_class: 'MELBOURNE_WATER',
        confidence: 'OFFICIAL_DOCUMENT', source_ref: 'doc-1' },
    ]);
    expect(r.roles).toHaveLength(1);
    expect(r.roles[0].role).toBe('WATERWAY_AUTHORITY');
  });
});

describe('atlas ingestion is reproducible and snapshot-based', () => {
  it('preserves original source attributes verbatim', () => {
    const tool = read('tools/ingest_atlas.py');
    expect(tool).toContain('"source_properties": f.get("properties", {})');
    expect(tool).toContain('Original attributes preserved verbatim');
  });

  it('warns rather than silently truncating at the server count ceiling', () => {
    expect(read('tools/ingest_atlas.py')).toMatch(/hit the server count ceiling/);
  });

  it('carries attribution that does not imply State endorsement', () => {
    const tool = read('tools/ingest_atlas.py');
    expect(tool).toMatch(/does not endorse Substriva/);
  });

  it('prefers a local snapshot over a live service dependency', () => {
    expect(read('tools/ingest_atlas.py')).toMatch(/not a published acceptable-use policy/);
  });
});
