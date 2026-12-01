/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import L from 'leaflet';

export interface ClientBasemapSource {
  id: string;
  label: string;
  tileUrl: string;
  attribution: string;
  minNativeZoom?: number;
  maxNativeZoom?: number;
  maxZoom?: number;
  opacity?: number;
}

function numberFromEnv(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function envBasemapSource(): ClientBasemapSource | null {
  const tileUrl = import.meta.env.VITE_BASEMAP_TILE_URL?.trim();

  if (!tileUrl) return null;

  return {
    id: import.meta.env.VITE_BASEMAP_ID?.trim() || 'configured-basemap',
    label: import.meta.env.VITE_BASEMAP_LABEL?.trim() || 'Map context',
    tileUrl,
    attribution: import.meta.env.VITE_BASEMAP_ATTRIBUTION?.trim() || '',
    minNativeZoom: numberFromEnv(import.meta.env.VITE_BASEMAP_MIN_NATIVE_ZOOM),
    maxNativeZoom: numberFromEnv(import.meta.env.VITE_BASEMAP_MAX_NATIVE_ZOOM),
    maxZoom: numberFromEnv(import.meta.env.VITE_BASEMAP_MAX_ZOOM) ?? 22,
    opacity: numberFromEnv(import.meta.env.VITE_BASEMAP_OPACITY) ?? 1,
  };
}

export function addBasemapLayer(
  map: L.Map,
  source: ClientBasemapSource | null,
): L.TileLayer | null {
  if (!source) return null;

  const layer = L.tileLayer(source.tileUrl, {
    attribution: source.attribution,
    minNativeZoom: source.minNativeZoom,
    maxNativeZoom: source.maxNativeZoom,
    maxZoom: source.maxZoom,
    opacity: source.opacity,
  });

  layer.addTo(map);
  layer.bringToBack();

  return layer;
}
