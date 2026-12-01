/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
}
const files = walk(PUBLIC);

describe('asset-size guardrails (never weakened to pass a build)', () => {
  it('no GeoJSON shipped in public/ exceeds the 4 MB guardrail', () => {
    for (const f of files.filter((p) => p.endsWith('.geojson'))) expect(statSync(f).size, f).toBeLessThanOrEqual(4_000_000);
  });
  it('the statewide level never embeds statewide public land as GeoJSON', () => {
    const vic = JSON.parse(readFileSync(join(PUBLIC, 'atlas/levels/victoria.geojson'), 'utf8'));
    expect(vic.features.some((f: { properties: { layer: string } }) => f.properties.layer === 'public_land_generalised')).toBe(false);
  });
  it('tile archives fit Cloudflare Pages (25 MiB per file) with margin, and each tile fits its budget', () => {
    const m = JSON.parse(readFileSync(join(PUBLIC, 'atlas/tiles/manifest.json'), 'utf8'));
    for (const a of m.archives) {
      expect(statSync(join(PUBLIC, a.file)).size).toBe(a.bytes);
      expect(a.bytes).toBeLessThanOrEqual(24_000_000);
      expect(a.largest_tile_bytes).toBeLessThanOrEqual(a.max_tile_bytes_budget);
      expect(a.toolchain?.geos).toBeTruthy();
    }
  });
  it('no single public file exceeds 25 MiB (Cloudflare Pages hard limit)', () => {
    for (const f of files) expect(statSync(f).size, f).toBeLessThan(25 * 1024 * 1024);
  });
});

