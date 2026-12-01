/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { AuthorityLayer, ConnectionView, FeaturePage, ImageryView, Selection, SiteView, SourceFeature } from './types';
import { apiGet, explain } from './api';

/** Geometry classes are styled so they can never be confused (brief: A operational, B authoritative, C public). */
export const STYLE = {
  council: { color: '#00b3d6', weight: 2, fillColor: '#00b3d6', fillOpacity: 0.12 } as L.PathOptions,
  councilLinked: { color: '#3ddc84', weight: 3, fillColor: '#3ddc84', fillOpacity: 0.16 } as L.PathOptions,
  authority: { color: '#e0b84f', weight: 1.5, dashArray: '6 4', fillColor: '#e0b84f', fillOpacity: 0.05 } as L.PathOptions,
  operational: { color: '#3ddc84', weight: 3, fillColor: '#3ddc84', fillOpacity: 0.2 } as L.PathOptions,
  selected: { color: '#ffffff', weight: 4 } as L.PathOptions,
  /** Import preview: not yet stored. Orange and dashed so it can never be read as a committed layer. */
  preview: { color: '#ff8c42', weight: 2.5, dashArray: '5 4', fillColor: '#ff8c42', fillOpacity: 0.12 } as L.PathOptions,
  previewFlagged: { color: '#ff4d4d', weight: 3, dashArray: '2 3', fillColor: '#ff4d4d', fillOpacity: 0.18 } as L.PathOptions,
  /** Cadastral reference boundary from a parcel search. */
  parcel: { color: '#ffffff', weight: 2.5, dashArray: '1 5', lineCap: 'round', fillOpacity: 0 } as L.PathOptions,
};

export const MIN_FEATURE_ZOOM = 15;

export interface LayerState {
  imageryId: string | null;
  imageryOpacity: number;
  connections: Record<string, boolean>;
  authority: Record<string, boolean>;
  sites: boolean;
}

export interface ConnectionStatus { state: 'idle' | 'zoom' | 'loading' | 'ok' | 'error'; message: string; count: number; truncated: boolean; rejected: number }

interface Props {
  bbox: [number, number, number, number] | null;
  imagery: ImageryView[];
  connections: ConnectionView[];
  authority: AuthorityLayer[];
  sites: SiteView[];
  layers: LayerState;
  linkedKeys: Set<string>;
  onSelect: (s: Selection) => void;
  onView: (zoom: number, lat: number, bounds: L.LatLngBounds) => void;
  onConnectionStatus: (id: string, s: ConnectionStatus) => void;
  onFeatures: (id: string, features: SourceFeature[]) => void;
  mapRef: React.MutableRefObject<L.Map | null>;
  /** Import preview (GeoJSON in GDA2020 / WGS 84 lon/lat), or null. */
  preview?: GeoJSON.FeatureCollection | null;
  /** A parcel boundary to outline, or null. */
  parcel?: GeoJSON.Geometry | null;
}

