/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DATA_MODE?: string;
  readonly VITE_BASEMAP_TILE_URL?: string;
  readonly VITE_BASEMAP_ATTRIBUTION?: string;
  readonly VITE_CORRECTIONS_ENDPOINT_ENABLED?: string;
  readonly VITE_CONTACT_EMAIL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __SUBSTRIVA_BUILD__: {
  version: string; commit: string; commitShort: string; dirty: boolean; sourceTime: string; dataMode: string;
};
interface ImportMetaEnv { readonly VITE_PILOT_CONTACT_EMAIL?: string }
interface ImportMetaEnv {
  readonly VITE_OPERATOR_ENTITY?: string;
  readonly VITE_OPERATOR_ABN?: string;
  readonly VITE_PRIVACY_CONTACT_EMAIL?: string;
  readonly VITE_SECURITY_CONTACT_EMAIL?: string;
}
