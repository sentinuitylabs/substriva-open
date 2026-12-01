/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').toLowerCase();

describe('V1 statewide launch shell', () => {
  it('ships the five primary product surfaces plus search', () => {
    const layout = read('src/components/Layout.tsx');
    for (const label of ['land-managers', 'atlas', 'how-it-works', 'security', 'about', 'places']) {
      expect(layout).toContain(label);
    }
  });

  it('keeps the homepage as a trailer rather than embedding the full atlas or research observatory', () => {
    const home = read('src/routes/Home.tsx');
    expect(home).not.toContain('<atlasmap');
    expect(home).not.toContain('<researchstory');
    expect(home).toContain('jurisdiction by jurisdiction');
    expect(home).toContain('building a land-context evidence layer - starting in victoria.');
    expect(home).toContain('evidence expands jurisdiction by jurisdiction.');
  });

  it('makes statewide integration gaps explicit build states', () => {
    const home = read('src/routes/Home.tsx');
    for (const body of ['parks victoria', 'deeca / crown', 'waterway managers', 'transport / victrack']) {
      expect(home).toContain(body);
    }
    expect(home).toContain('coverage is incomplete on purpose');
  });

  it('does not pretend route computation is already live', () => {
    const surfaces = read('src/routes/Surfaces.tsx');
    expect(surfaces).toContain('route computation is not active in this release');
  });

  it('keeps high-risk walk and soil promises out of the launch surface', () => {
    const surfaces = read('src/routes/Surfaces.tsx');
    for (const claim of ['safe route', 'low-spray', 'boost immunity', 'immune health']) {
      expect(surfaces).not.toContain(claim);
    }
  });

  it('makes unresolved Atlas roles visible instead of deriving them from municipality', () => {
    const atlas = read('src/map/AtlasMap.tsx');
    expect(atlas).toContain('context only');
    expect(atlas).toContain('not used to infer management');
    expect(atlas).toContain('not established by this atlas layer');
    expect(atlas).toContain('does not classify treatment, contamination, condition or safety');
  });

  it('keeps Exchange visibly gated', () => {
    const surfaces = read('src/routes/Surfaces.tsx');
    expect(surfaces).toContain('it is not operating until the permissions and provenance exist');
  });
});
