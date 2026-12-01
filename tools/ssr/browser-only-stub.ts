/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Stand-in for browser-only map libraries (leaflet, pmtiles) during build-time pre-rendering.
 * Map code runs only in effects, which never execute on the server, so nothing here is ever called while rendering.
 * If something is called, it throws: a pre-render must never silently draw a fake map.
 */
const fail = () => { throw new Error('browser-only library used during pre-render'); };
const stub: Record<string, unknown> = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : k === 'default' ? stub : fail) });
export default stub;
export const PMTiles = fail;
