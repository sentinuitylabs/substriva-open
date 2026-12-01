/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global process, console */
/**
 * CLI: validate a pilot config and write the provisioning SQL.
 *   npm run pilot:sql -- <config.json> <out.sql>
 * Exit 0 = SQL written; 1 = validation errors (nothing written).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildPilotSql, type PilotConfig } from './pilot_config';

const [configPath, outPath] = process.argv.slice(2);
if (!configPath || !outPath) { console.error('usage: npm run pilot:sql -- <config.json> <out.sql>'); process.exit(2); }
const cfg = JSON.parse(readFileSync(configPath, 'utf8')) as PilotConfig;
const plan = await buildPilotSql(cfg);
for (const s of plan.summary) console.log(`  ${s}`);
for (const p of plan.pendingMembers) console.log(`  PENDING ${p}`);
if (plan.errors.length) {
  console.error(`\nPILOT CONFIG: ${plan.errors.length} problem(s). Nothing written.`);
  for (const e of plan.errors) console.error(`  - ${e}`);
  process.exit(1);
}
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, plan.sql);
console.log(`\nPILOT CONFIG: OK. SQL written to ${outPath}`);
if (plan.secretNames.length) {
  console.log('Set these Pages secrets on the STAGING project (values from the council/provider, never committed):');
  for (const n of plan.secretNames) console.log(`  npx wrangler pages secret put ${n} --project-name substriva-staging`);
}
