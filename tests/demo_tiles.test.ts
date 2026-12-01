/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeMvt, ringArea, toPolygons } from '../src/demo/mvt';
import { chooseZoom, lonLatToTile, loadTileLayer, tilePixelToLonLat, type TileArchiveEntry } from '../src/demo/tiles';

const pub = (p: string) => new URL(`../public${p}`, import.meta.url);
const tm = JSON.parse(readFileSync(pub('/atlas/tiles/manifest.json'), 'utf8'));
const entry: TileArchiveEntry = tm.archives.find((a: TileArchiveEntry) => a.name === 'maroondah_public_land');
const bytes = new Uint8Array(readFileSync(pub(entry.file)));
const fetchOf = (b: Uint8Array | number): typeof fetch => (async () => (typeof b === 'number'
  ? { ok: false, status: b, arrayBuffer: async () => new ArrayBuffer(0) }
  : { ok: true, status: 200, arrayBuffer: async () => b.slice().buffer })) as unknown as typeof fetch;
const MAROONDAH: [number, number, number, number] = [145.20, -37.85, 145.32, -37.75];

describe('vector tiles (PMTiles) for statewide/national scale', () => {
  it('manifest entry carries provenance, budgets and zooms', () => {
    expect(entry.sources[0]).toMatchObject({ id: 'plm25', licence: expect.stringContaining('CC BY') });
    expect(entry.largest_tile_bytes).toBeLessThanOrEqual(256_000);
    expect(entry.minzoom).toBeLessThan(entry.maxzoom);
  });
  it('loads, fully hash-verifies a small archive and decodes real PLM25 polygons', async () => {
    const r = await loadTileLayer(entry, MAROONDAH, { fetcher: fetchOf(bytes) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.integrity).toBe('FULL_SHA256');
    expect(r.features.length).toBeGreaterThan(20);
    for (const f of r.features) {
      for (const poly of f.geometry.coordinates) for (const ring of poly) for (const [x, y] of ring) {
        expect(x).toBeGreaterThan(145.1); expect(x).toBeLessThan(145.4); expect(y).toBeGreaterThan(-37.9); expect(y).toBeLessThan(-37.7);
      }
      expect(Object.keys(f.properties)).not.toContain('treatment');
    }
    expect(r.tilesRequested).toBeLessThanOrEqual(16);
  });
  it('a view outside the archive requests no tiles and draws nothing', async () => {
    const r = await loadTileLayer(entry, [141, -38, 142, -37], { fetcher: fetchOf(bytes) });
    expect(r).toMatchObject({ ok: true, tilesRequested: 0, features: [] });
  });
  it('tampered archive fails closed', async () => {
    const bad = bytes.slice(); bad[bad.length - 10] ^= 0xff;
    expect(await loadTileLayer(entry, MAROONDAH, { fetcher: fetchOf(bad) })).toMatchObject({ ok: false, reason: expect.stringMatching(/integrity/) });
  });
  it('missing archive fails closed', async () => {
    expect((await loadTileLayer(entry, MAROONDAH, { fetcher: fetchOf(404) })).ok).toBe(false);
  });
  it('manifest/archive mismatch (bounds, zooms, source hash) fails closed', async () => {
    const big = { ...entry, bytes: 10_000_000 };      // forces header+metadata path
    const src = { getKey: () => 'k', getBytes: async (o: number, l: number) => ({ data: bytes.slice(o, o + l).buffer }) };
    expect((await loadTileLayer(big, MAROONDAH, { source: src })).ok).toBe(true);
    expect(await loadTileLayer({ ...big, maxzoom: 15 }, MAROONDAH, { source: src })).toMatchObject({ ok: false, reason: expect.stringMatching(/zooms/) });
    expect(await loadTileLayer({ ...big, bounds: [145, -38, 146, -37] }, MAROONDAH, { source: src })).toMatchObject({ ok: false, reason: expect.stringMatching(/bounds/) });
    expect(await loadTileLayer({ ...big, sources: [{ ...big.sources[0], input_sha256: '0'.repeat(64) }] }, MAROONDAH, { source: src })).toMatchObject({ ok: false, reason: expect.stringMatching(/metadata/) });
  });
  it('large archives report the weaker integrity mode honestly', async () => {
    const src = { getKey: () => 'k', getBytes: async (o: number, l: number) => ({ data: bytes.slice(o, o + l).buffer }) };
    const r = await loadTileLayer({ ...entry, bytes: 10_000_000 }, MAROONDAH, { source: src });
    expect(r.ok && r.integrity).toBe('HEADER_AND_METADATA');
  });
  it('zoom choice bounds the number of tiles requested', () => {
    expect(chooseZoom([141, -39.2, 150, -33.9], { minzoom: 5, maxzoom: 11 }, 16)).toBeLessThanOrEqual(7);
    expect(chooseZoom(MAROONDAH, { minzoom: 8, maxzoom: 14 }, 16)).toBeGreaterThanOrEqual(12);
  });
  it('tile math round-trips', () => {
    const [x, y] = lonLatToTile(145.25, -37.8, 12);
    const [lon, lat] = tilePixelToLonLat(12, x, y, 2048, 2048, 4096);
    expect(Math.abs(lon - 145.25)).toBeLessThan(0.1); expect(Math.abs(lat + 37.8)).toBeLessThan(0.1);
  });
});

describe('MVT decoder', () => {
  it('rejects truncated data rather than guessing', () => {
    expect(() => decodeMvt(new Uint8Array([0x1a, 0x10, 0x0a]))).toThrow();
  });
  it('winding: exterior positive, hole negative, grouped', () => {
    const outer: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    const hole: [number, number][] = [[2, 2], [2, 8], [8, 8], [8, 2], [2, 2]];
    expect(ringArea(outer)).toBeGreaterThan(0);
    expect(ringArea(hole)).toBeLessThan(0);
    expect(toPolygons([outer, hole])).toEqual([[outer, hole]]);
  });
});
