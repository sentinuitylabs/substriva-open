/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Identify the CRS a shapefile .prj (or any WKT1 / ESRI WKT string) DECLARES.
 *
 * The result is a wkid only when the text is unambiguous and internally consistent. Otherwise the uploader must
 * declare the CRS themselves. Nothing is inferred from coordinate values. Specifically refused:
 *   - AGD66 / AGD84 and Vicgrid66 (different datum and false northing; the 1990s Victorian trap)
 *   - text naming both GDA94 and GDA2020
 *   - an MGA zone whose central meridian contradicts the zone number
 *   - an EPSG authority code that contradicts the projection name
 */
import { DECLARABLE_UPLOAD_WKIDS } from '../spatial/project';

export type PrjResult =
  | { state: 'IDENTIFIED'; wkid: number; name: string; basis: 'EPSG_AUTHORITY_AND_NAME' | 'EPSG_AUTHORITY' | 'NAME_AND_PARAMETERS' }
  | { state: 'UNDETERMINED'; name: string | null; reason: string };

const topName = (wkt: string) => /^\s*(PROJCS|GEOGCS|PROJCRS|GEOGCRS|GEODCRS)\s*\[\s*"([^"]*)"/i.exec(wkt);

/** The AUTHORITY / ID that belongs to the top-level object: the last one before the final closing bracket. */
function topAuthority(wkt: string): number | null {
  const all = [...wkt.matchAll(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/gi)];
  if (all.length === 0) return null;
  const last = all[all.length - 1];
  const tail = wkt.slice((last.index ?? 0) + last[0].length).replace(/\s/g, '');
  return /^\]+$/.test(tail) ? Number(last[1]) : null;
}

const param = (wkt: string, name: RegExp): number | null => {
  for (const m of wkt.matchAll(/PARAMETER\s*\[\s*"([^"]+)"\s*,\s*(-?[\d.]+(?:e-?\d+)?)\s*\]/gi)) {
    if (name.test(m[1])) return Number(m[2]);
  }
  return null;
};

function datumOf(wkt: string): 'GDA2020' | 'GDA94' | 'WGS84' | 'AGD' | 'AMBIGUOUS' | null {
  const g2020 = /GDA[_ ]?2020|Geocentric[_ ]Datum[_ ]of[_ ]Australia[_ ]2020/i.test(wkt);
  const g94 = /GDA[_ ]?(19)?94\b|GDA_1994|Geocentric[_ ]Datum[_ ]of[_ ]Australia[_ ]1994/i.test(wkt);
  const agd = /\bAGD|Australian[_ ]Geodetic[_ ]Datum|Vicgrid[_ ]?66/i.test(wkt);
  const wgs = /WGS[_ ]?(19)?84/i.test(wkt);
  if (agd) return 'AGD';
  if (g2020 && g94) return 'AMBIGUOUS';
  if (g2020) return 'GDA2020';
  if (g94) return 'GDA94';
  if (wgs) return 'WGS84';
  return null;
}

function fromName(wkt: string, kind: string): { wkid: number } | { reason: string } {
  const datum = datumOf(wkt);
  if (datum === 'AGD') return { reason: 'The file declares AGD66/AGD84 (or Vicgrid66). Substriva does not transform AGD; convert to GDA2020 first.' };
  if (datum === 'AMBIGUOUS') return { reason: 'The file names both GDA94 and GDA2020.' };
  if (!datum) return { reason: 'The file does not name a datum Substriva recognises.' };
  const projected = /^PROJ/i.test(kind);
  if (!projected) return { wkid: datum === 'GDA2020' ? 7844 : datum === 'GDA94' ? 4283 : 4326 };
  const zone = /MGA[_ ]?(?:zone)?[_ ]?(\d{2})/i.exec(wkt);
  if (zone) {
    const z = Number(zone[1]);
    if (datum === 'WGS84') return { reason: 'MGA is defined on GDA94 or GDA2020, but the file names WGS 84.' };
    const cm = param(wkt, /central[_ ]meridian|longitude[_ ]of[_ ]natural[_ ]origin/i);
    if (cm !== null && Math.abs(cm - (6 * z - 183)) > 1e-6) return { reason: `MGA zone ${z} in the name, but central meridian ${cm} in the parameters.` };
    const fn = param(wkt, /false[_ ]northing/i);
    if (fn !== null && Math.abs(fn - 10_000_000) > 1e-3) return { reason: `MGA zone ${z} in the name, but false northing ${fn}.` };
    if (datum === 'GDA2020' && z >= 46 && z <= 59) return { wkid: 7800 + z };
    if (datum === 'GDA94' && z >= 48 && z <= 58) return { wkid: 28300 + z };
    return { reason: `MGA zone ${z} is outside the supported range.` };
  }
  if (/vic[_ ]?grid/i.test(wkt)) {
    if (datum === 'WGS84') return { reason: 'Vicgrid is defined on GDA94 or GDA2020, but the file names WGS 84.' };
    const fnv = param(wkt, /false[_ ]northing|northing[_ ]at[_ ]false[_ ]origin/i);
    if (fnv !== null && Math.abs(fnv - 2_500_000) > 1e-3) return { reason: `Vicgrid with false northing ${fnv} is not GDA94/GDA2020 Vicgrid.` };
    return { wkid: datum === 'GDA2020' ? 7899 : 3111 };
  }
  if (/Mercator[_ ]Auxiliary[_ ]Sphere|Pseudo[- _]Mercator|Web[_ ]Mercator/i.test(wkt)) return { wkid: 3857 };
  return { reason: 'The projection named in the file is not one Substriva supports for upload.' };
}

export function identifyPrj(text: string | null | undefined): PrjResult {
  if (!text || !text.trim()) return { state: 'UNDETERMINED', name: null, reason: 'No .prj file was included.' };
  const wkt = text.trim().slice(0, 20_000);
  const head = topName(wkt);
  if (!head) return { state: 'UNDETERMINED', name: null, reason: 'The .prj is not WKT Substriva can read.' };
  const name = head[2];
  const byName = fromName(wkt, head[1]);
  const auth = topAuthority(wkt);
  if (auth !== null) {
    if (!DECLARABLE_UPLOAD_WKIDS.includes(auth)) return { state: 'UNDETERMINED', name, reason: `The file declares EPSG:${auth}, which is not supported for upload.` };
    if ('wkid' in byName && byName.wkid !== auth) {
      return { state: 'UNDETERMINED', name, reason: `The file's EPSG code (${auth}) contradicts its name (EPSG:${byName.wkid}).` };
    }
    if ('reason' in byName && /AGD|both GDA94/.test(byName.reason)) return { state: 'UNDETERMINED', name, reason: byName.reason };
    return { state: 'IDENTIFIED', wkid: auth, name, basis: 'wkid' in byName ? 'EPSG_AUTHORITY_AND_NAME' : 'EPSG_AUTHORITY' };
  }
  if ('wkid' in byName) return { state: 'IDENTIFIED', wkid: byName.wkid, name, basis: 'NAME_AND_PARAMETERS' };
  return { state: 'UNDETERMINED', name, reason: byName.reason };
}
