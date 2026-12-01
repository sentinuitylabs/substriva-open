/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { classifyFreshness } from '../src/evidence/freshness';

const now = new Date('2026-09-06T00:00:00Z');

describe('freshness', () => {
  it('classifies an undated source as undated rather than guessing', () => {
    expect(classifyFreshness(null, now)).toBe('undated');
    expect(classifyFreshness('not a date', now)).toBe('undated');
  });

  it('grades by document age', () => {
    expect(classifyFreshness('2026-06-01', now)).toBe('current');
    expect(classifyFreshness('2025-01-01', now)).toBe('recent');
    expect(classifyFreshness('2023-06-01', now)).toBe('ageing');
    expect(classifyFreshness('2018-01-01', now)).toBe('stale');
  });
});
