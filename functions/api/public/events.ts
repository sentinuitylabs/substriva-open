/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// Published events only, as controlled public derivatives (substriva.public-events/1).
import { handlePublic, type InstitutionEnv } from '../../../src/institution/router';
export const onRequest = (context: { request: Request; env: InstitutionEnv }) => handlePublic('events', context.request, context.env);
