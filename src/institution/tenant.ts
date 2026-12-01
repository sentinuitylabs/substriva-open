/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Tenant-scoped data access for institutional workflows.
 *
 * D1 has no row-level security. This class is the substitute: it can only be
 * constructed from a verified Principal, and every private query binds the
 * principal's organisation id. Nothing here accepts an organisation id from a
 * request body. A row owned by another tenant is reported as NOT_FOUND (never
 * FORBIDDEN), so ids cannot be probed for existence.
 *
 * The workflow writes into the EXISTING ledger (0006): drafts and review live
 * in partner_submissions; publication inserts into events / event_sources /
 * site_revisions, whose triggers independently re-check the publisher grant.
 */
import { canonical, newId, Refusal, requireCapability, sha256Hex, type D1Like, type Principal } from './identity';
import { publicEventPayload } from './public';

export interface EventDraft {
  site_id: string;
  event_type: string;
  summary: string;
  occurred_from?: string | null;
  occurred_to?: string | null;
  date_precision: 'DAY' | 'MONTH' | 'YEAR' | 'UNKNOWN';
  evidence_class: 'DOCUMENT' | 'WITNESS' | 'INSTRUMENT' | 'INFERENCE' | 'HYPOTHESIS';
  known: string[];
  unknown: string[];
  quantity_value?: number | null;
  quantity_unit?: string | null;
  work_order_ref?: string | null;
  sources: { source_id: string; role: 'PRIMARY' | 'CORROBORATING'; title: string; url?: string | null;
             content_sha256?: string | null; originating_source_id?: string; source_published_at?: string | null;
             retrieved_at: string }[];
  /** Operational material that must never reach a public payload. */
  private?: { notes?: string; track?: unknown; security_context?: unknown };
}

type Row = Record<string, unknown>;

export const EVENT_TYPES = ['MULCH_REPLACEMENT', 'PLANTING', 'MAINTENANCE', 'MOWING', 'SUBSTRATE_WORK', 'REHABILITATION', 'REMOVAL',
  'REVEGETATION', 'INFRASTRUCTURE_WORK', 'HERBICIDE_APPLICATION', 'PESTICIDE_APPLICATION', 'OTHER'] as const;
const EVIDENCE = ['DOCUMENT', 'WITNESS', 'INSTRUMENT', 'INFERENCE', 'HYPOTHESIS'];
const PRECISION = ['DAY', 'MONTH', 'YEAR', 'UNKNOWN'];
const UNITS = ['m2', 'm3', 't', 'kg', 'L', 'count'];

