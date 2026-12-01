#!/usr/bin/env node
/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/* global process */
/**
 * TEST DOUBLE for wrangler, used only by deploy/staging/tests/Test-SubstrivaStaging.ps1.
 * Simulates the Cloudflare account state in a JSON file (FAKE_WRANGLER_STATE) and logs every invocation
 * (argv, cwd, and the database_name of any --config file) so the test can assert what the deploy script did.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';

const statePath = process.env.FAKE_WRANGLER_STATE;
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const configPath = flag('--config');
let configDb = null;
if (configPath && existsSync(configPath)) {
  const m = /database_name\s*=\s*"([^"]+)"/.exec(readFileSync(configPath, 'utf8'));
  configDb = m ? m[1] : null;
}
const stdin = (() => { try { return argv[0] === 'pages' && argv[1] === 'secret' && argv[2] === 'put' ? readFileSync(0, 'utf8') : ''; } catch { return ''; } })();
state.log.push({ argv, cwd: process.cwd(), configDb, stdinLength: stdin.length });
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
const out = (v) => { process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v)); };
const done = (code = 0) => { save(); process.exit(code); };
const [a, b, c] = argv;
const db = (name) => state.d1.find((d) => d.name === name);

if (a === 'whoami') { out(state.loggedIn ? { loggedIn: true, accounts: state.accounts } : { loggedIn: false }); done(state.loggedIn ? 0 : 1); }
if (a === 'd1' && b === 'list') { out(state.d1.map(({ name, uuid }) => ({ uuid, name, created_at: '2026-10-01' }))); done(); }
if (a === 'd1' && b === 'execute') {
  const d = db(c);
  if (!d) { process.stderr.write('database not found'); done(1); }
  const file = flag('--file');
  if (file) {
    const sql = readFileSync(file, 'utf8');
    if (sql.includes('_substriva_environment')) { d.marker = /VALUES \('environment', '([a-z]+)'/.exec(sql)[1]; d.tables.push('_substriva_environment'); }
    else d.extraSql = (d.extraSql ?? 0) + 1;
    out([{ results: [], success: true }]); done();
  }
  const sql = flag('--command') ?? '';
  let results = [];
  if (/FROM sqlite_master WHERE type = 'table'/.test(sql)) results = d.tables.map((name) => ({ name }));
  else if (/FROM _substriva_environment/.test(sql)) results = d.marker ? [{ value: d.marker }] : [];
  else if (/FROM d1_migrations/.test(sql)) results = (d.applied ?? []).map((name) => ({ name }));
  else if (/IN \('org_workspaces'/.test(sql)) results = [{ n: d.applied?.includes('0010_council_workspace.sql') ? 7 : 0 }];
  else if (/pragma_table_info\('site_geometries'\)/.test(sql)) results = [{ n: d.applied?.includes('0010_council_workspace.sql') ? 6 : 0 }];
  else if (/foreign_key_check/i.test(sql)) results = [];
  out([{ results, success: true, meta: {} }]); done();
}
if (a === 'd1' && b === 'migrations') {
  const d = db(argv[3]);
  const all = readdirSync(process.env.FAKE_MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const pending = all.filter((f) => !(d.applied ?? []).includes(f));
  if (c === 'list') { out(pending.length ? `Migrations to be applied:\n${pending.join('\n')}` : 'No migrations to apply!'); done(); }
  if (c === 'apply') { d.applied = all; d.tables.push('d1_migrations', 'partner_users', 'org_workspaces'); out('Migrations applied'); done(); }
}
if (a === 'd1' && (b === 'export' || b === 'time-travel')) { out(b === 'time-travel' ? { bookmark: 'fake-bookmark' } : 'exported'); done(); }
if (a === 'pages' && b === 'project' && c === 'list') { out(state.projects.map((p) => ({ 'Project Name': p, 'Project Domains': `${p}.pages.dev` }))); done(); }
if (a === 'pages' && b === 'project' && c === 'create') { state.projects.push(argv[3]); out('created'); done(); }
if (a === 'pages' && b === 'secret' && c === 'put') { const p = flag('--project-name'); (state.secrets[p] ??= []).push(argv[3]); out('Success! Uploaded secret'); done(); }
if (a === 'pages' && b === 'secret' && c === 'list') {
  const p = flag('--project-name');
  out(`The "production" environment of your Pages project "${p}" has access to the following secrets:\n${(state.secrets[p] ?? []).map((n) => `  - ${n}: Value Encrypted`).join('\n')}\n`);
  done();
}
if (a === 'pages' && b === 'deploy') { state.deployed = { project: flag('--project-name'), cwd: process.cwd() }; out(`Deployment complete! Take a peek over at https://fake1234.${flag('--project-name')}.pages.dev`); done(); }
process.stderr.write(`fake-wrangler: unhandled ${argv.join(' ')}`);
done(9);
