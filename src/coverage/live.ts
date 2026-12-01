/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Runtime refresh of coverage rows from /api/coverage (gate repair, 20 Oct 2026). The pre-rendered page shows
 * the dated snapshot in data/coverage.json; once the page loads, registry-derived rows replace the matching
 * snapshot rows so the homepage table and the Atlas say what /api/coverage says.
 */
import { useEffect, useState } from 'react';
import { rowsFor, type CoverageRow, type JurisdictionCode } from './states';
import { mergeLayerRows } from './layers';

let cached: CoverageRow[] | null = null;
let pending: Promise<CoverageRow[] | null> | null = null;

function loadLive(): Promise<CoverageRow[] | null> {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = fetch('/api/coverage', { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? (r.json() as Promise<{ layers?: CoverageRow[] }>) : null))
      .then((body) => {
        cached = body && Array.isArray(body.layers) ? body.layers : null;
        return cached;
      })
      .catch(() => null);
  }
  return pending;
}

/** Coverage rows for one jurisdiction: the build snapshot first, then the live registry rows. */
export function useCoverageRows(code: JurisdictionCode): CoverageRow[] {
  const [live, setLive] = useState<CoverageRow[] | null>(cached);
  useEffect(() => {
    if (typeof fetch !== 'function') return;
    let alive = true;
    void loadLive().then((rows) => { if (alive && rows) setLive(rows); });
    return () => { alive = false; };
  }, []);
  const base = rowsFor(code);
  if (!live) return base;
  return mergeLayerRows(base, live.filter((r) => r.jurisdiction === code))
    .sort((a, b) => a.layer_label.localeCompare(b.layer_label));
}

/** The latest as_of across the live rows, or null before they load. */
export function useLiveAsOf(): string | null {
  const [asOf, setAsOf] = useState<string | null>(null);
  useEffect(() => {
    if (typeof fetch !== 'function') return;
    let alive = true;
    void loadLive().then((rows) => {
      const dates = (rows ?? []).map((r) => r.as_of).filter((d): d is string => Boolean(d)).sort();
      if (alive && dates.length) setAsOf(dates[dates.length - 1]);
    });
    return () => { alive = false; };
  }, []);
  return asOf;
}
