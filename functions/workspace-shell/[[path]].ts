/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// The workspace shell is a static asset that /app serves only after handleAppGate has verified the Access token
// (functions/app/[[path]].ts fetches it through env.ASSETS, which does not pass through Functions).
// Requested directly, it would be served by the CDN without the gate, the workspace CSP or noindex. Security pass,
// 11 Oct 2026: direct requests are refused here so the only route to the shell is the gated one.
import { workspaceShellDirectRefusal } from '../../src/institution/appGate';

export const onRequest = () => workspaceShellDirectRefusal();
