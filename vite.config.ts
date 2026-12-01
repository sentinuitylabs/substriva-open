/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Build provenance: commit, dirty flag and commit time (not wall clock). Added by the land-manager integration. */
function buildMeta() {
  const git = (cmd: string) => { try { return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
  const sha = git('rev-parse HEAD') || 'unknown';
  const dirty = sha === 'unknown' ? true : git('status --porcelain --untracked-files=no') !== '';
  const epoch = process.env.SOURCE_DATE_EPOCH;
  const sourceTime = epoch ? new Date(Number(epoch) * 1000).toISOString() : (git('show -s --format=%cI HEAD') || 'unknown');
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
  return { version: pkg.version, commit: sha, commitShort: sha.slice(0, 12), dirty, sourceTime, dataMode: (process.env.VITE_DATA_MODE ?? 'live').toLowerCase() };
}

/**
 * Fixture data must never reach a public deployment by accident. A production
 * build with VITE_DATA_MODE=fixture stops here unless someone has deliberately
 * set ALLOW_FIXTURE_BUILD=true, which is what a design-review preview does.
 */
function assertFixturesAreDeliberate(command: string, mode: string) {
  const dataMode = (process.env.VITE_DATA_MODE ?? 'live').toLowerCase();
  const allowed = process.env.ALLOW_FIXTURE_BUILD === 'true';

  if (command === 'build' && dataMode === 'fixture' && !allowed) {
    throw new Error(
      [
        'Refusing to build: VITE_DATA_MODE=fixture produces a site full of invented',
        'places, councils and documents. If this is a review preview, run it again',
        'with ALLOW_FIXTURE_BUILD=true and do not attach it to the public domain.',
        `(vite mode: ${mode})`,
      ].join('\n'),
    );
  }
}

export default defineConfig(({ command, mode }) => {
  assertFixturesAreDeliberate(command, mode);

  return {
    define: {
      __SUBSTRIVA_BUILD__: JSON.stringify(buildMeta()),
      // Always a literal, normalised to lower case, so the fixture branch in src/evidence/dataset.ts is removed from a
      // live build entirely (fixture JSON was previously bundled into production even though it was never shown).
      'import.meta.env.VITE_DATA_MODE': JSON.stringify((process.env.VITE_DATA_MODE ?? 'live').toLowerCase()),
    },
    plugins: [react(), { name: 'substriva-build-meta', generateBundle() { this.emitFile({ type: 'asset', fileName: 'build-meta.json', source: `${JSON.stringify(buildMeta(), null, 2)}\n` }); } }],

    build: {
      outDir: 'dist',
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');

            if (
              normalized.includes('/node_modules/react-router/') ||
              normalized.includes('/node_modules/react-router-dom/')
            ) {
              return 'router';
            }
          },
        },
      },
    },

    test: {
      environment: 'node',
      include: ['tests/**/*.test.ts'],
    },
  };
});
