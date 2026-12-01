/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import sitesJson from '../../data/sites.json';
import type { PublicEvent, PublicSite, SitesExport } from './types';

/**
 * The published site layer, as exported from the D1 public views and reviewed
 * into data/sites.json. Empty until a person publishes the first site. An empty
 * list means nothing has been published, not that nothing happened.
 */
export const sitesExport = sitesJson as unknown as SitesExport;
export const sites: PublicSite[] = sitesExport.sites;
export const sitesBySlug = new Map(sites.map((s) => [s.slug, s]));
export const sitesById = new Map(sites.map((s) => [s.site_id, s]));
export const eventsById = new Map<string, { event: PublicEvent; site: PublicSite }>(
  sites.flatMap((site) => site.events.map((event) => [event.event_id, { event, site }] as const)),
);

/** Newest first by when it happened; undated events last, never guessed. */
export function eventsNewestFirst(site: PublicSite): PublicEvent[] {
  return [...site.events].sort((a, b) => {
    if (a.occurred_from === b.occurred_from) return b.published_at.localeCompare(a.published_at);
    if (!a.occurred_from) return 1;
    if (!b.occurred_from) return -1;
    return b.occurred_from.localeCompare(a.occurred_from);
  });
}
