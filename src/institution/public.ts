/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Public, machine-readable surfaces. Everything here reads published views or
 * the provenance registry only; nothing reads partner_submissions, so draft,
 * review and private operational material cannot reach a public payload.
 *
 * The public event payload is an explicit allow-list. It never contains:
 * the capturer, reviewer or publisher person, emails, submission ids, work
 * order references, private notes, operational tracks or security context.
 */
import type { D1Like } from './identity';
import { layerRowsFrom } from '../coverage/layers';

type Row = Record<string, unknown>;

export const PUBLIC_EVENT_SCHEMA = 'substriva.public-event/1';

export async function publicEventPayload(db: D1Like, eventId: string, opts: { includeSuperseded?: boolean } = {}) {
  const source = opts.includeSuperseded ? 'events' : 'public_events';
  const e = await db.prepare(
    `SELECT e.event_id, e.site_id, e.supersedes_event_id, e.event_type, e.summary, e.occurred_from, e.occurred_to,
            e.date_precision, e.evidence_class, e.provenance_class, e.known_json, e.unknown_json,
            e.quantity_value, e.quantity_unit, e.published_at, e.publisher_kind,
            s.name AS site_name, s.site_kind, o.organisation_name AS publisher_organisation
       FROM ${source} e JOIN sites s ON s.site_id = e.site_id
       LEFT JOIN partner_organisations o ON o.organisation_id = e.publisher_organisation_id
      WHERE e.event_id = ?`,
  ).bind(eventId).first<Row>();
  if (!e) return null;
  const sources = (await db.prepare(
    `SELECT role, source_id, source_title, source_url, content_sha256, source_published_at, retrieved_at
       FROM event_sources WHERE event_id = ? ORDER BY role, source_id`,
  ).bind(eventId).all<Row>()).results;
  return {
    schema: PUBLIC_EVENT_SCHEMA,
    event_id: e.event_id,
    supersedes_event_id: e.supersedes_event_id ?? null,
    site: { site_id: e.site_id, name: e.site_name, site_kind: e.site_kind },
    event_type: e.event_type,
    summary: e.summary,
    occurred: { from: e.occurred_from ?? null, to: e.occurred_to ?? null, precision: e.date_precision },
    evidence_class: e.evidence_class,
    provenance_class: e.provenance_class,
    known: JSON.parse(String(e.known_json)),
    unknown: JSON.parse(String(e.unknown_json)),
    quantity: e.quantity_value === null || e.quantity_value === undefined ? null : { value: e.quantity_value, unit: e.quantity_unit },
    publisher: { kind: e.publisher_kind, organisation: e.publisher_organisation ?? null },
    published_at: e.published_at,
    sources: sources.map((s) => ({
      role: s.role, source_id: s.source_id, title: s.source_title, url: s.source_url ?? null,
      content_sha256: s.content_sha256 ?? null, source_published_at: s.source_published_at ?? null, retrieved_at: s.retrieved_at,
    })),
    limitation: 'Context, not clearance. A record states what was documented; it is not a safety assessment, and the absence of a record does not mean nothing happened.',
  };
}

export async function listPublicEvents(db: D1Like, siteId: string | null) {
  const ids = (await (siteId
    ? db.prepare('SELECT event_id FROM public_events WHERE site_id = ? ORDER BY published_at DESC').bind(siteId)
    : db.prepare('SELECT event_id FROM public_events ORDER BY published_at DESC LIMIT 500')).all<{ event_id: string }>()).results;
  const events = [];
  for (const { event_id } of ids) events.push(await publicEventPayload(db, event_id));
  return { schema: 'substriva.public-events/1', count: events.length, events };
}

const LGA_NOTE = 'A local government area is geographic context only. Substriva never infers who manages land from an LGA boundary; a manager is shown only where a source names one.';

