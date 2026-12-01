/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Launcher for the browser pilot acceptance: starts the bundled harness server, runs the Playwright scenario,
 * stops the server. Requires `playwright` with Chromium available (same convention as tests/e2e/*.mjs).
 *   npm run acceptance:pilot            (outputs to acceptance-output/)
 */
import { spawn } from 'node:child_process';

const PORT = process.env.PILOT_PORT ?? '4317';
const OUT = process.env.PILOT_OUT ?? 'acceptance-output';
const server = spawn(process.execPath, ['.acceptance/pilot_server.mjs', 'dist', PORT], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('harness did not start')), 20000);
  server.stdout.on('data', (d) => { process.stdout.write(d); if (String(d).includes('PILOT_SERVER_READY')) { clearTimeout(t); resolve(); } });
  server.on('exit', (c) => reject(new Error(`harness exited ${c}`)));
});
const run = spawn(process.execPath, ['tests/acceptance/run_pilot_acceptance.mjs', `http://127.0.0.1:${PORT}`, OUT], { stdio: 'inherit' });
const code = await new Promise((r) => run.on('exit', r));
server.kill();
process.exit(code ?? 1);
