/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Deterministic replay of the demo scenario through the governance engine. The UI renders
 * snapshots of this; the tests assert on it. Nothing here touches a network or a database.
 */
import {
  Ledger, addPoint, newSession, projectPublic, publicationChecks, publish, resolveAnomaly, submit, transition, verify,
  GovernanceError, type CaptureSession, type EvidenceRecord, type GateCheck, type PublicProjection, type Site,
} from './engine';
import {
  ACTORS, DEMO_SENSITIVE_SITE, DEMO_SITE, DEMO_TREATMENT, SEGMENT_1, SEGMENT_2, T_FINISH, T_PAUSE, T_PAUSED_ATTEMPT,
  T_PUBLISH_ATTEMPT, T_RESUME, T_REVIEW, T_START, T_SUBMIT, T_VERIFY,
} from './scenario';

export interface DemoTrace {
  site: Site;
  afterStart: CaptureSession;
  afterSegment1: CaptureSession;
  paused: CaptureSession;
  pausedRejection: string;
  afterSegment2: CaptureSession;
  finished: CaptureSession;
  submitted: EvidenceRecord;
  selfVerifyRejection: string;
  reviewed: EvidenceRecord;
  verified: EvidenceRecord;
  gate: GateCheck[];
  publishRejection: string;
  projection: PublicProjection;
  ledger: Ledger;
}

function errorText(fn: () => unknown): string {
  try { fn(); } catch (e) { return e instanceof GovernanceError ? e.message : String(e); }
  return 'NOT REJECTED';
}

export function runDemo(opts: { sensitive?: boolean } = {}): DemoTrace {
  const site = opts.sensitive ? DEMO_SENSITIVE_SITE : DEMO_SITE;
  const ledger = new Ledger();
  let s = newSession('demo-session-001', site, ACTORS.capturer, 'Demo phone (synthetic)');
  s = { ...s, treatment: DEMO_TREATMENT.status, method: DEMO_TREATMENT.method, privateNotes: 'Private: resident asked about the works at the pause.' };
  s = transition(s, 'START', T_START, ledger);
  const afterStart = s;
  for (const p of SEGMENT_1) s = addPoint(s, p);
  const afterSegment1 = s;
  s = transition(s, 'PAUSE', T_PAUSE, ledger);
  const paused = s;
  const pausedRejection = errorText(() => addPoint(paused, { t: T_PAUSED_ATTEMPT, x: 100, y: 60, accuracyM: 5 }));
  ledger.append(T_PAUSED_ATTEMPT, ACTORS.capturer.id, 'CAPTURE_POINT_REJECTED', s.id, { reason: 'CAPTURE_PAUSED' });
  s = transition(s, 'RESUME', T_RESUME, ledger);
  for (const p of SEGMENT_2) s = addPoint(s, p);
  const afterSegment2 = s;
  s = transition(s, 'FINISH', T_FINISH, ledger);
  const finished = s;
  let e = submit('demo-evidence-001', s, site, T_SUBMIT, ledger);
  const submitted = e;
  const selfVerifyRejection = errorText(() => verify(submitted, { ...ACTORS.capturer, roles: ['capturer', 'reviewer'] }, '', T_REVIEW, ledger));
  for (const a of e.anomalies) e = resolveAnomaly(e, ACTORS.reviewer, a.kind, 'EXCLUDE_POINTS', T_REVIEW, ledger);
  const reviewed = e;
  e = verify(e, ACTORS.reviewer, 'Canopy multipath: excluded 3 degraded fixes; remaining track consistent with the site.', T_VERIFY, ledger);
  const verified = e;
  const gate = publicationChecks(verified, ACTORS.publisher);
  const publishRejection = errorText(() => publish(verified, ACTORS.publisher, T_PUBLISH_ATTEMPT, ledger));
  const projection = projectPublic(verified);
  return { site, afterStart, afterSegment1, paused, pausedRejection, afterSegment2, finished, submitted, selfVerifyRejection, reviewed, verified, gate, publishRejection, projection, ledger };
}
