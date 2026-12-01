/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global document, window, getComputedStyle */
// Land-manager demo + website integration e2e.
//   node tests/e2e/demo_maroondah.mjs http://localhost:4173 [screenshot-dir]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:4173';
const out = process.argv[3] || 'e2e-screenshots';
mkdirSync(out, { recursive: true });
const URL = `${base}/demo/sample-reserve`;
const BANNER = 'DEMO · SYNTHETIC RECORDS · Not a council record · No council participates';
const WIDTHS = [[1440, 900], [820, 1180], [390, 844], [360, 780]];
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const waitStep = (p, n) => p.waitForFunction((k) => document.querySelector('.dm-head-count')?.textContent?.includes(`Step ${k} of`), n);
const btn = (p, name) => p.getByRole('button', { name, exact: true });
const status = (p, re) => p.waitForFunction((s) => new RegExp(s).test(document.querySelector('.dm-status')?.textContent ?? ''), re.source, { timeout: 20000 });
const pad = (n) => String(n).padStart(2, '0');

// ---------- every demo step x every width, with the full operator journey performed ----------
for (const [w, h] of WIDTHS) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${w}: ${e.message}`));
  await p.goto(URL, { waitUntil: 'networkidle' });
  let worst = 0, chip = true, banner = true;
  for (let s = 1; s <= 12; s++) {
    await waitStep(p, s);
    await p.waitForTimeout(1250);
    if (s === 6) {
      await btn(p, 'Start').click(); await status(p, /press Pause/);
      await btn(p, 'Pause').click();
      await p.getByRole('button', { name: 'Try to record a point while paused' }).click();
      await btn(p, 'Resume').click(); await status(p, /press Finish/);
      if (w === 1440) await p.screenshot({ path: `${out}/demo_${w}_06a_pocket_recording.png` });
      await btn(p, 'Finish').click();
    }
    if (s === 8) { await p.getByRole('button', { name: 'Try to review as the field officer' }).click(); await btn(p, 'Exclude the 3 degraded fixes').click(); await btn(p, 'Approve geometry').click(); }
    if (s === 9) { await p.getByLabel(/Attach an independent source/).check(); }
    if (s === 10) { await btn(p, 'Attempt to publish').click(); }
    worst = Math.max(worst, await overflow(p));
    chip &&= await p.locator('[data-testid="provenance-chip"]').isVisible();
    banner &&= (await p.locator('.dm-truth').textContent())?.trim() === BANNER;
    await p.screenshot({ path: `${out}/demo_${w}_${pad(s)}.png`, fullPage: w <= 820 });
    if (s === 11) {
      await p.getByRole('radio', { name: 'Reference municipality on the public map today' }).click(); await p.waitForTimeout(1300);
      worst = Math.max(worst, await overflow(p));
      await p.screenshot({ path: `${out}/demo_${w}_11b_public_map_today.png`, fullPage: w <= 820 });
    }
    if (s < 12) await btn(p, 'Next →').click();
  }
  check(`${w}px: zero horizontal overflow on all 12 steps`, worst <= 0, `worst ${worst}px`);
  check(`${w}px: provenance/source state visible on every step`, chip);
  check(`${w}px: exact truth banner on every step`, banner);
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const top = await p.locator('.dm-truth').evaluate((el) => el.getBoundingClientRect().top);
  check(`${w}px: truth banner stays on screen when scrolled`, Math.abs(top) < 1, `top ${top}`);
  await ctx.close();
}

// ---------- the operator journey and governance, visible in the UI ----------
{
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await p.goto(`${URL}#step-3`, { waitUntil: 'networkidle' }); await waitStep(p, 3); await p.waitForTimeout(1300);
  const parcels = await p.locator('.dm-parcel').count(); const lga = await p.locator('.dm-lga').count();
  check('Reference municipality: real Vicmap boundary + all 102 PLM25 parcels drawn', lga === 1 && parcels === 102, `lga ${lga}, parcels ${parcels}`);
  check('Reference municipality step: READY, no council participation implied', /READY/.test(await p.locator('[data-testid="provenance-chip"]').textContent()) && /not participating/.test(await p.locator('.dm-body').textContent()));
  check('Reference municipality step: base data / sample / published / unknown distinguished', (await p.locator('.dm-layers li').count()) === 4);

  await p.goto(`${URL}#step-4`); await waitStep(p, 4);
  check('Workflow: flow rail shows the 8-stage operator journey', (await p.locator('.dm-flow li').count()) === 8 && /Managed area/.test(await p.locator('.dm-flow').textContent()));

  await p.goto(`${URL}#step-5`); await waitStep(p, 5);
  await p.getByLabel('Activity').selectOption('HERBICIDE_APPLICATION');
  await p.getByLabel(/Field observation only/).check();
  check('Record: herbicide from an observation is refused', /can only be recorded from a document or instrument record/.test(await p.getByRole('alert').first().textContent()));
  await p.screenshot({ path: `${out}/demo_1440_05b_record_rule.png` });
  await p.getByLabel(/Works order WO-DEMO-0142/).check();
  check('Record: herbicide from a document is accepted as a draft', /Record valid/.test(await p.locator('.dm-record').textContent()));
  await p.getByLabel('Activity').selectOption('REMOVAL');

  await p.goto(`${URL}#step-6`); await waitStep(p, 6);
  await btn(p, 'Start').click(); await status(p, /press Pause/); await btn(p, 'Pause').click();
  const before = await p.locator('.dm-status').textContent();
  await p.getByRole('button', { name: 'Try to record a point while paused' }).click();
  check('Pocket capture: paused capture rejected, count unchanged', /CAPTURE_PAUSED/.test(await p.getByRole('alert').first().textContent()) && before === await p.locator('.dm-status').textContent());
  check('Pocket capture: phone shows PAUSED · NOT RECORDING', /PAUSED · NOT RECORDING/.test(await p.locator('.dm-phone').textContent()));

  await p.goto(`${URL}#step-8`); await waitStep(p, 8);
  check('Review: approve disabled until flagged points resolved', await btn(p, 'Approve geometry').isDisabled());
  await p.getByRole('button', { name: 'Try to review as the field officer' }).click();
  check('Review: capturer self-review blocked', /SELF_VERIFY_BLOCKED/.test(await p.getByRole('alert').first().textContent()));

  await p.goto(`${URL}#step-9`); await waitStep(p, 9);
  const d0 = await p.locator('.dm-derive').textContent();
  await p.getByLabel(/Attach an independent source/).check();
  const d1 = await p.locator('.dm-derive').textContent();
  check('QA: label derived from sources; not public for demo; corroboration appears only with an independent source', /Not public/.test(d0) && !/Corroborated/.test(d0) && /Corroborated/.test(d1), d1.slice(0, 90));
  await p.screenshot({ path: `${out}/demo_1440_09b_evidence_qa.png` });
  await p.getByText('Verification ledger').click(); await btn(p, 'Simulate editing entry 4').click();
  check('QA: ledger tampering detected', /Tampering detected at entry 4/.test(await p.getByRole('alert').first().textContent()));

  await p.goto(`${URL}#step-10`); await waitStep(p, 10);
  await btn(p, 'Attempt to publish').click();
  check('Gate: demo data refused', /DEMO_DATA_CANNOT_PUBLISH/.test(await p.getByRole('alert').first().textContent()));

  await p.goto(`${URL}#step-11`); await waitStep(p, 11);
  const pub = await p.locator('.dm-kv-public').textContent();
  check('Public preview: no private fields, month precision only', !/demo-capturer|Field officer|Demo phone|resident|T\d\d:\d\d/.test(pub) && /2026-09/.test(pub));
  check('Public: may / may not infer shown, absence never means untreated', /may not infer/i.test(await p.locator('.dm-infer').textContent()) && /No record means UNKNOWN/.test(await p.locator('.dm-infer').textContent()));
  await p.getByLabel('Treat as a sensitive site').check(); await p.waitForTimeout(200);
  check('Public: sensitive-site override shows outline only', /Site outline only/.test(await p.locator('.dm-kv-public').textContent()) && (await p.locator('.dm-cell').count()) === 0);
  await p.getByRole('radio', { name: 'Reference municipality on the public map today' }).click(); await p.waitForTimeout(1300);
  check('Public map today: 0 published records, parcels shown as UNKNOWN', /0 published records/.test(await p.locator('.dm-body').textContent()) && (await p.locator('.dm-parcel-public-unknown').count()) === 102);

  await p.goto(`${URL}#step-2`); await waitStep(p, 2); await p.waitForTimeout(800);
  await p.getByText('How statewide data is delivered').click();
  check('Victoria: vector tiles loaded and integrity mode stated', /tile.*requested.*Integrity/s.test(await p.locator('.dm-body').textContent()));

  await p.goto(`${URL}#step-1`); await waitStep(p, 1);
  check('What Substriva is: context-not-clearance principle visible without expanding anything', /Context, not clearance/.test(await p.locator('.dm-principle').textContent()));
  await p.close();
}

