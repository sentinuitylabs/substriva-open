/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Display resolution vs source resolution. Software zoom never adds ground detail; this module decides
 * when the viewer must say so. Pinned by tests/imagery.test.ts.
 */
const M_PER_PX_Z0 = 156543.03392804097; // Web Mercator, 256 px tiles, at the equator

/** Ground metres covered by one CSS pixel at a Web Mercator zoom and latitude. */
export function groundResolution(zoom: number, latDeg: number): number {
  return (M_PER_PX_Z0 * Math.cos((latDeg * Math.PI) / 180)) / 2 ** zoom;
}

/** Highest whole zoom at which one screen pixel still covers at least one source pixel. */
export function nativeZoomForGsd(gsdM: number, latDeg: number): number {
  return Math.max(0, Math.floor(Math.log2((M_PER_PX_Z0 * Math.cos((latDeg * Math.PI) / 180)) / gsdM)));
}

export type ResolutionStatus =
  | { kind: 'WITHIN_NATIVE'; screenM: number; gsdM: number }
  | { kind: 'ENLARGED'; screenM: number; gsdM: number; factor: number }
  | { kind: 'TILES_STRETCHED'; screenM: number; gsdM: number | null; tileMaxZoom: number }
  | { kind: 'GSD_NOT_STATED'; screenM: number };

/**
 * TILES_STRETCHED: the browser is enlarging the provider's deepest tiles (zoom beyond tile_max_zoom).
 * ENLARGED: tiles are still native-zoom but one screen pixel is smaller than one source pixel.
 * GSD_NOT_STATED: the provider gave no resolution, so enlargement cannot be assessed (and is said so).
 */
export function resolutionStatus(zoom: number, latDeg: number, gsdM: number | null, tileMaxZoom: number): ResolutionStatus {
  const screenM = groundResolution(zoom, latDeg);
  if (zoom > tileMaxZoom) return { kind: 'TILES_STRETCHED', screenM, gsdM, tileMaxZoom };
  if (gsdM === null) return { kind: 'GSD_NOT_STATED', screenM };
  if (screenM < gsdM * 0.98) return { kind: 'ENLARGED', screenM, gsdM, factor: gsdM / screenM };
  return { kind: 'WITHIN_NATIVE', screenM, gsdM };
}

export function formatMetres(m: number): string {
  if (m < 1) return `${Math.round(m * 1000) / 10} cm`;
  if (m < 100) return `${Math.round(m * 10) / 10} m`;
  return `${Math.round(m)} m`;
}

export function resolutionMessage(s: ResolutionStatus): { tone: 'ok' | 'warn' | 'unknown'; text: string } {
  switch (s.kind) {
    case 'WITHIN_NATIVE':
      return { tone: 'ok', text: `Screen ${formatMetres(s.screenM)}/px · source ${formatMetres(s.gsdM)}/px. Within native resolution.` };
    case 'ENLARGED':
      return { tone: 'warn', text: `Enlarged ${s.factor.toFixed(1)}× beyond the source's ${formatMetres(s.gsdM)} pixels. No additional ground detail exists at this zoom.` };
    case 'TILES_STRETCHED':
      return { tone: 'warn', text: `Beyond the provider's deepest tiles (zoom ${s.tileMaxZoom}). The browser is stretching pixels; no additional ground detail exists.` };
    case 'GSD_NOT_STATED':
      return { tone: 'unknown', text: `Screen ${formatMetres(s.screenM)}/px. The provider did not state native resolution, so enlargement cannot be assessed.` };
  }
}
