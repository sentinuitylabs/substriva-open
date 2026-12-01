/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global document */
/**
 * Real-browser pilot acceptance (Chromium via Playwright) against tests/acceptance/pilot_server.ts.
 * Writes screenshots and acceptance/results.json to the output directory. Exits non-zero on any failure.
 *
 *   node tests/acceptance/run_pilot_acceptance.mjs <baseUrl> <outDir>
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = process.argv[2] ?? 'http://127.0.0.1:4317';
const OUT = process.argv[3] ?? 'acceptance-output';
const SECRET = 'fixture-imagery-key-NEVER-IN-BROWSER-7f3a';
const SECRET_NAME = 'ORGSECRET_ORG_TEST_ALPHA__PILOT_IMAGERY_KEY';
const PROVIDER_HOST = 'imagery.pilot-council.example';
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (step, name, ok, detail = '') => { results.push({ step, name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); console.log(`${ok ? 'PASS' : 'FAIL'} [${step}] ${name}${detail ? ` - ${String(detail).slice(0, 160)}` : ''}`); };

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const seen = { urls: [], bodies: [] };
const tileTimes = [];
const limited = [];
const GIS_TOKEN = 'fixture-arcgis-token-NEVER-IN-BROWSER-91c2';
const GIS_TOKEN_NAME = 'ORGSECRET_ORG_TEST_ALPHA__GIS_TOKEN';
const LIMITS = JSON.parse(readFileSync('deploy/staging/rate-limits.json', 'utf8'));
page.on('request', (r) => { seen.urls.push(r.url()); if (r.url().includes('/api/institution/imagery/')) tileTimes.push(Date.now()); });
page.on('response', (r) => { if (r.status() === 429) limited.push(r.url()); });
page.on('response', async (r) => {
  const t = r.headers()['content-type'] ?? '';
  if (/json|text|javascript|html/.test(t)) { try { seen.bodies.push(await r.text()); } catch { /* navigations */ } }
});
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });
const zoomText = async () => (await page.locator('.ws-zoom').textContent()) ?? '';
const zoomNow = async () => Number(/zoom (\d+)/.exec(await zoomText())?.[1] ?? NaN);
async function zoomTo(z) {
  for (let i = 0; i < 12 && (await zoomNow()) !== z; i++) {
    await page.locator((await zoomNow()) < z ? '.leaflet-control-zoom-in' : '.leaflet-control-zoom-out').click();
    await page.waitForTimeout(450);
  }
  await page.waitForTimeout(700);
}

