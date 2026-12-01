/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * THE COMMERCIAL LAYER, KEPT AT ARM'S LENGTH
 *
 * This is the only module in the codebase permitted to read sponsors.json, and
 * the test suite fails the build if any file under src/evidence, src/exchange,
 * src/map or functions/ imports it or reads that file directly. The isolation
 * is structural rather than a policy note, because a policy note is exactly the
 * sort of thing that erodes under commercial pressure eighteen months from now.
 *
 * What a sponsor can do: appear in a labelled unit, in a postcode where it is
 * relevant.
 *
 * What a sponsor cannot do: appear in an evidence collection, change the order
 * of anything evidential, change council coverage, change the map, change which
 * woodchip offers are returned or in what order, or buy a position inside a
 * result list.
 */

import type { Sponsor } from '../evidence/v02types';
import sponsorsJson from '../../data/sponsors.json';

export const sponsors = sponsorsJson as unknown as Sponsor[];

/** Every unit carries this, always, without an option to turn it off. */
export const DISCLOSURE_LABEL = 'LOCAL SUPPORT · SPONSORED';

export const COMMERCIAL_BOUNDARY_STATEMENT =
  'Paid support keeps this running. It cannot change what evidence is shown, the order evidence appears in, which councils are covered, what the map shows, or which material offers are returned.';

/**
 * Sponsors are selected by postcode relevance and then shuffled deterministically
 * by day, so no sponsor can buy the first position. Position is not for sale
 * because position is not ours to sell.
 */
export function sponsorsForPostcode(postcode: string, today = new Date()): Sponsor[] {
  const relevant = postcode
    ? sponsors.filter((s) => s.display_postcodes.includes(postcode))
    : sponsors;
  const seed = Number(
    `${today.getUTCFullYear()}${today.getUTCMonth() + 1}${today.getUTCDate()}`,
  );
  return [...relevant].sort((a, b) => {
    const ka = (a.id.length * 31 + seed) % 997;
    const kb = (b.id.length * 31 + seed) % 997;
    return ka === kb ? a.id.localeCompare(b.id) : ka - kb;
  });
}

/**
 * Mobile restraint: at most one contextual unit between major content groups.
 * The cap lives here so it cannot drift upward one page at a time.
 */
export const MAX_INLINE_UNITS_PER_PAGE = 1;