export async function sourcesPayload(db: D1Like, generatedAt: string) {
  const rows = (await db.prepare(
    `SELECT r.*, l.licence_name, l.licence_url, l.redistribution_status, l.derivatives_status, l.commercial_use_status,
            v.version_id, v.version_label, v.released_at, v.retrieved_at AS version_retrieved_at,
            v.content_sha256 AS version_sha256, v.record_count, v.supersedes_version_id,
            p.share_alike, p.max_api_records, p.paging_method, p.storage_policy, p.publication_policy,
            p.legal_truth_disclaimer, p.licence_conflict_note,
            h.health_status, h.checked_at, i.run_status, i.started_at AS ingest_started_at, i.completed_at AS ingest_completed_at,
            i.records_accepted
       FROM source_registry r
       LEFT JOIN source_licences l ON l.licence_id = r.licence_id
       LEFT JOIN current_source_versions v ON v.source_id = r.source_id
       LEFT JOIN current_source_policies p ON p.source_id = r.source_id
       LEFT JOIN latest_source_health h ON h.source_id = r.source_id
       LEFT JOIN latest_source_ingest i ON i.source_id = r.source_id
      ORDER BY r.jurisdiction, r.source_title`,
  ).all<Row>()).results;
  return {
    schema: 'substriva.sources/1',
    generated_at: generatedAt,
    note: LGA_NOTE,
    count: rows.length,
    sources: rows.map((r) => {
      const unknowns: string[] = [];
      if (!r.licence_name) unknowns.push('licence');
      if (!r.version_id) unknowns.push('current_version');
      if (!r.storage_policy) unknowns.push('storage_and_publication_policy');
      if (!r.health_status) unknowns.push('health');
      if (!r.jurisdiction) unknowns.push('jurisdiction');
      return {
        source_id: r.source_id, title: r.source_title, kind: r.source_kind, custodian: r.publisher_name,
        canonical_url: r.canonical_url ?? null, jurisdiction: r.jurisdiction ?? null, access_method: r.access_method,
        update_cadence: r.update_cadence, status: r.source_status, rights_summary: r.rights_summary,
        originating_source_id: r.originating_source_id ?? null,
        licence: r.licence_name ? { name: r.licence_name, url: r.licence_url ?? null, redistribution: r.redistribution_status,
                                    derivatives: r.derivatives_status, commercial_use: r.commercial_use_status } : null,
        current_version: r.version_id ? { version_id: r.version_id, label: r.version_label, released_at: r.released_at ?? null,
                                          retrieved_at: r.version_retrieved_at, content_sha256: r.version_sha256 ?? null,
                                          record_count: r.record_count ?? null, supersedes_version_id: r.supersedes_version_id ?? null } : null,
        policy: r.storage_policy ? { share_alike: r.share_alike, max_api_records: r.max_api_records ?? null,
                                     paging_method: r.paging_method ?? null, storage: r.storage_policy,
                                     publication: r.publication_policy, legal_truth_disclaimer: r.legal_truth_disclaimer,
                                     licence_conflict_note: r.licence_conflict_note ?? null } : null,
        last_checked: r.health_status ? { status: r.health_status, at: r.checked_at } : null,
        last_ingest: r.run_status ? { status: r.run_status, started_at: r.ingest_started_at,
                                      completed_at: r.ingest_completed_at ?? null, records_accepted: r.records_accepted } : null,
        unknowns,
      };
    }),
  };
}

export async function coveragePayload(db: D1Like, generatedAt: string) {
  const jurisdictions = (await db.prepare(
    `SELECT coalesce(r.jurisdiction, 'UNKNOWN') AS jurisdiction,
            COUNT(*) AS sources_registered,
            SUM(r.source_status = 'ACTIVE') AS sources_active,
            SUM(h.health_status = 'HEALTHY') AS sources_healthy,
            SUM(h.health_status IS NULL) AS sources_never_checked,
            MAX(h.checked_at) AS last_checked_at
       FROM source_registry r LEFT JOIN latest_source_health h ON h.source_id = r.source_id
      GROUP BY coalesce(r.jurisdiction, 'UNKNOWN') ORDER BY 1`,
  ).all<Row>()).results;
  // Per-layer rows from the same registry (gate repair, 20 Oct 2026): the homepage and Atlas render these.
  const registry = (await db.prepare(
    `SELECT r.source_id, r.source_status, r.update_cadence,
            i.run_status AS ingest_status, i.completed_at AS ingest_completed_at
       FROM source_registry r LEFT JOIN latest_source_ingest i ON i.source_id = r.source_id
      ORDER BY r.source_id`,
  ).all<Row>()).results;
  const { layers, unmapped } = layerRowsFrom(registry.map((r) => ({
    source_id: String(r.source_id),
    source_status: String(r.source_status),
    update_cadence: String(r.update_cadence),
    ingest_status: r.ingest_status == null ? null : String(r.ingest_status),
    ingest_completed_at: r.ingest_completed_at == null ? null : String(r.ingest_completed_at),
  })), new Date(generatedAt));
  const ledger = await db.prepare(
    `SELECT (SELECT COUNT(*) FROM public_events) AS published_events,
            (SELECT COUNT(DISTINCT site_id) FROM public_events) AS sites_with_published_events,
            (SELECT COUNT(DISTINCT publisher_organisation_id) FROM public_events
              WHERE publisher_kind = 'ORGANISATION_PUBLISHER') AS publishing_organisations`,
  ).first<Row>();
  return {
    schema: 'substriva.coverage/1',
    generated_at: generatedAt,
    note: LGA_NOTE,
    unknown_statement: 'Where no record is published, the state is UNKNOWN. UNKNOWN is not safe and is not evidence that nothing happened.',
    ledger: ledger ?? { published_events: 0, sites_with_published_events: 0, publishing_organisations: 0 },
    jurisdictions,
    layers,
    unmapped_sources: unmapped,
    layer_rule: 'A layer is Source connected only when its registered source is active and its latest retrieval succeeded within the source\'s update cadence. Nothing is reconciled into published records yet. Layers with no registered source are not listed and remain Not yet assessed.',
  };
}
