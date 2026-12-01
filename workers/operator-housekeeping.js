/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Substriva verified-organisation work-log housekeeping.
 *
 * Deploy only after PARTNERS_DB points at the production partner database and
 * migration 0004 has been applied. Raw work-session location rows disappear by
 * cascade when their parent session passes delete_after (90 days).
 */
async function purge(env) {
  if (!env.PARTNERS_DB) throw new Error('PARTNERS_DB is not configured');
  const now = new Date();
  const nowIso = now.toISOString();
  const staleActiveBefore = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString();

  // A browser disappearing must not leave a permanently active session.
  await env.PARTNERS_DB.prepare(
    "UPDATE partner_operator_sessions SET status='expired', ended_at=COALESCE(ended_at,?), updated_at=? WHERE status='active' AND started_at < ?",
  ).bind(nowIso, nowIso, staleActiveBefore).run();

  // Deleting a session cascades to partner_operator_track_points.
  const deleted = await env.PARTNERS_DB.prepare(
    'DELETE FROM partner_operator_sessions WHERE delete_after < ?',
  ).bind(nowIso).run();

  await env.PARTNERS_DB.prepare(
    'DELETE FROM substriva_admin_sessions WHERE expires_at < ? OR revoked_at IS NOT NULL',
  ).bind(nowIso).run();

  return { deletedSessions: Number(deleted.meta?.changes ?? 0), ranAt: nowIso };
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(purge(env));
  },
  async fetch() {
    return new globalThis.Response('Not found', { status: 404 });
  },
};

export { purge };