/** Mirror of the events / event_sources CHECK constraints (0006), so a contributor learns at submission, not at publication. */
export function validateDraft(d: EventDraft): void {
  const bad = (m: string) => { throw new Refusal(422, 'DRAFT_INVALID', m); };
  if (!(EVENT_TYPES as readonly string[]).includes(d.event_type)) bad('Choose what was done from the list.');
  if (typeof d.summary !== 'string' || !d.summary.trim() || d.summary.length > 2000) bad('Describe what was done (up to 2,000 characters).');
  if (!PRECISION.includes(d.date_precision)) bad('Date precision must be day, month, year or unknown.');
  if (!EVIDENCE.includes(d.evidence_class)) bad('Choose what kind of evidence this is.');
  if ((d.event_type === 'HERBICIDE_APPLICATION' || d.event_type === 'PESTICIDE_APPLICATION') && !['DOCUMENT', 'INSTRUMENT'].includes(d.evidence_class)) {
    bad('A chemical application can only be recorded from a document or an instrument record, not a witness account or an inference.');
  }
  const iso = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v));
  if (!iso(d.occurred_from) || !iso(d.occurred_to)) bad('Dates must be YYYY, YYYY-MM or YYYY-MM-DD.');
  if (d.occurred_from && d.occurred_to && d.occurred_to < d.occurred_from) bad('The end date is before the start date.');
  for (const list of [d.known ?? [], d.unknown]) if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !x.trim() || x.length > 500)) bad('Each known / not-established line must be text.');
  if ((d.quantity_value === null || d.quantity_value === undefined) !== (d.quantity_unit === null || d.quantity_unit === undefined)) bad('A quantity needs both a value and a unit.');
  if (d.quantity_unit && !UNITS.includes(d.quantity_unit)) bad('Quantity unit must be m2, m3, t, kg, L or count.');
  const ids = new Set<string>();
  for (const src of d.sources) {
    if (typeof src.source_id !== 'string' || !/^[A-Za-z0-9_.:-]{3,120}$/.test(src.source_id)) bad('Each evidence item needs a reference id.');
    if (ids.has(src.source_id)) bad('The same evidence item is attached twice.');
    ids.add(src.source_id);
    if (src.role !== 'PRIMARY' && src.role !== 'CORROBORATING') bad('Evidence role must be primary or corroborating.');
    if (typeof src.title !== 'string' || !src.title.trim()) bad('Each evidence item needs a title.');
    if (src.url && !/^https:\/\//.test(src.url)) bad('Evidence links must start with https://.');
    if (src.content_sha256 && !/^[0-9a-f]{64}$/.test(src.content_sha256)) bad('An evidence fingerprint must be a SHA-256 hex digest.');
    if (typeof src.retrieved_at !== 'string' || !src.retrieved_at) bad('Each evidence item needs the date it was obtained.');
  }
  if (!d.sources.some((src) => src.role === 'PRIMARY')) bad('Mark one evidence item as the primary source.');
}

export class TenantScope {
  constructor(private readonly db: D1Like, readonly p: Principal, private readonly build: string,
              private readonly now: () => string = () => new Date().toISOString()) {}

