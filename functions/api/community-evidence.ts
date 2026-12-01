/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { checkPublicDerivative, sniffImage, verifyTurnstile } from '../../src/security/uploads';
import { communityEvidencePreflight } from '../../src/security/communityEvidenceGuard';

interface Env {
  COMMUNITY_EVIDENCE_DB?: D1Database;
  COMMUNITY_MEDIA?: R2Bucket;
  TURNSTILE_SECRET?: string;
  SUBSTRIVA_ENV?: string;
  RATE_LIMITS_REQUIRED?: string;
  PUBLIC_CANONICAL_HOST?: string;
  RL_COMMUNITY_EVIDENCE?: unknown;
}

type Payload = {
  observation_at?: string;
  place_description?: string;
  activity_type?: string;
  observation_text?: string;
  signage_state?: string;
  approaches_checked?: string;
  wind_note?: string;
  nearby_context?: string;
  authority_name?: string;
  authority_reference?: string;
  contact?: string;
  authority_first_acknowledged?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  horizontal_accuracy_m?: number | null;
};

const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const allowedActivities = new Set(['VEGETATION_TREATMENT','SIGNAGE','MAINTENANCE_ACTIVITY','OTHER']);
const allowedSignage = new Set(['VISIBLE','NOT_OBSERVED_ON_CHECKED_APPROACHES','PARTIAL_OR_UNCLEAR','UNKNOWN']);
const verdictPattern = /\b(illegal|reckless|breach|guilty|poisoned|unsafe|chemical[- ]free|no signage)\b/i;
const trim = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const roundPublic = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;

