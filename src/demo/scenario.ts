/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * The Daniel demo scenario. EVERYTHING in this file is synthetic.
 *
 * "Demo Reserve D-01" is invented. It is drawn in a local metre grid and is deliberately
 * not placed on any real land, so nobody can mistake it for a council reserve or a real record.
 * The people are roles, not people.
 *
 * The track is generated, not recorded: a serpentine weed-control walk in two segments
 * (Start -> Pause -> Resume -> Finish) with one realistic anomaly: under tree canopy the
 * receiver's accuracy degrades and one fix jumps about 110 m out of the site before
 * snapping back. That is a common failure mode for phone GNSS in gullies.
 */
import type { Actor, Site, TrackPoint } from './engine';
import type { ContextRecord, RecordSource } from './records';
import { sha256Hex } from './sha256';

export const DEMO_TRUTH_BANNER = 'DEMO · SYNTHETIC RECORDS · Not a council record · No council participates';

export const DEMO_SITE: Site = Object.freeze({
  id: 'demo-site-d01',
  publicName: 'Demo Reserve D-01 (synthetic)',
  synthetic: true,
  sensitivity: 'normal',
  publicGeometry: 'generalised',
  allowSelfVerify: false,
  boundary: Object.freeze([
    [0, 22], [62, 0], [150, 6], [214, 34], [224, 96], [174, 140], [92, 146], [30, 124], [4, 76],
  ]) as unknown as [number, number][],
}) as Site;

export const DEMO_SENSITIVE_SITE: Site = Object.freeze({ ...DEMO_SITE, sensitivity: 'sensitive', publicGeometry: 'site_only' }) as Site;

export const ACTORS = Object.freeze({
  capturer: { id: 'demo-capturer', display: 'Field officer (demo role)', roles: ['capturer'] } as Actor,
  reviewer: { id: 'demo-reviewer', display: 'Biodiversity reviewer (demo role)', roles: ['reviewer'] } as Actor,
  publisher: {
    id: 'demo-publisher', display: 'Publisher (demo role)', roles: ['publisher'],
    publisherGrant: { grantedBy: 'demo-admin', scope: 'demo-site-d01' },
  } as Actor,
});

const DAY = '2026-09-14';
const T0 = Date.parse(`${DAY}T09:12:00+10:00`);
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

function row(y: number, x0: number, x1: number): [number, number][] {
  const pts: [number, number][] = [];
  const step = x1 > x0 ? 10 : -10;
  for (let x = x0; step > 0 ? x <= x1 : x >= x1; x += step) pts.push([x, y + ((x * 7) % 5) - 2]);
  return pts;
}

function timed(coords: [number, number][], startMs: number, accuracy: (i: number) => number): TrackPoint[] {
  return coords.map(([x, y], i) => ({ t: iso(startMs + i * 10_000), x, y, accuracyM: accuracy(i) }));
}

// Segment 1: two rows, good sky view.
const seg1Coords = [...row(34, 40, 180), ...row(54, 190, 20)];
export const SEGMENT_1: TrackPoint[] = timed(seg1Coords, T0, (i) => 4 + (i % 3));
export const T_START = iso(T0 - 5_000);
export const T_PAUSE = iso(T0 + seg1Coords.length * 10_000);
// Six-minute pause (stopped to answer a resident's question). Nothing is captured.
const T_RESUME_MS = T0 + seg1Coords.length * 10_000 + 6 * 60_000;
export const T_RESUME = iso(T_RESUME_MS);

// Segment 2: rows 74, 96 (under canopy in the middle of row 96: the anomaly), 116.
const r96 = row(96, 20, 200);
const canopy = [8, 9, 10];                 // indexes within r96 with degraded accuracy
const r96WithJump = r96.map(([x, y], i) => (i === 9 ? [x + 6, -14] : [x, y]) as [number, number]);
const seg2Coords = [...row(74, 200, 20), ...r96WithJump, ...row(116, 170, 40)];
const r96Offset = row(74, 200, 20).length;
export const SEGMENT_2: TrackPoint[] = timed(seg2Coords, T_RESUME_MS + 5_000, (i) => {
  const k = i - r96Offset;
  if (canopy.includes(k)) return k === 9 ? 46 : 38 + (k - 8) * 4;
  return 4 + (i % 3);
});
export const T_FINISH = iso(T_RESUME_MS + 5_000 + seg2Coords.length * 10_000 + 20_000);
export const T_SUBMIT = iso(Date.parse(T_FINISH) + 4 * 60_000);
export const T_REVIEW = iso(Date.parse(`${DAY}T14:30:00+10:00`));
export const T_VERIFY = iso(Date.parse(`${DAY}T14:41:00+10:00`));
export const T_PUBLISH_ATTEMPT = iso(Date.parse(`${DAY}T15:05:00+10:00`));
export const T_PAUSED_ATTEMPT = iso(Date.parse(T_PAUSE) + 60_000);

export const DEMO_TREATMENT = { status: 'MECHANICAL' as const, method: 'Hand removal of woody weeds (demo)' };

