/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import type { FreshnessClass } from './types';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Freshness describes the document, not the land. A stale record means we are
 * relying on an old document, not that conditions have changed or degraded.
 */
export function classifyFreshness(
  publicationDate: string | null,
  now: Date = new Date(),
): FreshnessClass {
  if (!publicationDate) return 'undated';
  const published = new Date(publicationDate);
  if (Number.isNaN(published.getTime())) return 'undated';
  const ageDays = (now.getTime() - published.getTime()) / DAY;
  if (ageDays < 0) return 'current';
  if (ageDays <= 365) return 'current';
  if (ageDays <= 365 * 2) return 'recent';
  if (ageDays <= 365 * 4) return 'ageing';
  return 'stale';
}

export const FRESHNESS_LABEL: Record<FreshnessClass, string> = {
  current: 'Published in the last year',
  recent: 'One to two years old',
  ageing: 'Two to four years old',
  stale: 'More than four years old',
  undated: 'The source carries no publication date',
};

export const FRESHNESS_TOKEN: Record<FreshnessClass, string> = {
  current: 'var(--living)',
  recent: 'var(--document)',
  ageing: 'var(--stale)',
  stale: 'var(--stale)',
  undated: 'var(--open)',
};
