/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * The only way institutional code reaches a remote host. It is not a general URL fetcher.
 *
 *   - https only, default port only, no userinfo, no IP literals, no internal-looking names
 *   - the hostname must be approved for THIS organisation and purpose (org_allowed_hosts)
 *   - redirects are refused (a redirect could point anywhere)
 *   - hard timeout and byte cap; content type checked
 *   - error messages never contain the URL, query string or any credential
 */
import { Refusal, type D1Like } from './identity';

export type HostPurpose = 'GIS' | 'IMAGERY';
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet', '.corp', '.localdomain'];
const BLOCKED_NAMES = new Set(['localhost', 'metadata.google.internal', 'metadata', 'instance-data']);

/** Structural host check, independent of any allow list. */
export function hostIsAcceptable(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h.includes('.') || h.startsWith('.') || h.endsWith('.') || h.includes('..')) return false;
  if (/^[0-9.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return false;     // IPv4 / IPv6 literal
  if (/^0x[0-9a-f]+$/i.test(h) || /^\d+$/.test(h)) return false;                    // integer / hex IP forms
  if (!/^[a-z0-9.-]+$/.test(h)) return false;                                        // no IDN tricks in the pilot
  if (BLOCKED_NAMES.has(h) || BLOCKED_SUFFIXES.some((s) => h.endsWith(s))) return false;
  return true;
}

/** Parse and check a URL before it is stored or fetched. Returns the parsed URL or throws a Refusal. */
export function checkRemoteUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Refusal(422, 'URL_INVALID'); }
  if (u.protocol !== 'https:') throw new Refusal(422, 'URL_HTTPS_REQUIRED');
  if (u.username || u.password) throw new Refusal(422, 'URL_CREDENTIALS_NOT_ALLOWED');
  if (u.port !== '' && u.port !== '443') throw new Refusal(422, 'URL_PORT_NOT_ALLOWED');
  if (!hostIsAcceptable(u.hostname)) throw new Refusal(422, 'URL_HOST_NOT_ALLOWED');
  return u;
}

export async function hostApproved(db: D1Like, organisationId: string, hostname: string, purpose: HostPurpose): Promise<boolean> {
  const row = await db.prepare(
    'SELECT 1 AS ok FROM org_allowed_hosts WHERE organisation_id = ? AND hostname = ? AND purpose = ?',
  ).bind(organisationId, hostname.toLowerCase(), purpose).first();
  return Boolean(row);
}

export async function requireApprovedHost(db: D1Like, organisationId: string, url: URL, purpose: HostPurpose): Promise<void> {
  if (!(await hostApproved(db, organisationId, url.hostname, purpose))) throw new Refusal(403, 'HOST_NOT_APPROVED_FOR_ORGANISATION');
}

export interface FetchLimits { timeoutMs: number; maxBytes: number; accept: RegExp; headers?: Record<string, string> }

/** Fetch with redirect refusal, timeout and byte cap. The URL must already have passed checkRemoteUrl + requireApprovedHost. */
export async function guardedFetch(fetcher: Fetcher, url: string, limits: FetchLimits): Promise<{ bytes: Uint8Array; contentType: string }> {
  checkRemoteUrl(url);                                     // defence in depth: re-check what is about to be fetched
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  let res: Response;
  try {
    res = await fetcher(url, { method: 'GET', redirect: 'manual', signal: controller.signal, headers: limits.headers });
  } catch {
    clearTimeout(timer);
    throw new Refusal(504, controller.signal.aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE');
  }
  try {
    if (res.status >= 300 && res.status < 400) throw new Refusal(502, 'UPSTREAM_REDIRECT_REFUSED');
    if (res.status === 401 || res.status === 403) throw new Refusal(502, 'UPSTREAM_ACCESS_DENIED');
    if (!res.ok) throw new Refusal(502, 'UPSTREAM_HTTP_ERROR', `status ${res.status}`);
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!limits.accept.test(contentType)) throw new Refusal(502, 'UPSTREAM_CONTENT_TYPE');
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > limits.maxBytes) throw new Refusal(502, 'UPSTREAM_TOO_LARGE');
    const reader = res.body?.getReader();
    if (!reader) return { bytes: new Uint8Array(), contentType };
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limits.maxBytes) { await reader.cancel(); throw new Refusal(502, 'UPSTREAM_TOO_LARGE'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
    return { bytes, contentType };
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal(504, controller.signal.aborted ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }
}

export async function guardedFetchJson(fetcher: Fetcher, url: string, limits: Omit<FetchLimits, 'accept'>): Promise<Record<string, unknown>> {
  const { bytes } = await guardedFetch(fetcher, url, { ...limits, accept: /json|text\/plain/ });
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Refusal(502, 'UPSTREAM_MALFORMED_JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Refusal(502, 'UPSTREAM_MALFORMED_JSON');
  const err = (parsed as { error?: { code?: unknown; message?: unknown } }).error;
  if (err) {
    const code = Number(err.code);
    if (code === 498 || code === 499 || code === 401 || code === 403) throw new Refusal(502, 'UPSTREAM_ACCESS_DENIED');
    throw new Refusal(502, 'UPSTREAM_SERVICE_ERROR', String(err.message ?? '').replace(/https?:\/\/\S+/g, '[url]').slice(0, 160));
  }
  return parsed as Record<string, unknown>;
}

// ------------------------------------------------------------------ organisation secrets
/** Deployment-secret prefix an organisation's credentials must use. */
export function orgSecretPrefix(organisationId: string): string {
  return `ORGSECRET_${organisationId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}__`;
}

/** Resolve a credential by secret NAME, refusing any name outside the organisation's own prefix. */
export function resolveOrgSecret(env: Record<string, unknown>, organisationId: string, ref: string | null): string | null {
  if (ref === null) return null;
  if (!ref.startsWith(orgSecretPrefix(organisationId)) || !/^[A-Z0-9_]+$/.test(ref)) throw new Refusal(503, 'CREDENTIAL_REFERENCE_INVALID');
  const raw = env[ref];
  const value = typeof raw === 'string' ? raw.trim() : '';          // a piped secret can carry a trailing CR/LF
  if (value.length === 0) throw new Refusal(503, 'CREDENTIAL_UNAVAILABLE');
  return value;
}
