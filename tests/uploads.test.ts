/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { checkPublicDerivative, jpegHasMetadata, sniffImage, verifyTurnstile } from '../src/security/uploads';

const jpeg = (...segments: number[][]) => new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0, 2, 0xff, 0xd9]);
const app0 = [0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46];
const app1 = [0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00];

describe('upload checks', () => {
  it('sniffs by bytes, not by declared type', () => {
    expect(sniffImage(jpeg(app0))).toBe('jpeg');
    expect(sniffImage(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
  });
  it('rejects a derivative that still carries EXIF', () => {
    expect(jpegHasMetadata(jpeg(app0, app1))).toBe(true);
    expect(checkPublicDerivative(jpeg(app0, app1))).toEqual({ ok: false, reason: 'METADATA_PRESENT' });
    expect(checkPublicDerivative(jpeg(app0))).toEqual({ ok: true });
  });
  it('fails closed on Turnstile without a secret or token', async () => {
    expect(await verifyTurnstile('t', undefined, null)).toBe(false);
    expect(await verifyTurnstile(null, 's', null)).toBe(false);
    const ok = (async () => new Response(JSON.stringify({ success: true }))) as unknown as typeof fetch;
    expect(await verifyTurnstile('t', 's', '1.2.3.4', ok)).toBe(true);
  });
});
