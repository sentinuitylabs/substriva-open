/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * ESRI Shapefile reader (.shp + .dbf, with .prj and .cpg when present), from a zip.
 *
 * Geometry types: Point, MultiPoint, PolyLine, Polygon and their Z / M variants (Z and M are not kept; that is
 * stated in the warnings). MultiPatch is refused. Polygon rings are grouped by orientation and containment, exactly
 * as for ArcGIS REST geometry. Null shapes and records flagged deleted in the .dbf are reported as skipped.
 */
import { esriToGeoJson, validateGeoJsonGeometry, type Geometry } from '../spatial/geometry';
import { identifyPrj } from './prj';
import { ImportError, type ParsedFeature, type ParsedLayer, type SourceField } from './model';
import { readMatching } from './zip';

const ext = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase();
const base = (n: string) => n.slice(0, n.lastIndexOf('.')).toLowerCase();

/** Names of the shapefile layers inside a zip (one per .shp). */
export function shapefileLayers(names: string[]): string[] {
  return names.filter((n) => ext(n) === 'shp' && !n.startsWith('__MACOSX/')).map((n) => n.slice(0, n.lastIndexOf('.')));
}

function readShp(bytes: Uint8Array): { geometries: (Geometry | null | 'UNREADABLE')[]; dims: Set<string> } {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 100 || d.getInt32(0, false) !== 9994) throw new ImportError('The .shp file is not a shapefile.');
  const fileType = d.getInt32(32, true);
  if (fileType === 31) throw new ImportError('MultiPatch shapefiles are not supported.');
  const geometries: (Geometry | null | 'UNREADABLE')[] = [];
  const dims = new Set<string>();
  let p = 100;
  while (p + 8 <= bytes.length) {
    const contentBytes = d.getInt32(p + 4, false) * 2;
    const r = p + 8;
    if (r + contentBytes > bytes.length || contentBytes < 4) throw new ImportError('The .shp file is truncated.');
    const type = d.getInt32(r, true);
    const xy = (o: number): [number, number] => [d.getFloat64(o, true), d.getFloat64(o + 8, true)];
    let g: Geometry | null | 'UNREADABLE' = null;
    if (type === 0) g = null;
    else if (type === 1 || type === 11 || type === 21) {
      const [x, y] = xy(r + 4);
      g = esriToGeoJson({ x, y });
      if (type !== 1) dims.add(type === 11 ? 'Z' : 'M');
    } else if (type === 8 || type === 18 || type === 28) {
      const n = d.getInt32(r + 36, true);
      const pts = Array.from({ length: n }, (_, i) => xy(r + 40 + i * 16));
      g = esriToGeoJson({ points: pts });
      if (type !== 8) dims.add(type === 18 ? 'Z' : 'M');
    } else if ([3, 5, 13, 15, 23, 25].includes(type)) {
      const numParts = d.getInt32(r + 36, true);
      const numPoints = d.getInt32(r + 40, true);
      const partsAt = r + 44;
      const ptsAt = partsAt + numParts * 4;
      if (numParts < 1 || numPoints < 1 || ptsAt + numPoints * 16 > r + contentBytes) throw new ImportError('A .shp record is malformed.');
      const starts = Array.from({ length: numParts }, (_, i) => d.getInt32(partsAt + i * 4, true));
      const parts = starts.map((s, i) => Array.from({ length: (i + 1 < numParts ? starts[i + 1] : numPoints) - s }, (_, k) => xy(ptsAt + (s + k) * 16)));
      const polygon = type === 5 || type === 15 || type === 25;
      g = esriToGeoJson(polygon ? { rings: parts } : { paths: parts });
      // A ring set with no clockwise outer ring (typically a self-intersecting "bow-tie", whose signed area is
      // about zero) cannot be grouped by orientation. Keep it exactly as written, first ring as the shell, so the
      // feature is not lost; validation then flags the self-intersection for the officer.
      if (!g && polygon) { g = validateGeoJsonGeometry({ type: 'Polygon', coordinates: parts }); if (g) dims.add('UNGROUPED_RINGS'); }
      if (type > 5) dims.add(type >= 23 ? 'M' : 'Z');
    } else throw new ImportError(`Shape type ${type} is not supported.`);
    geometries.push(type !== 0 && g === null ? 'UNREADABLE' : g);
    p = r + contentBytes;
  }
  return { geometries, dims };
}

function decoderFor(cpg: string | null): { decode: (b: Uint8Array) => string; label: string } {
  const c = (cpg ?? '').trim().toUpperCase();
  if (/UTF-?8/.test(c)) return { decode: (b) => new TextDecoder('utf-8').decode(b), label: 'UTF-8 (.cpg)' };
  if (/1252|ANSI|LATIN1|8859/.test(c)) return { decode: (b) => new TextDecoder('windows-1252').decode(b), label: `${c} (.cpg)` };
  return {
    decode: (b) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); } },
    label: cpg ? `unrecognised .cpg "${c}"; read as UTF-8, falling back to Windows-1252` : 'no .cpg; read as UTF-8, falling back to Windows-1252',
  };
}

