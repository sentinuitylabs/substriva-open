/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// Bundle tools/ssr/prerender_routes.tsx for Node and run it against dist/.
// Uses the same VITE_* environment the Vite build saw, so pre-rendered text matches the client exactly.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = process.argv[2] ?? 'dist';
const meta = readFileSync(`${root}${dist}/build-meta.json`, 'utf8').trim();
const viteEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('VITE_')));
const stub = `${root}tools/ssr/browser-only-stub.ts`;

await build({
  entryPoints: [`${root}tools/ssr/prerender_routes.tsx`],
  outfile: `${root}.build/prerender_routes.mjs`,
  bundle: true, platform: 'node', format: 'esm', target: 'node22', jsx: 'automatic', logLevel: 'warning',
  loader: { '.css': 'empty' },
  plugins: [{
    name: 'browser-only',
    setup(b) {
      // Browser-only packages (and every subpath, e.g. leaflet/dist/leaflet.css or sql.js/...wasm?url) resolve to inert stubs.
      b.onResolve({ filter: /^(leaflet|pmtiles|sql\.js)(\/.*)?$/ }, (a) =>
        (/\.css$|\?url$/.test(a.path) ? { path: a.path, namespace: 'empty' } : { path: stub }));
      b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'export default "";', loader: 'js' }));
      // Image imports become their public file name (11 Oct 2026). Without this the pre-render build stopped at
      // the Earth hero's .jpg imports and no route was pre-rendered. The client re-renders, so only text matters.
      b.onResolve({ filter: /\.(jpe?g|png|webp|svg)(\?url)?$/ }, (a) => ({ path: a.path, namespace: 'asset-url' }));
      b.onLoad({ filter: /.*/, namespace: 'asset-url' }, (a) => ({ contents: `export default ${JSON.stringify('/assets/' + a.path.split('/').pop().replace(/\?url$/, ''))};`, loader: 'js' }));
    },
  }],
  define: { __SUBSTRIVA_BUILD__: meta, 'import.meta.env': JSON.stringify(viteEnv), 'import.meta.glob': '__ssrGlob' },
  // import.meta.glob is Vite-only; in the pre-render it resolves to an empty map (region images are client-side).
  banner: { js: 'import { createRequire } from "module"; const require = createRequire(import.meta.url); const __ssrGlob = () => ({});' },
});
const r = spawnSync(process.execPath, [`${root}.build/prerender_routes.mjs`, `${root}${dist}`], { stdio: 'inherit' });
process.exit(r.status ?? 1);
