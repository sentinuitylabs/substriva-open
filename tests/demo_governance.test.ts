/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import {
  GovernanceError, Ledger, PRIVATE_KEYS, TREATMENT_PUBLIC_LABEL, addPoint, detectAnomalies, newSession, projectPublic,
  publicTreatmentLabel, publish, resolveAnomaly, submit, transition, verify, verifyChain, type Actor, type EvidenceRecord,
} from '../src/demo/engine';
import { canonical, sha256Hex } from '../src/demo/sha256';
import { ACTORS, DEMO_SITE, DEMO_TRUTH_BANNER } from '../src/demo/scenario';
import { runDemo } from '../src/demo/run';

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return e instanceof GovernanceError ? e.code : `OTHER:${String(e)}`; }
  return 'NO_ERROR';
};

/** A real (non-demo) site and record, to prove the gates are not demo-only theatre. */
const REAL_SITE = { ...DEMO_SITE, id: 'real-site', synthetic: false, publicName: 'Real test site' };
function verifiedReal(): { e: EvidenceRecord; ledger: Ledger } {
  const ledger = new Ledger();
  let s = newSession('s', REAL_SITE, ACTORS.capturer, 'dev');
  s = transition(s, 'START', '2026-09-14T00:00:00Z', ledger);
  s = addPoint(s, { t: '2026-09-14T00:00:10Z', x: 100, y: 60, accuracyM: 4 });
  s = addPoint(s, { t: '2026-09-14T00:00:20Z', x: 108, y: 61, accuracyM: 4 });
  s = transition(s, 'FINISH', '2026-09-14T00:01:00Z', ledger);
  let e = submit('e', s, REAL_SITE, '2026-09-14T00:02:00Z', ledger);
  e = verify(e, ACTORS.reviewer, 'ok', '2026-09-14T01:00:00Z', ledger);
  return { e, ledger };
}

