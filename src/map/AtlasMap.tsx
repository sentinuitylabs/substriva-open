/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBasemapLayer, envBasemapSource } from './imagery';
import { communityPopupContent, textElement } from './safeContent';

type AtlasProps = {
  name: string;
  manager_display: string;
  manager_confidence: string;
  resolution_state: 'ATTRIBUTED_CAVEATED' | 'SPECIFIC_MANAGER_UNRESOLVED' | 'UNRESOLVED';
  lga_context: string;
  land_category: string;
  land_subcategory?: string;
  tenure_or_act?: string;
  precision_wording: string;
  source_version_date: string | null;
  source_feature_id: string;
  source_manager_group?: string;
  source_manager_specific?: string;
  source_ref?: string;
  area_ha?: number;
  limitations: string[];
};

type AtlasFeature = GeoJSON.Feature<GeoJSON.MultiPolygon | GeoJSON.Polygon, AtlasProps>;
type AtlasCollection = GeoJSON.FeatureCollection<GeoJSON.MultiPolygon | GeoJSON.Polygon, AtlasProps> & {
  substriva_meta?: { attribution?: string; retrieved_at?: string; feature_count?: number; precision_wording?: string };
};

function styleFor(feature?: AtlasFeature): L.PathOptions {
  const state = feature?.properties.resolution_state;
  if (state === 'ATTRIBUTED_CAVEATED') return { color: '#55b7c9', weight: 1.25, fillColor: '#55b7c9', fillOpacity: 0.16 };
  if (state === 'SPECIFIC_MANAGER_UNRESOLVED') return { color: '#bda368', weight: 1.15, fillColor: '#bda368', fillOpacity: 0.1, dashArray: '4 3' };
  return { color: '#71807c', weight: 1, fillColor: '#71807c', fillOpacity: 0.07, dashArray: '2 4' };
}

function displayDate(value: string | null) {
  if (!value) return 'not supplied';
  return value.slice(0, 10);
}

