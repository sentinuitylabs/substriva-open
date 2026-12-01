/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Public derivative of a reviewed community observation (GET /api/community-evidence-public).
 *
 * The database CHECK constraints guarantee that a PUBLIC row is APPROVED and has a public summary and public
 * coordinates, but nothing in the schema guarantees those coordinates were generalised: a moderator could paste
 * the private exact point into public_lat / public_lng. This boundary therefore re-generalises every coordinate
 * on the way out, whatever is stored, and emits only allow-listed fields. Security pass, 11 Oct 2026.
 *
 * 3 decimal places is about 110 m north-south and about 90 m east-west in Victoria. It is a FLOOR, not a promise
 * of anonymity: a moderator should still coarsen further where a point could identify a home or a person.
 */

export const PUBLIC_COORDINATE_DECIMALS = 3;
const FACTOR = 10 ** PUBLIC_COORDINATE_DECIMALS;

export const generalise = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value * FACTOR) / FACTOR : null;

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

const ALLOWED_ACTIVITY = new Set(['VEGETATION_TREATMENT', 'SIGNAGE', 'MAINTENANCE_ACTIVITY', 'OTHER']);
const ALLOWED_SIGNAGE = new Set(['VISIBLE', 'NOT_OBSERVED_ON_CHECKED_APPROACHES', 'PARTIAL_OR_UNCLEAR', 'UNKNOWN']);
const ALLOWED_AUTHORITY = new Set(['UNRESOLVED', 'LIKELY', 'CONFIRMED', 'ACKNOWLEDGED', 'CLARIFIED']);
const ALLOWED_RESOLUTION = new Set(['OPEN', 'RESPONSE_RECEIVED', 'RESOLVED', 'ARCHIVED']);
const pick = (set: Set<string>, v: unknown) => (typeof v === 'string' && set.has(v) ? v : null);

export interface PublicObservation {
  id: string;
  observation_date: string | null;
  place_description: string;
  activity_type: string | null;
  signage_state: string | null;
  public_lat: number;
  public_lng: number;
  public_summary: string;
  authority_name: string | null;
  authority_status: string | null;
  resolution_status: string | null;
  published_at: string | null;
}

/** Map one stored row to its public form, or null if it cannot be shown safely. */
export function toPublicObservation(row: Record<string, unknown>): PublicObservation | null {
  const lat = generalise(row.public_lat);
  const lng = generalise(row.public_lng);
  const summary = text(row.public_summary, 600);
  const place = text(row.place_description, 240);
  if (lat === null || lng === null || !summary || !place || typeof row.id !== 'string') return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const observed = typeof row.observation_at === 'string' ? row.observation_at.slice(0, 10) : null;
  return {
    id: row.id,
    // Day precision only: a time of day adds re-identification value and no public meaning.
    observation_date: observed && /^\d{4}-\d{2}-\d{2}$/.test(observed) ? observed : null,
    place_description: place,
    activity_type: pick(ALLOWED_ACTIVITY, row.activity_type),
    signage_state: pick(ALLOWED_SIGNAGE, row.signage_state),
    public_lat: lat,
    public_lng: lng,
    public_summary: summary,
    authority_name: text(row.authority_name, 160),
    authority_status: pick(ALLOWED_AUTHORITY, row.authority_status),
    resolution_status: pick(ALLOWED_RESOLUTION, row.resolution_status),
    published_at: typeof row.published_at === 'string' ? row.published_at : null,
  };
}