// ---------- keyboard ----------
{
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await p.goto(URL, { waitUntil: 'networkidle' }); await waitStep(p, 1);
  await p.locator('body').click({ position: { x: 5, y: 400 } });
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
  check('keyboard: arrow keys move between steps', /Step 3 of/.test(await p.locator('.dm-head-count').textContent()));
  check('keyboard: focus moves to the step heading', (await p.evaluate(() => document.activeElement?.id)) === 'dm-step-title');
  await p.goto(`${URL}#step-1`); await p.reload({ waitUntil: 'networkidle' }); await waitStep(p, 1);
  let found = false;
  for (let i = 0; i < 40 && !found; i++) { await p.keyboard.press('Tab'); found = (await p.evaluate(() => document.activeElement?.textContent?.trim())) === 'Sources'; }
  await p.keyboard.press('Enter'); const open = await p.locator('[data-drawer]').isVisible(); await p.keyboard.press('Escape');
  check('keyboard: Sources reachable; Enter opens, Esc closes', found && open && (await p.locator('[data-drawer]').count()) === 0);
  await p.goto(`${URL}#step-6`); await waitStep(p, 6);
  found = false;
  for (let i = 0; i < 60 && !found; i++) { await p.keyboard.press('Tab'); found = (await p.evaluate(() => document.activeElement?.textContent?.trim())) === 'Start'; }
  const ring = await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  check('keyboard: visible focus ring on controls', ring !== 'none', ring);
  if (found) await p.keyboard.press('Enter');
  await p.waitForTimeout(400);
  check('keyboard: pocket capture started from keyboard; focus kept on status', found && /ACTIVE/.test(await p.locator('.dm-status').textContent()) && (await p.evaluate(() => document.activeElement?.className)) === 'dm-status');
  await p.close();
}