async function sha256Hex(input: string | ArrayBuffer) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.COMMUNITY_EVIDENCE_DB || !env.COMMUNITY_MEDIA) return json({ error: 'Community evidence storage is not configured for this deployment yet.' }, 503);
  // Same-origin, declared size cap, per-IP limit and environment marker - all before the body is read.
  const refused = await communityEvidencePreflight(request, env as unknown as Record<string, unknown>, env.COMMUNITY_EVIDENCE_DB);
  if (refused) return json(refused.body, refused.status);

  let form: FormData;
  try { form = await request.formData(); } catch { return json({ error: 'Could not read that submission.' }, 400); }
  const turnstileToken = form.get('cf-turnstile-response');
  const turnstileSecret = env.TURNSTILE_SECRET!; // guaranteed by preflight before body parsing
  if (!(await verifyTurnstile(typeof turnstileToken === 'string' ? turnstileToken : null, turnstileSecret, request.headers.get('cf-connecting-ip')))) {
    return json({ error: 'Please complete the verification check and try again.' }, 403);
  }
  const rawPayload = form.get('payload');
  if (typeof rawPayload !== 'string') return json({ error: 'Submission payload is missing.' }, 400);

  let body: Payload;
  try { body = JSON.parse(rawPayload) as Payload; } catch { return json({ error: 'Submission payload is invalid.' }, 400); }

  const observationText = trim(body.observation_text, 4000);
  const placeDescription = trim(body.place_description, 240);
  if (!body.authority_first_acknowledged) return json({ error: 'Please acknowledge that the responsible land manager remains the first authority for actionable concerns.' }, 400);
  if (observationText.length < 10 || placeDescription.length < 3) return json({ error: 'Add a place description and a factual observation of at least one sentence.' }, 400);
  if (verdictPattern.test(observationText)) return json({ error: 'Please rewrite the observation as what you directly saw rather than a legal, safety or absence verdict.' }, 400);
  if (!allowedActivities.has(body.activity_type || '')) return json({ error: 'Unknown observation type.' }, 400);
  if (!allowedSignage.has(body.signage_state || 'UNKNOWN')) return json({ error: 'Unknown signage state.' }, 400);

  const id = crypto.randomUUID();
  const receivedAt = new Date().toISOString();
  const lat = typeof body.latitude === 'number' && body.latitude >= -90 && body.latitude <= 90 ? body.latitude : null;
  const lng = typeof body.longitude === 'number' && body.longitude >= -180 && body.longitude <= 180 ? body.longitude : null;
  const publicLat = roundPublic(lat);
  const publicLng = roundPublic(lng);
  const accuracy = typeof body.horizontal_accuracy_m === 'number' && body.horizontal_accuracy_m >= 0 ? Math.min(body.horizontal_accuracy_m, 100000) : null;

  const originals = form.getAll('original_media').filter((item): item is File => item instanceof File).slice(0, 4);
  const derivatives = form.getAll('public_derivative').filter((item): item is File => item instanceof File).slice(0, 4);
  // Validate every file before anything is written, so a rejected request leaves no orphaned objects.
  for (let i = 0; i < originals.length; i += 1) {
    if (originals[i].size > 12_000_000) return json({ error: 'Each image must be 12 MB or smaller.' }, 413);
    if (!sniffImage(new Uint8Array(await originals[i].slice(0, 16).arrayBuffer()))) return json({ error: 'Only JPEG, PNG, WebP or HEIC photos can be submitted.' }, 415);
    const d = derivatives[i];
    if (d) {
      const verdict = checkPublicDerivative(new Uint8Array(await d.arrayBuffer()));
      if (!verdict.ok) return json({ error: 'The review copy of a photo still contained location or camera metadata, so it was not accepted.', code: verdict.reason }, 422);
    }
  }
  const mediaManifest: Array<{ original_key: string; derivative_key: string | null; sha256: string; content_type: string; size: number }> = [];

  for (let i = 0; i < originals.length; i += 1) {
    const file = originals[i];
    if (file.size > 12_000_000) return json({ error: 'Each image must be 12 MB or smaller.' }, 413);
    const bytes = await file.arrayBuffer();
    const kind = sniffImage(new Uint8Array(bytes));
    if (!kind) return json({ error: 'Only JPEG, PNG, WebP or HEIC photos can be submitted.' }, 415);
    const hash = await sha256Hex(bytes);
    const originalKey = `private/community/${id}/original-${i}-${hash.slice(0,12)}`;
    await env.COMMUNITY_MEDIA.put(originalKey, bytes, { httpMetadata: { contentType: `image/${kind}` }, customMetadata: { evidence_id: id, visibility: 'private-original', sha256: hash } });
    let derivativeKey: string | null = null;
    const derivative = derivatives[i];
    if (derivative) {
      const derivativeBytes = await derivative.arrayBuffer();
      const verdict = checkPublicDerivative(new Uint8Array(derivativeBytes));
      if (!verdict.ok) return json({ error: 'The review copy of a photo still contained location or camera metadata, so it was not accepted.', code: verdict.reason }, 422);
      derivativeKey = `private/community/${id}/review-${i}.jpg`;
      await env.COMMUNITY_MEDIA.put(derivativeKey, derivativeBytes, { httpMetadata: { contentType: 'image/jpeg' }, customMetadata: { evidence_id: id, visibility: 'private-review-derivative' } });
    }
    mediaManifest.push({ original_key: originalKey, derivative_key: derivativeKey, sha256: hash, content_type: `image/${kind}`, size: file.size });
  }

  const packet = {
    id,
    received_at: receivedAt,
    observation_at: trim(body.observation_at, 64),
    place_description: placeDescription,
    activity_type: body.activity_type,
    observation_text: observationText,
    signage_state: body.signage_state || 'UNKNOWN',
    approaches_checked: trim(body.approaches_checked, 1000),
    wind_note: trim(body.wind_note, 800),
    nearby_context: trim(body.nearby_context, 800),
    authority_name: trim(body.authority_name, 160),
    authority_reference: trim(body.authority_reference, 160),
    exact_location_private: { latitude: lat, longitude: lng, horizontal_accuracy_m: accuracy },
    public_location_candidate: { latitude: publicLat, longitude: publicLng, status: 'PRIVATE_REVIEW_ONLY' },
    media: mediaManifest,
    limitations: [
      'Community observation; not an official treatment record.',
      'No public pin is created automatically.',
      'Weather notes are contributor observations unless separately sourced.',
      'Signage not observed on checked approaches does not establish signage absence elsewhere or at another time.',
    ],
  };
  const packetJson = JSON.stringify(packet);
  const packetHash = await sha256Hex(packetJson);

  await env.COMMUNITY_EVIDENCE_DB.prepare(`INSERT INTO community_observations
    (id, received_at, observation_at, place_description, activity_type, observation_text,
     signage_state, approaches_checked, wind_note, nearby_context, authority_name,
     authority_reference, contact_private, latitude_private, longitude_private,
     horizontal_accuracy_m, public_lat_candidate, public_lng_candidate, moderation_state,
     publication_state, packet_json, packet_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REVIEW_REQUIRED', 'PRIVATE', ?, ?)`)
    .bind(id, receivedAt, packet.observation_at || null, placeDescription, body.activity_type,
      observationText, packet.signage_state, packet.approaches_checked || null,
      packet.wind_note || null, packet.nearby_context || null, packet.authority_name || null,
      packet.authority_reference || null, trim(body.contact, 240) || null, lat, lng, accuracy,
      publicLat, publicLng, packetJson, packetHash).run();

  return json({ id, packet_hash: packetHash, moderation_state: 'REVIEW_REQUIRED', publication_state: 'PRIVATE' }, 201);
};
