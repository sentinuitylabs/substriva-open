/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { violatesAbsenceInvariant } from '../evidence/invariant';
import { approximateAreaM2, geometryBbox, isClosedRing } from './geometry';
import {
  DOCUMENTARY_ONLY_EVENT_TYPES,
  EVENT_TYPES,
  SITE_KINDS,
  type PublicEvent,
  type PublicSite,
  type PublicSiteGeometry,
  type SitesExport,
} from './types';

/**
 * Publication rules for sites and events, applied to data/sites.json by the
 * test suite and available to the partner publishing path. Each rule has a
 * matching constraint in migrations/0006_sites_events.sql.
 */

export interface SiteFailure { id: string; reason: string }

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** Keys that would expose an individual. Public output names organisations only. */
const PERSONAL_KEYS = ['published_by', 'created_by', 'withdrawn_by', 'granted_by', 'actor_ref', 'email', 'submitted_by'];

function findPersonalKeys(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findPersonalKeys(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [
      ...(PERSONAL_KEYS.includes(k) ? [`${path}.${k}`] : []),
      ...findPersonalKeys(v, `${path}.${k}`),
    ]);
  }
  return [];
}

export function validateGeometry(g: PublicSiteGeometry, id: string): SiteFailure[] {
  const f: SiteFailure[] = [];
  const fail = (reason: string) => f.push({ id, reason });
  if ((g.geometry_class as string) === 'COMMUNITY_OBSERVER') fail('observer locations are never site geometry');
  if (!['MANAGED_ASSET', 'PUBLIC_LAND_PARCEL'].includes(g.geometry_class)) fail(`unknown geometry class ${g.geometry_class}`);
  if (!['LAND_MANAGER_SUPPLIED', 'THIRD_PARTY_PUBLIC_RECORD'].includes(g.provenance_class)) fail('geometry must come from the land manager or a public record');
  if (g.geometry.type === 'Polygon' || g.geometry.type === 'MultiPolygon') {
    const rings = g.geometry.type === 'Polygon' ? g.geometry.coordinates : g.geometry.coordinates.flat();
    if (!rings.every(isClosedRing)) fail('every polygon ring must be closed with at least four positions');
  }
  let box: [number, number, number, number] | null = null;
  try { box = geometryBbox(g.geometry); } catch { fail('geometry has no coordinates'); }
  if (box) {
    const [w, s, e, n] = box;
    if (w < -180 || e > 180 || s < -90 || n > 90) fail('coordinates out of range');
    if (g.bbox.some((v, i) => Math.abs(v - box![i]) > 1e-9)) fail('stored bbox does not match the geometry');
  }
  const area = approximateAreaM2(g.geometry);
  if (g.area_m2 !== null && area !== null && Math.abs(g.area_m2 - area) > Math.max(1, area * 0.05)) {
    fail('stated area differs from the geometry by more than 5%');
  }
  if (!g.source_id) fail('geometry has no source');
  if (g.publisher_kind === 'ORGANISATION_PUBLISHER' && !g.publisher_organisation_name) fail('organisation publication must name the organisation');
  return f;
}

export function validateEvent(ev: PublicEvent): SiteFailure[] {
  const f: SiteFailure[] = [];
  const fail = (reason: string) => f.push({ id: ev.event_id, reason });
  if (!/^evt_/.test(ev.event_id)) fail('event id must start with evt_');
  if (!EVENT_TYPES.includes(ev.event_type)) fail(`unknown event type ${ev.event_type}`);
  if ((ev.provenance_class as string) === 'COMMUNITY_OBSERVATION') fail('a community observation is not a management event');
  if (ev.unknown.length === 0) fail('every event must state what its source does not establish');
  if (DOCUMENTARY_ONLY_EVENT_TYPES.includes(ev.event_type) && !['DOCUMENT', 'INSTRUMENT'].includes(ev.evidence_class)) {
    fail(`${ev.event_type} requires a document or instrument record`);
  }
  if (ev.publisher_kind === 'ORGANISATION_PUBLISHER' && ev.provenance_class !== 'LAND_MANAGER_SUPPLIED') {
    fail('an organisation publishes only its own records');
  }
  if (ev.publisher_kind === 'ORGANISATION_PUBLISHER' && !ev.publisher_organisation_name) fail('organisation publication must name the organisation');
  if (ev.sources.length === 0) fail('an event with no source is not public');
  if (!ev.sources.some((s) => s.role === 'PRIMARY')) fail('an event needs a primary source');
  for (const s of ev.sources) {
    if (s.source_url !== null && !s.source_url.startsWith('https://')) fail(`source ${s.source_id} must be https`);
    if (s.content_sha256 !== null && !SHA256.test(s.content_sha256)) fail(`source ${s.source_id} hash malformed`);
    if (!s.originating_source_id) fail(`source ${s.source_id} must name its originating source`);
  }
  if (ev.occurred_from && ev.occurred_to && ev.occurred_to < ev.occurred_from) fail('event ends before it starts');
  for (const text of [ev.summary, ...ev.known]) {
    if (violatesAbsenceInvariant(text)) fail(`asserts something a record cannot support: "${text}"`);
  }
  return f;
}

export function validateSite(site: PublicSite): SiteFailure[] {
  const f: SiteFailure[] = [];
  const fail = (reason: string) => f.push({ id: site.site_id, reason });
  if (!/^site_/.test(site.site_id)) fail('site id must start with site_');
  if (!SLUG.test(site.slug)) fail(`slug "${site.slug}" is not lower-case words joined by hyphens`);
  if (!SITE_KINDS.includes(site.site_kind)) fail(`unknown site kind ${site.site_kind}`);
  if (!site.name.trim()) fail('site has no name');
  if (violatesAbsenceInvariant(site.name)) fail('site name asserts an absence claim');
  if (site.geometry) f.push(...validateGeometry(site.geometry, site.site_id));
  const superseded = new Set(site.events.map((e) => e.supersedes_event_id).filter(Boolean));
  for (const ev of site.events) {
    if (ev.site_id !== site.site_id) f.push({ id: ev.event_id, reason: 'event belongs to a different site' });
    if (superseded.has(ev.event_id)) f.push({ id: ev.event_id, reason: 'superseded events are not exported as current' });
    f.push(...validateEvent(ev));
  }
  return f;
}

export function validateSitesExport(data: SitesExport): SiteFailure[] {
  const f: SiteFailure[] = [];
  if (data.schema !== 'substriva.sites.v1') f.push({ id: 'export', reason: 'unknown export schema' });
  for (const key of findPersonalKeys(data)) f.push({ id: 'export', reason: `personal field ${key} must not be exported` });
  const slugs = new Set<string>();
  for (const site of data.sites) {
    if (slugs.has(site.slug)) f.push({ id: site.site_id, reason: `duplicate slug ${site.slug}` });
    slugs.add(site.slug);
    f.push(...validateSite(site));
  }
  return f;
}
