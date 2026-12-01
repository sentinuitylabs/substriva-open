/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Cloudflare Pages Function: correction intake.
 *
 * Writes a reviewable submission. It cannot modify a published record: there is
 * no UPDATE or DELETE statement in this file, and there must never be one. A
 * correction is applied by a person regenerating the dataset, which produces a
 * RecordRevision and leaves the superseded record visible.
 */

interface Env {
  CORRECTIONS_DB?: D1Database;
}

interface Body {
  target_record_id?: unknown;
  target_place_id?: unknown;
  submitter_name?: unknown;
  organisation?: unknown;
  contact?: unknown;
  correction_text?: unknown;
  supporting_url?: unknown;
}

const json = (data: unknown, status: number) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });

/** Optional text field: absent/null -> null; anything that is not a string is refused rather than coerced. */
function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.CORRECTIONS_DB) {
    return json({ error: 'Correction storage is not configured for this deployment.' }, 503);
  }

  // Same-origin and a small declared size, checked before the body is read (security review, 6 Oct 2026).
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return json({ error: 'Corrections are accepted only from the Substriva site.' }, 403);
  }
  const declared = Number(request.headers.get('content-length') ?? 'NaN');
  if (!Number.isFinite(declared) || declared <= 0 || declared > 32_000) {
    return json({ error: 'That submission is missing or larger than this form accepts.' }, 413);
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return json({ error: 'Could not read that submission.' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Could not read that submission.' }, 400);
  }
  // Every field is type-checked and length-capped (security pass, 11 Oct 2026). A supporting link must be https.
  const fields = {
    target_record_id: optionalText(body.target_record_id, 120),
    target_place_id: optionalText(body.target_place_id, 120),
    submitter_name: optionalText(body.submitter_name, 160),
    organisation: optionalText(body.organisation, 160),
    contact: optionalText(body.contact, 240),
    supporting_url: optionalText(body.supporting_url, 600),
  };
  if (Object.values(fields).some((v) => v === undefined)) {
    return json({ error: 'One of the fields was not text.' }, 400);
  }
  if (fields.supporting_url && !/^https:\/\/[^\s]+$/i.test(fields.supporting_url)) {
    return json({ error: 'A supporting link must start with https://.' }, 400);
  }
  if (typeof body.correction_text !== 'string') {
    return json({ error: 'Tell us what is wrong in a sentence or more.' }, 400);
  }
  const text = body.correction_text.trim();
  if (text.length < 10) {
    return json({ error: 'Tell us what is wrong in a sentence or more.' }, 400);
  }
  if (text.length > 8000) {
    return json({ error: 'That is longer than this form accepts. Email it instead.' }, 400);
  }

  await env.CORRECTIONS_DB.prepare(
    `INSERT INTO corrections
       (id, target_record_id, target_place_id, submitter_name, organisation,
        contact, correction_text, supporting_url, status, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  )
    .bind(
      crypto.randomUUID(),
      fields.target_record_id ?? null,
      fields.target_place_id ?? null,
      fields.submitter_name ?? null,
      fields.organisation ?? null,
      fields.contact ?? null,
      text,
      fields.supporting_url ?? null,
      new Date().toISOString(),
    )
    .run();

  return json({ status: 'received' }, 201);
};
