/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  coverageLabel, freshness, loadLevel, nationalCoverageStatement, validateLevelText, validateManifest, LEGAL_STATUS_LABEL,
  type LevelEntry, type LevelManifest,
} from '../src/demo/levels';
import { sha256Hex } from '../src/demo/sha256';

const read = (p: string) => readFileSync(new URL(`../public${p}`, import.meta.url), 'utf8');
const manifest: LevelManifest = validateManifest(JSON.parse(read('/atlas/levels/manifest.json')));
const entry = (k: string) => manifest.levels.find((l) => l.level === k) as LevelEntry;
const fakeFetch = (files: Record<string, string | number>): typeof fetch =>
  (async (url: string) => {
    const v = files[url];
    if (typeof v === 'number' || v === undefined) return { ok: false, status: typeof v === 'number' ? v : 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => v };
  }) as unknown as typeof fetch;

describe('geometry loads per hierarchy level', () => {
  it('hierarchy is Australia -> Victoria -> municipality -> site', () => {
    expect(manifest.hierarchy).toEqual(['australia', 'victoria', 'maroondah', 'site']);
  });
  for (const k of ['australia', 'victoria', 'maroondah']) {
    it(`${k} loads, matches its manifest hash and validates`, async () => {
      const e = entry(k);
      const res = await loadLevel(manifest, k as never, fakeFetch({ [e.file as string]: read(e.file as string) }));
      expect(res.ok).toBe(true);
    });
  }
  it('each level is sized for its zoom (no full-precision statewide geometry at national zoom)', () => {
    expect(entry('australia').bytes).toBeLessThan(120_000);
    expect(entry('victoria').bytes).toBeLessThan(4_000_000);
    const au = JSON.parse(read('/atlas/levels/australia.geojson'));
    const decimals = JSON.stringify(au.features.map((f: { geometry: unknown }) => f.geometry)).match(/\.\d+/g) ?? [];
    expect(Math.max(...decimals.map((d) => d.length - 1))).toBeLessThanOrEqual(3);
  });
  it('the site level is synthetic, unpublishable and has no georeferenced file', () => {
    expect(entry('site')).toMatchObject({ status: 'SYNTHETIC', file: null, publishable: false, coverage: 'SYNTHETIC_NOT_GEOREFERENCED' });
  });
});

describe('national UI does not imply national parcel coverage', () => {
  const au = JSON.parse(read('/atlas/levels/australia.geojson'));
  it('Australia level holds only jurisdiction outlines, marked cartographic', () => {
    expect(new Set(au.features.map((f: { properties: { layer: string } }) => f.properties.layer))).toEqual(new Set(['jurisdiction']));
    for (const f of au.features) expect(f.properties.geometry_class).toBe('CARTOGRAPHIC_APPROXIMATION');
    expect(au.features).toHaveLength(8);
  });
  it('coverage is NAVIGATION_ONLY and the statement says so in words', () => {
    expect(entry('australia').coverage).toBe('NAVIGATION_ONLY');
    const s = nationalCoverageStatement(entry('australia'));
    expect(s).toMatch(/navigation/i);
    expect(s).toMatch(/No single national land-manager dataset/);
    expect(coverageLabel('NAVIGATION_ONLY')).toMatch(/No national land-manager or parcel coverage/);
  });
  it('an unknown coverage code never reads as coverage', () => {
    expect(coverageLabel('SOMETHING')).toMatch(/not stated/);
    expect(nationalCoverageStatement({ ...entry('australia'), coverage: 'FULL' })).toMatch(/not stated/);
  });
});

