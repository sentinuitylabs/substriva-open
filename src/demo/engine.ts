/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Substriva field-evidence governance engine (demo build).
 *
 * This is the part of Substriva that is meant to be hard to copy. The map shows where;
 * this decides what may be said about it, by whom, and when. Every rule below is
 * enforced in code and pinned by tests/demo_governance.test.ts:
 *
 *   1. Demo data can never publish, whoever asks.
 *   2. No capture while paused. A paused session rejects points; it does not buffer them.
 *   3. The capturer cannot verify their own capture unless site policy explicitly allows it.
 *   4. Verification is not publication. They are separate states set by separate roles.
 *   5. Publication needs an explicit publisher grant.
 *   6. Private fields never reach the public projection (allowlist, not blocklist).
 *   7. Public spatial output is generalised (~25 m) where appropriate.
 *   8. Sensitive sites may show site-only or no geometry.
 *   9. UNKNOWN never becomes safe, untreated or chemical-free.
 *  10. Every state change is appended to a hash-chained ledger; nothing is edited in place.
 *
 * The engine is pure and takes its clock as an argument, so the demo replays identically.
 */
import { canonical, sha256Hex } from './sha256';

// ---------- actors ----------

export type Role = 'capturer' | 'reviewer' | 'publisher';
export interface Actor {
  id: string;
  display: string;          // private: never projected
  roles: readonly Role[];
  publisherGrant?: { grantedBy: string; scope: string } | null;
}

// ---------- sites ----------

export type PublicGeometryMode = 'generalised' | 'site_only' | 'none';
export interface Site {
  id: string;
  publicName: string;
  synthetic: boolean;
  sensitivity: 'normal' | 'sensitive';
  publicGeometry: PublicGeometryMode;
  allowSelfVerify: boolean;
  /** Local metre grid (x east, y north). Demo sites are deliberately not georeferenced. */
  boundary: readonly [number, number][];
}

// ---------- treatment semantics ----------

/**
 * There is deliberately no "not treated" member, matching src/evidence/types.ts: absence of a
 * record is the absence of a record, never a record asserting absence.
 */
export type TreatmentStatus = 'UNKNOWN' | 'MECHANICAL' | 'CHEMICAL' | 'MIXED';

/**
 * Public wording for a treatment status. UNKNOWN is its own answer. There is no code path
 * from UNKNOWN (or anything else) to "safe", "untreated" or "chemical-free"; the words do
 * not exist in this vocabulary.
 */
export const TREATMENT_PUBLIC_LABEL: Readonly<Record<TreatmentStatus, string>> = Object.freeze({
  UNKNOWN: 'Unknown: no treatment information recorded',
  MECHANICAL: 'Mechanical treatment recorded',
  CHEMICAL: 'Chemical treatment recorded',
  MIXED: 'Mechanical and chemical treatment recorded',
});
export function publicTreatmentLabel(status: TreatmentStatus | string | null | undefined): string {
  return (TREATMENT_PUBLIC_LABEL as Record<string, string>)[status ?? ''] ?? TREATMENT_PUBLIC_LABEL.UNKNOWN;
}

// ---------- errors ----------

export type GovernanceCode =
  | 'CAPTURE_PAUSED' | 'CAPTURE_NOT_ACTIVE' | 'CAPTURE_FINISHED' | 'BAD_TRANSITION'
  | 'SELF_VERIFY_BLOCKED' | 'NOT_A_REVIEWER' | 'NOT_REVIEWABLE' | 'ANOMALY_UNRESOLVED'
  | 'NOT_VERIFIED' | 'NO_PUBLISHER_GRANT' | 'DEMO_DATA_CANNOT_PUBLISH' | 'LEDGER_TAMPERED';
export class GovernanceError extends Error {
  constructor(public readonly code: GovernanceCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'GovernanceError';
  }
}

// ---------- ledger ----------

export interface LedgerEntry {
  readonly seq: number;
  readonly at: string;
  readonly actor: string;
  readonly action: string;
  readonly subject: string;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly hash: string;
}
export const GENESIS = '0'.repeat(64);

