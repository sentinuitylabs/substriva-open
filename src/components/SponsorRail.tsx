/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { sponsors, DISCLOSURE_LABEL, COMMERCIAL_BOUNDARY_STATEMENT } from '../commercial/sponsors';
import { sponsorsForPostcode } from '../commercial/sponsors';

/**
 * The only commercial surface in the application. It reads from the isolated
 * commercial module, never from an evidence collection, and it states its own
 * limits rather than leaving them in a policy page nobody opens.
 */
export function SponsorRail({ postcode = '' }: { postcode?: string }) {
  const units = postcode ? sponsorsForPostcode(postcode) : sponsors;

  // Public-benefit positioning (2 Dec 2026): no placeholder advertising space when there are no sponsors.
  if (units.length === 0) return null;

  return (
    <aside className="sponsor-rail" aria-label="Local support">
      <div className="sponsor-label">{DISCLOSURE_LABEL}</div>
      {units.map((s) => (
        <a key={s.id} href={s.url} rel="sponsored noopener" target="_blank">
          <strong>{s.name}</strong>
          <span>{s.short_description}</span>
        </a>
      ))}
      <p className="sponsor-boundary">{COMMERCIAL_BOUNDARY_STATEMENT}</p>
    </aside>
  );
}
