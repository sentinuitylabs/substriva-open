/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Vector-tile layer loading for the Atlas (statewide and national scale).
 *
 * A .pmtiles archive is one static file. The browser reads its header and directory, then only
 * the tiles covering the view, using HTTP range requests. Nothing statewide is bundled.
 *
 * Integrity and honesty rules (pinned by tests/demo_tiles.test.ts):
 *   - The archive header must say MVT, and its bounds and zooms must match the manifest entry.
 *   - The archive metadata must name the same source input hash as the manifest.
 *   - Small archives (<= FULL_HASH_LIMIT) are fetched whole and SHA-256 checked. Large archives
 *     are identity-checked through header + metadata; their full hash is checked at build time and
 *     in the release manifest. The UI says which check was applied.
 *   - Any failure means nothing is drawn, and the reason is shown.
 */
import { PMTiles, type Source } from 'pmtiles';
import { decodeMvt, toPolygons } from './mvt';
import { sha256Hex } from './sha256';
import type { Feature, LevelSource } from './levels';

export interface TileArchiveEntry {
  name: string; file: string; sha256: string; bytes: number; tile_count: number; minzoom: number; maxzoom: number;
  bounds: [number, number, number, number]; layer: string; sources: LevelSource[]; largest_tile_bytes: number;
}
export type TileLoad =
  | { ok: true; features: Feature[]; tilesRequested: number; tilesFound: number; zoom: number; integrity: 'FULL_SHA256' | 'HEADER_AND_METADATA' }
  | { ok: false; reason: string };

export const FULL_HASH_LIMIT = 2_000_000;

export function lonLatToTile(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = (Math.max(Math.min(lat, 85.0511), -85.0511) * Math.PI) / 180;
  const y = Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n);
  return [Math.min(Math.max(x, 0), n - 1), Math.min(Math.max(y, 0), n - 1)];
}

export function tilePixelToLonLat(z: number, x: number, y: number, px: number, py: number, extent: number): [number, number] {
  const n = 2 ** z;
  const lon = ((x + px / extent) / n) * 360 - 180;
  const my = Math.PI * (1 - (2 * (y + py / extent)) / n);
  return [lon, (Math.atan(Math.sinh(my)) * 180) / Math.PI];
}

/** Coarsest zoom at which the view spans at most `maxTiles` tiles, clamped to the archive's zooms. */
export function chooseZoom(view: [number, number, number, number], entry: Pick<TileArchiveEntry, 'minzoom' | 'maxzoom'>, maxTiles = 16): number {
  for (let z = entry.maxzoom; z >= entry.minzoom; z--) {
    const [x0, y0] = lonLatToTile(view[0], view[3], z);
    const [x1, y1] = lonLatToTile(view[2], view[1], z);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= maxTiles) return z;
  }
  return entry.minzoom;
}

class BytesSource implements Source {
  constructor(private bytes: Uint8Array, private key: string) {}
  async getBytes(offset: number, length: number) {
    return { data: this.bytes.slice(offset, offset + length).buffer as ArrayBuffer };
  }
  getKey() { return this.key; }
}

export async function loadTileLayer(entry: TileArchiveEntry, view: [number, number, number, number], opts: { fetcher?: typeof fetch; source?: Source; maxTiles?: number } = {}): Promise<TileLoad> {
  try {
    let source: Source | string = opts.source ?? entry.file;
    let integrity: 'FULL_SHA256' | 'HEADER_AND_METADATA' = 'HEADER_AND_METADATA';
    if (!opts.source && entry.bytes <= FULL_HASH_LIMIT) {
      const res = await (opts.fetcher ?? fetch)(entry.file, { cache: 'no-cache' });
      if (!res.ok) return { ok: false, reason: `Tile archive unavailable (HTTP ${res.status})` };
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (sha256Hex(bytes) !== entry.sha256) return { ok: false, reason: 'Tile archive integrity check failed (SHA-256 mismatch)' };
      source = new BytesSource(bytes, entry.file);
      integrity = 'FULL_SHA256';
    }
    const pm = new PMTiles(source);
    const h = await pm.getHeader();
    const e7 = (v: number) => Math.round(v * 1e5);   // compare at ~1 m
    if (h.specVersion !== 3 || h.tileType !== 1) return { ok: false, reason: 'Tile archive is not a PMTiles v3 vector archive' };
    if (h.minZoom !== entry.minzoom || h.maxZoom !== entry.maxzoom) return { ok: false, reason: 'Tile archive zooms differ from manifest' };
    if ([h.minLon, h.minLat, h.maxLon, h.maxLat].some((v, i) => e7(v) !== e7(entry.bounds[i]))) return { ok: false, reason: 'Tile archive bounds differ from manifest' };
    const meta = (await pm.getMetadata()) as { name?: string; substriva_source?: { input_sha256?: string } };
    if (meta?.name !== entry.name || meta?.substriva_source?.input_sha256 !== entry.sources[0]?.input_sha256) {
      return { ok: false, reason: 'Tile archive metadata does not match the manifest source' };
    }
    const clipped: [number, number, number, number] = [Math.max(view[0], h.minLon), Math.max(view[1], h.minLat), Math.min(view[2], h.maxLon), Math.min(view[3], h.maxLat)];
    if (clipped[0] >= clipped[2] || clipped[1] >= clipped[3]) return { ok: true, features: [], tilesRequested: 0, tilesFound: 0, zoom: entry.minzoom, integrity };
    const z = chooseZoom(clipped, entry, opts.maxTiles ?? 16);
    const [x0, y0] = lonLatToTile(clipped[0], clipped[3], z);
    const [x1, y1] = lonLatToTile(clipped[2], clipped[1], z);
    const features: Feature[] = [];
    let requested = 0, found = 0;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      requested++;
      const t = await pm.getZxy(z, x, y);
      if (!t) continue;
      found++;
      for (const layer of decodeMvt(new Uint8Array(t.data))) {
        if (layer.name !== entry.layer) continue;
        for (const f of layer.features) {
          if (f.type !== 3) continue;
          const polys = toPolygons(f.rings).map((poly) => poly.map((ring) => ring.map(([px, py]) => tilePixelToLonLat(z, x, y, px, py, layer.extent))));
          if (polys.length) features.push({ type: 'Feature', properties: { ...f.properties, layer: 'tiled_public_land' }, geometry: { type: 'MultiPolygon', coordinates: polys } });
        }
      }
    }
    return { ok: true, features, tilesRequested: requested, tilesFound: found, zoom: z, integrity };
  } catch (e) {
    return { ok: false, reason: `Tile archive could not be read (${e instanceof Error ? e.message : String(e)})` };
  }
}
