/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NationalEarthHero, EARTH_STATES, earthCode, type EarthJurisdiction } from '../src/national/NationalEarthHero';
vi.mock('three', () => { throw new Error('WebGL unavailable in this interaction test'); });
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
async function mount(selected: string | null = null) {
  await act(async () => root.render(React.createElement(NationalEarthHero, { selected, onSelect: () => {} })));
}
function button(label: string) {
  return Array.from(container.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === label || b.textContent === label)!;
}
describe('national → state → Australia', () => {
  it('keeps the full state navigation available when WebGL fails', async () => {
    await mount();
    expect(container.querySelector('.is-fallback')).not.toBeNull();
    expect(container.querySelectorAll('.earth-region-strip button')).toHaveLength(8);
    for (const state of Object.values(EARTH_STATES)) expect(button(state.name).type).toBe('button');
    expect(container.textContent).toContain('Light patterns do not indicate Substriva coverage');
  });
  it('updates the region and details together, and returns to the national view', async () => {
    function Harness() {
      const [selected, setSelected] = useState<EarthJurisdiction | null>(null);
      return React.createElement(React.Fragment, null,
        React.createElement(NationalEarthHero, { selected, onSelect: setSelected, onReset: () => setSelected(null) }),
        React.createElement('section', { 'data-detail': true }, selected ?? 'National overview'));
    }
    await act(async () => root.render(React.createElement(Harness)));
    for (const [code, state] of Object.entries(EARTH_STATES)) {
      await act(async () => button(state.name).click());
      expect(container.querySelector('h2')?.textContent).toBe(state.name);
      expect(container.querySelector('[data-detail]')?.textContent).toBe(code);
      expect(button(state.name).getAttribute('aria-pressed')).toBe('true');
      expect(container.querySelector('img')?.getAttribute('src')).toContain(`region-${code}`);
    }
    await act(async () => button('← Back to Australia').click());
    expect(container.querySelector('.is-national')).not.toBeNull();
    expect(container.querySelector('[data-detail]')?.textContent).toBe('National overview');
    expect(container.querySelector('.earth-back')).toBeNull();
  });
  it('follows selections made in the existing jurisdiction list beneath the visual', async () => {
    await mount('VIC'); expect(container.querySelector('h2')?.textContent).toBe('Victoria');
    await mount('WA'); expect(container.querySelector('h2')?.textContent).toBe('Western Australia');
    await mount(null); expect(container.querySelector('.is-national')).not.toBeNull();
  });
  it('does not mistake Commonwealth or Other Territories records for a state', () => {
    expect(earthCode('AU')).toBeNull(); expect(earthCode('OT')).toBeNull();
    expect(earthCode('__proto__')).toBeNull(); expect(earthCode('VIC')).toBe('VIC');
  });
});