export function WorkspaceMap(props: Props) {
  const node = useRef<HTMLDivElement | null>(null);
  const imageryLayer = useRef<L.TileLayer | null>(null);
  const connLayers = useRef<Record<string, L.GeoJSON>>({});
  const authLayers = useRef<Record<string, L.GeoJSON>>({});
  const siteLayer = useRef<L.GeoJSON | null>(null);
  const selectedPath = useRef<L.Path | null>(null);
  const previewLayer = useRef<L.GeoJSON | null>(null);
  const parcelLayer = useRef<L.GeoJSON | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const highlight = (layer: L.Layer) => {
    if (selectedPath.current && (selectedPath.current as unknown as { _restore?: L.PathOptions })._restore) {
      selectedPath.current.setStyle((selectedPath.current as unknown as { _restore: L.PathOptions })._restore);
    }
    if (layer instanceof L.Path) {
      (layer as unknown as { _restore?: L.PathOptions })._restore = { ...layer.options };
      layer.setStyle(STYLE.selected);
      layer.bringToFront();
      selectedPath.current = layer;
    }
  };

  // ---------------------------------------------------------------- map
  useEffect(() => {
    if (!node.current) return;
    const map = L.map(node.current, { zoomControl: true, maxZoom: 23, minZoom: 5, zoomSnap: 1, attributionControl: true });
    map.attributionControl.setPrefix(false);
    L.control.scale({ metric: true, imperial: false, maxWidth: 160 }).addTo(map);
    props.mapRef.current = map;
    const b = latest.current.bbox;
    if (b) map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { padding: [24, 24] });
    else map.setView([-37.8136, 144.9631], 10);
    const report = () => latest.current.onView(map.getZoom(), map.getCenter().lat, map.getBounds());
    map.on('moveend zoomend', report);
    report();
    return () => { props.mapRef.current = null; map.remove(); };
  }, []);

  // ---------------------------------------------------------------- imagery
  useEffect(() => {
    const map = props.mapRef.current;
    if (!map) return;
    imageryLayer.current?.remove();
    imageryLayer.current = null;
    const src = props.imagery.find((i) => i.id === props.layers.imageryId);
    if (!src) return;
    const attribution = `${src.attribution}${src.test_fixture ? ' · SYNTHETIC TEST IMAGERY' : ''}`;
    const options: L.TileLayerOptions = {
      minNativeZoom: src.tile_min_zoom, maxNativeZoom: src.tile_max_zoom, maxZoom: 23, attribution,
      opacity: props.layers.imageryOpacity, crossOrigin: src.delivery === 'PUBLIC_DIRECT' ? 'anonymous' : undefined,
    };
    if (src.coverage) options.bounds = L.latLngBounds([src.coverage[1], src.coverage[0]], [src.coverage[3], src.coverage[2]]);
    imageryLayer.current = L.tileLayer(src.tile_url, options).addTo(map);
    imageryLayer.current.bringToBack();
  }, [props.imagery, props.layers.imageryId, props.mapRef]);

  useEffect(() => { imageryLayer.current?.setOpacity(props.layers.imageryOpacity); }, [props.layers.imageryOpacity]);

  // ---------------------------------------------------------------- authority (static, B)
  useEffect(() => {
    const map = props.mapRef.current;
    if (!map) return;
    let cancelled = false;
    for (const layer of props.authority) {
      const on = props.layers.authority[layer.id];
      const existing = authLayers.current[layer.id];
      if (!on) { existing?.remove(); continue; }
      if (existing) { existing.addTo(map); continue; }
      fetch(layer.url, { credentials: 'same-origin' }).then((r) => (r.ok ? (r.json() as Promise<GeoJSON.FeatureCollection>) : Promise.reject(new Error(String(r.status)))))
        .then((fc: GeoJSON.FeatureCollection) => {
          if (cancelled || !latest.current.layers.authority[layer.id]) return;
          const gj = L.geoJSON(fc, {
            style: () => STYLE.authority,
            onEachFeature: (f, l) => {
              l.on('click', (e) => { L.DomEvent.stopPropagation(e); highlight(l); latest.current.onSelect({ kind: 'authority', layer, properties: (f.properties ?? {}) as Record<string, unknown> }); });
            },
          });
          authLayers.current[layer.id] = gj;
          gj.addTo(map);
          gj.bringToBack();
          imageryLayer.current?.bringToBack();
        }).catch(() => { /* panel shows the layer as unavailable via absence; never fabricated */ });
    }
    return () => { cancelled = true; };
  }, [props.authority, props.layers.authority, props.mapRef]);

  // ---------------------------------------------------------------- operational site geometry (A)
  useEffect(() => {
    const map = props.mapRef.current;
    if (!map) return;
    siteLayer.current?.remove();
    siteLayer.current = null;
    if (!props.layers.sites) return;
    const fc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: props.sites.flatMap((s) => s.geometries.map((g) => ({
      type: 'Feature', geometry: g.geojson, properties: { site_id: s.site_id, geometry_id: g.geometry_id } } as GeoJSON.Feature))) };
    siteLayer.current = L.geoJSON(fc, {
      style: () => STYLE.operational,
      onEachFeature: (f, l) => l.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        const site = latest.current.sites.find((s) => s.site_id === f.properties?.site_id);
        const geometry = site?.geometries.find((g) => g.geometry_id === f.properties?.geometry_id);
        if (site && geometry) { highlight(l); latest.current.onSelect({ kind: 'site', site, geometry }); }
      }),
    }).addTo(map);
  }, [props.sites, props.layers.sites, props.mapRef]);

  // ---------------------------------------------------------------- council connections (B), viewport loaded
  useEffect(() => {
    const map = props.mapRef.current;
    if (!map) return;
    const gens: Record<string, number> = {};
    let disposed = false;
    const load = () => {
      for (const conn of latest.current.connections) {
        const on = latest.current.layers.connections[conn.id];
        if (!on) { connLayers.current[conn.id]?.remove(); latest.current.onConnectionStatus(conn.id, { state: 'idle', message: 'Hidden', count: 0, truncated: false, rejected: 0 }); continue; }
        if (map.getZoom() < MIN_FEATURE_ZOOM) {
          latest.current.onConnectionStatus(conn.id, { state: 'zoom', message: `Zoom in to level ${MIN_FEATURE_ZOOM} or closer to load`, count: 0, truncated: false, rejected: 0 });
          continue;
        }
        const b = map.getBounds();
        const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((v) => v.toFixed(6)).join(',');
        const gen = (gens[conn.id] = (gens[conn.id] ?? 0) + 1);
        latest.current.onConnectionStatus(conn.id, { state: 'loading', message: 'Loading…', count: 0, truncated: false, rejected: 0 });
        apiGet<FeaturePage>(`/api/institution/connections/${encodeURIComponent(conn.id)}/features?bbox=${bbox}`)
          .then((page) => {
            if (disposed || gen !== gens[conn.id] || !latest.current.layers.connections[conn.id]) return;   // a newer view superseded this one
            connLayers.current[conn.id]?.remove();
            const fc = { type: 'FeatureCollection', features: page.features } as unknown as GeoJSON.FeatureCollection;
            const gj = L.geoJSON(fc, {
              style: (f) => {
                const sf = f as unknown as SourceFeature;
                return latest.current.linkedKeys.has(`${sf.substriva.connection_id}:${sf.substriva.source_feature_id}`) ? STYLE.councilLinked : STYLE.council;
              },
              pointToLayer: (_f, ll) => L.circleMarker(ll, { radius: 6 }),
              onEachFeature: (f, l) => l.on('click', (e) => {
                L.DomEvent.stopPropagation(e);
                highlight(l);
                latest.current.onSelect({ kind: 'council', feature: f as unknown as SourceFeature, connection: conn });
              }),
            }).addTo(map);
            connLayers.current[conn.id] = gj;
            latest.current.onFeatures(conn.id, page.features);
            latest.current.onConnectionStatus(conn.id, {
              state: 'ok', count: page.features.length, truncated: page.truncated, rejected: page.rejected_geometries,
              message: `${page.features.length} feature${page.features.length === 1 ? '' : 's'} in view${page.truncated ? ' (more exist: zoom in)' : ''}${page.rejected_geometries ? ` · ${page.rejected_geometries} rejected as malformed or outside Australia` : ''}`,
            });
          })
          .catch((e) => latest.current.onConnectionStatus(conn.id, { state: 'error', message: explain(e), count: 0, truncated: false, rejected: 0 }));
      }
    };
    load();
    map.on('moveend', load);
    return () => { map.off('moveend', load); disposed = true; };
  }, [props.connections, props.layers.connections, props.linkedKeys, props.mapRef]);

  // ---------------------------------------------------------------- import preview (not stored)
  useEffect(() => {
    const map = props.mapRef.current;
    if (!map) return;
    previewLayer.current?.remove();
    previewLayer.current = null;
    if (!props.preview || props.preview.features.length === 0) return;
    previewLayer.current = L.geoJSON(props.preview, {
      style: (f) => (String(f?.properties?.__flags ?? '') ? STYLE.previewFlagged : STYLE.preview),
      pointToLayer: (_f, ll) => L.circleMarker(ll, { radius: 6 }),
      interactive: false,
    }).addTo(map);
    const b = previewLayer.current.getBounds();
    if (b.isValid()) map.fitBounds(b, { maxZoom: 20, padding: [40, 40] });
  }, [props.preview, props.mapRef]);

  // ---------------------------------------------------------------- parcel reference outline
  useEffect(() => {
    const map = props.mapRef.current;
    if (!map) return;
    parcelLayer.current?.remove();
    parcelLayer.current = null;
    if (!props.parcel) return;
    parcelLayer.current = L.geoJSON(props.parcel as GeoJSON.Geometry, { style: () => STYLE.parcel, interactive: false }).addTo(map);
    const b = parcelLayer.current.getBounds();
    if (b.isValid()) map.fitBounds(b, { maxZoom: 20, padding: [60, 60] });
  }, [props.parcel, props.mapRef]);

  return <div className="ws-map" ref={node} role="application" aria-label="Organisation workspace map" />;
}
