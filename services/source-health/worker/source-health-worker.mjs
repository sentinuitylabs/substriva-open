/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
const MAX_PROBE_BYTES = 2 * 1024 * 1024;
const WORKER_VERSION = 'substriva-source-health/2026-09-26-v1';

export function classifyHealth(status) {
  if (status >= 200 && status < 400) return 'HEALTHY';
  if (status === 401 || status === 403) return 'AUTH_REQUIRED';
  if (status === 429 || status >= 500) return 'DEGRADED';
  if (status >= 400) return 'UNAVAILABLE';
  return 'UNKNOWN';
}

export function classifyRun(status, truncated = false) {
  if (status >= 200 && status < 400) return truncated ? 'PARTIAL' : 'SUCCEEDED';
  return 'FAILED';
}

export function makeId(prefix, sourceId, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 17);
  const suffix = sourceId.replace(/^src_/, '').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 36);
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `${prefix}_${stamp}_${suffix}_${rand}`;
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readBodyCapped(response, maxBytes = MAX_PROBE_BYTES) {
  if (!response.body) return { bytes: new Uint8Array(), truncated: false };

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      if (total + value.byteLength > maxBytes) {
        const remaining = Math.max(0, maxBytes - total);
        if (remaining > 0) chunks.push(value.slice(0, remaining));
        total += remaining;
        truncated = true;
        await reader.cancel('probe byte cap reached');
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated };
}

async function latestSuccessfulHash(db, sourceId) {
  const row = await db.prepare(`
    SELECT content_sha256, started_at
    FROM source_ingest_runs
    WHERE source_id = ?1
      AND run_status IN ('SUCCEEDED','PARTIAL')
      AND content_sha256 IS NOT NULL
    ORDER BY started_at DESC
    LIMIT 1
  `).bind(sourceId).first();
  return row || null;
}

async function appendResult(db, source, result) {
  const checkedAt = result.completedAt;
  const healthId = makeId('chk', source.source_id, new Date(checkedAt));
  const ingestId = makeId('ing', source.source_id, new Date(result.startedAt));

  const healthDetail = JSON.stringify({
    probe: 'canonical_url',
    canonical_url: source.canonical_url,
    changed_since_last_success: result.changed,
    previous_hash_started_at: result.previousHashStartedAt,
    response_bytes_hashed: result.bytesHashed,
    truncated: result.truncated,
    error: result.error || null,
  });

  await db.batch([
    db.prepare(`
      INSERT INTO source_health_checks (
        health_check_id, source_id, checked_at, health_status,
        http_status, response_time_ms, detail, worker_ref
      ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
    `).bind(
      healthId,
      source.source_id,
      checkedAt,
      result.healthStatus,
      result.httpStatus,
      result.responseTimeMs,
      healthDetail,
      WORKER_VERSION,
    ),
    db.prepare(`
      INSERT INTO source_ingest_runs (
        ingest_run_id, source_id, started_at, completed_at, run_status,
        fetch_method, upstream_http_status, upstream_etag,
        upstream_last_modified, content_sha256, records_seen,
        records_accepted, records_rejected, error_summary, worker_ref
      ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,0,0,?11,?12)
    `).bind(
      ingestId,
      source.source_id,
      result.startedAt,
      checkedAt,
      result.runStatus,
      source.access_method,
      result.httpStatus,
      result.etag,
      result.lastModified,
      result.hash,
      result.error,
      WORKER_VERSION,
    ),
  ]);

  return { health_check_id: healthId, ingest_run_id: ingestId };
}

