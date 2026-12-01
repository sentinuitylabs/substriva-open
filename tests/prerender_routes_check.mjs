/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// Post-build sign-off for tools/ssr/prerender_routes.tsx. Run after `npm run prerender:routes`.
// Fails if a public page is not readable without JavaScript, if a private surface is listed or pre-rendered,
// or if _redirects would override pre-rendered pages again.
import { existsSync, readFileSync } from 'node:fs';

const fail = (m) => { console.error(`PRERENDER ROUTES CHECK: FAIL - ${m}`); process.exit(1); };
const read = (p) => readFileSync(p, 'utf8');
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
const ROUTES = ['/', '/access', '/security', '/privacy', '/terms', '/land-managers', '/how-it-works', '/councils', '/mission', '/research',
  '/stewardship', '/participate', '/correct', '/places', '/atlas'];
const MUST = { '/': ['Land manager sign in', 'Alongside your GIS, not instead of it.', 'Context, not clearance.'],
  '/access': ['Nothing becomes public automatically', 'by itself, open a council workspace'],
  '/security': ['no security certification or accreditation', 'does not currently guarantee that data stays in Australia'],
  '/privacy': ['we do not claim a compliance status', 'never the names or emails'],
  '/terms': ['not legal, title, survey', 'Attribution is not endorsement'] };

for (const r of ROUTES) {
  const file = r === '/' ? 'dist/index.html' : `dist${r}/index.html`;
  if (!existsSync(file)) fail(`${r} was not pre-rendered`);
  const html = read(file);
  if (!html.includes(`<link rel="canonical" href="https://substriva.com.au${r}" />`)) fail(`${r} canonical is not itself`);
  if (!html.includes(`<meta property="og:url" content="https://substriva.com.au${r}" />`)) fail(`${r} og:url is not itself`);
  const body = text(html.split('<div id="root">')[1] ?? '');
  if (body.length < 800) fail(`${r} has only ${body.length} characters of readable text`);
  for (const phrase of MUST[r] ?? []) if (!body.includes(phrase)) fail(`${r} is missing "${phrase}"`);
  if (/substriva-brand-release|substriva-final-/.test(html)) fail(`${r} exposes internal release metadata`);
  if (html.includes('noindex')) fail(`${r} is marked noindex`);
  if (html.includes(String.fromCharCode(0)) || html.includes('\uFFFD')) fail(`${r} contains a NUL or replacement character (corrupted text)`);
}
const shell = read('dist/shell.html');
if (!shell.includes('<div id="root"></div>') || !shell.includes('noindex')) fail('shell.html must be the empty, noindex app shell');
const sitemap = read('dist/sitemap.xml');
for (const r of ROUTES) if (!sitemap.includes(`<loc>https://substriva.com.au${r}</loc>`)) fail(`sitemap misses ${r}`);
if (/\/app|\/demo|\/api\//.test(sitemap)) fail('sitemap lists a private or demonstration surface');
const redirects = read('dist/_redirects').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
if (redirects.some((l) => /^\/\*\s/.test(l.trim()))) fail('_redirects has a catch-all that would override pre-rendered pages');
for (const r of ROUTES) if (redirects.some((l) => l.trim().split(/\s+/)[0] === r)) fail(`_redirects rewrites pre-rendered ${r}`);
for (const l of redirects) {
  const [, target, status] = l.trim().split(/\s+/);
  if (status === '200' && /\.html$/.test(target ?? '')) fail(`_redirects rewrite to ${target} would be answered with a 308 to the extensionless path; use the extensionless target`);
}
for (const p of ['/manager/*', '/place/*']) if (!redirects.some((l) => { const [s, t, c] = l.trim().split(/\s+/); return s === p && t === '/shell' && c === '200'; })) fail(`${p} must rewrite to /shell with status 200`);
const robots = read('dist/robots.txt');
for (const need of ['Disallow: /app', 'Disallow: /api/institution/', 'Sitemap: https://substriva.com.au/sitemap.xml']) if (!robots.includes(need)) fail(`robots.txt lacks "${need}"`);
console.log(`PRERENDER ROUTES CHECK: PASS (${ROUTES.length} routes readable without JavaScript, sitemap and redirects sound)`);
