/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global document, window */
/**
 * Council-officer acceptance walkthrough for the council-readiness pass (directive "ACCEPTANCE TEST - COUNCIL OFFICER").
 * Runs against the local pilot harness (staging emulation, simulated Access, synthetic data only):
 *   node .acceptance/pilot_server.mjs dist 4318 &   then   node tests/acceptance/council_readiness_walkthrough.mjs http://127.0.0.1:4318 out/
 * Requires a full build: npm run build && npm run prerender && npm run prerender:routes. PW_CHROMIUM=/path/to/chromium if needed.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:4318';
const OUT = process.argv[3] ?? 'acceptance-output/council-readiness';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (step, name, ok, detail = '') => { results.push({ step, name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); console.log(`${ok ? 'PASS' : 'FAIL'} [${step}] ${name}${ok ? '' : ` - ${detail}`}`); };

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await desktop.newPage();
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
const shot = (name, p = page) => p.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

try {
  // 1-3 arrive, understand, complements GIS -------------------------------------------------------------------
  const raw = await (await fetch(`${BASE}/`)).text();
  check(1, 'homepage HTML is readable without JavaScript (pre-rendered)', raw.includes('Alongside your GIS, not instead of it.') && raw.includes('Land manager sign in'));
  await page.goto(`${BASE}/`);
  await page.waitForSelector('.institution-band');
  const firstScreen = await page.evaluate(() => document.querySelector('.af-hero')?.textContent ?? '');
  check(2, 'first screen says what Substriva is and "Context, not clearance."', /provenance-first public-land context layer/i.test(firstScreen) && firstScreen.includes('Context, not clearance.'));
  const band = await page.textContent('.institution-band');
  check(3, 'council band: complements GIS, private until published, export', band.includes('Alongside your GIS') && band.includes('Nothing is public until') && band.includes('export'));
  await shot('01-home-desktop');
  await page.locator('.institution-band').scrollIntoViewIfNeeded();
  await shot('02-home-institution-band');
  for (const [path, phrase] of [['/access', 'Nothing becomes public automatically'], ['/security', 'no security certification'], ['/privacy', 'do not claim a compliance status'], ['/terms', 'Attribution is not endorsement']]) {
    await page.goto(`${BASE}${path}`);
    check(3, `${path} page renders`, (await page.textContent('main')).includes(phrase));
  }
  await page.goto(`${BASE}/access`);
  await shot('03-access-page');
  await page.goto(`${BASE}/security`);
  await shot('04-security-page');

  // 4-5 find sign-in, enter workspace ----------------------------------------------------------------------
  await page.goto(`${BASE}/`);
  await page.click('.masthead-signin');
  await page.waitForSelector('#login-alpha_admin');
  check(4, 'sign-in goes to the organisation sign-in (simulated Access), not a Substriva password form', (await page.title()).includes('Sign in') && (await page.locator('input[type=password]').count()) === 0);
  await page.click('#login-alpha_admin');
  await page.waitForSelector('.ws-org strong');
  check(5, 'workspace opens on the organisation', (await page.textContent('.ws-org strong')) === 'TEST PILOT COUNCIL');
  const banner = await page.textContent('.ws-staging-banner');
  check(19, 'demonstration banner: REPRESENTATIVE DEMONSTRATION — NOT AN OFFICIAL COUNCIL RECORD', banner.includes('REPRESENTATIVE DEMONSTRATION — NOT AN OFFICIAL COUNCIL RECORD'));
  check(5, 'toolbar: import, export, records and review, parcel', /Import a file.*Export.*Records and review.*Parcel at map centre/s.test(await page.locator('.ws-toolbar').textContent()));
  await page.waitForTimeout(800);
  await shot('05-workspace-desktop');

  // 6-7 SPI search -> reference parcel with source and date, management UNKNOWN ------------------------------------
  await page.fill('.ws-search input', '12\\TP999999');
  await page.click('.ws-search button');
  await page.waitForSelector('.ws-panel >> text=STATE CADASTRE');
  const parcelPanel = await page.textContent('.ws-panel');
  check(6, 'SPI search returns the parcel', parcelPanel.includes('12\\TP999999'));
  check(7, 'parcel shows its source dataset, version date and stated uncertainty', parcelPanel.includes('Vicmap Property') && parcelPanel.includes('2025-11-02') && parcelPanel.includes('±0.5 m'));
  check(7, 'parcel does not imply management responsibility (UNKNOWN)', parcelPanel.includes('does not establish who manages the land') && parcelPanel.includes('UNKNOWN'));
  await page.waitForTimeout(600);
  await shot('06-parcel-search');
  await page.click('text=Clear parcel');

  // 8 imagery provider/date/GSD strip ------------------------------------------------------------------------
  const strip = await page.textContent('.ws-imagery-strip');
  check(8, 'imagery strip shows provider, capture date, native resolution and test labelling', /Captured/.test(strip) && /Native/.test(strip) && strip.includes('SYNTHETIC TEST IMAGERY'));

  // 9-11 import a council layer: schema mapping, CRS confirmation, preview ----------------------------------------
  await page.click('.ws-toolbar >> text=Import a file');
  await page.setInputFiles('.ws-drop input[type=file]', 'tests/fixtures/import/beds_mga94_z55.shp.zip');
  await page.waitForSelector('text=2 · Coordinate system');
  const dialog = await page.textContent('.ws-modal-card');
  check(9, 'file read in the browser; null record listed, not dropped silently', dialog.includes('3 features read') && dialog.includes('1 record will not be imported'));
  check(11, 'file CRS shown for confirmation: GDA94 / MGA zone 55 (EPSG:28355)', dialog.includes('EPSG:28355'));
  check(10, 'schema mapper lists every incoming field with suggested roles', ['ASSET_ID', 'NAME', 'ASSET_TYPE', 'LAST_EDIT', 'NOTES', 'AREA_M2'].every((f) => dialog.includes(f)));
  check(11, 'self-intersecting bed is flagged before import', dialog.includes('crosses itself'));
  check(11, 'import is blocked until the CRS is confirmed and previewed', await page.isDisabled('text=Import privately'));
  await page.check('.ws-modal-card input[type=checkbox]');
  await page.selectOption('select[aria-label="Keep AREA_M2"]', 'IGNORE');
  await page.click('text=Preview on the map');
  await page.waitForTimeout(700);
  check(11, 'preview drawn on the map before anything is stored', (await page.locator('.leaflet-overlay-pane path[stroke="#ff8c42"], .leaflet-overlay-pane path[stroke="#ff4d4d"]').count()) >= 3);
  check(11, 'while previewing, the dialog steps aside so the map can be checked', (await page.locator('.ws-modal').count()) === 0 && await page.isVisible('.ws-previewbar'));
  await shot('07b-import-preview-on-map');
  await page.click('.ws-previewbar >> text=Back to details');
  await page.waitForSelector('.ws-modal-card');
  await shot('07-import-mapping');
  await page.click('text=Preview on the map');
  await page.click('.ws-previewbar >> text=Import privately');
  await page.waitForSelector('.ws-searchmsg >> text=Layer imported privately');
  check(12, 'layer saved privately', true);
  const conns = await page.evaluate(async () => (await (await fetch('/api/institution/connections')).json()));
  const imported = conns.find((c) => c.kind === 'GEOJSON_SNAPSHOT');
  check(11, 'stored with recorded conversion: MGA inverse + EPSG:8048, file fingerprint, AREA_M2 ignored by decision',
    imported && imported.transform_method === 'HELMERT_7P_EPSG_8048' && /MGA grid coordinates/.test(imported.transform_note) && /^[0-9a-f]{64}$/.test(imported.import_record.file_sha256)
    && imported.import_record.ignored_fields.join() === 'AREA_M2', JSON.stringify(imported?.import_record ?? {}).slice(0, 200));

  // 12-13 managed area from imported feature, attach evidence ----------------------------------------------------
  const created = await page.evaluate(async (cid) => {
    const r = await fetch('/api/institution/sites/from-feature', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connection_id: cid, source_feature_id: 'GB-2002', name: 'Bed with path cut-out (TEST)', slug: 'bed-path-cutout-test', site_kind: 'GARDEN_BED' }) });
    return { status: r.status, body: await r.json() };
  }, imported.id);
  check(12, 'managed area created from the imported feature (no redraw)', created.status === 201);
  await page.reload();
  await page.waitForSelector('.ws-org strong');
  await page.fill('.ws-search input', 'Bed with path cut-out');
  await page.click('.ws-search button');
  await page.waitForSelector('text=Record an activity here');
  await page.click('text=Record an activity here');
  await page.selectOption('.ws-record select >> nth=0', 'MULCH_REPLACEMENT');
  await page.fill('.ws-record textarea >> nth=0', 'Mulch replaced across the bed after path works (TEST)');
  await page.fill('.ws-record input[type=date]', '2026-09-30');
  await page.fill('.ws-record input[placeholder^="e.g. Works order"]', 'Works order WO-TEST-77');
  await page.setInputFiles('.ws-record input[type=file]', 'tests/fixtures/import/points_mga2020_z55.csv');
  await page.waitForSelector('.ws-record >> text=The file is not uploaded');
  await page.fill('.ws-record textarea >> nth=1', 'A works order records mulch replacement');
  await page.fill('.ws-record textarea >> nth=2', 'Mulch depth and product');
  await shot('08-record-activity');
  await page.click('.ws-record >> text=Submit for review');
  await page.waitForSelector('.ws-panel >> text=submitted for review');
  check(13, 'record with evidence fingerprint submitted, stays private', (await page.textContent('.ws-panel')).includes('Private, not published'));

  // 14-15 submit for review; self-approval impossible ------------------------------------------------------------
  await page.click('text=Records and review');
  await page.waitForSelector('.ws-queue >> text=Mulch replaced across the bed');
  check(15, 'own submission cannot be reviewed by its submitter (UI states why)', (await page.textContent('.ws-queue')).includes('You submitted this, so you cannot review it.'));
  const selfApprove = await page.evaluate(async () => {
    const rows = await (await fetch('/api/institution/submissions')).json();
    const mine = rows.find((r) => r.title.startsWith('Mulch replaced across the bed'));
    const r = await fetch(`/api/institution/submissions/${mine.submission_id}/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"decision":"APPROVE"}' });
    return { status: r.status, body: await r.json() };
  });
  check(15, 'forged self-approval refused by the server (SEPARATION_OF_DUTIES)', selfApprove.status === 403 && selfApprove.body.error === 'SEPARATION_OF_DUTIES');
  await shot('09-review-queue-own');

  // 16 publish only with explicit authority --------------------------------------------------------------------
  await desktop.clearCookies();
  await page.goto(`${BASE}/app`);
  await page.click('#login-alpha_rev');
  await page.waitForSelector('.ws-org strong');
  await page.click('text=Records and review');
  await page.waitForSelector('.ws-queue >> text=Mulch replaced across the bed');
  const item = page.locator('.ws-queue article', { hasText: 'Mulch replaced across the bed' });
  await item.locator('text=Confirm reviewed').click();
  await item.locator('text=Reviewed, awaiting publisher').waitFor();
  page.once('dialog', (d) => d.accept());
  await item.locator('text=Publish…').click();
  await item.locator('.ws-chip-ok').waitFor();
  check(16, 'reviewer confirms, granted publisher publishes explicitly (confirmation dialog)', (await item.textContent()).includes('Published'));
  await shot('10-published');

  // 17-18 export; official vs contributed vs unknown --------------------------------------------------------------
  await page.click('.ws-toolbar >> text=Export');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=GeoPackage (.gpkg)')]);
  const gpkgPath = join(OUT, 'workspace-export.gpkg');
  await dl.saveAs(gpkgPath);
  check(17, 'GeoPackage export downloaded from the workspace', dl.suggestedFilename().endsWith('.gpkg'));
  const exp = await page.evaluate(async () => (await fetch('/api/institution/export/workspace?format=geojson')).json());
  const pub = exp.features.find((f) => f.properties.name === 'Bed with path cut-out (TEST)');
  const unk = exp.features.find((f) => f.properties.evidence_status === 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD');
  check(18, 'export distinguishes published contributed record from UNKNOWN', pub?.properties.evidence_status === 'PUBLISHED_RECORDS' && pub.properties.latest_record_provenance === 'LAND_MANAGER_SUPPLIED'
    && (unk === undefined || /never means safe/.test(unk.properties.evidence_status_meaning)));
  check(19, 'export carries the demonstration notice', exp.substriva_export.demonstration_notice === 'REPRESENTATIVE DEMONSTRATION — NOT AN OFFICIAL COUNCIL RECORD' && pub.properties.demonstration_notice.startsWith('REPRESENTATIVE'));

  // mobile sanity -----------------------------------------------------------------------------------------------
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const m = await mobile.newPage();
  await m.goto(`${BASE}/`);
  check('M', 'homepage has no horizontal overflow at 390 px', await noOverflow(m));
  await m.screenshot({ path: join(OUT, '11-home-mobile.png') });
  await m.goto(`${BASE}/access`);
  check('M', '/access has no horizontal overflow at 390 px', await noOverflow(m));
  await m.goto(`${BASE}/app`);
  await m.click('#login-alpha_admin');
  await m.waitForSelector('.ws-org strong');
  await m.waitForTimeout(600);
  await m.screenshot({ path: join(OUT, '12-workspace-mobile.png') });
  check('M', 'workspace usable at 390 px (search and toolbar visible)', await m.isVisible('.ws-search input') && await m.isVisible('.ws-toolbar'));

  // unprovisioned person: domain alone grants nothing --------------------------------------------------------------
  await desktop.clearCookies();
  await page.goto(`${BASE}/app`);
  await page.click('#login-new_manager');
  await page.waitForSelector('.ws-refused');
  const refused = await page.textContent('.ws-refused');
  check(4, 'unprovisioned sign-in: no data, and email domain alone grants no access', refused.includes('does not, by itself, open a council workspace') && refused.includes('representative demonstration') && !refused.includes('TEST PILOT COUNCIL'));
  await shot('13-unprovisioned');

  // Exactly two refusals are deliberate: the forged self-approval (step 15) and the unprovisioned sign-in (step 4).
  const deliberate = consoleErrors.filter((e) => e === 'Failed to load resource: the server responded with a status of 403 (Forbidden)');
  const other = consoleErrors.filter((e) => !deliberate.includes(e));
  check('C', 'no unexpected browser console errors (only the two deliberate 403 refusals)', deliberate.length === 2 && other.length === 0, consoleErrors.join(' | '));
} catch (e) {
  check(0, 'walkthrough ran to completion', false, e.stack ?? e);
  await shot('99-failure').catch(() => {});   // desktop tab; mobile failures are reported in results.json
}
await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
const passed = results.filter((r) => r.ok).length;
console.log(`COUNCIL READINESS WALKTHROUGH: ${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
