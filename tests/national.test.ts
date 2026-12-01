/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment jsdom
/** Australia-first front door: honest statuses, accessible selection, correct hierarchy. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import * as national from '../src/national/jurisdictions';
import { NationalAtlas } from '../src/national/NationalAtlas';
import { Home } from '../src/routes/Home';
import { rowsFor } from '../src/coverage/states';
import benchmark from '../data/atlas/benchmarks/eastern_benchmark_benchmark.json';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const render = (el: ReturnType<typeof createElement>) => renderToString(createElement(MemoryRouter, null, el));

describe('jurisdiction statuses come from data', () => {
  it('Victoria is the first workbench; others with identified sources are in discovery; none is claimed connected', () => {
    expect(national.maturityOf('VIC')).toBe('FIRST_WORKBENCH');
    for (const code of ['NSW', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'] as const) {
      const v = national.jurisdictionView(code);
      expect(v.maturity).toBe(rowsFor(code).length ? 'SOURCE_DISCOVERY' : 'NOT_YET_ASSESSED');
      expect(v.layers.every((l) => l.shown === 'UNKNOWN')).toBe(true);
      if (rowsFor(code).length) expect(v.facts[0]).toContain(`${rowsFor(code).length} layer`);
    }
    expect(national.jurisdictionView('OT').maturity).toBe('NOT_YET_ASSESSED');
  });

  it('uses no placeholder maturity the data cannot support', () => {
    const src = read('src/national/jurisdictions.ts') + read('src/national/NationalAtlas.tsx');
    expect(src).not.toMatch(/['"](Operational|Building|Infrastructure-ready|Discovery)['"]/);
    expect(src).not.toMatch(/\bcovered\b/i);
    expect(src).not.toMatch(/\d+\s?%/);
  });

  it('computes Victorian facts rather than typing them', () => {
    const facts = national.jurisdictionView('VIC').facts.join(' ');
    expect(facts).toContain(String((benchmark as { feature_count: number }).feature_count));
    expect(read('src/national/jurisdictions.ts')).not.toMatch(/\b170\b|\b79 councils listed/);
    expect(facts).toMatch(/Published records today: \d+\./);
  });

  it('exports no helper that could reduce jurisdictions to one national value', () => {
    for (const name of Object.keys(national)) expect(name).not.toMatch(/national(?!_)|overall|summar|total|aggregate|covered/i);
  });

  it('draws the eight states and territories and lists the Commonwealth and Other Territories', () => {
    for (const code of national.MAP_ORDER) expect(national.jurisdictionView(code).path).toMatch(/^M[\d.,LMZ-]+$/);
    expect(national.LIST_ONLY).toEqual(['AU', 'OT']);
    expect(national.MAP_ATTRIBUTION).toMatch(/Natural Earth.*public domain/);
    expect(national.MAP_ATTRIBUTION).toMatch(/not a legal or cadastral boundary/);
  });
});

describe('the map never encodes coverage in colour', () => {
  it('fills every state the same; maturity only changes a stroke and a labelled chip', () => {
    const css = read('src/national/national.css');
    for (const rule of css.match(/\.na-state\[data-maturity[^{]*\{[^}]*\}/g) ?? []) expect(rule).not.toMatch(/\bfill\s*:/);
  });
});

describe('accessible selection', () => {
  it('renders a keyboard-operable map and an equivalent button list', () => {
    const html = render(createElement(NationalAtlas, { variant: 'full' }));
    const host = document.createElement('div');
    host.innerHTML = html;
    const map = host.querySelector('[aria-label="State navigation markers"]');
    const strip = host.querySelector('[aria-label="Explore a state or territory"]');
    const list = host.querySelector('[aria-label="Choose a jurisdiction"]');
    expect(map).not.toBeNull();
    expect(strip).not.toBeNull();
    expect(list).not.toBeNull();
    const markers = Array.from(map!.querySelectorAll('button'));
    const tabs = Array.from(strip!.querySelectorAll('button'));
    const picks = Array.from(list!.querySelectorAll('button'));
    expect(markers).toHaveLength(8);
    expect(tabs).toHaveLength(8);
    expect(picks).toHaveLength(10);
    for (const code of national.MAP_ORDER) {
      const name = national.jurisdictionView(code).name;
      const marker = markers.find(b => b.getAttribute('aria-label') === 'Explore ' + name);
      const tab = tabs.find(b => b.getAttribute('aria-label') === name);
      expect(marker).toBeDefined();
      expect(tab).toBeDefined();
      for (const button of [marker!, tab!]) {
        expect(button.type).toBe('button');
        expect(button.disabled).toBe(false);
        expect(button.tabIndex).toBeGreaterThanOrEqual(0);
        expect(button.getAttribute('aria-pressed')).toBe('false');
      }
    }
    for (const code of [...national.MAP_ORDER, ...national.LIST_ONLY]) {
      expect(picks.some(b => b.textContent?.includes(national.jurisdictionView(code).name))).toBe(true);
    }
    const victoria = picks.find(b => b.textContent?.includes('Victoria'))!;
    expect(victoria.textContent).toContain('First workbench');
    expect(html).toContain('There is no national coverage figure.');
  });

  it('Victoria opens the workbench when selected', () => {
    const html = render(createElement(NationalAtlas, { variant: 'full', initial: 'VIC' }));
    expect(html).toMatch(/href="\/atlas\/victoria"/);
    const nsw = render(createElement(NationalAtlas, { variant: 'full', initial: 'NSW' }));
    expect(nsw).not.toContain('href="/atlas/victoria"');
    expect(nsw).toContain('none connected');
  });
});

describe('hierarchy: Australia first, Victoria deepest', () => {
  it('puts the national selector in the first frame and the Victorian origin after it', () => {
    const html = render(createElement(Home));
    const first = html.indexOf('class="na na-hero"');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(html.indexOf('Where Substriva began'));
    expect(first).toBeLessThan(html.indexOf('Victoria is more than 79 councils.'));
    expect(html.indexOf('Built for Australia.')).toBeLessThan(first);
    expect(html).toMatch(/href="\/atlas"[^>]*>Open Australia Atlas/);
    // 11 Oct 2026: the homepage origin story deliberately does not name the founder's starting site or street
    // (privacy / location-inference review). The reference corridor is a documented public program and stays named.
    expect(html).not.toMatch(/Hillcrest Reserve|Warrock Avenue/);
    expect(html).toContain('Gardiners Creek');
    expect(html.indexOf('Where Substriva began')).toBeLessThan(html.indexOf('Gardiners Creek'));
  });

  it('routes /atlas to the national atlas and keeps Victoria at /atlas/victoria', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('<Route element={<AustraliaAtlas />} path="atlas" />');
    expect(app).toContain('<Route element={<Atlas />} path="atlas/victoria" />');
  });

  it('the page head no longer describes a single Melbourne corridor', () => {
    const head = read('index.html');
    expect(head).not.toMatch(/one Melbourne corridor/);
    expect(head).toMatch(/jurisdiction by jurisdiction/);
  });
});