function readDbf(bytes: Uint8Array, decode: (b: Uint8Array) => string): { fields: SourceField[]; rows: (Record<string, unknown> | null)[] } {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33) throw new ImportError('The .dbf file is truncated.');
  const count = d.getUint32(4, true);
  const headerLen = d.getUint16(8, true);
  const recordLen = d.getUint16(10, true);
  const defs: { name: string; type: string; len: number; off: number }[] = [];
  let off = 1;
  for (let p = 32; p + 32 <= headerLen && bytes[p] !== 0x0d; p += 32) {
    let end = p;
    while (end < p + 11 && bytes[end] !== 0) end++;
    const name = decode(bytes.subarray(p, end)).trim();
    const type = String.fromCharCode(bytes[p + 11]);
    const len = bytes[p + 16];
    defs.push({ name, type, len, off });
    off += len;
  }
  if (headerLen + count * recordLen > bytes.length + 1) throw new ImportError('The .dbf file is truncated.');
  const rows: (Record<string, unknown> | null)[] = [];
  for (let i = 0; i < count; i++) {
    const r = headerLen + i * recordLen;
    if (bytes[r] === 0x2a) { rows.push(null); continue; }        // '*' deleted
    const row: Record<string, unknown> = {};
    for (const f of defs) {
      const raw = decode(bytes.subarray(r + f.off, r + f.off + f.len)).trim();
      if (f.type === 'N' || f.type === 'F') row[f.name] = raw === '' || /^\*+$/.test(raw) ? null : Number(raw);
      else if (f.type === 'L') row[f.name] = /^[TtYy]$/.test(raw) ? true : /^[FfNn]$/.test(raw) ? false : null;
      else if (f.type === 'D') row[f.name] = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw || null;
      else row[f.name] = raw === '' ? null : raw;
    }
    rows.push(row);
  }
  const typeName: Record<string, string> = { C: 'text', N: 'number', F: 'number', L: 'boolean', D: 'date' };
  return { fields: defs.map((f) => ({ name: f.name, type: typeName[f.type] ?? `dbf:${f.type}` })), rows };
}

export async function readShapefileZip(zip: Uint8Array, layer?: string): Promise<ParsedLayer> {
  const files = await readMatching(zip, (n) => ['shp', 'shx', 'dbf', 'prj', 'cpg'].includes(ext(n)));
  const layers = shapefileLayers([...files.keys()]);
  if (layers.length === 0) throw new ImportError('The zip contains no .shp file.');
  const chosen = layer ?? (layers.length === 1 ? layers[0] : null);
  if (!chosen) throw new ImportError(`The zip contains ${layers.length} shapefiles; choose one.`);
  const find = (e: string) => [...files.entries()].find(([n]) => base(n) === chosen.toLowerCase() && ext(n) === e)?.[1] ?? null;
  const shp = find('shp');
  const dbf = find('dbf');
  if (!shp) throw new ImportError(`No .shp for "${chosen}".`);
  if (!dbf) throw new ImportError(`"${chosen}" has no .dbf, so its attributes cannot be read. Include the .dbf.`);
  const prjBytes = find('prj');
  const cpgBytes = find('cpg');
  const enc = decoderFor(cpgBytes ? new TextDecoder().decode(cpgBytes) : null);
  const { geometries, dims } = readShp(shp);
  const { fields, rows } = readDbf(dbf, enc.decode);
  if (rows.length !== geometries.length) {
    throw new ImportError(`The .shp has ${geometries.length} shapes but the .dbf has ${rows.length} records; the files do not belong together.`);
  }
  const features: ParsedFeature[] = [];
  const skipped: { index: number; reason: string }[] = [];
  geometries.forEach((g, i) => {
    const row = rows[i];
    if (row === null) skipped.push({ index: i, reason: 'Record is marked deleted in the .dbf' });
    else if (g === null) skipped.push({ index: i, reason: 'Null shape (the record has no geometry)' });
    else if (g === 'UNREADABLE') skipped.push({ index: i, reason: 'Shape could not be read (for example a polygon with no clockwise outer ring)' });
    else features.push({ index: i, geometry: g, properties: row });
  });
  const warnings = [`Attribute encoding: ${enc.label}.`];
  const zm = [...dims].filter((x) => x === 'Z' || x === 'M');
  if (zm.length) warnings.push(`The file carries ${zm.join(' and ')} values; only horizontal coordinates are kept.`);
  if (dims.has('UNGROUPED_RINGS')) warnings.push('Some polygons have no clockwise outer ring (often self-intersecting); they were kept as written and are flagged in validation.');
  if (!files.has(`${chosen}.shx`) && !find('shx')) warnings.push('No .shx index was included (not needed to read the file).');
  return {
    format: 'SHAPEFILE', layerName: chosen.split('/').pop() ?? chosen, fields, features, skipped,
    crs: identifyPrj(prjBytes ? new TextDecoder().decode(prjBytes) : null), warnings,
  };
}