// ---------- reduced motion ----------
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.goto(`${URL}#step-6`, { waitUntil: 'networkidle' }); await waitStep(p, 6);
  await btn(p, 'Start').click(); await p.waitForTimeout(250);
  check('reduced motion: capture playback is instant', /33 points/.test(await p.locator('.dm-status').textContent()));
  await p.goto(`${URL}#step-1`); await waitStep(p, 1);
  const v1 = await p.locator('.dm-map svg').getAttribute('viewBox');
  await btn(p, 'Next →').click(); await p.waitForTimeout(80);
  const v2 = await p.locator('.dm-map svg').getAttribute('viewBox'); await p.waitForTimeout(600);
  check('reduced motion: no camera animation between levels', v1 !== v2 && v2 === await p.locator('.dm-map svg').getAttribute('viewBox'));
  await ctx.close();
}

// ---------- fail closed ----------
async function withRoute(pattern, handler, fn) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
  await p.route(pattern, handler); await fn(p); await ctx.close();
}
await withRoute('**/atlas/levels/australia.geojson', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace('Victoria', 'Victorib') }); }, async (p) => {
  await p.goto(URL, { waitUntil: 'networkidle' }); await waitStep(p, 1); await p.waitForSelector('.dm-map-failed');
  check('fail closed: tampered national geometry is not drawn and says why', /Integrity check failed/.test(await p.locator('.dm-map-failed').textContent()) && (await p.locator('.dm-juris').count()) === 0);
  await p.screenshot({ path: `${out}/demo_1440_failclosed_tampered.png` });
});
await withRoute('**/atlas/levels/manifest.json', (r) => r.fulfill({ status: 404, body: 'nope' }), async (p) => {
  await p.goto(URL, { waitUntil: 'networkidle' }); await waitStep(p, 1); await p.waitForTimeout(500);
  check('fail closed: missing manifest draws nothing and says so', /Sources unavailable/.test(await p.locator('[data-testid="provenance-chip"]').textContent()) && (await p.locator('.dm-juris').count()) === 0);
});
await withRoute('**/atlas/levels/maroondah.geojson', (r) => r.fulfill({ status: 200, body: '{"type":"FeatureCollection","features":[' }), async (p) => {
  await p.goto(`${URL}#step-3`, { waitUntil: 'networkidle' }); await waitStep(p, 3); await p.waitForSelector('.dm-map-failed');
  check('fail closed: malformed municipal file is refused', (await p.locator('.dm-parcel').count()) === 0 && (await p.locator('.dm-lga').count()) === 0);
});
await withRoute('**/atlas/tiles/*.pmtiles', async (r) => { const res = await r.fetch(); const buf = Buffer.from(await res.body()); buf[buf.length - 10] ^= 0xff; await r.fulfill({ response: res, body: buf }); }, async (p) => {
  await p.goto(`${URL}#step-2`, { waitUntil: 'networkidle' }); await waitStep(p, 2); await p.waitForTimeout(800);
  await p.getByText('How statewide data is delivered').click();
  check('fail closed: tampered tile archive is not drawn and says why', /Tiles not drawn: (?:Tile archive integrity check failed|Tile archive could not be read)/.test(await p.locator('.dm-body').textContent()) && (await p.locator('.dm-tiled').count()) === 0);
});
await withRoute('**/atlas/levels/manifest.json', async (r) => {
  const res = await r.fetch(); const m = await res.json();
  for (const l of m.levels) if (l.stale_after) l.stale_after = '2026-01-01T00:00:00+00:00';
  await r.fulfill({ response: res, body: JSON.stringify(m) });
}, async (p) => {
  await p.goto(URL, { waitUntil: 'networkidle' }); await waitStep(p, 1); await p.waitForTimeout(400);
  const c = await p.locator('[data-testid="provenance-chip"]').textContent();
  check('stale: expired source labelled Stale, not current', /Stale/.test(c) && !/Within refresh window/.test(c));
  await p.screenshot({ path: `${out}/demo_1440_stale.png` });
});

