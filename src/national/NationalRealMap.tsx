/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef } from 'react';
import type { Map as LeafletMap, CircleMarker } from 'leaflet';
import 'leaflet/dist/leaflet.css';

export type NationalMapJurisdiction =
  | 'ACT'
  | 'NSW'
  | 'NT'
  | 'QLD'
  | 'SA'
  | 'TAS'
  | 'VIC'
  | 'WA';

const CENTRES: Record<NationalMapJurisdiction, [number, number]> = {
  ACT: [-35.28, 149.13],
  NSW: [-32.6, 147.0],
  NT: [-19.5, 133.5],
  QLD: [-22.5, 144.5],
  SA: [-30.0, 135.0],
  TAS: [-42.0, 146.5],
  VIC: [-37.1, 144.6],
  WA: [-26.0, 121.5],
};

const LABELS: Record<NationalMapJurisdiction, string> = {
  ACT: 'Australian Capital Territory',
  NSW: 'New South Wales',
  NT: 'Northern Territory',
  QLD: 'Queensland',
  SA: 'South Australia',
  TAS: 'Tasmania',
  VIC: 'Victoria',
  WA: 'Western Australia',
};

const ORDER: NationalMapJurisdiction[] = [
  'WA',
  'NT',
  'SA',
  'QLD',
  'NSW',
  'ACT',
  'VIC',
  'TAS',
];

interface Props {
  selected: NationalMapJurisdiction | null;
  onSelect: (code: NationalMapJurisdiction) => void;
}

export function NationalRealMap({ selected, onSelect }: Props) {
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<Map<NationalMapJurisdiction, CircleMarker>>(new Map());
  const onSelectRef = useRef(onSelect);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    const node = nodeRef.current;
    if (!node) return;

    let disposed = false;
    let map: LeafletMap | null = null;

    void Promise.all([
      import('leaflet'),
      import('../map/imagery'),
    ])
      .then(([leafletModule, imageryModule]) => {
        if (disposed || !nodeRef.current) return;

        const L = leafletModule.default;
        const { addBasemapLayer, envBasemapSource } = imageryModule;

        map = L.map(nodeRef.current, {
          zoomControl: true,
          attributionControl: true,
          scrollWheelZoom: true,
          minZoom: 3,
          maxZoom: 22,
          preferCanvas: true,
        });

        mapRef.current = map;

        addBasemapLayer(map, envBasemapSource());

        map.attributionControl.setPrefix(false);
        map.setView([-27.2, 133.4], 4);

        const markers = new Map<NationalMapJurisdiction, CircleMarker>();

        ORDER.forEach((code) => {
          const marker = L.circleMarker(CENTRES[code], {
            radius: code === 'VIC' ? 10 : 8,
            weight: 2,
            color: code === 'VIC' ? '#9945FF' : '#F4F6F9',
            fillColor: code === 'VIC' ? '#9945FF' : '#08090A',
            fillOpacity: 0.9,
          });

          marker.bindTooltip(LABELS[code], {
            permanent: false,
            direction: 'top',
          });

          marker.on('click', () => {
            onSelectRef.current(code);
          });

          marker.addTo(map!);
          markers.set(code, marker);
        });

        markerRef.current = markers;

        requestAnimationFrame(() => {
          map?.invalidateSize();
        });
      })
      .catch((error: unknown) => {
        console.error('National map failed to initialise', error);
      });

    return () => {
      disposed = true;
      markerRef.current.clear();

      if (map) {
        map.remove();
      }

      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selected) {
      map.flyTo([-27.2, 133.4], 4, { duration: 0.8 });
      return;
    }

    map.flyTo(
      CENTRES[selected],
      selected === 'VIC' ? 7 : 6,
      { duration: 0.8 },
    );
  }, [selected]);

  function choose(code: NationalMapJurisdiction) {
    onSelect(code);

    const map = mapRef.current;
    if (!map) return;

    map.flyTo(
      CENTRES[code],
      code === 'VIC' ? 7 : 6,
      { duration: 0.8 },
    );
  }

  return (
    <div className="national-map-shell">
      <div
        className="national-map-keyboard-controls"
        aria-label="Select a state or territory on the Australia map"
      >
        {ORDER.map((code) => (
          <button
            key={code}
            type="button"
            role="button"
            tabIndex={0}
            className={`na-state national-map-state-control${selected === code ? ' is-selected' : ''}`}
            aria-label={`${LABELS[code]} - focus map`}
            aria-pressed={selected === code}
            onClick={() => choose(code)}
          >
            {code}
          </button>
        ))}
      </div>

      <div
        ref={nodeRef}
        className="national-real-map"
        role="application"
        aria-label="Interactive map of Australia. Use the state controls or pan and zoom the map."
      />
    </div>
  );
}
