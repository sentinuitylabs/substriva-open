/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// Test-only D1 stand-in over node:sqlite, running the REAL migration files with
// foreign keys enforced. batch() is atomic, as D1's is.
import { createRequire } from 'node:module';
// node:sqlite is loaded via require: Vite 5 does not yet list it as a builtin.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;
import { readFileSync } from 'node:fs';
import type { D1Like, D1Stmt } from '../../src/institution/identity';

const norm = (v: unknown) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

export function openD1(migrationFiles: string[]): { d1: D1Like; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys=ON');
  for (const f of migrationFiles) raw.exec('BEGIN;\n' + readFileSync(f, 'utf-8').replace(/^\uFEFF/, '') + '\nCOMMIT;');
  class Stmt implements D1Stmt {
    constructor(readonly sql: string, readonly params: unknown[] = []) {}
    bind(...values: unknown[]) { return new Stmt(this.sql, values.map(norm)); }
    async first<T>() { return ((raw.prepare(this.sql).get(...(this.params as never[])) as T) ?? null); }
    async all<T>() { return { results: raw.prepare(this.sql).all(...(this.params as never[])) as T[] }; }
    async run() { return raw.prepare(this.sql).run(...(this.params as never[])); }
    runSync() { return raw.prepare(this.sql).run(...(this.params as never[])); }
  }
  const d1: D1Like = {
    prepare: (sql) => new Stmt(sql),
    async batch(statements) {
      raw.exec('BEGIN');
      try { const out = statements.map((s) => (s as Stmt).runSync()); raw.exec('COMMIT'); return out; }
      catch (error) { raw.exec('ROLLBACK'); throw error; }
    },
  };
  return { d1, raw };
}
