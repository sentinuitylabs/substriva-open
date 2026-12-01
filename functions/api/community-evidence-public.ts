/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { toPublicObservation } from '../../src/security/communityPublic';

interface Env { COMMUNITY_EVIDENCE_DB?: D1Database; }
const json = (data: unknown, status = 200, cache = 'public, max-age=60') => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' },
});

// Coordinates are re-generalised and every field allow-listed in src/security/communityPublic.ts, whatever the
// moderator stored. Private columns (exact point, contact, packet) are never selected.
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  if (!env.COMMUNITY_EVIDENCE_DB) return json({ observations: [], status: 'storage-not-configured' });
  try {
    const result = await env.COMMUNITY_EVIDENCE_DB.prepare(`SELECT id, observation_at, place_description, activity_type,
      signage_state, public_lat, public_lng, public_summary, authority_name, authority_status,
      resolution_status, published_at
      FROM community_observations
      WHERE moderation_state='APPROVED' AND publication_state='PUBLIC'
        AND public_lat IS NOT NULL AND public_lng IS NOT NULL
      ORDER BY published_at DESC LIMIT 500`).all();
    const observations = (result.results ?? []).map((row) => toPublicObservation(row as Record<string, unknown>)).filter(Boolean);
    return json({ observations, status: 'ok' });
  } catch {
    return json({ observations: [], status: 'unavailable' }, 503, 'no-store');
  }
};