describe('sha256 + canonical JSON', () => {
  it('matches NIST vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
  it('canonical JSON is key-order independent', () => {
    expect(canonical({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe(canonical({ a: [2, { c: 4, d: 3 }], b: 1 }));
  });
});

describe('demo data never publishes', () => {
  it('refuses even a verified demo record with a fully granted publisher', () => {
    const t = runDemo();
    expect(t.verified.state).toBe('VERIFIED');
    expect(t.publishRejection).toContain('DEMO_DATA_CANNOT_PUBLISH');
    expect(t.gate.find((g) => g.id === 'real')?.pass).toBe(false);
    expect(t.ledger.entries.some((x) => x.action === 'PUBLISHED')).toBe(false);
    expect(t.ledger.entries.some((x) => x.action === 'PUBLISH_REFUSED')).toBe(true);
  });
  it('refuses a demo record even if someone flips only the record flag', () => {
    const t = runDemo();
    const tampered = { ...t.verified, demo: false };           // site is still synthetic
    expect(code(() => publish(tampered, ACTORS.publisher, 'x', new Ledger()))).toBe('DEMO_DATA_CANNOT_PUBLISH');
  });
  it('projection of demo data is labelled a preview, never PUBLIC', () => {
    expect(runDemo().projection.kind).toBe('PUBLIC_PREVIEW');
  });
  it('truth banner text is exact', () => {
    expect(DEMO_TRUTH_BANNER).toBe('DEMO · SYNTHETIC RECORDS · Not a council record · No council participates');
  });
});

describe('capture: Start -> Pause -> Resume -> Finish', () => {
  it('rejects points while paused and does not buffer them', () => {
    const t = runDemo();
    expect(t.pausedRejection).toContain('CAPTURE_PAUSED');
    expect(t.paused.segments.flat().length).toBe(t.afterSegment1.segments.flat().length);
    expect(t.finished.segments).toHaveLength(2);
    expect(t.finished.events.map((e) => e.kind)).toEqual(['START', 'PAUSE', 'RESUME', 'FINISH']);
  });
  it('rejects points before Start and after Finish, and illegal transitions', () => {
    const l = new Ledger();
    const s = newSession('s', DEMO_SITE, ACTORS.capturer, 'd');
    expect(code(() => addPoint(s, { t: 'x', x: 1, y: 1, accuracyM: 1 }))).toBe('CAPTURE_NOT_ACTIVE');
    expect(code(() => transition(s, 'PAUSE', 'x', l))).toBe('BAD_TRANSITION');
    const f = transition(transition(s, 'START', 'a', l), 'FINISH', 'b', l);
    expect(code(() => addPoint(f, { t: 'x', x: 1, y: 1, accuracyM: 1 }))).toBe('CAPTURE_FINISHED');
    expect(code(() => transition(f, 'RESUME', 'c', l))).toBe('CAPTURE_FINISHED');
  });
  it('only a capturer can open a session', () => {
    expect(code(() => newSession('s', DEMO_SITE, ACTORS.reviewer, 'd'))).toBe('BAD_TRANSITION');
  });
});

describe('anomaly', () => {
  it('the scenario contains exactly one realistic anomaly event (poor GPS -> jump -> outside site)', () => {
    const t = runDemo();
    const kinds = t.submitted.anomalies.map((a) => a.kind).sort();
    expect(kinds).toEqual(['JUMP', 'OUTSIDE_SITE', 'POOR_GPS']);
    const all = new Set(t.submitted.anomalies.flatMap((a) => a.pointIndexes));
    expect(Math.max(...all) - Math.min(...all)).toBeLessThanOrEqual(3);   // one contiguous event
  });
  it('the gap across a pause is not treated as a jump', () => {
    const l = new Ledger();
    let s = newSession('s', DEMO_SITE, ACTORS.capturer, 'd');
    s = transition(s, 'START', '2026-01-01T00:00:00Z', l);
    s = addPoint(s, { t: '2026-01-01T00:00:10Z', x: 20, y: 30, accuracyM: 4 });
    s = transition(s, 'PAUSE', '2026-01-01T00:00:20Z', l);
    s = transition(s, 'RESUME', '2026-01-01T00:10:00Z', l);
    s = addPoint(s, { t: '2026-01-01T00:10:10Z', x: 200, y: 90, accuracyM: 4 });
    expect(detectAnomalies(s, DEMO_SITE)).toEqual([]);
  });
  it('verification is refused while any anomaly is unresolved', () => {
    const t = runDemo();
    expect(code(() => verify(t.submitted, ACTORS.reviewer, '', 'x', new Ledger()))).toBe('ANOMALY_UNRESOLVED');
  });
  it('excluding points removes them from the public projection', () => {
    const t = runDemo();
    const excluded = t.verified.excluded;
    expect(excluded.length).toBeGreaterThan(0);
    const pts = t.verified.session.segments.flat();
    const outsideCells = excluded.map((i) => `${Math.floor(pts[i].x / 25) * 25},${Math.floor(pts[i].y / 25) * 25}`);
    const shown = new Set((t.projection.cells ?? []).map((c) => c.join(',')));
    expect(outsideCells.some((c) => c.includes('-'))).toBe(true);       // the jump fix was south of the site
    expect([...shown].some((c) => c.includes('-'))).toBe(false);
  });
});

describe('reviewer separation', () => {
  it('the capturer cannot verify their own capture by default, even holding the reviewer role', () => {
    expect(runDemo().selfVerifyRejection).toContain('SELF_VERIFY_BLOCKED');
  });
  it('a non-reviewer cannot verify', () => {
    const t = runDemo();
    expect(code(() => resolveAnomaly(t.submitted, ACTORS.publisher, 'JUMP', 'EXCLUDE_POINTS', 'x', new Ledger()))).toBe('NOT_A_REVIEWER');
  });
  it('self-verification is possible only when site policy explicitly allows it', () => {
    const site = { ...REAL_SITE, allowSelfVerify: true };
    const both: Actor = { ...ACTORS.capturer, roles: ['capturer', 'reviewer'] };
    const l = new Ledger();
    let s = newSession('s', site, both, 'd');
    s = transition(transition(s, 'START', 'a', l), 'FINISH', 'b', l);
    expect(verify(submit('e', s, site, 'c', l), both, '', 'd', l).state).toBe('VERIFIED');
  });
});

describe('verification is not publication; publisher grant required', () => {
  it('verify leaves the record VERIFIED and unpublished', () => {
    const { e } = verifiedReal();
    expect(e.state).toBe('VERIFIED');
    expect(e.publishedAt).toBeNull();
  });
  it('a reviewer cannot publish', () => {
    const { e, ledger } = verifiedReal();
    expect(code(() => publish(e, ACTORS.reviewer, 'x', ledger))).toBe('NO_PUBLISHER_GRANT');
  });
  it('the publisher role without an explicit grant cannot publish', () => {
    const { e, ledger } = verifiedReal();
    expect(code(() => publish(e, { ...ACTORS.publisher, publisherGrant: null }, 'x', ledger))).toBe('NO_PUBLISHER_GRANT');
  });
  it('unverified evidence cannot be published', () => {
    const { e, ledger } = verifiedReal();
    expect(code(() => publish({ ...e, state: 'SUBMITTED' }, ACTORS.publisher, 'x', ledger))).toBe('NOT_VERIFIED');
  });
  it('a real, verified record with a granted publisher can publish (the gate is passable)', () => {
    const { e, ledger } = verifiedReal();
    const p = publish(e, ACTORS.publisher, '2026-09-15T00:00:00Z', ledger);
    expect(p.state).toBe('PUBLISHED');
    expect(projectPublic(p).kind).toBe('PUBLIC');
  });
});

describe('public projection privacy', () => {
  const json = JSON.stringify(runDemo().projection);
  it('contains no private key or value', () => {
    for (const k of PRIVATE_KEYS) expect(json).not.toContain(`"${k}"`);
    for (const v of ['demo-capturer', 'demo-reviewer', 'Field officer', 'Demo phone', 'resident', 'Canopy multipath', 'T0']) expect(json).not.toContain(v);
  });
  it('contains no timestamps finer than a month', () => {
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(runDemo().projection.period).toBe('2026-09');
  });
  it('generalises geometry to 25 m cells', () => {
    const p = runDemo().projection;
    expect(p.cellSizeM).toBe(25);
    for (const [x, y] of p.cells ?? []) { expect(x % 25).toBe(0); expect(y % 25).toBe(0); }
    expect((p.cells ?? []).length).toBeLessThan(runDemo().verified.session.segments.flat().length / 2);
  });
});

describe('sensitive-site override', () => {
  it('a sensitive site shows site-only geometry even if generalised was requested', () => {
    const t = runDemo({ sensitive: true });
    expect(t.projection.geometryMode).toBe('site_only');
    expect(t.projection.cells).toBeNull();
    const forced = projectPublic({ ...t.verified, site: { ...t.site, publicGeometry: 'generalised' } });
    expect(forced.geometryMode).toBe('site_only');
  });
  it('a site configured for no geometry shows none', () => {
    const t = runDemo({ sensitive: true });
    const p = projectPublic({ ...t.verified, site: { ...t.site, publicGeometry: 'none' } });
    expect(p.geometryMode).toBe('none');
    expect(p.cells).toBeNull();
  });
});

describe('UNKNOWN semantics', () => {
  it('UNKNOWN is its own answer and never reads as safe/untreated/chemical-free', () => {
    const banned = /safe|untreated|chemical[- ]free|clean|no chemicals|herbicide[- ]free/i;
    for (const v of Object.values(TREATMENT_PUBLIC_LABEL)) expect(v).not.toMatch(banned);
    expect(publicTreatmentLabel('UNKNOWN')).toMatch(/^Unknown/);
    expect(publicTreatmentLabel(undefined)).toMatch(/^Unknown/);
    expect(publicTreatmentLabel('SOMETHING_NEW')).toMatch(/^Unknown/);
  });
  it('a session defaults to UNKNOWN treatment', () => {
    expect(newSession('s', DEMO_SITE, ACTORS.capturer, 'd').treatment).toBe('UNKNOWN');
  });
});

describe('append-only verification ledger', () => {
  it('records the whole journey as a valid hash chain', () => {
    const t = runDemo();
    const actions = t.ledger.entries.map((e) => e.action);
    expect(actions).toEqual(['CAPTURE_START', 'CAPTURE_PAUSE', 'CAPTURE_POINT_REJECTED', 'CAPTURE_RESUME', 'CAPTURE_FINISH', 'SUBMIT_FOR_REVIEW',
      'ANOMALY_RESOLVED', 'ANOMALY_RESOLVED', 'ANOMALY_RESOLVED', 'VERIFIED', 'PUBLISH_REFUSED']);
    expect(verifyChain(t.ledger.entries)).toEqual({ ok: true });
  });
  it('detects any edit, reorder or deletion', () => {
    const e = [...runDemo().ledger.entries];
    expect(verifyChain(e.map((x, i) => (i === 3 ? { ...x, actor: 'someone-else' } : x)))).toEqual({ ok: false, brokenAt: 4 });
    expect(verifyChain([e[0], e[2], e[1], ...e.slice(3)]).ok).toBe(false);
    expect(verifyChain(e.filter((_, i) => i !== 5)).ok).toBe(false);
  });
  it('entries are frozen and the ledger exposes no mutation API', () => {
    const l = runDemo().ledger;
    expect(Object.isFrozen(l.entries[0])).toBe(true);
    expect(() => { (l.entries as unknown as unknown[]).push({}); }).toThrow();
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(l)).sort()).toEqual(['append', 'constructor', 'entries', 'head']);
  });
  it('replays deterministically (same head hash every run)', () => {
    expect(runDemo().ledger.head).toBe(runDemo().ledger.head);
  });
});
