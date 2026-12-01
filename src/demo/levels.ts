/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Atlas level loading: Australia -> Victoria -> municipality -> site.
 *
 * Fail-closed rules (pinned by tests/demo_levels.test.ts):
 *   - A level whose bytes do not match the manifest SHA-256 is refused, not drawn.
 *   - Malformed JSON, the wrong level, a count mismatch or coordinates outside Australia are refused.
 *   - Freshness is computed from the SOURCE retrieval time, never from when the page loaded,
 *     so stale data cannot present itself as current. Missing or future dates read UNKNOWN.
 *   - The national level says, in words, that it is navigation only.
 */
import { sha256Hex } from './sha256';

export type LevelKey = 'australia' | 'victoria' | 'maroondah' | 'site';
export type LevelStatus = 'READY' | 'PARTIAL' | 'SYNTHETIC' | 'PENDING_SOURCE';

export interface LevelSource {
  id: string; name: string; custodian: string; licence: string; attribution: string;
  legal_status: string; legal_status_note: string; role: string; retrieved_at: string;
  stale_after: string; input_sha256: string; service: string; type_name: string | null;
  custodian_version: string | null;
}
export interface LevelEntry {
  level: LevelKey; label: string; file: string | null; status: LevelStatus;
  sha256?: string; bytes?: number; feature_count?: number; bbox?: [number, number, number, number] | null;
  sources?: LevelSource[]; coverage?: string; coverage_note?: string; pending?: string[];
  boundary?: string; tolerance?: string; stale_after?: string; retrieved_at_oldest?: string; publishable?: boolean;
  tiles?: import('./tiles').TileArchiveEntry;
}
export interface LevelManifest { manifest: string; version: number; hierarchy: LevelKey[]; levels: LevelEntry[]; source_registry_sha256: string; builder: string }

export interface Feature { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: 'MultiPolygon'; coordinates: number[][][][] } }
export interface LevelDoc { type: 'FeatureCollection'; substriva_level: LevelKey; sources: string[]; features: Feature[] }

export type LoadResult =
  | { ok: true; entry: LevelEntry; doc: LevelDoc }
  | { ok: false; entry: LevelEntry | null; reason: string };

const AUS_BOUNDS = [96, -56, 169, -8]; // includes external territories' latitudes

export function validateManifest(raw: unknown): LevelManifest {
  const m = raw as LevelManifest;
  if (!m || m.manifest !== 'substriva-atlas-levels' || m.version !== 1 || !Array.isArray(m.levels)) {
    throw new Error('Atlas manifest is missing or malformed');
  }
  for (const l of m.levels) {
    if (l.status === 'SYNTHETIC') continue;
    if (!l.sha256 || !l.file || !Array.isArray(l.sources) || l.sources.length === 0) throw new Error(`Level ${l.level} lacks hash, file or sources`);
    for (const s of l.sources) if (!s.licence || !s.retrieved_at || !s.attribution) throw new Error(`Level ${l.level} source ${s.id} lacks licence, attribution or retrieval time`);
  }
  return m;
}

export function validateLevelText(entry: LevelEntry, text: string): LoadResult {
  if (!entry.sha256) return { ok: false, entry, reason: 'No hash in manifest' };
  if (sha256Hex(text) !== entry.sha256) return { ok: false, entry, reason: 'Integrity check failed: file does not match the manifest hash' };
  let doc: LevelDoc;
  try { doc = JSON.parse(text); } catch { return { ok: false, entry, reason: 'Malformed geometry file' }; }
  if (doc?.type !== 'FeatureCollection' || !Array.isArray(doc.features)) return { ok: false, entry, reason: 'Not a FeatureCollection' };
  if (doc.substriva_level !== entry.level) return { ok: false, entry, reason: `File is for level ${String(doc.substriva_level)}, expected ${entry.level}` };
  if (entry.feature_count !== undefined && doc.features.length !== entry.feature_count) return { ok: false, entry, reason: 'Feature count differs from manifest' };
  for (const f of doc.features) {
    if (f?.geometry?.type !== 'MultiPolygon' || !Array.isArray(f.geometry.coordinates)) return { ok: false, entry, reason: 'Unexpected geometry type' };
    for (const poly of f.geometry.coordinates) for (const ring of poly) for (const pt of ring) {
      const [x, y] = pt;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < AUS_BOUNDS[0] || x > AUS_BOUNDS[2] || y < AUS_BOUNDS[1] || y > AUS_BOUNDS[3]) {
        return { ok: false, entry, reason: 'Coordinates outside Australia or not numeric' };
      }
    }
  }
  return { ok: true, entry, doc };
}

