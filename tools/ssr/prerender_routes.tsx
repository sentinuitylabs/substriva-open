/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Build-time pre-render of the public routes, from the same React route tree the browser runs.
 *
 *   npm run build && npm run prerender && npm run prerender:routes
 *
 * For each route in ROUTES, writes dist/<route>/index.html: the built index.html with the route's own title,
 * description, canonical URL and Open Graph tags, and the rendered page inside #root. The browser then mounts the
 * app over it (createRoot), so what a crawler, a link preview or a no-JavaScript client reads is exactly what a
 * visitor sees. Also writes dist/shell.html (the untouched app shell) for client-only routes (see public/_redirects)
 * and dist/sitemap.xml (public routes, plus any /site and /record pages tools/prerender.py produced).
 *
 * The workspace (/app) and the demonstration (/demo) are never pre-rendered or listed.
 */
import { renderToPipeableStream, renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Writable } from 'node:stream';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppRoutes } from '../../src/App';

const ORIGIN = 'https://substriva.com.au';
const DIST = process.argv[2] ?? 'dist';

/** [path, title, description]. Titles lead with what the page is. */
export const ROUTES: [string, string, string][] = [
  ['/about', 'About Substriva', 'What Substriva is, where it started, who operates it and how it stays independent of the records it holds.'],
  ['/', 'Substriva — Land, made legible. Public-land context, starting in Victoria',
   'Environmental knowledge should outlast the people who record it. Freely accessible environmental record technology that keeps treatment history across sites, seasons and changing crews, alongside council GIS. Moving towards an open-source release. Context, not clearance.'],
  ['/evaluate', 'Evaluate Substriva — institutional evaluation', 'What Substriva does, its current development status, the no-licence-fee evaluation proposition, the open-source direction, technical limitations and how to ask about an evaluation.'],
  ['/access', 'Institutional access for councils and land managers — Substriva',
   'How councils and land managers use Substriva alongside their GIS: sign in through your own organisation, bring existing layers, keep records private until your publisher publishes, export at any time.'],
  ['/security', 'Security — Substriva', 'Identity, organisation separation, read-only GIS connections, encryption, hosting and audit, stated plainly. No certification is claimed.'],
  ['/privacy', 'Privacy — Substriva', 'What Substriva collects, why, who sees it, how long it is kept and how to ask about it.'],
  ['/terms', 'Terms of use — Substriva', 'Substriva is contextual and evidentiary information, not legal, title, survey, environmental or safety clearance. Context, not clearance.'],
  ['/land-managers', 'For land managers — Substriva', 'How councils, contractors and land managers keep treatment history, have it reviewed, and choose what is published. Evidence labels, what the public may infer, and how an evaluation works.'],
  ['/how-it-works', 'How it works — Substriva', 'How a public record becomes a Substriva record: the source, its date, what it establishes and what it leaves unknown.'],
  ['/councils', 'Victorian council searches — Substriva', 'Every Victorian council, and what was searched and found in its public documents. No record located is not evidence that nothing happened.'],
  ['/mission', 'Mission — Substriva', 'Ways to improve the public-land record: verify a source, correct a record, help a land manager connect data, or stress-test the method.'],
  ['/research', 'Methods, research and limitations — Substriva', 'Why Substriva exists, the reference corridor, the evidence contract and how corrections work.'],
  ['/research-access', 'Research & Education — Substriva', 'Explore Substriva’s provenance and uncertainty model using synthetic demonstration records and provide structured feedback.'],
  ['/stewardship', 'Stewardship and continuity — Substriva', 'How Substriva is meant to outlast any one custodian: continuity principles, the open-source direction and how to support the project without changing what any record says.'],
  ['/participate', 'Collaborate on the record — Substriva', 'How land managers can help keep public-land records accurate: point to the right pages, correct a record, confirm who manages a site.'],
  ['/correct', 'Report a correction — Substriva', 'How to report an error in a Substriva record. Corrections supersede; nothing is silently overwritten.'],
  ['/places', 'Places in the pilot — Substriva', 'Places with checked public records, each with its sources and what remains unknown.'],
  ['/atlas', 'Australia Atlas — Substriva', 'National view of public-land evidence, jurisdiction by jurisdiction. Victoria is the first jurisdiction with a working evidence layer.'],
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Two passes. The streaming renderer is used only to wait until every lazy route module has loaded; its bytes are
 * discarded, because React 18's stream buffer was observed emitting NUL bytes beside multi-byte characters (the
 * apostrophe in "organisation’s" on /security). The page itself is then taken from renderToString, which renders
 * already-resolved lazy components synchronously and does not use that buffer.
 */
