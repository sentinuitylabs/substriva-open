/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * CSV with coordinates: either two numeric columns (longitude/latitude, or easting/northing) or one WKT column.
 *
 * A CSV carries no coordinate system, so its CRS is always UNDETERMINED and the uploader must declare it.
 * The single exception is EWKT that states the same SRID on every row; that SRID is then the file's own
 * declaration. Values are kept exactly as text: no column is silently re-typed.
 */
import { identifyPrj } from './prj';
import { ImportError, type ParsedFeature, type ParsedLayer } from './model';
import { parseWkt } from './wkt';
import type { PrjResult } from './prj';

export const MAX_CSV_ROWS = 20_000;

export interface CsvTable { header: string[]; rows: string[][]; delimiter: string }

export function parseCsvText(input: string): CsvTable {
  const text = input.replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.search(/\r?\n/) >= 0 ? text.search(/\r?\n/) : text.length);
  const counts = [',', ';', '\t'].map((c) => [c, firstLine.split(c).length] as const).sort((a, b) => b[1] - a[1]);
  const delimiter = counts[0][1] > 1 ? counts[0][0] : ',';
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      if (rows.length > MAX_CSV_ROWS + 1) throw new ImportError(`The CSV has more than ${MAX_CSV_ROWS} rows.`);
    } else field += ch;
  }
  if (quoted) throw new ImportError('The CSV has an unterminated quoted value.');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (rows.length < 2) throw new ImportError('The CSV needs a header row and at least one data row.');
  const header = rows[0].map((h) => h.trim());
  const seen = new Set<string>();
  for (const h of header) {
    if (!h) throw new ImportError('A CSV column has no name.');
    if (seen.has(h)) throw new ImportError(`The CSV has two columns named "${h}".`);
    seen.add(h);
  }
  return { header, rows: rows.slice(1), delimiter };
}

const X_NAMES = /^(lon|long|lng|longitude|x|easting|east|mga_e|e)$/i;
const Y_NAMES = /^(lat|latitude|y|northing|north|mga_n|n)$/i;
const WKT_NAMES = /^(wkt|geom|geometry|the_geom|shape|wkt_geom)$/i;

/** Suggested geometry columns. A suggestion only: the uploader confirms. */
export function suggestCsvGeometry(header: string[]): { mode: 'XY' | 'WKT' | null; x?: string; y?: string; wkt?: string } {
  const wkt = header.find((h) => WKT_NAMES.test(h));
  if (wkt) return { mode: 'WKT', wkt };
  const x = header.find((h) => X_NAMES.test(h));
  const y = header.find((h) => Y_NAMES.test(h));
  return x && y ? { mode: 'XY', x, y } : { mode: null };
}

export interface CsvGeometryChoice { mode: 'XY' | 'WKT'; x?: string; y?: string; wkt?: string }

export function csvToLayer(table: CsvTable, choice: CsvGeometryChoice, layerName = 'CSV'): ParsedLayer {
  const col = (name: string | undefined) => {
    const i = name ? table.header.indexOf(name) : -1;
    if (i < 0) throw new ImportError(`Column "${name ?? ''}" is not in the CSV.`);
    return i;
  };
  const geomCols = choice.mode === 'XY' ? [col(choice.x), col(choice.y)] : [col(choice.wkt)];
  const features: ParsedFeature[] = [];
  const skipped: { index: number; reason: string }[] = [];
  const srids = new Set<number | null>();
  let zm = false;
  table.rows.forEach((r, i) => {
    if (r.length !== table.header.length) { skipped.push({ index: i, reason: `Row has ${r.length} values; the header has ${table.header.length}` }); return; }
    const properties: Record<string, unknown> = {};
    table.header.forEach((h, k) => { if (!geomCols.includes(k)) properties[h] = r[k] === '' ? null : r[k]; });
    if (choice.mode === 'XY') {
      const xs = r[geomCols[0]].trim(), ys = r[geomCols[1]].trim();
      const x = Number(xs), y = Number(ys);
      if (xs === '' || ys === '' || !Number.isFinite(x) || !Number.isFinite(y)) {
        skipped.push({ index: i, reason: 'Coordinate value missing or not a number' }); return;
      }
      features.push({ index: i, geometry: { type: 'Point', coordinates: [x, y] }, properties });
    } else {
      const w = parseWkt(r[geomCols[0]]);
      srids.add(w.srid);
      zm ||= w.hadZM;
      if (!w.geometry) { skipped.push({ index: i, reason: 'WKT missing, EMPTY or malformed' }); return; }
      features.push({ index: i, geometry: w.geometry, properties });
    }
  });
  let crs: PrjResult = { state: 'UNDETERMINED', name: null, reason: 'A CSV does not carry a coordinate system. Declare it.' };
  if (srids.size === 1) {
    const only = [...srids][0];
    if (only !== null) {
      const viaAuth = identifyPrj(`GEOGCS["EWKT SRID",AUTHORITY["EPSG","${only}"]]`);
      crs = viaAuth.state === 'IDENTIFIED' ? { state: 'IDENTIFIED', wkid: only, name: `EWKT SRID=${only}`, basis: 'EPSG_AUTHORITY' } : viaAuth;
    }
  } else if (srids.size > 1) {
    crs = { state: 'UNDETERMINED', name: null, reason: 'Rows state different SRIDs. A layer must use one coordinate system.' };
  }
  const warnings = [`Delimiter: ${table.delimiter === '\t' ? 'tab' : `"${table.delimiter}"`}. Values kept as text.`];
  if (zm) warnings.push('Some WKT carries Z or M values; only horizontal coordinates are kept.');
  return {
    format: 'CSV', layerName,
    fields: table.header.filter((_h, k) => !geomCols.includes(k)).map((name) => ({ name, type: 'text' })),
    features, skipped, crs, warnings,
  };
}