describe('provenance/source state always present', () => {
  it('every non-synthetic level names sources with licence, attribution, custodian, retrieval time, legal status and input hash', () => {
    for (const l of manifest.levels.filter((x) => x.status !== 'SYNTHETIC')) {
      expect(l.sources?.length).toBeGreaterThan(0);
      for (const s of l.sources ?? []) {
        for (const k of ['licence', 'attribution', 'custodian', 'retrieved_at', 'legal_status', 'input_sha256', 'stale_after'] as const) expect(s[k]).toBeTruthy();
        expect(LEGAL_STATUS_LABEL[s.legal_status]).toBeTruthy();
      }
    }
  });
  it('a partial level says what is pending', () => {
    for (const l of manifest.levels.filter((x) => x.status === 'PARTIAL')) expect(l.pending?.length).toBeGreaterThan(0);
    for (const l of manifest.levels.filter((x) => x.status === 'READY')) expect(l.pending ?? []).toEqual([]);
  });
  it('the municipal level never claims a boundary it does not have', () => {
    const m = entry('maroondah');
    const doc = JSON.parse(read('/atlas/levels/maroondah.geojson'));
    const hasBoundary = doc.features.some((f: { properties: { layer: string } }) => f.properties.layer === 'municipal_boundary');
    expect(hasBoundary).toBe(!m.pending?.includes('vicmap_admin_lga_polygon'));
    if (!hasBoundary) expect(m.boundary).toBe('PENDING_SOURCE');
  });
  it('a manifest level missing its licence is refused', () => {
    const bad = structuredClone(manifest);
    delete (bad.levels[0].sources as unknown as Record<string, unknown>[])[0].licence;
    expect(() => validateManifest(bad)).toThrow(/licence/);
  });
});

describe('malformed or missing map data fails closed', () => {
  const e = entry('australia');
  const good = read('/atlas/levels/australia.geojson');
  it('hash mismatch (one byte changed) is refused', () => {
    expect(validateLevelText(e, good.replace('Victoria', 'Victorib'))).toMatchObject({ ok: false });
  });
  it('malformed JSON is refused even if the hash were updated to match', () => {
    const text = good.slice(0, 200);
    expect(validateLevelText({ ...e, sha256: sha256Hex(text) }, text)).toMatchObject({ ok: false, reason: 'Malformed geometry file' });
  });
  it('wrong level, wrong count, non-Australian coordinates are refused', () => {
    const doc = JSON.parse(good);
    const asVic = JSON.stringify({ ...doc, substriva_level: 'victoria' });
    expect(validateLevelText({ ...e, sha256: sha256Hex(asVic) }, asVic).ok).toBe(false);
    const fewer = JSON.stringify({ ...doc, features: doc.features.slice(1) });
    expect(validateLevelText({ ...e, sha256: sha256Hex(fewer) }, fewer).ok).toBe(false);
    doc.features[0].geometry.coordinates[0][0][0] = [0, 51.5];
    const london = JSON.stringify(doc);
    expect(validateLevelText({ ...e, sha256: sha256Hex(london) }, london)).toMatchObject({ ok: false, reason: expect.stringMatching(/outside Australia/) });
  });
  it('missing file, HTTP error and network failure are refused', async () => {
    expect((await loadLevel(manifest, 'australia', fakeFetch({ [e.file as string]: 404 }))).ok).toBe(false);
    expect((await loadLevel(manifest, 'australia', (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).ok).toBe(false);
    expect((await loadLevel({ ...manifest, levels: [] }, 'australia', fakeFetch({}))).ok).toBe(false);
  });
  it('a malformed manifest is refused', () => {
    expect(() => validateManifest({})).toThrow();
    expect(() => validateManifest(null)).toThrow();
  });
});

describe('stale data cannot silently masquerade as fresh', () => {
  const e = { retrieved_at_oldest: '2026-09-07T11:32:00+00:00', stale_after: '2026-12-06T11:32:00+00:00' };
  it('current inside the window, stale after it', () => {
    expect(freshness(e, new Date('2026-09-30T00:00:00Z'))).toBe('CURRENT');
    expect(freshness(e, new Date('2026-12-07T00:00:00Z'))).toBe('STALE');
  });
  it('missing, unparsable or future retrieval dates read UNKNOWN, never CURRENT', () => {
    expect(freshness({ stale_after: e.stale_after } as never, new Date())).toBe('UNKNOWN');
    expect(freshness({ ...e, retrieved_at_oldest: 'yesterday' }, new Date('2026-09-30'))).toBe('UNKNOWN');
    expect(freshness({ ...e, retrieved_at_oldest: '2027-01-01T00:00:00Z' }, new Date('2026-09-30'))).toBe('UNKNOWN');
    expect(freshness(null, new Date())).toBe('UNKNOWN');
  });
  it('freshness is driven by source retrieval, and the manifest carries no wall-clock build time', () => {
    const text = read('/atlas/levels/manifest.json');
    expect(text).not.toMatch(/built_at|generated_at/);
    for (const l of manifest.levels.filter((x) => x.sources)) {
      expect(l.retrieved_at_oldest).toBe([...(l.sources ?? [])].map((s) => s.retrieved_at).sort()[0]);
    }
  });
});
