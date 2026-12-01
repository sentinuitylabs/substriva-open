/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// Council workspace shell gate (/app, /app/*).
// Cloudflare Access remains the external authority and handleAppGate
// independently verifies the Access JWT before this shell is returned.
import { handleAppGate, type AppGateEnv } from '../../src/institution/appGate';

type AssetFetcher = {
  fetch(input: Request | URL | string): Promise<Response>;
};

type AppEnv = AppGateEnv & {
  ASSETS: AssetFetcher;
};

export const onRequest = (
  context: {
    request: Request;
    env: AppEnv;
    next: () => Promise<Response>;
  },
) =>
  handleAppGate(context.request, context.env, async () => {
    const shellUrl = new URL('/workspace-shell/', context.request.url);

    return context.env.ASSETS.fetch(
      new Request(shellUrl.toString(), {
        method: context.request.method,
      }),
    );
  });
