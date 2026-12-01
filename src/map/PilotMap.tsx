/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { addBasemapLayer, envBasemapSource } from './imagery';
import type { Place } from '../evidence/types';
import { dataset, recordsForPlace } from '../evidence/dataset';
import { textElement } from './safeContent';

/**
 * The pilot map.
 *
 * No basemap tiles are loaded by default. That is a deliberate constraint, not
 * a gap: an aerial or street basemap under these polygons would imply parcel
 * precision the dataset does not have, and would invite reading the map as a
 * survey. Supplying VITE_BASEMAP_TILE_URL adds one, and whoever does that takes
 * on the job of checking the geometry is precise enough to deserve it.
 *
 * Deliberately absent, and must stay absent:
 *   - heatmaps or graduated colour implying chemical load
 *   - any safe/unsafe classification
 *   - any point-level fungal or species observation
 */

/** Colour encodes whether we have looked and what we found. Never condition. */
function styleForPlace(place: Place): L.PathOptions {
  if (place.coverage_status === 'NOT_YET_COVERED') {
    return { color: '#33403d', weight: 1, fillColor: '#141a19', fillOpacity: 0.5, dashArray: '3 4' };
  }
  const hasRecords = recordsForPlace(place.id).length > 0;
  return hasRecords
    ? { color: '#4fb3c8', weight: 1.5, fillColor: '#4fb3c8', fillOpacity: 0.16 }
    : { color: '#64726e', weight: 1, fillColor: '#64726e', fillOpacity: 0.08 };
}

export function PilotMap({ places }: { places: Place[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    const map = L.map(node, {
      zoomControl: true,
      attributionControl: Boolean(envBasemapSource()),
      scrollWheelZoom: false,
    });

    addBasemapLayer(map, envBasemapSource());

    const bounds = L.latLngBounds(dataset.pilot.bounds[0], dataset.pilot.bounds[1]);

    L.rectangle(bounds, {
      color: '#5a6b66',
      weight: 1,
      dashArray: '2 6',
      fill: false,
      interactive: false,
    }).addTo(map);

    const withGeometry = places.filter((p) => p.public_geometry !== null);

    for (const place of withGeometry) {
      const layer = L.geoJSON(place.public_geometry as GeoJSON.Polygon, {
        style: styleForPlace(place),
      });
      layer.bindTooltip(textElement(document, place.canonical_name, 'Unnamed place'), { direction: 'top', sticky: true });
      layer.on('click', () => navigate(`/place/${place.slug}`));
      layer.on('keydown', (event) => {
        const original = (event as unknown as { originalEvent?: KeyboardEvent }).originalEvent;
        if (original?.key === 'Enter') navigate(`/place/${place.slug}`);
      });
      layer.addTo(map);
    }

    if (withGeometry.length > 0) {
      const group = L.featureGroup(
        withGeometry.map((p) => L.geoJSON(p.public_geometry as GeoJSON.Polygon)),
      );
      map.fitBounds(group.getBounds().pad(0.2));
    } else {
      map.fitBounds(bounds, { padding: [24, 24] });
    }

    return () => {
      map.remove();
    };
  }, [places, navigate]);

  const withGeometryCount = places.filter((p) => p.public_geometry !== null).length;

  return (
    <div className="map-frame">
      <div className="map-canvas-wrap">
        <div className="map-canvas" ref={containerRef} role="application" aria-label="Pilot area map" />
        {withGeometryCount === 0 && (
          <div className="map-empty" role="status">
            <strong>No place geometry published yet.</strong>
            <p>
              The dashed outline is the pilot corridor extent. No place polygons are drawn
              because none have been reviewed and published. An empty map here means our place
              layer is empty, not that the corridor is unmanaged or untreated.
            </p>
          </div>
        )}
      </div>
      <p className="map-note">
        Boundaries are coarse. They show roughly which area a record refers to, not a surveyed
        parcel edge. Colour shows whether we have checked a place and whether we found anything, and
        nothing else.
      </p>
    </div>
  );
}
