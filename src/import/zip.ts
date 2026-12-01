/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Minimal, bounded ZIP reader for zipped shapefiles. Runs in the browser (and Node 22 in tests).
 *
 * Reads the central directory, then each entry's local header. Supports STORED (0) and DEFLATE (8) via the
 * platform DecompressionStream. Refuses: encryption, ZIP64, more than MAX_ENTRIES entries, and any entry or total
 * whose inflated size would exceed the caps (checked against the declared size AND while inflating, so a lying
 * header cannot become a zip bomb). Nothing is ever written to disk.
 */
export const MAX_ENTRIES = 256;
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 128 * 1024 * 1024;

export class ZipError extends Error {}

export interface ZipEntry { name: string; method: number; compressedSize: number; size: number; offset: number }

const u16 = (d: DataView, o: number) => d.getUint16(o, true);
const u32 = (d: DataView, o: number) => d.getUint32(o, true);

export function listEntries(bytes: Uint8Array): ZipEntry[] {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (u32(d, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('Not a zip file (no end-of-central-directory record).');
  const count = u16(d, eocd + 10);
  const cdSize = u32(d, eocd + 12);
  const cdOffset = u32(d, eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ZipError('ZIP64 archives are not supported.');
  if (count > MAX_ENTRIES) throw new ZipError(`The archive has ${count} entries; at most ${MAX_ENTRIES} are accepted.`);
  if (cdOffset + cdSize > bytes.length) throw new ZipError('The zip central directory is truncated.');
  const out: ZipEntry[] = [];
  let p = cdOffset;
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (u32(d, p) !== 0x02014b50) throw new ZipError('The zip central directory is corrupt.');
    const flags = u16(d, p + 8);
    const method = u16(d, p + 10);
    const compressedSize = u32(d, p + 20);
    const size = u32(d, p + 24);
    const nameLen = u16(d, p + 28), extraLen = u16(d, p + 30), commentLen = u16(d, p + 32);
    const offset = u32(d, p + 42);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (flags & 0x1) throw new ZipError(`"${name}" is encrypted; encrypted archives are not accepted.`);
    if (compressedSize === 0xffffffff || size === 0xffffffff) throw new ZipError('ZIP64 entries are not supported.');
    out.push({ name, method, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const total = out.reduce((n, e) => n + e.size, 0);
  if (total > MAX_TOTAL_BYTES) throw new ZipError('The archive would inflate beyond the size Substriva accepts.');
  return out;
}

async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); throw new ZipError('An entry inflates beyond its declared size.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}

export async function readEntry(bytes: Uint8Array, e: ZipEntry): Promise<Uint8Array> {
  if (e.size > MAX_ENTRY_BYTES) throw new ZipError(`"${e.name}" is larger than Substriva accepts.`);
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (u32(d, e.offset) !== 0x04034b50) throw new ZipError(`"${e.name}" has a corrupt local header.`);
  const start = e.offset + 30 + u16(d, e.offset + 26) + u16(d, e.offset + 28);
  const data = bytes.subarray(start, start + e.compressedSize);
  if (data.length !== e.compressedSize) throw new ZipError(`"${e.name}" is truncated.`);
  if (e.method === 0) return data;
  if (e.method === 8) return inflateRaw(data, e.size);
  throw new ZipError(`"${e.name}" uses an unsupported compression method (${e.method}).`);
}

/** Read every entry whose name matches, keyed by name. */
export async function readMatching(bytes: Uint8Array, test: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const e of listEntries(bytes)) {
    if (e.name.endsWith('/') || e.name.startsWith('__MACOSX/') || !test(e.name)) continue;
    out.set(e.name, await readEntry(bytes, e));
  }
  return out;
}
