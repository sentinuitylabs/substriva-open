/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Leaflet and the PLM25 atlas map load only when a page actually shows the map (performance pass, 11 Oct 2026).
 * Before this, Leaflet was bundled into the entry script that every page downloads. The fallback reserves the
 * map's space so nothing shifts when it arrives, and is what the pre-rendered HTML shows.
 */
import { lazy, Suspense } from 'react';

const AtlasMapImpl = lazy(() => import('./AtlasMap').then((m) => ({ default: m.AtlasMap })));

export function AtlasMap() {
  return (
    <Suspense fallback={<div className="map-frame atlas-frame atlas-map-pending" role="status" aria-live="polite"><div className="atlas-map-toolbar"><span className="atlas-map-status atlas-map-status-loading">LOADING</span><span>Loading public-land geometry…</span></div></div>}>
      <AtlasMapImpl />
    </Suspense>
  );
}