try {
  // 1-3: public site -> land manager sign in -> (simulated) Access login
  await page.goto(`${BASE}/`);
  const signIn = page.locator('a.masthead-signin');
  check(2, 'public masthead shows "Land manager sign in"', await signIn.isVisible(), await signIn.textContent());
  await signIn.click();
  await page.waitForLoadState('domcontentloaded');
  check(3, 'unauthenticated /app goes to the identity provider, not the app', (await page.title()).includes('Sign in'), await page.title());
  await shot('01-access-login');
  await page.click('#login-alpha_admin');

  // 4-5: organisation workspace opens on the pilot area
  await page.waitForSelector('.ws-org strong', { timeout: 15000 });
  check(4, 'lands in organisation workspace', (await page.textContent('.ws-org strong')) === 'TEST PILOT COUNCIL');
  check(4, 'shows the individual identity and role', (await page.textContent('.ws-user')).includes('alpha_admin@test.invalid') && (await page.textContent('.ws-user')).toLowerCase().includes('org admin'));
  check(5, 'shows the pilot area', (await page.textContent('.ws-org span')).includes('Park Orchards'));

  // 6-7: imagery appears with provider, capture date, native GSD
  await page.waitForSelector('img.leaflet-tile-loaded', { timeout: 15000 });
  const tileSrc = await page.locator('img.leaflet-tile-loaded').first().getAttribute('src');
  check(6, 'imagery tiles load through the same-origin proxy', tileSrc?.startsWith('/api/institution/imagery/img_test_pilot_ortho/'), tileSrc);
  const strip = await page.textContent('.ws-imagery-strip');
  check(7, 'imagery strip states provider, capture date and native resolution', strip.includes('TEST PILOT COUNCIL aerial program') && strip.includes('2026-03-12') && strip.includes('7.5 cm/px'), strip);
  check(7, 'synthetic test imagery is labelled as such', strip.includes('SYNTHETIC TEST IMAGERY'));

  // 10-11: council layer overlays the imagery
  await page.waitForFunction(() => document.querySelectorAll('path.leaflet-interactive[stroke="#00b3d6"], path.leaflet-interactive[stroke="#3ddc84"]').length >= 3, null, { timeout: 15000 });
  const layerText = await page.textContent('.ws-layers');
  check(10, 'read-only council FeatureServer layer loaded', layerText.includes('Open space - garden beds') && layerText.includes('3 features in view'), layerText.match(/\d+ features? in view[^\n]*/)?.[0]);
  check(11, 'council geometry drawn over imagery', (await page.locator('path.leaflet-interactive[stroke="#00b3d6"]').count()) >= 2);
  await shot('02-workspace-pilot-extent');

  // 8-9: garden-bed scale, native then beyond
  await zoomTo(20);
  check(8, 'zoom 20: within native 7.5 cm resolution, no warning', (await page.locator('.ws-overzoom').count()) === 0, await zoomText());
  await shot('03-zoom20-within-native');
  await zoomTo(21);
  const warn21 = (await page.locator('.ws-overzoom').count()) ? await page.textContent('.ws-overzoom') : '';
  check(9, 'zoom 21: screen pixel finer than 7.5 cm source -> enlarged warning', /Enlarged .* No additional ground detail/.test(warn21), warn21);
  await shot('04-zoom21-enlarged-warning');
  await zoomTo(22);
  const warn22 = (await page.locator('.ws-overzoom').count()) ? await page.textContent('.ws-overzoom') : '';
  check(9, 'zoom 22: beyond provider tiles -> stretched warning', /deepest tiles.*no additional ground detail/.test(warn22), warn22);
  await shot('05-zoom22-tiles-stretched');
  await zoomTo(20);

  // 12-14: click the tracked bed -> provenance, CRS, evidence
  await page.waitForFunction(() => document.querySelectorAll('path.leaflet-interactive[stroke="#3ddc84"]').length >= 1, null, { timeout: 15000 });
  await page.locator('path.leaflet-interactive[stroke="#3ddc84"]').first().click({ force: true });
  await page.waitForSelector('.ws-panel h3');
  await page.waitForFunction(() => document.querySelector('.ws-panel')?.textContent?.includes('MULCH REPLACEMENT'), null, { timeout: 10000 });
  const panel = await page.textContent('.ws-panel');
  check(13, 'provenance: council source, read-only, source id and edit date', panel.includes('COUNCIL GIS · AUTHORITATIVE SOURCE · READ-ONLY') && panel.includes('OBJECTID 101') && panel.includes('2026-08-14'), '');
  check(13, 'CRS: EPSG:7855 source, GDA2020, served as EPSG:7844, projection-only', panel.includes('EPSG:7855') && panel.includes('GDA2020') && panel.includes('EPSG:7844') && panel.includes('PROJECTION_ONLY_SAME_DATUM'));
  check(13, 'positional accuracy shown as not stated, not invented', panel.includes('Not stated by source'));
  check(14, 'Substriva evidence shown against the feature, with unknowns', panel.includes('MULCH REPLACEMENT') && panel.includes('Not established: mulch source; exact day of work'));
  check(14, 'source change detection: geometry unchanged since linked', panel.includes('Source geometry unchanged since linked'));
  await shot('06-feature-provenance-evidence');

  // UNKNOWN stays visible on an untracked bed
  await page.locator('.ws-close').click();
  await page.locator('path.leaflet-interactive[stroke="#00b3d6"]').first().click({ force: true });
  await page.waitForSelector('.ws-panel h3');
  const panel2 = await page.textContent('.ws-panel');
  check(14, 'untracked bed shows EVIDENCE: UNKNOWN and an admin-only "track" form', panel2.includes('EVIDENCE: UNKNOWN') && panel2.includes('Track this feature in Substriva'));
  await shot('07-untracked-feature-unknown');

  // 15: public generalised geometry is not an operational layer
  check(15, 'public generalised view is declared absent from the workspace', layerText.includes('Public generalised view (±25 m squares) is not shown here'));

  // PLM25 authority parcel keeps its caveats and UNRECORDED CRS
  await page.locator('.ws-close').click();
  await zoomTo(18);
  await page.waitForTimeout(800);
  // Click a point that is actually on a PLM25 parcel (not under a council feature, not off-screen).
  const spot = await page.evaluate(() => {
    for (const el of document.querySelectorAll('path.leaflet-interactive[stroke="#e0b84f"]')) {
      const b = el.getBoundingClientRect();
      for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.6], [0.6, 0.3], [0.5, 0.8]]) {
        const x = b.left + b.width * fx, y = b.top + b.height * fy;
        if (document.elementFromPoint(x, y) === el) return { x, y };
      }
    }
    return null;
  });
  if (spot) {
    await page.mouse.click(spot.x, spot.y);
    await page.waitForSelector('.ws-panel h3');
    const p3 = await page.textContent('.ws-panel');
    check(15, 'PLM25 parcel: CRS UNRECORDED, server transform unrecorded, manager not inferred from LGA',
      p3.includes('CRS UNRECORDED') && p3.includes('SERVER_SIDE_UNRECORDED') && p3.includes('never used to infer the manager'));
    await shot('08-plm25-authority-caveats');
  } else check(15, 'PLM25 authority layer drawn and clickable', false, 'no clickable PLM25 point');

  // 16: no credential or provider URL ever reached the browser
  const everything = seen.urls.join('\n') + seen.bodies.join('\n') + (await page.content());
  check(16, 'imagery secret value never reached the browser', !everything.includes(SECRET));
  check(16, 'secret name never reached the browser', !everything.includes(SECRET_NAME));
  check(16, 'provider host never contacted by the browser', !seen.urls.some((u) => u.includes(PROVIDER_HOST)));
  check(16, 'no request left the origin', seen.urls.every((u) => u.startsWith(BASE) || u.startsWith('data:')), seen.urls.find((u) => !u.startsWith(BASE)));

  // 18: hostile URL through the UI connector form
  await page.click('text=+ Connect an ArcGIS layer');
  await page.fill('input[placeholder^="https://gis.council"]', 'https://169.254.169.254/arcgis/rest/services/A/FeatureServer/0');
  await page.click('.ws-form button[type=submit]');
  await page.waitForFunction(() => /URL_HOST_NOT_ALLOWED|not acceptable|host/i.test(document.querySelector('.ws-form [role=status]')?.textContent ?? ''), null, { timeout: 5000 });
  check(18, 'metadata-service URL refused by the connector', true, await page.textContent('.ws-form [role=status]'));
  await shot('09-ssrf-refused');

  // 17: another organisation
  await context.clearCookies();
  await page.goto(`${BASE}/app`);
  await page.click('#login-beta_admin');
  await page.waitForSelector('.ws-org strong');
  const betaText = await page.textContent('.ws');
  check(17, 'other organisation sees its own empty workspace', (await page.textContent('.ws-org strong')) === 'TEST OTHER COUNCIL' && betaText.includes('No council GIS source connected') && !betaText.includes('TEST PILOT COUNCIL'));
  const probe = await page.evaluate(async () => {
    const a = await fetch('/api/institution/imagery/img_test_pilot_ortho/20/937325/643000');
    const conns = await (await fetch('/api/institution/connections')).json();
    return { tile: a.status, conns };
  });
  check(17, 'other organisation gets 404 for the first organisation\'s imagery', probe.tile === 404, JSON.stringify(probe));
  check(17, 'other organisation lists no connections', Array.isArray(probe.conns) && probe.conns.length === 0);
  await shot('10-other-organisation');

  // contributor has no admin controls
  await context.clearCookies();
  await page.goto(`${BASE}/app`);
  await page.click('#login-alpha_ops');
  await page.waitForSelector('.ws-org strong');
  check(4, 'contributor sees no "connect layer" admin control', (await page.locator('text=+ Connect an ArcGIS layer').count()) === 0 && (await page.locator('text=Import a file').count()) === 0);

  // refused principal: signed in at the IdP but not provisioned -> explained, no data
  await context.clearCookies();
  await context.addCookies([{ name: 'pilot_access_session', value: 'alpha_admin', url: BASE }]);
  // (unknown-principal path is covered in tests/workspace.test.ts; here we confirm sign-out works)
  await page.goto(`${BASE}/app`);
  await page.waitForSelector('.ws-user a');
  await page.click('text=Sign out');
  await page.waitForLoadState('domcontentloaded');
  await page.goto(`${BASE}/app`);
  check(3, 'after sign-out /app requires sign-in again', (await page.title()).includes('Sign in'));

  // ===================================================================== STAGING SIGN-OFF ADDITIONS (6 Oct 2026)
  const direct = (path, init = {}) => fetch(`${BASE}${path}`, { ...init, redirect: 'manual', headers: { ...(init.headers ?? {}), 'x-harness-direct': '1' } });
  // S1 unauthenticated /app is denied even when the Access edge is bypassed (models the raw *.pages.dev URL)
  const dApp = await direct('/app'); const dAppText = await dApp.text();
  check('S1', 'direct /app (no Access) -> 403 from the /app gate, workspace shell not served', dApp.status === 403 && !dAppText.includes('id="root"') && dAppText.includes('ACCESS_TOKEN_MISSING'), `HTTP ${dApp.status}`);
  const dMe = await direct('/api/institution/me');
  check('S1', 'direct API (no Access) -> 401 ACCESS_TOKEN_MISSING', dMe.status === 401 && (await dMe.json()).error === 'ACCESS_TOKEN_MISSING');
  const viaEdge = await fetch(`${BASE}/api/institution/me`, { redirect: 'manual' });
  check('S1', 'through the Access edge, an unauthenticated API call is redirected to the Access login', viaEdge.status === 302 && (viaEdge.headers.get('location') ?? '').includes('cloudflareaccess.com'));
  const health = await (await direct('/api/institution/health')).json();
  check('S1', 'deployment health: staging, marker OK, Access configured, four limiters, ready', health.environment === 'staging' && health.checks.environment_marker === 'OK'
    && health.checks.access_configured && Object.values(health.checks.rate_limiters).every(Boolean) && health.ready, JSON.stringify(health.checks));

  // S13 Access JWT issuer / audience / signature / expiry verification
  for (const [kind, code] of [['aud', 'ACCESS_TOKEN_AUDIENCE'], ['iss', 'ACCESS_TOKEN_ISSUER'], ['signature', 'ACCESS_TOKEN_SIGNATURE'], ['expired', 'ACCESS_TOKEN_EXPIRED'], ['kid', 'ACCESS_TOKEN_UNKNOWN_KEY']]) {
    const f = await (await fetch(`${BASE}/__harness/forged?kind=${kind}`)).json();
    check('S13', `forged token (${kind}) refused with ${code}`, f.status === 401 && f.body.error === code, `${f.status} ${f.body.error}`);
  }

  // S12 migration 0010 present in the staging-marked database
  const schema = await (await fetch(`${BASE}/__harness/schema`)).json();
  check('S12', 'migration 0010 present: 7 workspace objects + 6 CRS provenance columns; marker = staging', schema.objects.length === 7 && schema.cols.length === 6
    && schema.marker?.value === 'staging' && schema.migrations.at(-1).includes('0010_council_workspace'), `${schema.objects.length} objects, ${schema.cols.length} cols`);

  // S2b an unprovisioned person sees a plain refusal with their own sign-in reference (for provisioning), and no data
  await context.clearCookies();
  await page.goto(`${BASE}/app`);
  await page.click('#login-new_manager');
  await page.waitForSelector('.ws-refused', { timeout: 15000 });
  const refused = await page.textContent('.ws-refused');
  check('S2', 'unprovisioned person: UNKNOWN_PRINCIPAL, own sign-in subject shown, no organisation data', refused.includes('UNKNOWN_PRINCIPAL') && refused.includes('sub-new_manager')
    && refused.includes('substriva-pilot-test.cloudflareaccess.com') && !refused.includes('TEST PILOT COUNCIL'));
  await shot('11-unprovisioned-signin-reference');

  // S2 staging banner, explicit imagery status, workspace CSP limited to the org's approved imagery host
  await context.clearCookies();
  await page.goto(`${BASE}/app`);
  const appResp = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === '/app'), page.click('#login-alpha_admin')]).then(([r]) => r);
  await page.waitForSelector('.ws-org strong', { timeout: 15000 });
  const csp = appResp.headers()['content-security-policy'] ?? '';
  check('S2', '/app served by the gate with a workspace CSP: img-src = self + the org\'s approved imagery host only', csp.includes("img-src 'self' data: blob: https://imagery.pilot-council.example")
    && !/img-src[^;]*https:(\s|;|$)/.test(csp) && appResp.headers()['cache-control'] === 'no-store', csp.slice(0, 160));
  check('S2', 'staging banner shown on every workspace page', (await page.locator('.ws-staging-banner').count()) === 1 && (await page.textContent('.ws-staging-banner')).includes('STAGING'));
  check('S2', 'imagery panel says plainly that only synthetic test imagery is configured', (await page.textContent('.ws-layers')).includes('Synthetic test imagery only'));

  // S4 a token-secured ArcGIS layer loads, and its token never reaches the browser
  await page.waitForFunction(() => document.querySelector('.ws-layers')?.textContent?.includes('Garden beds (token-secured)'), null, { timeout: 15000 });
  await page.waitForFunction(() => /token-secured[\s\S]*?\d+ features? in view/.test(document.querySelector('.ws-layers')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
  const secText = await page.textContent('.ws-layers');
  check('S4', 'token-secured council layer loads features through the server', /token-secured[\s\S]*?[1-9]\d* features? in view/.test(secText), secText.match(/token-secured[^\n]{0,80}/)?.[0]);
  await shot('12-staging-banner-secured-layer');

  // S6 prohibited / private upstream URLs fail; S7 unknown CRS fails rather than being guessed
  const probes = await page.evaluate(async () => {
    const post = async (path, body) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, (await r.json()).error]; };
    const urls = {
      http: 'http://gis.pilot-council.example/arcgis/rest/services/A/FeatureServer/0',
      localhost: 'https://localhost/arcgis/rest/services/A/FeatureServer/0',
      private_ip: 'https://10.0.0.5/arcgis/rest/services/A/FeatureServer/0',
      metadata_ip: 'https://169.254.169.254/arcgis/rest/services/A/FeatureServer/0',
      internal_name: 'https://metadata.google.internal/arcgis/rest/services/A/FeatureServer/0',
      userinfo: 'https://user:pw@gis.pilot-council.example/arcgis/rest/services/A/FeatureServer/0',
      odd_port: 'https://gis.pilot-council.example:8443/arcgis/rest/services/A/FeatureServer/0',
      not_approved: 'https://gis.some-other-council.example/arcgis/rest/services/A/FeatureServer/0',
      query_string: 'https://gis.pilot-council.example/arcgis/rest/services/A/FeatureServer/0?where=1=1',
      redirecting: 'https://gis.pilot-council.example/arcgis/rest/services/Bad/Redirect/FeatureServer/0',
      unknown_crs: 'https://gis.pilot-council.example/arcgis/rest/services/Bad/UnknownCRS/FeatureServer/0',
    };
    const out = {};
    for (const [k, url] of Object.entries(urls)) out[k] = await post('/api/institution/connections/arcgis', { url });
    out.snapshot_without_crs = await post('/api/institution/connections/geojson', { geojson: { type: 'FeatureCollection', features: [] } });
    out.foreign_secret = await post('/api/institution/connections/arcgis', { url: 'https://gis.pilot-council.example/arcgis/rest/services/OpenSpace/GardenBeds/FeatureServer/0', credential_secret_ref: 'ORGSECRET_ORG_TEST_BETA__ANYTHING' });
    return out;
  });
  const expect6 = { http: 'URL_HTTPS_REQUIRED', localhost: 'URL_HOST_NOT_ALLOWED', private_ip: 'URL_HOST_NOT_ALLOWED', metadata_ip: 'URL_HOST_NOT_ALLOWED',
    internal_name: 'URL_HOST_NOT_ALLOWED', userinfo: 'URL_CREDENTIALS_NOT_ALLOWED', odd_port: 'URL_PORT_NOT_ALLOWED', not_approved: 'HOST_NOT_APPROVED_FOR_ORGANISATION',
    query_string: 'URL_QUERY_NOT_ALLOWED', redirecting: 'UPSTREAM_REDIRECT_REFUSED', foreign_secret: 'CREDENTIAL_REFERENCE_INVALID' };
  for (const [k, code] of Object.entries(expect6)) check('S6', `prohibited upstream refused: ${k}`, probes[k][0] >= 400 && probes[k][1] === code, probes[k].join(' '));
  check('S7', 'layer declaring an unknown CRS is refused (SOURCE_CRS_UNRECOGNISED), not guessed', probes.unknown_crs[0] === 422 && probes.unknown_crs[1] === 'SOURCE_CRS_UNRECOGNISED', probes.unknown_crs.join(' '));
  check('S7', 'uploaded GeoJSON without a declared CRS is refused (DECLARED_CRS_REQUIRED)', probes.snapshot_without_crs[1] === 'DECLARED_CRS_REQUIRED', probes.snapshot_without_crs.join(' '));

  // S3 tenant B cannot reach tenant A's connection features, site evidence or imagery
  const alphaIds = await page.evaluate(async () => { const w = await (await fetch('/api/institution/workspace')).json(); return { conn: w.connections[0].id, site: w.sites[0].site_id }; });
  await context.clearCookies();
  await page.goto(`${BASE}/app`);
  await page.click('#login-beta_admin');
  await page.waitForSelector('.ws-org strong');
  const cross = await page.evaluate(async (ids) => {
    const st = async (p) => (await fetch(p)).status;
    return { features: await st(`/api/institution/connections/${ids.conn}/features?bbox=145.2137,-37.7792,145.2159,-37.7779`),
             evidence: await st(`/api/institution/sites/${ids.site}/evidence`), site: await st(`/api/institution/sites/${ids.site}`) };
  }, alphaIds);
  check('S3', 'tenant B gets 404 for tenant A\'s connection features, site and site evidence', cross.features === 404 && cross.evidence === 404 && cross.site === 404, JSON.stringify(cross));

  // S11 the council edits a linked bed: the panel says the source geometry CHANGED since it was linked
  await fetch(`${BASE}/__harness/edit-bed?oid=101&dx=0.4`);
  await context.clearCookies();
  await page.goto(`${BASE}/app`);
  await page.click('#login-alpha_admin');
  await page.waitForSelector('.ws-org strong');
  await zoomTo(20);
  await page.waitForFunction(() => document.querySelectorAll('path.leaflet-interactive[stroke="#3ddc84"]').length >= 1, null, { timeout: 15000 });
  await page.locator('path.leaflet-interactive[stroke="#3ddc84"]').first().click({ force: true });
  await page.waitForFunction(() => document.querySelector('.ws-panel')?.textContent?.includes('since it was linked'), null, { timeout: 10000 }).catch(() => {});
  const stale = await page.textContent('.ws-panel');
  check('S11', 'council edited the linked bed -> "Source geometry has CHANGED since it was linked"', stale.includes('has CHANGED since it was linked'));
  await shot('13-source-geometry-changed');
  await page.locator('.ws-close').click();

  // S14 normal imagery navigation never meets the tile limit; the limit itself engages under abuse; budgets are separate
  const before429 = limited.length;
  const box = await page.locator('.ws-mapwrap').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const sprintStart = Date.now();
  while (Date.now() - sprintStart < 15000) {
    for (let i = 0; i < 4; i++) { await page.mouse.move(cx, cy); await page.mouse.wheel(0, -240); await page.waitForTimeout(120); }
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx - 380, cy - 220, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(150);
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 420, cy + 260, { steps: 6 }); await page.mouse.up();
    for (let i = 0; i < 4; i++) { await page.mouse.move(cx, cy); await page.mouse.wheel(0, 240); await page.waitForTimeout(120); }
  }
  await page.waitForTimeout(1500);
  const times = tileTimes.filter((t) => t >= sprintStart);
  let peak = 0;
  for (let i = 0, j = 0; i < times.length; i++) { while (times[i] - times[j] >= 10000) j++; peak = Math.max(peak, i - j + 1); }
  const tileLimit = LIMITS.RL_IMAGERY_TILES.limit;
  check('S14', `fast pan/zoom for 15 s: no 429 anywhere; peak tiles in any 10 s window below the ${tileLimit}/10 s per-person ceiling`,
    limited.length === before429 && peak < tileLimit, `${times.length} tile requests, peak ${peak}/10 s, ceiling ${tileLimit}/10 s (${(tileLimit / Math.max(peak, 1)).toFixed(1)}x headroom)`);
  writeFileSync(`${OUT}/tile-navigation-measurement.json`, JSON.stringify({ sprint_ms: 15000, tile_requests: times.length, peak_per_10s: peak, ceiling_per_10s: tileLimit, http_429: limited.length - before429 }, null, 2));

  const abuser = await browser.newContext();
  await abuser.addCookies([{ name: 'pilot_access_session', value: 'alpha_ro', url: BASE }]);
  const ap = await abuser.newPage();
  await ap.goto(`${BASE}/app`);
  await ap.waitForSelector('.ws-org strong');
  const burst = await ap.evaluate(async (n) => {
    const codes = {};
    for (let i = 0; i < n; i += 50) {
      const batch = await Promise.all(Array.from({ length: 50 }, (_, k) => fetch(`/api/institution/imagery/img_test_pilot_ortho/23/${i + k}/1`).then((r) => r.status)));
      for (const c of batch) codes[c] = (codes[c] ?? 0) + 1;
    }
    const read = (await fetch('/api/institution/workspace')).status;
    return { codes, read };
  }, tileLimit + 100);
  check('S14', `abuse: ${tileLimit + 100} rapid tile requests from one person -> 429 RATE_LIMITED after the ceiling`, (burst.codes[429] ?? 0) > 0, JSON.stringify(burst.codes));
  check('S14', 'that person\'s ordinary reads still work (separate READ budget)', burst.read === 200, `workspace ${burst.read}`);
  const otherTile = await page.evaluate(async () => (await fetch('/api/institution/imagery/img_test_pilot_ortho/20/937325/643000')).status);
  check('S14', 'a colleague\'s tiles are unaffected (per-person keys, not shared office IP)', otherTile === 200, `HTTP ${otherTile}`);
  await abuser.close();

  // S4/S5 final sweep: no imagery or ArcGIS credential (value or secret name) anywhere the browser saw
  const everything2 = seen.urls.join('\n') + seen.bodies.join('\n') + (await page.content());
  check('S4', 'ArcGIS token value never reached the browser', !everything2.includes(GIS_TOKEN));
  check('S4', 'ArcGIS token secret name never reached the browser', !everything2.includes(GIS_TOKEN_NAME));
  check('S5', 'imagery key value and name never reached the browser (full session)', !everything2.includes(SECRET) && !everything2.includes(SECRET_NAME));
  check('S5', 'no browser request went to the GIS or imagery provider host', !seen.urls.some((u) => u.includes('pilot-council.example')));
} catch (e) {
  check(0, 'scenario ran to completion', false, e?.stack ?? e);
  await shot('99-failure').catch(() => {});
} finally {
  await browser.close();
  writeFileSync(`${OUT}/results.json`, JSON.stringify({ base: BASE, ran_at: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results }, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nPILOT ACCEPTANCE: ${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
