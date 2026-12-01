/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Feature, LevelDoc, LevelKey, LoadResult } from '../levels';
import { boxFromBbox, lerpBox, pathFromMultiPolygon, prefersReducedMotion, project, type Box } from './geo';

type MapLevel = Exclude<LevelKey, 'site'>;

const AU_BBOX: [number, number, number, number] = [112.5, -44, 154, -10.2];

interface Props {
  level: MapLevel;
  results: Partial<Record<MapLevel, LoadResult>>;
  /** Public land decoded from vector tiles (statewide archive, or the bounded reference-municipality archive). */
  tileFeatures?: Feature[];
  /** Public-map view: parcels shown as UNKNOWN (no published record), not by manager attribute. */
  publicToday?: boolean;
}

/**
 * Australia -> Victoria -> municipality as one continuous camera. The level you came from stays
 * drawn as quiet context, so the transition itself explains the hierarchy. Nothing is drawn for
 * a level that failed its integrity checks; the failure is shown instead.
 */
export function HierarchyMap({ level, results, tileFeatures = [], publicToday = false }: Props) {
  const docs = useMemo(() => {
    const out: Partial<Record<MapLevel, LevelDoc>> = {};
    for (const k of ['australia', 'victoria', 'maroondah'] as const) {
      const r = results[k];
      if (r?.ok) out[k] = r.doc;
    }
    return out;
  }, [results]);

  const targetBox = useMemo<Box>(() => {
    const vic = docs.victoria?.features.find((f) => f.properties.layer === 'jurisdiction');
    const m = results.maroondah;
    if (level === 'australia') return boxFromBbox(AU_BBOX, 0.02, 1.25);
    if (level === 'victoria' && vic) return boxFromBbox([140.9, -39.2, 150.0, -33.9], 0.05, 1.45);
    if (level === 'maroondah' && m?.ok && m.entry.bbox) {
      const [w, s, e, n] = m.entry.bbox;
      return boxFromBbox([w, s, e, n], 0.18, 1.45);
    }
    return boxFromBbox(AU_BBOX, 0.02, 1.25);
  }, [level, docs, results]);

  const [box, setBox] = useState<Box>(targetBox);
  const from = useRef<Box>(targetBox);
  useEffect(() => {
    if (prefersReducedMotion()) { setBox(targetBox); from.current = targetBox; return; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1100);
      const b = lerpBox(a, targetBox, t);
      setBox(b);
      from.current = b;
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [targetBox]);

  const stroke = box[2] / 900; // hairline relative to the current zoom
  const au = docs.australia?.features ?? [];
  const vicFeatures = docs.victoria?.features ?? [];
  const mar = docs.maroondah?.features ?? [];
  const failed = (['australia', 'victoria', 'maroondah'] as const).filter((k) => results[k] && !results[k]!.ok);
  const loading = !results[level];

  return (
    <div className="dm-map" data-level={level}>
      <svg viewBox={box.join(' ')} role="img" aria-label={ARIA[level]} preserveAspectRatio="xMidYMid meet">
        <g className="dm-map-au">
          {au.map((f) => {
            const code = String(f.properties.code);
            const isVic = code === 'VIC';
            return <path key={code} d={pathFromMultiPolygon(f.geometry.coordinates)} className={isVic ? 'dm-juris dm-juris-vic' : 'dm-juris'}
              strokeWidth={stroke * (isVic ? 1.6 : 1)} data-dim={level !== 'australia' ? 'true' : 'false'} />;
          })}
          {level === 'australia' && au.map((f) => {
            const [x, y] = labelPoint(f.geometry.coordinates);
            const code = String(f.properties.code);
            if (code === 'ACT') return null;
            return <text key={`l-${code}`} x={x} y={y} className={code === 'VIC' ? 'dm-label dm-label-vic' : 'dm-label'} fontSize={box[2] / 48}>{code}</text>;
          })}
        </g>
        {level !== 'australia' && (
          <g className="dm-map-vic">
            {vicFeatures.map((f, i) => (
              <path key={i} d={pathFromMultiPolygon(f.geometry.coordinates)} strokeWidth={stroke * 1.4}
                className={f.properties.layer === 'jurisdiction' ? 'dm-vic-outline' : f.properties.layer === 'municipality_locator' ? 'dm-lga-locator' : 'dm-plmgen'}
                data-dim={level === 'maroondah' ? 'true' : 'false'} />
            ))}
            {level === 'victoria' && tileFeatures.map((f, i) => (
              <path key={`t${i}`} d={pathFromMultiPolygon(f.geometry.coordinates)} className="dm-tiled" strokeWidth={stroke * 0.6} />
            ))}
            {level === 'victoria' && results.maroondah?.ok && results.maroondah.entry.bbox && (() => {
              const [w, s, e, n] = results.maroondah.entry.bbox;
              const [x, y] = project((w + e) / 2, (s + n) / 2);
              // Label only what the data supports: without the Vicmap boundary this marks the fetched
              // benchmark extent, which is not the municipality.
              const hasBoundary = !results.maroondah.entry.pending?.includes('vicmap_admin_lga_polygon');
              return <g className="dm-locator"><circle cx={x} cy={y} r={box[2] / 70} strokeWidth={stroke * 2} /><text x={x + box[2] / 45} y={y + box[2] / 160} fontSize={box[2] / 46}>{hasBoundary ? 'Reference municipality' : 'Fetched benchmark extent'}</text></g>;
            })()}
          </g>
        )}
        {level === 'maroondah' && (
          <g className="dm-map-mar">
            {mar.map((f, i) => {
              const layer = String(f.properties.layer);
              const cls = layer === 'municipal_boundary' ? 'dm-lga' : layer === 'fetched_extent' ? 'dm-extent'
                : publicToday ? 'dm-parcel dm-parcel-public-unknown'
                : f.properties.resolution_state === 'ATTRIBUTED_CAVEATED' ? 'dm-parcel dm-parcel-attr' : 'dm-parcel dm-parcel-unres';
              return <path key={i} d={pathFromMultiPolygon(f.geometry.coordinates)} className={cls} strokeWidth={stroke * (layer === 'municipal_boundary' ? 2.2 : 1.2)}>
                {layer === 'public_land_parcel' && <title>{publicToday ? `${f.properties.name ?? 'Unnamed public land'} · No published record: UNKNOWN` : `${f.properties.name ?? 'Unnamed public land'} · ${f.properties.manager_display}`}</title>}
              </path>;
            })}
          </g>
        )}
      </svg>
      {loading && <p className="dm-map-state" role="status">Loading and verifying geometry…</p>}
      {failed.includes(level as never) && (
        <p className="dm-map-state dm-map-failed" role="alert">
          Not drawn: {results[level] && !results[level]!.ok ? (results[level] as { reason: string }).reason : ''}. Substriva shows nothing rather than unverified geometry.
        </p>
      )}
    </div>
  );
}

const ARIA: Record<MapLevel, string> = {
  australia: 'Map of Australia’s states and territories, drawn for navigation only. Victoria is highlighted.',
  victoria: 'Map of Victoria with the location of the reference municipality marked.',
  maroondah: 'Map of the reference municipality: an authoritative Vicmap municipal boundary and the public-land parcels recorded by PLM25.',
};

function labelPoint(coords: number[][][][]): [number, number] {
  // Centroid of the largest outer ring's bounding box: adequate for state labels.
  let best: number[][] = [], bestN = 0;
  for (const poly of coords) if (poly[0].length > bestN) { best = poly[0]; bestN = poly[0].length; }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [lon, lat] of best) { const [x, y] = project(lon, lat); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
