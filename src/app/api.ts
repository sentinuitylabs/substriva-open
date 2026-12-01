/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/** Same-origin calls to the institutional API. The Access cookie rides along; no token is handled here. */
export interface IdentityReference { issuer: string; subject: string; email: string | null }
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail?: string,
              readonly identityReference?: IdentityReference) { super(code); }
}

async function parse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({})) as { error?: string; detail?: string; identity_reference?: IdentityReference };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `HTTP_${res.status}`, data.detail, data.identity_reference);
  return data as T;
}

export const apiGet = <T>(path: string) =>
  fetch(path, { credentials: 'same-origin', headers: { accept: 'application/json' } }).then((r) => parse<T>(r));

export const apiPost = <T>(path: string, body: unknown) =>
  fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify(body) }).then((r) => parse<T>(r));

/** Plain-language meaning of the refusal codes an officer can meet. Unknown codes are shown as-is. */
export const EXPLAIN: Record<string, string> = {
  ACCESS_TOKEN_MISSING: 'You are not signed in. Use "Land manager sign in" again.',
  ACCESS_TOKEN_EXPIRED: 'Your sign-in has expired. Sign in again.',
  UNKNOWN_PRINCIPAL: 'Your sign-in worked, but this identity is not linked to an organisation in Substriva. Ask Substriva to add you.',
  NOT_A_MANAGED_IDENTITY: 'This account uses a retired sign-in method. Ask Substriva to move it to your organisation sign-in.',
  MEMBERSHIP_NOT_ACTIVE: 'Your membership is not active. Ask your organisation administrator.',
  ORGANISATION_SUSPENDED: 'Your organisation workspace is suspended.',
  EXTERNAL_CONFIGURATION_REQUIRED: 'Sign-in is not configured on this deployment yet. Nothing is shown until it is.',
  BBOX_TOO_LARGE: 'Zoom in to load features from this source.',
  HOST_NOT_APPROVED_FOR_ORGANISATION: 'That host has not been approved for your organisation. Substriva approves hosts with you before a connection can be added.',
  SOURCE_CRS_UNRECOGNISED: 'The layer does not declare a coordinate system Substriva recognises, so it was not added. Substriva does not guess datums.',
  SOURCE_IGNORED_REQUESTED_CRS: 'The service returned a different coordinate system from the one requested. Nothing was drawn rather than risk misplacing it.',
  UPSTREAM_ACCESS_DENIED: 'The source refused access. Its credential may have expired or been revoked.',
  UPSTREAM_TIMEOUT: 'The source did not respond in time.',
  UPSTREAM_REDIRECT_REFUSED: 'The source tried to redirect elsewhere; Substriva does not follow redirects from remote GIS hosts.',
  CAPABILITY_REQUIRED: 'Your role does not allow this action.',
  RATE_LIMITED: 'Too many requests in a short time. Wait a few seconds and try again.',
  RATE_LIMITER_UNAVAILABLE: 'This deployment requires request limits and they are not configured. Nothing is shown until they are.',
  ENVIRONMENT_MISMATCH: 'This deployment is connected to the wrong database for its environment, so it has stopped rather than show or change data.',
};
export const explain = (e: unknown) => (e instanceof ApiError ? `${EXPLAIN[e.code] ?? e.code}${e.detail && !EXPLAIN[e.code] ? ` (${e.detail})` : ''}` : 'The request could not be completed.');
