/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global process, console */
/**
 * npm run alignment:check -- --layer <ArcGIS layer URL> --ids 101,102,103 [--token-env NAME] [--workspace <features.json>]
 *                            [--tolerance-m 0.10] [--out deploy/staging/out/alignment]
 * Runs from Zaak's machine (or the officer's) straight to the council layer, read-only. A token, if the layer is
 * secured, is read from an environment variable named by --token-env and never written to the report.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { alignmentCsv, alignmentMarkdown, runAlignmentCheck } from './alignment_check';

const args = process.argv.slice(2);
const arg = (k: string, d?: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const layer = arg('--layer');
const ids = (arg('--ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (!layer || !/^https:\/\//.test(layer) || ids.length === 0) {
  console.error('usage: npm run alignment:check -- --layer https://<host>/arcgis/rest/services/<...>/FeatureServer/<n> --ids 101,102,103 [--token-env NAME] [--workspace features.json] [--tolerance-m 0.10]');
  process.exit(2);
}
const tokenEnv = arg('--token-env');
const token = tokenEnv ? process.env[tokenEnv] ?? null : null;
if (tokenEnv && !token) { console.error(`environment variable ${tokenEnv} is empty`); process.exit(2); }
const out = arg('--out', 'deploy/staging/out/alignment')!;
const ws = arg('--workspace');
const report = await runAlignmentCheck({ layerUrl: layer.replace(/\/+$/, ''), ids, token, toleranceM: Number(arg('--tolerance-m', '0.10')),
  fetcher: (u) => fetch(u, { redirect: 'error' }), workspaceFeatures: ws ? JSON.parse(readFileSync(ws, 'utf8')) : null });
mkdirSync(out, { recursive: true });
const stamp = report.generated_at.replace(/[:.]/g, '-');
writeFileSync(`${out}/alignment-${stamp}.md`, alignmentMarkdown(report));
writeFileSync(`${out}/alignment-${stamp}.csv`, alignmentCsv(report));
writeFileSync(`${out}/alignment-${stamp}.json`, JSON.stringify(report, null, 2));
console.log(alignmentMarkdown(report));
console.log(`Written to ${out}/alignment-${stamp}.{md,csv,json}`);