export async function loadLevel(manifest: LevelManifest, level: LevelKey, fetcher: typeof fetch = fetch): Promise<LoadResult> {
  const entry = manifest.levels.find((l) => l.level === level) ?? null;
  if (!entry) return { ok: false, entry: null, reason: `Level ${level} not in manifest` };
  if (entry.status === 'SYNTHETIC' || !entry.file) return { ok: false, entry, reason: 'No geometry file for this level' };
  try {
    const res = await fetcher(entry.file, { cache: 'no-cache' });
    if (!res.ok) return { ok: false, entry, reason: `Geometry file unavailable (HTTP ${res.status})` };
    return validateLevelText(entry, await res.text());
  } catch {
    return { ok: false, entry, reason: 'Geometry file could not be fetched' };
  }
}

export type Freshness = 'CURRENT' | 'STALE' | 'UNKNOWN';
export function freshness(entry: Pick<LevelEntry, 'stale_after' | 'retrieved_at_oldest'> | null | undefined, now: Date): Freshness {
  if (!entry?.stale_after || !entry.retrieved_at_oldest) return 'UNKNOWN';
  const retrieved = Date.parse(entry.retrieved_at_oldest);
  const staleAt = Date.parse(entry.stale_after);
  if (!Number.isFinite(retrieved) || !Number.isFinite(staleAt) || retrieved > now.getTime()) return 'UNKNOWN';
  return now.getTime() >= staleAt ? 'STALE' : 'CURRENT';
}
export const FRESHNESS_LABEL: Record<Freshness, string> = {
  CURRENT: 'Within refresh window',
  STALE: 'Stale: past its refresh window, re-fetch before relying on it',
  UNKNOWN: 'Freshness unknown: treat as unverified',
};

export const COVERAGE_LABEL: Record<string, string> = {
  NAVIGATION_ONLY: 'Navigation outline only. No national land-manager or parcel coverage.',
  STATEWIDE_GENERALISED: 'Statewide public land, custodian-generalised for 1:100,000 use.',
  OUTLINE_ONLY_PLMGEN_PENDING: 'State outline only. Statewide public-land layer not yet fetched for this build.',
  OUTLINE_ONLY_STATEWIDE_TILES_PENDING: 'State outline only. Statewide public land is delivered as vector tiles; the statewide tile archive is not in this build.',
  STATEWIDE_TILED: 'Statewide public land (custodian-generalised) as vector tiles, loaded only for the area on screen.',
  FULL_MUNICIPALITY: 'All PLM25 public-land parcels recorded in the municipality.',
  PARTIAL_BENCHMARK_BOX: 'Partial: only parcels inside the 7 Sep 2026 benchmark box. Not the whole municipality.',
  SYNTHETIC_NOT_GEOREFERENCED: 'Synthetic site in a local metre grid. Not placed on real land.',
};
export function coverageLabel(code: string | undefined): string {
  return (code && COVERAGE_LABEL[code]) || 'Coverage not stated: treat as unverified';
}

export const LEGAL_STATUS_LABEL: Record<string, string> = {
  CARTOGRAPHIC_APPROXIMATION: 'Cartographic approximation (not a legal boundary)',
  STATISTICAL_APPROXIMATION: 'Statistical boundary (not a legal boundary)',
  ADMINISTRATIVE_BOUNDARY_ALIGNED_TO_PROPERTY: 'Authoritative administrative boundary (Vicmap, aligned to property)',
  PUBLIC_LAND_MANAGEMENT_1_25000: 'Authoritative public-land geometry, 1:25,000; manager attribute caveated',
  PUBLIC_LAND_MANAGEMENT_GENERALISED_1_100000: 'Custodian-generalised public land, 1:100,000',
};

export function nationalCoverageStatement(entry: LevelEntry | undefined): string {
  if (!entry) return 'National outline not loaded.';
  if (entry.coverage !== 'NAVIGATION_ONLY') return 'National level coverage not stated: treat as unverified.';
  return 'Australia is shown for navigation. No single national land-manager dataset exists, and Substriva does not claim one. Each state and territory needs its own authoritative sources.';
}
