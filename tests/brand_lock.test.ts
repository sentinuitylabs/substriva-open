/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Layout } from '../src/components/Layout';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const sha256 = (p: string) => createHash('sha256').update(readFileSync(join(ROOT, p))).digest('hex');

const FULL_LOGO = 'public/brand/substriva-logo-master-20261006.png';
const LEGACY_FULL = 'public/brand/substriva-final-signoff-header.png';
const LEGACY_HEADER = 'public/brand/substriva-header-lockup.png';
const LEGACY_SITE = 'public/brand/substriva-logo-site-lockup-20261004.png';
const FAVICON = 'public/favicon.svg';
const OG = 'public/brand/substriva-og-1200x630.png';
const ICON_192 = 'public/icons/substriva-192.png';
const ICON_512 = 'public/icons/substriva-512.png';

const CANONICAL_FULL_LOGO = '6795d70f40800ca2d6bd297b26fbcd03cae3ef52233f23be03cec454174ad544';
const CANONICAL_FAVICON = '3eae8630d6539b5b800f48fe56b7b9328979a889afa16ebb8507355cfe2e791b';
const CANONICAL_OG = 'fb0ca36f5f84cf04e2adefadc0d4500aa3700ad55fbe43153eaec090caac8335';
const CANONICAL_ICON_192 = 'df3ed1c9b895c9f3b89f89a38cb18d37f04a90afb7c93f3c48dcc8d5243c05c1';
const CANONICAL_ICON_512 = 'bd4e6219adfbac6648a8a13c7b41a0397c8446d52722beebe203c76ca2f591d6';

const lum = (hex: string) => {
  const n = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
  const c = rgb.map((v) => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('Substriva identity lock', () => {
  it('keeps signed and derived identity assets byte-locked', () => {
    expect(sha256(FULL_LOGO)).toBe(CANONICAL_FULL_LOGO);
    expect(sha256(LEGACY_FULL)).toBe(CANONICAL_FULL_LOGO);
    expect(sha256(LEGACY_HEADER)).toBe(CANONICAL_FULL_LOGO);
    expect(sha256(LEGACY_SITE)).toBe(CANONICAL_FULL_LOGO);
    expect(sha256(FAVICON)).toBe(CANONICAL_FAVICON);
    expect(sha256(OG)).toBe(CANONICAL_OG);
    expect(sha256(ICON_192)).toBe(CANONICAL_ICON_192);
    expect(sha256(ICON_512)).toBe(CANONICAL_ICON_512);
  });

  it('renders the compact graphical identity in the masthead', () => {
    const html = renderToString(createElement(MemoryRouter, null, createElement(Layout)));
    expect(html).toContain('/brand/substriva-logo-master-20261006.png?v=cc92847c');
    expect(html).toContain('alt="Substriva"');
    expect(html).toContain('For land managers');
    expect(html).toContain('How it works');
    expect(html).toContain('Security');
    expect(html).toContain('About');
    const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(header).not.toContain('Enroofe');
    expect(header).not.toContain('LAND, MADE LEGIBLE.');
  });

  it('keeps the live evidence-token contract present without redefining it in brand CSS', () => {
    const tokens = read('src/styles/tokens.css');
    for (const token of ['document', 'living', 'open', 'stale', 'verified', 'warning']) {
      expect(tokens).toMatch(new RegExp(`--${token}\\s*:`));
    }
  });

  it('keeps brand colour out of evidence-state definitions', () => {
    const brand = read('src/styles/brand-restoration.css');
    expect(brand).toContain('--brand-violet: #9945FF');
    expect(brand).toContain('--brand-violet-text: #A866FF');
    expect(brand).toContain('--brand-electrum: #D6B45A');
    expect(brand).not.toMatch(/--(?:document|living|open|stale|verified|warning)\s*:/);
  });

  it('keeps Australia-first and Stewardship intact', () => {
    const home = read('src/routes/Home.tsx');
    const app = read('src/App.tsx');
    expect(home).toContain('NationalAtlas variant="hero"');
    expect(home).toContain('Built for Australia.');
    expect(app).toContain('path="atlas/victoria"');
    expect(app).toContain('path="stewardship"');
  });

  it('ships static social identity that crawlers can see without JavaScript', () => {
    const head = read('index.html');
    expect(head).toContain('rel="canonical"');
    expect(head).toContain('property="og:image"');
    expect(head).toContain('/brand/substriva-og-1200x630.png?v=20261006');
    expect(head).toContain('name="twitter:card" content="summary_large_image"');
    expect(head).toContain('rel="manifest" href="/manifest.webmanifest?v=20261006"');
  });

  it('meets the explicit contrast floor for map structure and faint text', () => {
    expect(contrast('#606A78', '#15181D')).toBeGreaterThanOrEqual(3);
    expect(contrast('#858A94', '#15181D')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#F4F6F9', '#08090A')).toBeGreaterThanOrEqual(7);
    expect(contrast('#A866FF', '#15181D')).toBeGreaterThanOrEqual(4.5);
  });

  it('does not couple the shipped Substriva source to the parent trading namespace', () => {
    const layout = read('src/components/Layout.tsx').toLowerCase();
    const brand = read('src/styles/brand-restoration.css').toLowerCase();
    expect(layout).not.toContain('sentinuity_matrix');
    expect(brand).not.toContain('sentinuity');
  });

  it('does not render a superseded site logo anywhere in source', () => {
    const component = read('src/components/SubstrivaBrandLockup.tsx');
    expect(component).toContain('/brand/substriva-logo-master-20261006.png?v=cc92847c');
    expect(component).not.toContain('substriva-logo-site-lockup-20261004.png');
  });

  it('keeps the identity treatment restrained', () => {
    const css = read('src/styles/brand-restoration.css');
    expect(css).not.toContain('linear-gradient(90deg');
    expect(css).not.toContain('mask-image');
    expect(css).not.toContain('.af-actions .btn-primary');
    expect(css).not.toContain('.enroofe-nav');
  });
});