/** Append-only. There is no update or delete; entries are frozen; the chain is verifiable. */
export class Ledger {
  #entries: LedgerEntry[] = [];
  append(at: string, actor: string, action: string, subject: string, payload: unknown): LedgerEntry {
    const prevHash = this.#entries.length ? this.#entries[this.#entries.length - 1].hash : GENESIS;
    const body = { seq: this.#entries.length + 1, at, actor, action, subject, payloadHash: sha256Hex(canonical(payload)), prevHash };
    const entry = Object.freeze({ ...body, hash: sha256Hex(canonical(body)) });
    this.#entries.push(entry);
    return entry;
  }
  get entries(): readonly LedgerEntry[] { return Object.freeze([...this.#entries]); }
  get head(): string { return this.#entries.length ? this.#entries[this.#entries.length - 1].hash : GENESIS; }
}
export function verifyChain(entries: readonly LedgerEntry[]): { ok: true } | { ok: false; brokenAt: number } {
  let prev = GENESIS;
  for (const e of entries) {
    const { hash, ...body } = e;
    if (e.prevHash !== prev || sha256Hex(canonical(body)) !== hash) return { ok: false, brokenAt: e.seq };
    prev = hash;
  }
  return { ok: true };
}

// ---------- capture ----------

export interface TrackPoint { t: string; x: number; y: number; accuracyM: number }
export type SessionState = 'READY' | 'ACTIVE' | 'PAUSED' | 'FINISHED';

export interface CaptureSession {
  id: string;
  siteId: string;
  capturerId: string;
  state: SessionState;
  segments: TrackPoint[][];          // one segment per Start/Resume
  events: { t: string; kind: 'START' | 'PAUSE' | 'RESUME' | 'FINISH' | 'REJECTED_POINT' }[];
  treatment: TreatmentStatus;
  method: string | null;
  privateNotes: string;              // private: never projected
  device: string;                    // private: never projected
}

export function newSession(id: string, site: Site, capturer: Actor, device: string): CaptureSession {
  if (!capturer.roles.includes('capturer')) throw new GovernanceError('BAD_TRANSITION', `${capturer.id} is not a capturer`);
  return { id, siteId: site.id, capturerId: capturer.id, state: 'READY', segments: [], events: [], treatment: 'UNKNOWN', method: null, privateNotes: '', device };
}

const TRANSITIONS: Record<SessionState, Partial<Record<'START' | 'PAUSE' | 'RESUME' | 'FINISH', SessionState>>> = {
  READY: { START: 'ACTIVE' },
  ACTIVE: { PAUSE: 'PAUSED', FINISH: 'FINISHED' },
  PAUSED: { RESUME: 'ACTIVE', FINISH: 'FINISHED' },
  FINISHED: {},
};

export function transition(s: CaptureSession, kind: 'START' | 'PAUSE' | 'RESUME' | 'FINISH', t: string, ledger: Ledger): CaptureSession {
  const next = TRANSITIONS[s.state][kind];
  if (!next) throw new GovernanceError(s.state === 'FINISHED' ? 'CAPTURE_FINISHED' : 'BAD_TRANSITION', `${kind} not allowed from ${s.state}`);
  const segments = kind === 'START' || kind === 'RESUME' ? [...s.segments, []] : s.segments;
  ledger.append(t, s.capturerId, `CAPTURE_${kind}`, s.id, { state: next, points: s.segments.flat().length });
  return { ...s, state: next, segments, events: [...s.events, { t, kind }] };
}

export function addPoint(s: CaptureSession, p: TrackPoint): CaptureSession {
  if (s.state === 'PAUSED') throw new GovernanceError('CAPTURE_PAUSED', 'Capture is paused. Resume to record points.');
  if (s.state === 'FINISHED') throw new GovernanceError('CAPTURE_FINISHED', 'Session finished.');
  if (s.state !== 'ACTIVE') throw new GovernanceError('CAPTURE_NOT_ACTIVE', 'Press Start first.');
  const segments = s.segments.slice();
  segments[segments.length - 1] = [...segments[segments.length - 1], p];
  return { ...s, segments };
}

// ---------- anomaly detection ----------

export type AnomalyKind = 'OUTSIDE_SITE' | 'POOR_GPS' | 'JUMP' | 'TRAVEL_SPEED';
export interface Anomaly { kind: AnomalyKind; pointIndexes: number[]; detail: string }
export const THRESHOLDS = Object.freeze({ poorGpsM: 20, jumpM: 60, travelMps: 4 });

export function pointInPolygon(x: number, y: number, poly: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Anomalies are computed within segments only: the gap across a pause is not a jump. */
export function detectAnomalies(s: CaptureSession, site: Site): Anomaly[] {
  const out: Anomaly[] = [];
  const outside: number[] = [], poor: number[] = [], jump: number[] = [], travel: number[] = [];
  let idx = 0;
  for (const seg of s.segments) {
    seg.forEach((p, i) => {
      const n = idx + i;
      if (!pointInPolygon(p.x, p.y, site.boundary)) outside.push(n);
      if (p.accuracyM > THRESHOLDS.poorGpsM) poor.push(n);
      if (i > 0) {
        const q = seg[i - 1];
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        const dt = Math.max(1, (Date.parse(p.t) - Date.parse(q.t)) / 1000);
        if (d > THRESHOLDS.jumpM) jump.push(n);
        else if (d / dt > THRESHOLDS.travelMps) travel.push(n);
      }
    });
    idx += seg.length;
  }
  if (poor.length) out.push({ kind: 'POOR_GPS', pointIndexes: poor, detail: `${poor.length} point(s) reported accuracy worse than ${THRESHOLDS.poorGpsM} m` });
  if (jump.length) out.push({ kind: 'JUMP', pointIndexes: jump, detail: `${jump.length} step(s) longer than ${THRESHOLDS.jumpM} m between consecutive fixes` });
  if (outside.length) out.push({ kind: 'OUTSIDE_SITE', pointIndexes: outside, detail: `${outside.length} point(s) fall outside the site boundary` });
  if (travel.length) out.push({ kind: 'TRAVEL_SPEED', pointIndexes: travel, detail: `${travel.length} step(s) faster than walking pace` });
  return out;
}

// ---------- submission, review, verification, publication ----------

export type EvidenceState = 'SUBMITTED' | 'CHANGES_REQUESTED' | 'REJECTED' | 'VERIFIED' | 'PUBLISHED';
export type AnomalyResolution = 'EXCLUDE_POINTS' | 'KEEP_WITH_NOTE';

export interface EvidenceRecord {
  id: string;
  session: CaptureSession;
  site: Site;
  demo: boolean;
  state: EvidenceState;
  anomalies: Anomaly[];
  resolutions: Partial<Record<AnomalyKind, AnomalyResolution>>;
  excluded: number[];
  reviewerId: string | null;
  reviewNote: string;                // private: never projected
  verifiedAt: string | null;
  publishedAt: string | null;
}

export function submit(id: string, s: CaptureSession, site: Site, t: string, ledger: Ledger): EvidenceRecord {
  if (s.state !== 'FINISHED') throw new GovernanceError('NOT_REVIEWABLE', 'Finish the capture before submitting.');
  const anomalies = detectAnomalies(s, site);
  ledger.append(t, s.capturerId, 'SUBMIT_FOR_REVIEW', id, { session: s.id, points: s.segments.flat().length, anomalies: anomalies.map((a) => a.kind) });
  return { id, session: s, site, demo: site.synthetic, state: 'SUBMITTED', anomalies, resolutions: {}, excluded: [], reviewerId: null, reviewNote: '', verifiedAt: null, publishedAt: null };
}

export function assertCanReview(e: EvidenceRecord, reviewer: Actor): void {
  if (!reviewer.roles.includes('reviewer')) throw new GovernanceError('NOT_A_REVIEWER', `${reviewer.id} does not hold the reviewer role`);
  if (reviewer.id === e.session.capturerId && !e.site.allowSelfVerify) {
    throw new GovernanceError('SELF_VERIFY_BLOCKED', 'The person who captured this evidence cannot verify it.');
  }
  if (e.state !== 'SUBMITTED') throw new GovernanceError('NOT_REVIEWABLE', `state is ${e.state}`);
}

export function resolveAnomaly(e: EvidenceRecord, reviewer: Actor, kind: AnomalyKind, how: AnomalyResolution, t: string, ledger: Ledger): EvidenceRecord {
  assertCanReview(e, reviewer);
  const a = e.anomalies.find((x) => x.kind === kind);
  if (!a) return e;
  const excluded = how === 'EXCLUDE_POINTS' ? [...new Set([...e.excluded, ...a.pointIndexes])].sort((m, n) => m - n) : e.excluded;
  ledger.append(t, reviewer.id, 'ANOMALY_RESOLVED', e.id, { kind, how, points: a.pointIndexes });
  return { ...e, resolutions: { ...e.resolutions, [kind]: how }, excluded };
}

export function verify(e: EvidenceRecord, reviewer: Actor, note: string, t: string, ledger: Ledger): EvidenceRecord {
  assertCanReview(e, reviewer);
  const open = e.anomalies.filter((a) => !e.resolutions[a.kind]);
  if (open.length) throw new GovernanceError('ANOMALY_UNRESOLVED', `Resolve first: ${open.map((a) => a.kind).join(', ')}`);
  ledger.append(t, reviewer.id, 'VERIFIED', e.id, { excluded: e.excluded, resolutions: e.resolutions });
  // Verification ends here. It does not publish and cannot trigger publication.
  return { ...e, state: 'VERIFIED', reviewerId: reviewer.id, reviewNote: note, verifiedAt: t };
}

export interface GateCheck { id: string; label: string; pass: boolean }
export function publicationChecks(e: EvidenceRecord, publisher: Actor): GateCheck[] {
  return [
    { id: 'verified', label: 'Evidence has been verified by a reviewer', pass: e.state === 'VERIFIED' },
    { id: 'role', label: 'Actor holds the publisher role', pass: publisher.roles.includes('publisher') },
    { id: 'grant', label: 'Actor holds an explicit publisher grant', pass: !!publisher.publisherGrant },
    { id: 'separation', label: 'Publisher is not the capturer', pass: publisher.id !== e.session.capturerId },
    { id: 'real', label: 'Record is real, not demo or synthetic data', pass: !e.demo && !e.site.synthetic },
  ];
}

export function publish(e: EvidenceRecord, publisher: Actor, t: string, ledger: Ledger): EvidenceRecord {
  // Order matters for the message, not for safety: every check must pass.
  if (e.demo || e.site.synthetic) {
    ledger.append(t, publisher.id, 'PUBLISH_REFUSED', e.id, { reason: 'DEMO_DATA_CANNOT_PUBLISH' });
    throw new GovernanceError('DEMO_DATA_CANNOT_PUBLISH', 'Demo and synthetic records can never be published.');
  }
  if (e.state !== 'VERIFIED') throw new GovernanceError('NOT_VERIFIED', 'Only verified evidence can be considered for publication.');
  if (!publisher.roles.includes('publisher') || !publisher.publisherGrant) {
    ledger.append(t, publisher.id, 'PUBLISH_REFUSED', e.id, { reason: 'NO_PUBLISHER_GRANT' });
    throw new GovernanceError('NO_PUBLISHER_GRANT', 'An explicit publisher grant is required.');
  }
  if (publisher.id === e.session.capturerId) throw new GovernanceError('NO_PUBLISHER_GRANT', 'A capturer cannot publish their own capture.');
  ledger.append(t, publisher.id, 'PUBLISHED', e.id, { grant: publisher.publisherGrant });
  return { ...e, state: 'PUBLISHED', publishedAt: t };
}

// ---------- public projection ----------

export const GENERALISE_M = 25;

export interface PublicProjection {
  kind: 'PUBLIC_PREVIEW' | 'PUBLIC';
  site: string;
  period: string;                         // month only
  treatment: string;                      // public wording, never a raw enum
  method: string | null;
  verification: 'Verified by a reviewer' | 'Not verified';
  geometryMode: PublicGeometryMode;
  cells: [number, number][] | null;       // 25 m cells (lower-left corners), generalised
  cellSizeM: number | null;
  withheld: string[];
}

/** Keys that exist on private objects and must never appear anywhere in a projection. */
export const PRIVATE_KEYS = ['capturerId', 'display', 'device', 'privateNotes', 'reviewNote', 'reviewerId', 'segments', 'accuracyM', 'events'] as const;

export function projectPublic(e: EvidenceRecord): PublicProjection {
  const withheld = ['Who captured it', 'Who reviewed it', 'The walked track and timestamps', 'Device and GPS accuracy', 'Private notes'];
  let cells: [number, number][] | null = null;
  let mode = e.site.publicGeometry;
  if (e.site.sensitivity === 'sensitive' && mode === 'generalised') mode = 'site_only';
  if (mode === 'generalised') {
    const set = new Set<string>();
    e.session.segments.flat().forEach((p, i) => {
      if (e.excluded.includes(i)) return;
      set.add(`${Math.floor(p.x / GENERALISE_M) * GENERALISE_M},${Math.floor(p.y / GENERALISE_M) * GENERALISE_M}`);
    });
    cells = [...set].sort().map((k) => k.split(',').map(Number) as [number, number]);
  } else {
    withheld.push(mode === 'site_only' ? 'Work-area geometry (sensitive site: site outline only)' : 'All geometry (sensitive site)');
  }
  const firstT = e.session.events.find((x) => x.kind === 'START')?.t ?? '';
  return {
    kind: e.state === 'PUBLISHED' ? 'PUBLIC' : 'PUBLIC_PREVIEW',
    site: e.site.publicName,
    period: firstT.slice(0, 7),
    treatment: publicTreatmentLabel(e.session.treatment),
    method: e.session.method,
    verification: e.state === 'VERIFIED' || e.state === 'PUBLISHED' ? 'Verified by a reviewer' : 'Not verified',
    geometryMode: mode,
    cells,
    cellSizeM: cells ? GENERALISE_M : null,
    withheld,
  };
}
