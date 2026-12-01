/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global document */
// Records a paced walkthrough of /land-managers -> /demo/sample-reserve (1440x900).
//   node tests/e2e/record_demo.mjs http://localhost:4173 out-dir
import { chromium } from 'playwright';
import { mkdirSync, readdirSync, renameSync } from 'node:fs';
const base = process.argv[2] || 'http://localhost:4173';
const out = process.argv[3] || 'recording';
mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } });
const p = await ctx.newPage();
const btn = (name) => p.getByRole('button', { name, exact: true });
const wait = (ms) => p.waitForTimeout(ms);
const next = async (ms) => { await wait(ms); await btn('Next →').click(); };
const status = (re) => p.waitForFunction((s) => new RegExp(s).test(document.querySelector('.dm-status')?.textContent ?? ''), re.source, { timeout: 20000 });

await p.goto(`${base}/land-managers`, { waitUntil: 'networkidle' });
await wait(4000);
for (let y = 0; y < 4200; y += 700) { await p.mouse.wheel(0, 700); await wait(1400); }
await p.goto(`${base}/demo/sample-reserve`, { waitUntil: 'networkidle' });
await next(8000);                                   // 1 what Substriva is
await wait(2500); await p.getByText('How statewide data is delivered').click(); await next(5000);   // 2 Victoria
await next(9000);                                   // 3 reference municipality
await next(6000);                                   // 4 managed area
await wait(3000); await p.getByLabel('Activity').selectOption('HERBICIDE_APPLICATION'); await wait(1500);
await p.getByLabel(/Field observation only/).check(); await wait(3500);
await p.getByLabel(/Works order WO-DEMO-0142/).check(); await wait(1500);
await p.getByLabel('Activity').selectOption('REMOVAL'); await next(2000);      // 5 record
await wait(2500); await btn('Start').click(); await status(/press Pause/); await wait(1200);
await btn('Pause').click(); await wait(1800);
await p.getByRole('button', { name: 'Try to record a point while paused' }).click(); await wait(3000);
await btn('Resume').click(); await status(/press Finish/); await wait(1000);
await btn('Finish').click(); await next(2500);      // 6 pocket capture
await next(7000);                                   // 7 finish
await wait(2500); await p.getByRole('button', { name: 'Try to review as the field officer' }).click(); await wait(3000);
await btn('Exclude the 3 degraded fixes').click(); await wait(2000); await btn('Approve geometry').click(); await next(3000); // 8 review
await wait(3500); await p.getByLabel(/Attach an independent source/).check(); await wait(3500);
await p.getByText('What each label means').click(); await next(5000);          // 9 QA
await wait(3500); await btn('Attempt to publish').click(); await next(5000);   // 10 gate
await wait(5000); await p.getByLabel('Treat as a sensitive site').check(); await wait(3000);
await p.getByLabel('Treat as a sensitive site').uncheck(); await wait(1500);
await p.getByRole('radio', { name: 'Reference municipality on the public map today' }).click(); await next(6000); // 11 public map
await wait(9000);                                   // 12 pilot
await ctx.close(); await b.close();
const f = readdirSync(out).find((x) => x.endsWith('.webm'));
renameSync(`${out}/${f}`, `${out}/land_manager_walkthrough_1440.webm`);
console.log('recorded', `${out}/land_manager_walkthrough_1440.webm`);
