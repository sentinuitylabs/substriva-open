/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import type { Anomaly, PublicProjection, Site, TrackPoint } from '../engine';
import type { HistoryEntry } from '../scenario';

export type PlanMode = 'site' | 'capture' | 'anomaly' | 'review' | 'public' | 'history';

interface Props {
  site: Site;
  segments?: TrackPoint[][];
  anomalies?: Anomaly[];
  excluded?: number[];
  projection?: PublicProjection | null;
  mode: PlanMode;
  history?: readonly HistoryEntry[];
  staffView?: boolean;
}

const PAD = 26;
const MIN_Y = -34;

/**
 * The synthetic site in its own local metre grid. It is deliberately not placed on the map:
 * a demo site drawn over Maroondah would read as a real reserve.
 */
export function SitePlan({ site, segments = [], anomalies = [], excluded = [], projection = null, mode, history = [], staffView = false }: Props) {
  const xs = site.boundary.map((p) => p[0]);
  const ys = site.boundary.map((p) => p[1]);
  const maxX = Math.max(...xs) + PAD, maxY = Math.max(...ys) + PAD, minX = Math.min(...xs) - PAD, minY = Math.min(MIN_Y, Math.min(...ys) - PAD);
  const W = maxX - minX, H = maxY - minY;
  const X = (x: number) => x - minX;
  const Y = (y: number) => maxY - y;
  const flagged = new Set(anomalies.flatMap((a) => a.pointIndexes));
  const jumpIdx = new Set(anomalies.find((a) => a.kind === 'JUMP')?.pointIndexes ?? []);
  const showTrack = mode === 'capture' || mode === 'anomaly' || mode === 'review';
  let idx = 0;
  const boundary = site.boundary.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ');

  return (
    <div className="dm-plan">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={planAria(mode, segments, anomalies, projection)}>
        <defs>
          <pattern id="dm-grid" width="25" height="25" patternUnits="userSpaceOnUse" x={X(0) % 25} y={Y(0) % 25}>
            <path d="M25 0H0V25" className="dm-grid-line" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="url(#dm-grid)" />
        <text x={W / 2} y={H / 2 + 6} className="dm-watermark" textAnchor="middle">SYNTHETIC · NOT A REAL PLACE</text>
        {projection?.geometryMode !== 'none' && <polygon points={boundary} className="dm-site" />}
        {mode === 'history' && history.filter((h) => staffView || h.visibility === 'public').map((h, i) => {
          const pts = h.area.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ');
          const [cx, cy] = h.marker ?? [h.area.reduce((a, p) => a + p[0], 0) / h.area.length, h.area.reduce((a, p) => a + p[1], 0) / h.area.length];
          const n = history.indexOf(h) + 1;
          return (
            <g key={h.id} className={`dm-hist ${h.current ? 'dm-hist-now' : ''} ${h.visibility === 'restricted' ? 'dm-hist-restricted' : ''} ${h.basis === 'Observation' ? 'dm-hist-obs' : ''}`}>
              <polygon points={pts} />
              {!h.current && <><circle cx={X(cx)} cy={Y(cy)} r={8} /><text x={X(cx)} y={Y(cy) + 3.5} textAnchor="middle">{n}</text></>}
              {h.current && i >= 0 && <text x={X(h.area[3][0]) + 4} y={Y(h.area[3][1]) + 12} textAnchor="start" className="dm-hist-now-label">{n} · today</text>}
            </g>
          );
        })}
        {mode === 'public' && projection?.cells?.map(([cx, cy]) => (
          <rect key={`${cx},${cy}`} x={X(cx)} y={Y(cy + 25)} width={25} height={25} className="dm-cell" />
        ))}
        {showTrack && segments.map((seg, si) => {
          const start = idx;
          idx += seg.length;
          const kept = seg.map((p, i) => ({ p, n: start + i }));
          const clean = mode === 'review' ? kept.filter((k) => !excluded.includes(k.n)) : kept;
          return (
            <g key={si}>
              <polyline points={clean.map(({ p }) => `${X(p.x)},${Y(p.y)}`).join(' ')} className="dm-track" />
              {mode !== 'capture' && kept.filter((k) => flagged.has(k.n)).map(({ p, n }) => (
                <g key={n} className={excluded.includes(n) && mode === 'review' ? 'dm-flag dm-flag-excluded' : 'dm-flag'}>
                  <circle cx={X(p.x)} cy={Y(p.y)} r={p.accuracyM} className="dm-acc" />
                  <circle cx={X(p.x)} cy={Y(p.y)} r={3.2} className="dm-flag-pt" />
                </g>
              ))}
              {mode !== 'capture' && kept.filter((k) => jumpIdx.has(k.n) && k.n > start).map(({ p, n }) => {
                const q = seg[n - start - 1];
                return <line key={`j${n}`} x1={X(q.x)} y1={Y(q.y)} x2={X(p.x)} y2={Y(p.y)} className="dm-jump" />;
              })}
            </g>
          );
        })}
        {showTrack && (() => {
          const last = segments.flat().at(-1);
          return last ? <circle cx={X(last.x)} cy={Y(last.y)} r={4} className="dm-head" /> : null;
        })()}
        <g transform={`translate(${W - 40}, 20)`} className="dm-north" aria-hidden="true"><path d="M0 14 L6 0 L12 14 L6 10 Z" /><text x="6" y="26" textAnchor="middle">N</text></g>
        <g transform={`translate(12, ${H - 14})`} className="dm-scale" aria-hidden="true">
          <line x1="0" y1="0" x2="50" y2="0" /><line x1="0" y1="-4" x2="0" y2="4" /><line x1="50" y1="-4" x2="50" y2="4" />
          <text x="25" y="-6" textAnchor="middle">50 m</text>
        </g>
      </svg>
    </div>
  );
}

function planAria(mode: PlanMode, segments: TrackPoint[][], anomalies: Anomaly[], p: PublicProjection | null): string {
  const n = segments.flat().length;
  switch (mode) {
    case 'site': return 'Plan of the synthetic demo site in a local metre grid. Not a real place.';
    case 'capture': return `Capture in progress on the synthetic site: ${n} points recorded in ${segments.length} segment(s).`;
    case 'anomaly': return `Captured track with ${anomalies.length} anomaly signals highlighted.`;
    case 'review': return 'Reviewed track with the anomalous fixes excluded.';
    case 'history': return 'Site history on the synthetic site: earlier treatment and observation areas by visit. Not a real place.';
    case 'public': return p?.geometryMode === 'generalised' ? `Public preview: work area generalised to ${p.cells?.length ?? 0} cells of 25 metres.` : `Public preview: ${p?.geometryMode === 'site_only' ? 'site outline only' : 'no geometry'} for a sensitive site.`;
  }
}