  // ------------------------------------------------------------- audit
  private audit(action: string, recordId: string | null, before: number | null = null, after: number | null = null) {
    return this.db.prepare(
      `INSERT INTO partner_audit_log (audit_id, actor_user_id, organisation_id, action, record_id, timestamp,
                                      security_context, before_version, after_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(newId('aud_'), this.p.userId, this.p.organisationId, action, recordId, this.now(),
      canonical({ identity_id: this.p.identityId, issuer: this.p.issuer, build: this.build }), before, after);
  }

  // ------------------------------------------------------------- sites
  async listSites(): Promise<Row[]> {
    requireCapability(this.p, 'READ');
    return (await this.db.prepare(
      `SELECT site_id, slug, name, site_kind, parent_site_id, manager_display, lga_context, created_at
         FROM sites WHERE manager_organisation_id = ? ORDER BY name`,
    ).bind(this.p.organisationId).all<Row>()).results;
  }

  async getSite(siteId: string): Promise<Row> {
    requireCapability(this.p, 'READ');
    const site = await this.db.prepare(
      'SELECT * FROM sites WHERE site_id = ? AND manager_organisation_id = ?',
    ).bind(siteId, this.p.organisationId).first<Row>();
    if (!site) throw new Refusal(404, 'NOT_FOUND');
    return site;
  }

  async createSite(input: { slug: string; name: string; site_kind: string; lga_context?: string | null }): Promise<Row> {
    requireCapability(this.p, 'MANAGE_SITES');
    const siteId = newId('site_');
    await this.db.batch([
      this.db.prepare(
        `INSERT INTO sites (site_id, slug, name, site_kind, manager_organisation_id, manager_display, lga_context,
                            created_at, created_by, actor_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'HUMAN')`,
      ).bind(siteId, input.slug, input.name, input.site_kind, this.p.organisationId, this.p.organisationName,
        input.lga_context ?? null, this.now(), this.p.userId),
      this.audit('SITE_CREATED', siteId),
    ]);
    return this.getSite(siteId);
  }

  // ------------------------------------------------------------- submissions
  private async submissionRow(submissionId: string): Promise<Row> {
    const row = await this.db.prepare(
      'SELECT * FROM partner_submissions WHERE submission_id = ? AND organisation_id = ?',
    ).bind(submissionId, this.p.organisationId).first<Row>();
    if (!row) throw new Refusal(404, 'NOT_FOUND');
    return row;
  }

  async getSubmission(submissionId: string): Promise<Row> {
    requireCapability(this.p, 'READ');
    const row = await this.submissionRow(submissionId);
    return { ...row, fields: JSON.parse(String(row.fields)) };
  }

  async listSubmissions(): Promise<Row[]> {
    requireCapability(this.p, 'READ');
    return (await this.db.prepare(
      `SELECT submission_id, record_key, record_version, stage, title, submitted_by, submitted_at, reviewed_by, published_at
         FROM partner_submissions WHERE organisation_id = ? ORDER BY submitted_at DESC`,
    ).bind(this.p.organisationId).all<Row>()).results;
  }

  /** Version 1 of a new record, or (recordKey given) the next version of an existing one. */
  async submit(draft: EventDraft, recordKey?: string): Promise<Row> {
    requireCapability(this.p, 'CAPTURE');
    await this.getSite(draft.site_id);                    // tenant-owned site or NOT_FOUND
    if (!Array.isArray(draft.unknown) || draft.unknown.length === 0) throw new Refusal(422, 'UNKNOWN_REQUIRED');
    if (!Array.isArray(draft.sources) || draft.sources.length === 0) throw new Refusal(422, 'SOURCE_REQUIRED');
    validateDraft(draft);           // the same rules the ledger enforces at publication, surfaced at submission
    let version = 1;
    let supersedes: number | null = null;
    if (recordKey) {
      const prev = await this.db.prepare(
        `SELECT record_version FROM partner_submissions WHERE record_key = ? AND organisation_id = ?
          ORDER BY record_version DESC LIMIT 1`,
      ).bind(recordKey, this.p.organisationId).first<{ record_version: number }>();
      if (!prev) throw new Refusal(404, 'NOT_FOUND');
      version = prev.record_version + 1;
      supersedes = prev.record_version;
    }
    const key = recordKey ?? newId('rk_');
    const submissionId = newId('sub_');
    await this.db.batch([
      this.db.prepare(
        `INSERT INTO partner_submissions (submission_id, record_key, organisation_id, stage, record_version,
            supersedes_version, record_type, title, fields, submitted_by, submitted_at, change_summary)
         VALUES (?, ?, ?, 'SUBMITTED', ?, ?, 'EVENT', ?, ?, ?, ?, ?)`,
      ).bind(submissionId, key, this.p.organisationId, version, supersedes, draft.summary.slice(0, 200),
        JSON.stringify(draft), this.p.userId, this.now(), version > 1 ? 'CORRECTION' : null),
      this.audit(version > 1 ? 'SUBMISSION_CORRECTED' : 'SUBMISSION_CREATED', submissionId, supersedes, version),
    ]);
    return this.getSubmission(submissionId);
  }

  // ------------------------------------------------------------- review
  async review(submissionId: string, decision: 'APPROVE' | 'REJECT'): Promise<Row> {
    requireCapability(this.p, 'REVIEW');
    const row = await this.submissionRow(submissionId);
    if (row.submitted_by === this.p.userId) throw new Refusal(403, 'SEPARATION_OF_DUTIES');
    if (row.stage !== 'SUBMITTED') throw new Refusal(409, 'NOT_AWAITING_REVIEW');
    const stage = decision === 'APPROVE' ? 'REVIEW' : 'WITHDRAWN';
    await this.db.batch([
      this.db.prepare(
        `UPDATE partner_submissions SET reviewed_by = ?, reviewed_at = ?, stage = ?
          WHERE submission_id = ? AND organisation_id = ? AND stage = 'SUBMITTED'`,
      ).bind(this.p.userId, this.now(), stage, submissionId, this.p.organisationId),
      this.audit(decision === 'APPROVE' ? 'SUBMISSION_APPROVED' : 'SUBMISSION_REJECTED', submissionId,
        Number(row.record_version), Number(row.record_version)),
    ]);
    return this.getSubmission(submissionId);
  }

  // ------------------------------------------------------------- publication
  async publish(submissionId: string): Promise<{ event_id: string; public: unknown }> {
    if (!this.p.canPublish) throw new Refusal(403, 'PUBLISHER_GRANT_REQUIRED');
    const row = await this.submissionRow(submissionId);
    if (row.stage !== 'REVIEW' || !row.reviewed_by) throw new Refusal(409, 'NOT_APPROVED');
    const draft = JSON.parse(String(row.fields)) as EventDraft;
    await this.getSite(draft.site_id);

    // A correction supersedes the event published for the previous version.
    const previousEvent = await this.db.prepare(
      `SELECT e.event_id FROM events e JOIN partner_submissions s ON s.submission_id = e.submission_id
        WHERE s.record_key = ? AND s.organisation_id = ?
          AND NOT EXISTS (SELECT 1 FROM events n WHERE n.supersedes_event_id = e.event_id)`,
    ).bind(row.record_key, this.p.organisationId).first<{ event_id: string }>();

    const eventId = newId('evt_');
    const at = this.now();
    // Public columns only. draft.private is never read here.
    const eventRow = {
      event_id: eventId, site_id: draft.site_id, supersedes_event_id: previousEvent?.event_id ?? null,
      event_type: draft.event_type, summary: draft.summary, occurred_from: draft.occurred_from ?? null,
      occurred_to: draft.occurred_to ?? null, date_precision: draft.date_precision, evidence_class: draft.evidence_class,
      provenance_class: 'LAND_MANAGER_SUPPLIED', known_json: JSON.stringify(draft.known),
      unknown_json: JSON.stringify(draft.unknown), quantity_value: draft.quantity_value ?? null,
      quantity_unit: draft.quantity_unit ?? null, work_order_ref: draft.work_order_ref ?? null,
      submission_id: submissionId, published_at: at, published_by: this.p.userId,
      publisher_kind: 'ORGANISATION_PUBLISHER', publisher_organisation_id: this.p.organisationId, actor_kind: 'HUMAN',
    };
    const prevRevision = await this.db.prepare(
      'SELECT sequence, new_hash FROM site_revisions WHERE site_id = ? ORDER BY sequence DESC LIMIT 1',
    ).bind(draft.site_id).first<{ sequence: number; new_hash: string }>();
    const sequence = (prevRevision?.sequence ?? 0) + 1;
    const snapshot = canonical({ event: eventRow, sources: draft.sources });
    const newHash = await sha256Hex((prevRevision?.new_hash ?? '') + snapshot);
    const cols = Object.keys(eventRow);

    const statements = [
      this.db.prepare(`INSERT INTO events (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .bind(...cols.map((c) => (eventRow as Record<string, unknown>)[c])),
      ...draft.sources.map((s) => this.db.prepare(
        `INSERT INTO event_sources (event_id, source_id, role, source_title, source_url, content_sha256,
            originating_source_id, source_published_at, retrieved_at, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(eventId, s.source_id, s.role, s.title, s.url ?? null, s.content_sha256 ?? null,
        s.originating_source_id ?? s.source_id, s.source_published_at ?? null, s.retrieved_at, at)),
      this.db.prepare(
        `INSERT INTO site_revisions (revision_id, site_id, sequence, entity_type, entity_id, change_kind,
            previous_hash, new_hash, snapshot_json, reason, actor_ref, actor_kind, organisation_id, recorded_at)
         VALUES (?, ?, ?, 'EVENT', ?, ?, ?, ?, ?, ?, ?, 'HUMAN', ?, ?)`,
      ).bind(newId('rev_'), draft.site_id, sequence, eventId, previousEvent ? 'SUPERSEDED' : 'PUBLISHED',
        prevRevision?.new_hash ?? null, newHash, snapshot, previousEvent ? 'CORRECTION' : null, this.p.userId,
        this.p.organisationId, at),
      this.db.prepare(
        `UPDATE partner_submissions SET stage = 'PUBLISHED', published_at = ?
          WHERE submission_id = ? AND organisation_id = ? AND stage = 'REVIEW'`,
      ).bind(at, submissionId, this.p.organisationId),
      this.audit('EVENT_PUBLISHED', eventId, null, Number(row.record_version)),
    ];
    await this.db.batch(statements);        // atomic: all or nothing; DB triggers re-check the grant
    return { event_id: eventId, public: await publicEventPayload(this.db, eventId) };
  }

  // ------------------------------------------------------------- audit read
  async auditTrail(recordId?: string): Promise<Row[]> {
    requireCapability(this.p, 'READ');
    const sql = recordId
      ? 'SELECT * FROM partner_audit_log WHERE organisation_id = ? AND record_id = ? ORDER BY timestamp, audit_id'
      : 'SELECT * FROM partner_audit_log WHERE organisation_id = ? ORDER BY timestamp, audit_id';
    const stmt = this.db.prepare(sql);
    return (await (recordId ? stmt.bind(this.p.organisationId, recordId) : stmt.bind(this.p.organisationId)).all<Row>()).results;
  }

  // ------------------------------------------------------------- diligence export
  async exportRecord(recordKey: string): Promise<Record<string, unknown>> {
    requireCapability(this.p, 'EXPORT');
    const org = this.p.organisationId;
    const submissions = (await this.db.prepare(
      'SELECT * FROM partner_submissions WHERE record_key = ? AND organisation_id = ? ORDER BY record_version',
    ).bind(recordKey, org).all<Row>()).results.map((s): Row => ({ ...s, fields: JSON.parse(String(s.fields)) }));
    if (submissions.length === 0) throw new Refusal(404, 'NOT_FOUND');
    const siteId = String((submissions[0].fields as EventDraft).site_id);
    const site = await this.getSite(siteId);
    const ids = submissions.map((s) => String(s.submission_id));
    const marks = ids.map(() => '?').join(', ');
    const events = (await this.db.prepare(
      `SELECT * FROM events WHERE submission_id IN (${marks}) ORDER BY published_at`).bind(...ids).all<Row>()).results;
    const eventIds = events.map((e) => String(e.event_id));
    const eMarks = eventIds.map(() => '?').join(', ') || "''";
    const eventSources = eventIds.length ? (await this.db.prepare(
      `SELECT * FROM event_sources WHERE event_id IN (${eMarks}) ORDER BY event_id, source_id`).bind(...eventIds).all<Row>()).results : [];
    const sourceIds = [...new Set(eventSources.map((s) => String(s.source_id)))];
    const sMarks = sourceIds.map(() => '?').join(', ') || "''";
    const registry = sourceIds.length ? (await this.db.prepare(
      `SELECT r.*, (SELECT json_group_array(json_object('version_id', v.version_id, 'version_label', v.version_label,
                    'retrieved_at', v.retrieved_at, 'content_sha256', v.content_sha256, 'supersedes_version_id', v.supersedes_version_id))
                      FROM source_versions v WHERE v.source_id = r.source_id) AS versions_json,
              (SELECT json_object('policy_id', p.policy_id, 'storage_policy', p.storage_policy, 'publication_policy', p.publication_policy,
                    'share_alike', p.share_alike, 'legal_truth_disclaimer', p.legal_truth_disclaimer)
                 FROM current_source_policies p WHERE p.source_id = r.source_id) AS policy_json
         FROM source_registry r WHERE r.source_id IN (${sMarks})`).bind(...sourceIds).all<Row>()).results : [];
    const geometry = (await this.db.prepare(
      'SELECT * FROM current_site_geometries WHERE site_id = ?').bind(siteId).all<Row>()).results;
    const revisions = (await this.db.prepare(
      'SELECT * FROM site_revisions WHERE site_id = ? ORDER BY sequence').bind(siteId).all<Row>()).results;
    const actorIds = [...new Set([
      ...submissions.flatMap((s) => [s.submitted_by, s.reviewed_by]),
      ...events.map((e) => e.published_by), this.p.userId,
    ].filter(Boolean).map(String))];
    const aMarks = actorIds.map(() => '?').join(', ');
    const actors = (await this.db.prepare(
      `SELECT u.user_id, u.role, u.status, u.auth_method,
              (SELECT json_group_array(json_object('identity_id', i.identity_id, 'provider', i.provider, 'issuer', i.issuer,
                        'bound_at', i.bound_at, 'revoked', EXISTS (SELECT 1 FROM partner_identity_revocations r WHERE r.identity_id = i.identity_id)))
                 FROM partner_identities i WHERE i.user_id = u.user_id) AS identities_json
         FROM partner_users u WHERE u.organisation_id = ? AND u.user_id IN (${aMarks}) ORDER BY u.user_id`,
    ).bind(org, ...actorIds).all<Row>()).results;
    const grants = (await this.db.prepare(
      `SELECT g.*, r.revoked_at, r.revoked_by, r.reason AS revocation_reason
         FROM partner_publisher_grants g LEFT JOIN partner_publisher_revocations r ON r.grant_id = g.grant_id
        WHERE g.organisation_id = ? ORDER BY g.granted_at`).bind(org).all<Row>()).results;
    const auditIds = [...ids, ...eventIds];
    const audit = (await this.db.prepare(
      `SELECT * FROM partner_audit_log WHERE organisation_id = ? AND record_id IN (${auditIds.map(() => '?').join(', ')})
        ORDER BY timestamp, audit_id`).bind(org, ...auditIds).all<Row>()).results;
    const organisation = await this.db.prepare(
      `SELECT organisation_id, organisation_name, organisation_type, node_id, verification_status, verified_at,
              verification_method FROM partner_organisations WHERE organisation_id = ?`).bind(org).first<Row>();
    const publicDerivative = [];
    for (const id of eventIds) publicDerivative.push(await publicEventPayload(this.db, id, { includeSuperseded: true }));

    const sections: Record<string, unknown> = {
      organisation,
      requested_by: { user_id: this.p.userId, role: this.p.role, capabilities: this.p.capabilities,
                      can_publish: this.p.canPublish, identity_id: this.p.identityId, issuer: this.p.issuer },
      site: { ...site, current_geometries: geometry, revisions },
      source_registry: registry.map((r) => ({ ...r, versions: JSON.parse(String(r.versions_json ?? '[]')),
                                              policy: r.policy_json ? JSON.parse(String(r.policy_json)) : null,
                                              versions_json: undefined, policy_json: undefined })),
      submissions, events, event_sources: eventSources,
      actors: actors.map((a) => ({ ...a, identities: JSON.parse(String(a.identities_json ?? '[]')), identities_json: undefined })),
      publisher_grants: grants, audit, public_derivative: publicDerivative,
    };
    const hashes: Record<string, string> = {};
    for (const [name, value] of Object.entries(sections)) hashes[name] = await sha256Hex(canonical(value));
    const manifest = { schema: 'substriva.diligence-export/1', classification: 'CONFIDENTIAL - ORGANISATION INTERNAL',
                       generated_at: this.now(), build: this.build, record_key: recordKey, section_sha256: hashes };
    await this.audit('RECORD_EXPORTED', recordKey).run();
    return { manifest: { ...manifest, manifest_sha256: await sha256Hex(canonical(manifest)) }, ...sections };
  }
}