// ---------- DEMO / SAMPLE treatment/context record (used by the operator workflow) ----------

export const SAMPLE_WORKS_ORDER: RecordSource = {
  id: 'demo-src-wo-0142', title: 'Works order WO-DEMO-0142 (SAMPLE)', role: 'PRIMARY', evidenceClass: 'DOCUMENT',
  originatingSourceId: 'demo-origin-works-order', sha256: sha256Hex('SAMPLE works order WO-DEMO-0142: hand removal of woody weeds, lower track, Demo Reserve D-01, September 2026. Not a real document.'), sample: true,
};
export const SAMPLE_FIELD_NOTE: RecordSource = {
  id: 'demo-src-obs-01', title: 'Field observation note (SAMPLE)', role: 'PRIMARY', evidenceClass: 'WITNESS',
  originatingSourceId: 'demo-origin-field-note', sha256: null, sample: true,
};
export const SAMPLE_CONTRACTOR_NOTE: RecordSource = {
  id: 'demo-src-cn-77', title: 'Contractor completion note CN-DEMO-77 (SAMPLE)', role: 'CORROBORATING', evidenceClass: 'DOCUMENT',
  originatingSourceId: 'demo-origin-contractor', sha256: sha256Hex('SAMPLE contractor completion note CN-DEMO-77: WO-DEMO-0142 completed, September 2026. Not a real document.'), sample: true,
};

export const DEMO_RECORD: ContextRecord = {
  id: 'demo-record-001', siteId: 'demo-site-d01', activity: 'REMOVAL',
  summary: 'Hand removal of woody weeds along the lower track (DEMO / SAMPLE).', occurredMonth: '2026-09',
  provenance: 'LAND_MANAGER_SUPPLIED', sources: [SAMPLE_WORKS_ORDER],
  known: ['Activity type (removal)', 'Month of work', 'Where the work was walked (after review)'],
  unknown: ['Species removed and quantities', 'Any other works before or after this visit', 'Condition of the area'],
  demo: true, published: false, supersedesId: null, geometryReviewed: false, openAnomalies: 0, sourceAgeDays: 0,
};

// ---------- DEMO / SAMPLE site history (repeat visits and crew handover) ----------
/**
 * Earlier visits to the same synthetic site, so the demonstration can show what the next crew
 * inherits. Every entry is invented. "Recorded" entries rest on a (sample) document; observations
 * stay observations and are never presented as outcomes. One entry sits inside a sensitive-habitat
 * buffer: authorised staff can see where it was, the public cannot.
 */
export interface HistoryEntry {
  id: string;
  month: string;                         // YYYY-MM, as shown publicly
  who: string;                           // a role, never a person
  activity: string;
  basis: 'Recorded' | 'Observation';
  evidence: string;
  area: [number, number][];              // local metre grid of DEMO_SITE
  marker?: [number, number];             // where the number sits, if not the centroid
  visibility: 'public' | 'restricted';   // restricted = authorised staff only (sensitive location)
  current?: boolean;                     // the record made in this walkthrough
}
export const DEMO_HISTORY: readonly HistoryEntry[] = Object.freeze([
  { id: 'h1', month: '2025-03', who: 'Contractor crew A (demo role)', activity: 'Hand removal of woody weeds, lower track', basis: 'Recorded',
    evidence: 'Works order WO-DEMO-0087 (SAMPLE) · GPS trace reviewed', area: [[34, 18], [118, 12], [124, 44], [38, 50]], marker: [118, 28], visibility: 'public' },
  { id: 'h2', month: '2025-10', who: 'Council field officer (demo role)', activity: 'Follow-up visit, same area: regrowth noted', basis: 'Observation',
    evidence: 'Field note (SAMPLE). An observation, not an outcome', area: [[48, 22], [108, 18], [112, 40], [50, 44]], visibility: 'public' },
  { id: 'h3', month: '2026-04', who: 'Contractor crew B (demo role)', activity: 'Spot treatment near the creek line', basis: 'Recorded',
    evidence: 'Treatment record (SAMPLE), product details attached for staff', area: [[158, 84], [198, 78], [202, 108], [166, 118]], visibility: 'restricted' },
  { id: 'h4', month: '2026-09', who: 'Field officer (demo role)', activity: 'Hand removal of woody weeds (this walkthrough)', basis: 'Recorded',
    evidence: 'Works order WO-DEMO-0142 (SAMPLE) · GPS trace reviewed', area: [[32, 30], [196, 30], [196, 116], [36, 116]], visibility: 'public', current: true },
]);
/** What the outgoing crew leaves open. Unknowns travel with the site, not with the person. */
export const DEMO_HANDOVER_OPEN: readonly string[] = Object.freeze([
  'Whether the regrowth noted in October 2025 came back from roots or from new seed: not established.',
  'The canopy section of today’s walk was excluded after review: the record does not cover it.',
  'Next visit is planned in the works program for March 2027. That is a plan, not a record.',
]);
