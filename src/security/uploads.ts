/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Server-side checks for anonymous community uploads. The browser's declared MIME type and its
 * claim that a derivative is "metadata-stripped" are never trusted: both are checked on bytes.
 */
export type ImageKind = 'jpeg' | 'png' | 'webp' | 'heic';

export function sniffImage(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return 'png';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)$/.test(ascii(8, 12))) return 'heic';
  return null;
}

/**
 * Walk the JPEG header segments up to start-of-scan.
 *   METADATA  - an APP1 (EXIF / XMP, may hold GPS), APP13 (IPTC / Photoshop, may hold place names and creator) or
 *               COM (free-text comment) segment is present, or any other APPn the browser re-encode never produces
 *   MALFORMED - the segment structure cannot be followed, so the file cannot be shown to be clean
 *   CLEAN     - only APP0 (JFIF), APP2 (ICC profile), APP14 (Adobe) and image-coding segments
 * Security pass, 11 Oct 2026: the previous walker returned "no metadata" for a structure it could not follow,
 * which let a crafted file pass with EXIF after a deliberately broken segment.
 */
export type JpegHeaderState = 'CLEAN' | 'METADATA' | 'MALFORMED';
const ALLOWED_APP = new Set([0xe0, 0xe2, 0xee]);

export function scanJpegHeaders(bytes: Uint8Array): JpegHeaderState {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 'MALFORMED';
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return 'MALFORMED';
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; }             // fill byte
    if (marker === 0xda) return 'CLEAN';                   // start of scan: header segments are over
    if (marker === 0xd9) return 'MALFORMED';               // end of image before any scan
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) return 'MALFORMED';
    if (marker === 0xfe) return 'METADATA';                // COM
    if (marker >= 0xe0 && marker <= 0xef && !ALLOWED_APP.has(marker)) return 'METADATA';
    i += 2 + len;
  }
  return 'MALFORMED';
}

/** True unless the header segments can be followed to the image data and carry no metadata segment. */
export function jpegHasMetadata(bytes: Uint8Array): boolean {
  return scanJpegHeaders(bytes) !== 'CLEAN';
}

export type DerivativeVerdict = { ok: true } | { ok: false; reason: 'NOT_JPEG' | 'METADATA_PRESENT' | 'MALFORMED' | 'TOO_LARGE' };

export function checkPublicDerivative(bytes: Uint8Array, maxBytes = 2_000_000): DerivativeVerdict {
  if (bytes.length > maxBytes) return { ok: false, reason: 'TOO_LARGE' };
  if (sniffImage(bytes) !== 'jpeg') return { ok: false, reason: 'NOT_JPEG' };
  const state = scanJpegHeaders(bytes);
  if (state === 'METADATA') return { ok: false, reason: 'METADATA_PRESENT' };
  if (state === 'MALFORMED') return { ok: false, reason: 'MALFORMED' };
  return { ok: true };
}

/** Cloudflare Turnstile server-side verification. Missing secret fails closed. */
export async function verifyTurnstile(token: string | null, secret: string | undefined, ip: string | null,
                                      fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!secret || !token) return false;
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const res = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  if (!res.ok) return false;
  const out = (await res.json()) as { success?: boolean };
  return out.success === true;
}