export async function probeSource(source, env) {
  const started = new Date();
  const previous = await latestSuccessfulHash(env.PARTNERS_DB, source.source_id);
  const startedMs = Date.now();

  try {
    const response = await fetch(source.canonical_url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'accept': 'text/html,application/json;q=0.9,*/*;q=0.5',
        'user-agent': 'SubstrivaSourceHealth/1.0 (+https://substriva.com.au)',
        'cache-control': 'no-cache',
      },
    });

    const responseTimeMs = Date.now() - startedMs;
    const status = response.status;
    const healthStatus = classifyHealth(status);
    let hash = null;
    let bytesHashed = 0;
    let truncated = false;

    if (status >= 200 && status < 400) {
      const body = await readBodyCapped(response);
      bytesHashed = body.bytes.byteLength;
      truncated = body.truncated;
      if (bytesHashed > 0) hash = await sha256Hex(body.bytes);
    } else {
      try { await response.body?.cancel(); } catch { /* best-effort body cancellation */ }
    }

    const completedAt = new Date().toISOString();
    const changed = Boolean(hash && previous?.content_sha256 && hash !== previous.content_sha256);
    const result = {
      startedAt: started.toISOString(),
      completedAt,
      httpStatus: status,
      responseTimeMs,
      healthStatus,
      runStatus: classifyRun(status, truncated),
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
      hash,
      bytesHashed,
      truncated,
      changed,
      previousHashStartedAt: previous?.started_at || null,
      error: truncated ? `Probe exceeded ${MAX_PROBE_BYTES} byte cap; hash covers prefix only.` : null,
    };

    const ids = await appendResult(env.PARTNERS_DB, source, result);
    return { source_id: source.source_id, ...result, ...ids };
  } catch (error) {
    const completedAt = new Date().toISOString();
    const result = {
      startedAt: started.toISOString(),
      completedAt,
      httpStatus: null,
      responseTimeMs: Date.now() - startedMs,
      healthStatus: 'UNAVAILABLE',
      runStatus: 'FAILED',
      etag: null,
      lastModified: null,
      hash: null,
      bytesHashed: 0,
      truncated: false,
      changed: false,
      previousHashStartedAt: previous?.started_at || null,
      error: String(error?.message || error).slice(0, 1000),
    };
    const ids = await appendResult(env.PARTNERS_DB, source, result);
    return { source_id: source.source_id, ...result, ...ids };
  }
}

export async function runChecks(env) {
  const { results = [] } = await env.PARTNERS_DB.prepare(`
    SELECT source_id, source_title, canonical_url, access_method, update_cadence
    FROM source_registry
    WHERE source_status = 'ACTIVE'
      AND canonical_url IS NOT NULL
    ORDER BY source_id
  `).all();

  const output = [];
  for (const source of results) {
    output.push(await probeSource(source, env));
  }
  return output;
}

async function statusSnapshot(env) {
  const { results = [] } = await env.PARTNERS_DB.prepare(`
    SELECT
      s.source_id,
      s.source_title,
      s.update_cadence,
      h.checked_at,
      h.health_status,
      h.http_status,
      h.response_time_ms,
      r.started_at AS ingest_started_at,
      r.run_status,
      r.content_sha256
    FROM source_registry s
    LEFT JOIN latest_source_health h ON h.source_id = s.source_id
    LEFT JOIN latest_source_ingest r ON r.source_id = s.source_id
    WHERE s.source_status = 'ACTIVE'
    ORDER BY s.source_id
  `).all();
  return results;
}

/** Constant-time string comparison (security pass 11 Oct 2026). */
function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function bearerToken(request) {
  const value = request.headers.get('authorization') || '';
  return value.startsWith('Bearer ') ? value.slice(7) : '';
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runChecks(env));
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/status')) {
      return Response.json({
        service: 'substriva-source-health',
        version: WORKER_VERSION,
        publication_enabled: false,
        active_sources: await statusSnapshot(env),
      }, { headers: { 'cache-control': 'no-store' } });
    }

    if (request.method === 'POST' && url.pathname === '/run') {
      if (!env.MANUAL_RUN_KEY) {
        return Response.json({ error: 'manual_run_disabled' }, { status: 503 });
      }
      if (!timingSafeEqual(bearerToken(request), env.MANUAL_RUN_KEY)) {
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      }
      const results = await runChecks(env);
      return Response.json({ ok: true, publication_enabled: false, results });
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  },
};
