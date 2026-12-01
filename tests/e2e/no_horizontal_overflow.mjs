/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global document */
// Regression gate: no route may be wider than the viewport at any supported width.
// Run against a preview or production URL:  node tests/e2e/no_horizontal_overflow.mjs http://localhost:4173
// Requires: npm i -D playwright (use the system Chromium via CHROME=/path if browsers are not downloaded).
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:4173';
const routes = ['/', '/atlas', '/atlas/victoria', '/walk', '/soil', '/exchange', '/research', '/community', '/places', '/councils', '/how-it-works', '/correct', '/woodchip', '/participate'];
const widths = [320, 360, 375, 390, 412, 768, 820, 1024, 1280, 1440, 1920];
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
let bad = 0;
for (const w of widths) {
  const p = await (await b.newContext({ viewport: { width: w, height: 900 } })).newPage();
  for (const r of routes) {
    await p.goto(base + r, { waitUntil: 'networkidle' });
    const [sw, cw] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    if (sw > cw + 1) { bad++; console.log(`FAIL ${w}px ${r}: page is ${sw - cw}px wider than the viewport`); }
  }
}
await b.close();
console.log(bad ? `NO-OVERFLOW GATE: FAIL (${bad})` : `NO-OVERFLOW GATE: PASS (${routes.length * widths.length} checks)`);
process.exit(bad ? 1 : 0);
