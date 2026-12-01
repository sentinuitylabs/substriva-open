/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// Applies the SAME marker SQL the staging deploy script writes (deploy/staging/sql/environment_marker.sql).
import { readFileSync } from 'node:fs';

export function markEnvironment(raw: { exec(sql: string): void }, value: 'staging' | 'local', iso = '2026-10-06T00:00:00.000Z') {
  const sql = readFileSync('deploy/staging/sql/environment_marker.sql', 'utf-8')
    .replace('__SUBSTRIVA_ENV__', value).replace('__SET_AT__', iso).replace('__SET_BY__', 'test-harness');
  raw.exec(sql);
}