export function AtlasMap() {
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const communityLayerRef = useRef<L.LayerGroup | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [summary, setSummary] = useState('Loading public-land geometry…');
  const [selected, setSelected] = useState<AtlasProps | null>(null);
  const [meta, setMeta] = useState<AtlasCollection['substriva_meta']>();
  const [communityEnabled, setCommunityEnabled] = useState(false);
  const [communityCount, setCommunityCount] = useState(0);

  useEffect(() => {
    const node = nodeRef.current;
    if (!node) return;

    const map = L.map(node, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, preferCanvas: true });
    addBasemapLayer(map, envBasemapSource());
    mapRef.current = map;
    map.attributionControl.setPrefix(false);
    let disposed = false;
    let layer: L.GeoJSON | null = null;

    fetch('/atlas/eastern_benchmark.geojson')
      .then(async (response) => {
        if (!response.ok) throw new Error(`Atlas layer HTTP ${response.status}`);
        return response.json() as Promise<AtlasCollection>;
      })
      .then((collection) => {
        if (disposed) return;
        setMeta(collection.substriva_meta);
        layer = L.geoJSON(collection as GeoJSON.GeoJsonObject, {
          style: (feature) => styleFor(feature as AtlasFeature),
          onEachFeature: (rawFeature, leafletLayer) => {
            const feature = rawFeature as AtlasFeature;
            leafletLayer.bindTooltip(textElement(document, feature.properties.name, 'Unnamed area'), { sticky: true, direction: 'top' });
            leafletLayer.on('click', () => setSelected(feature.properties));
          },
        }).addTo(map);
        const bounds = layer.getBounds();
        if (bounds.isValid()) map.fitBounds(bounds.pad(0.06), { padding: [18, 18] });
        const count = collection.features.length;
        setSummary(`${count} PLM25 public-land polygons loaded. Select a polygon to inspect what the source establishes and what it does not.`);
        setStatus('ready');
        requestAnimationFrame(() => map.invalidateSize());
      })
      .catch((error: unknown) => {
        if (disposed) return;
        console.error(error);
        setSummary('The Manager Atlas layer could not be loaded. The evidence index remains available; no map state should be inferred from this failure.');
        setStatus('error');
        map.setView([-37.76, 145.25], 11);
      });

    return () => { disposed = true; communityLayerRef.current?.remove(); mapRef.current = null; map.remove(); };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    communityLayerRef.current?.remove();
    communityLayerRef.current = null;
    setCommunityCount(0);
    if (!communityEnabled) return;

    let cancelled = false;
    fetch('/api/community-evidence-public')
      .then(async (response) => response.ok ? response.json() : { observations: [] })
      .then((data) => {
        const payload = data as {
          observations?: Array<{
            id: string
            public_lat: number
            public_lng: number
            place_description?: string
            public_summary?: string
            signage_state?: string
            resolution_status?: string
          }>
        }
        if (cancelled || !mapRef.current) return;
        const group = L.layerGroup();
        for (const observation of payload.observations ?? []) {
          if (!Number.isFinite(observation.public_lat) || !Number.isFinite(observation.public_lng)) continue;
          const resolved = observation.resolution_status === 'RESOLVED';
          const marker = L.circleMarker([observation.public_lat, observation.public_lng], {
            radius: 6,
            color: resolved ? '#6d9b7f' : '#bda368',
            weight: 2,
            fillColor: resolved ? '#6d9b7f' : '#bda368',
            fillOpacity: resolved ? 0.45 : 0.2,
          });
          marker.bindPopup(communityPopupContent(document, observation));
          marker.addTo(group);
        }
        group.addTo(mapRef.current!);
        communityLayerRef.current = group;
        setCommunityCount((payload.observations ?? []).length);
      })
      .catch(() => setCommunityCount(0));

    return () => { cancelled = true; };
  }, [communityEnabled]);

  return (
    <div className="map-frame atlas-frame">
      <div className="atlas-map-toolbar" aria-live="polite">
        <span className={`atlas-map-status atlas-map-status-${status}`}>{status === 'ready' ? 'REAL PLM25 GEOMETRY' : status.toUpperCase()}</span>
        <span>{summary}</span>
        <label className="community-layer-control"><input type="checkbox" checked={communityEnabled} onChange={(event) => setCommunityEnabled(event.target.checked)} /> Community evidence · {communityEnabled ? `${communityCount} reviewed` : 'off'}</label>
      </div>
      <div className="atlas-workbench">
        <div className="map-canvas atlas-map-canvas" ref={nodeRef} role="application" aria-label="Manager Atlas eastern benchmark map" />
        <aside className="atlas-inspector" aria-live="polite">
          {selected ? (
            <>
              <div className="atlas-inspector-head"><span className="research-kicker">PARCEL INSPECTOR</span><h3>{selected.name}</h3><span className={`evidence-pill ${selected.resolution_state === 'ATTRIBUTED_CAVEATED' ? 'atlas-resolved' : 'evidence-open'}`}>{selected.resolution_state.replaceAll('_', ' ')}</span></div>
              <dl>
                <div><dt>Land manager</dt><dd>{selected.manager_display || 'Unresolved'}</dd></div>
                <div><dt>PLM25 manager field</dt><dd>{selected.source_manager_specific || selected.source_manager_group || 'not supplied'}</dd></div>
                <div><dt>Municipality</dt><dd>{selected.lga_context || 'not supplied'} <small>context only — not used to infer management</small></dd></div>
                <div><dt>Land category</dt><dd>{selected.land_category || 'not supplied'}{selected.land_subcategory ? ` · ${selected.land_subcategory}` : ''}</dd></div>
                <div><dt>Tenure / Act</dt><dd>{selected.tenure_or_act || 'not supplied'}</dd></div>
                <div><dt>Source version</dt><dd>{displayDate(selected.source_version_date)}</dd></div>
                <div><dt>Source feature</dt><dd>{selected.source_feature_id}</dd></div>
                <div><dt>Boundary basis</dt><dd>{selected.precision_wording}</dd></div>
                <div><dt>Treatment record</dt><dd>Not established by this Atlas layer.</dd></div>
                <div><dt>Dog access rules</dt><dd>Not loaded in this benchmark.</dd></div>
              </dl>
              <p className="atlas-inspector-caveat">This inspector separates source-backed fields from fields that are still unresolved. It does not classify treatment, contamination, condition or safety.</p>
            </>
          ) : (
            <div className="atlas-inspector-empty"><span className="research-kicker">PARCEL INSPECTOR</span><h3>Select a polygon.</h3><p>The inspector will show manager evidence, municipality context, land category, source version and explicit unknowns.</p></div>
          )}
        </aside>
      </div>
      <div className="atlas-legend" aria-label="Manager resolution legend">
        <span><i className="atlas-key atlas-key-caveated" />Manager named in PLM25 — check required</span>
        <span><i className="atlas-key atlas-key-category" />Category only — specific manager unresolved</span>
        <span><i className="atlas-key atlas-key-unresolved" />Manager unresolved</span>
        <span><i className="atlas-key" style={{ background: '#bda368' }} />Reviewed community evidence — unresolved</span>
        <span><i className="atlas-key" style={{ background: '#6d9b7f' }} />Authority response / resolution attached</span>
      </div>
      <p className="map-note">Geometry is from Victoria&apos;s PLM25 public-land dataset at its published 1:25,000 source scale. Positional accuracy in metres is not asserted. LGA is context only and never determines the manager. Colour represents resolution state, not treatment, contamination, condition or safety. {meta?.retrieved_at ? `Snapshot retrieved ${meta.retrieved_at.slice(0, 10)}.` : ''}</p>
    </div>
  );
}