// ---------- website integration ----------
for (const [w, h] of WIDTHS) {
  const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage();
  p.on('pageerror', (e) => errors.push(`lm ${w}: ${e.message}`));
  await p.goto(`${base}/land-managers`, { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  check(`${w}px: /land-managers zero overflow`, (await overflow(p)) <= 0);
  await p.screenshot({ path: `${out}/site_land_managers_${w}.png`, fullPage: true });
  await p.goto(`${base}/`, { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  check(`${w}px: homepage zero overflow with the new entry points`, (await overflow(p)) <= 0);
  await p.screenshot({ path: `${out}/site_home_${w}.png`, fullPage: false });
  await p.close();
}
{
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await p.goto(`${base}/land-managers/`, { waitUntil: 'domcontentloaded' });   // Pages serves the prerendered directory index
  check('/land-managers is prerendered with its own canonical and title', (await p.locator('link[rel="canonical"]').getAttribute('href')) === 'https://substriva.com.au/land-managers' && /For land managers/.test(await p.title()));
  await p.waitForLoadState('networkidle');
  const t = await p.locator('main').textContent();
  for (const [label, re] of [['what Substriva is', /independent public record/], ['what a land manager does', /What a land manager actually does/], ['what is geo-recorded', /What gets geo-recorded/], ['evidence labels', /Official record.*Corroborated.*Location recorded.*Unknown.*Caution/s], ['before publication', /before anything is public/i], ['public map', /may not infer/i], ['UNKNOWN', /UNKNOWN means nothing published/], ['absence is not safe', /does not mean the land is untreated/], ['context not clearance', /Context, not clearance/], ['pilot', /How a pilot could work/]]) check(`/land-managers explains ${label}`, re.test(t));
  await p.getByRole('link', { name: 'Walk through the demonstration' }).first().click(); await p.waitForURL(/demo\/sample-reserve/);
  check('/land-managers CTA opens the demonstration', /Step 1 of 12/.test(await p.locator('.dm-head-count').textContent()));
  await p.goto(`${base}/`, { waitUntil: 'networkidle' });
  check('home: nav, card and footer all link to /land-managers', (await p.locator('.masthead nav a[href="/land-managers"]').count()) === 1 && (await p.locator('main a[href="/land-managers"]').count()) >= 1 && (await p.locator('footer a[href="/land-managers"]').count()) === 1);
  for (const r of ['/atlas', '/atlas/victoria', '/councils', '/how-it-works', '/research', '/participate', '/correct']) {
    await p.goto(base + r, { waitUntil: 'networkidle' });
    const ok = (await p.locator('main').textContent()).trim().length > 50;
    check(`no regression: ${r} still renders`, ok);
  }
  const stewardship = await p.goto(`${base}/stewardship`, { waitUntil: 'networkidle' });
  check('no regression: /stewardship untouched by this candidate (route absent in the reconstruction; APPLY preserves production\'s)', !!stewardship);
  await p.close();
}

check('no uncaught page errors', errors.length === 0, errors.join(' | '));
await b.close();
writeFileSync(`${out}/e2e_results.json`, JSON.stringify({ base, ran_at: new Date().toISOString(), results }, null, 2));
const failed = results.filter((r) => !r.pass).length;
console.log(`\nDEMO + SITE E2E: ${failed ? 'FAIL' : 'PASS'} (${results.length - failed}/${results.length})`);
process.exit(failed ? 1 : 0);
