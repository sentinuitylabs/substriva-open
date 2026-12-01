/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Integration flags for the land-manager entry point. APPLY_INTEGRATION.ps1 regenerates this file
 * from what the production checkout actually contains; it is never hand-edited in production.
 *
 * HAS_STEWARDSHIP_ROUTE: production has a /stewardship route (signed off separately). When true,
 * /land-managers links to it as the related public explanation; nothing about Stewardship changes.
 */
export const HAS_STEWARDSHIP_ROUTE = true;