function warm(path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const sink = new Writable({ write(_c, _e, cb) { cb(); } });
    sink.on('finish', () => resolve());
    const stream = renderToPipeableStream(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>, {
      onAllReady() { stream.pipe(sink); }, onShellError: reject, onError: reject,
    });
  });
}

async function render(path: string): Promise<string> {
  await warm(path);
  const html = renderToString(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
  if (/<template|<!--\$\?-->/.test(html)) throw new Error(`${path}: a lazy route was still pending after warm-up`);
  return html;
}

function withMeta(template: string, path: string, title: string, description: string, body: string): string {
  const url = `${ORIGIN}${path}`;
  const set = (out: string, re: RegExp, tag: string) => (re.test(out) ? out.replace(re, tag) : out.replace('</head>', `    ${tag}\n  </head>`));
  let out = template.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  out = set(out, /<meta name="description"[^>]*>/, `<meta name="description" content="${esc(description)}" />`);
  out = set(out, /<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${esc(url)}" />`);
  out = set(out, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(title)}" />`);
  out = set(out, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(description)}" />`);
  out = set(out, /<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${esc(url)}" />`);
  out = set(out, /<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${esc(title)}" />`);
  out = set(out, /<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${esc(description)}" />`);
  const n = (out.match(/<div id="root"><\/div>/g) ?? []).length;
  if (n !== 1) throw new Error('dist/index.html must contain exactly one empty <div id="root"></div>');
  return out.replace('<div id="root"></div>', `<div id="root">${body}</div>`);
}

// React Router's Link uses useLayoutEffect; React warns once per render on the server. Harmless here (the client
// mounts fresh with createRoot), so only that exact warning is filtered; every other error still surfaces.
const consoleError = console.error;
console.error = (...args: unknown[]) => { if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return; consoleError(...args); };

async function main() {
  const shellPath = join(DIST, 'shell.html');
  const indexPath = join(DIST, 'index.html');
  // The pristine shell is captured once, before index.html is replaced by the pre-rendered homepage. On a re-run it is
  // recovered from shell.html with the shell's own noindex tag removed, so the result is the same however often this runs.
  const NOINDEX = '\n    <meta name="robots" content="noindex" />';
  const template = existsSync(shellPath) ? readFileSync(shellPath, 'utf8').replace(NOINDEX, '') : readFileSync(indexPath, 'utf8');
  if (!/<div id="root"><\/div>/.test(template) || template.includes('content="noindex"')) throw new Error('no pristine app shell found (expected an empty #root)');
  const shell = template.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />${NOINDEX}`);
  writeFileSync(shellPath, shell);
  const written: string[] = [];
  for (const [path, title, description] of ROUTES) {
    const body = await render(path);
    if (body.length < 400) throw new Error(`${path} rendered almost nothing (${body.length} bytes)`);
    if (/Page not found|NotFound/.test(body) && path !== '/') throw new Error(`${path} rendered the not-found page`);
    const file = path === '/' ? indexPath : join(DIST, path.slice(1), 'index.html');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, withMeta(template, path, title, description, body));
    written.push(path);
  }
  // Sitemap: public routes plus any per-site / per-record pages tools/prerender.py produced.
  const extra: string[] = [];
  for (const dir of ['site', 'record']) {
    const d = join(DIST, dir);
    if (existsSync(d)) for (const slug of readdirSync(d)) if (existsSync(join(d, slug, 'index.html'))) extra.push(`/${dir}/${slug}`);
  }
  const urls = [...written, ...extra.sort()];
  writeFileSync(join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    urls.map((u) => `  <url><loc>${esc(ORIGIN + u)}</loc></url>`).join('\n')}\n</urlset>\n`);
  console.log(`PRERENDER ROUTES: ${written.length} public routes, ${extra.length} site/record pages in sitemap, shell.html written`);
}

main().catch((e) => { console.error(e); process.exit(1); });
