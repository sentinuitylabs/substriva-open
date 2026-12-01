/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { About } from '../src/routes/About';

describe('About restoration and signed-off stewardship visibility', () => {
  it('registers About separately from the wildcard and keeps the direct Stewardship route', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    expect(app).toMatch(/import\s*\{\s*About\s*\}\s*from\s*['"]\.\/routes\/About['"]/);
    expect(app).toContain('<Route element={<About />} path="about" />');
    expect(app.match(/path="about"/g)).toHaveLength(1);
    expect(app).toContain('path="stewardship"');
  });
  it('renders recovered provenance and operator sections without advertising acquisition', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(About)));
    expect(html).toContain('Land, made legible.');
    expect(html).toContain('Where it started');
    expect(html).toContain('Who operates it');
    expect(html).toContain('Founder: Zaak Nicholls.');
    expect(html).toContain('How it stays independent');
    expect(html).not.toContain('href="/stewardship"');
    expect(html).not.toContain('No page here');
  });
  it('keeps acquisition promotion out of the normal public navigation and land-manager page', () => {
    for (const path of ['src/components/Layout.tsx', 'src/routes/LandManagers.tsx']) {
      expect(readFileSync(path, 'utf8')).not.toMatch(/(?:to|href)=["']\/stewardship["']/);
    }
  });
});
