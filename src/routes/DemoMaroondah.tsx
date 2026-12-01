/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SubstrivaBrandLockup } from '../components/SubstrivaBrandLockup';
import { BUILD, buildLabel } from '../build/meta';
import { GovernanceError, Ledger, addPoint, detectAnomalies, newSession, publicTreatmentLabel, transition, verifyChain, type CaptureSession } from '../demo/engine';
import {
  COVERAGE_LABEL, FRESHNESS_LABEL, LEGAL_STATUS_LABEL, freshness, loadLevel, nationalCoverageStatement, validateManifest,
  type Feature, type LevelKey, type LevelManifest, type LoadResult,
} from '../demo/levels';
import { deriveState, type ContextRecord } from '../demo/records';
import { EVENT_TYPE_LABEL } from '../sites/types';
import { runDemo } from '../demo/run';
import {
  ACTORS, DEMO_RECORD, DEMO_SITE, DEMO_TRUTH_BANNER, SAMPLE_CONTRACTOR_NOTE, SAMPLE_FIELD_NOTE, SAMPLE_WORKS_ORDER,
  SEGMENT_1, SEGMENT_2, T_FINISH, T_PAUSE, T_PAUSED_ATTEMPT, T_RESUME, T_START,
  DEMO_HISTORY, DEMO_HANDOVER_OPEN,
} from '../demo/scenario';
import { loadTileLayer, type TileLoad } from '../demo/tiles';
import { HierarchyMap } from '../demo/ui/HierarchyMap';
import { ProvenanceDrawer } from '../demo/ui/ProvenanceDrawer';
import { SitePlan, type PlanMode } from '../demo/ui/SitePlan';
import { DerivationPanel, FlowRail, InferencePanel, PILOT_STEPS, PocketPhone, RecordEditor, SampleTag, StateChip, StatesLegend } from '../demo/ui/Workflow';
import { prefersReducedMotion } from '../demo/ui/geo';
import '../styles/demo.css';

type MapLevel = Exclude<LevelKey, 'site'>;
type Chapter = 'Understand' | 'Workflow' | 'Evaluation';
interface Step { id: string; chapter: Chapter; kicker: string; title: string; stage: MapLevel | 'site'; flow?: number }

const STEPS: Step[] = [
  { id: 'what', chapter: 'Understand', kicker: 'What Substriva is', title: 'A public record of who looks after public land, and what is actually known', stage: 'australia' },
  { id: 'victoria', chapter: 'Understand', kicker: 'Where the base data comes from', title: 'Victoria first: authoritative public-land sources', stage: 'victoria' },
  { id: 'maroondah', chapter: 'Understand', kicker: 'Demonstration geography', title: 'Reference municipality: real boundary mechanics, synthetic records', stage: 'maroondah' },
  { id: 'site', chapter: 'Workflow', kicker: 'Managed area', title: 'Choose the area you manage', stage: 'site', flow: 0 },
  { id: 'record', chapter: 'Workflow', kicker: 'Treatment / context record', title: 'Describe the work, and say what the record does not establish', stage: 'site', flow: 1 },
  { id: 'capture', chapter: 'Workflow', kicker: 'Pocket-mode GPS capture', title: 'Walk the work area with the phone in your pocket', stage: 'site', flow: 2 },
  { id: 'finish', chapter: 'Workflow', kicker: 'Finish capture', title: 'Finish, and see exactly what was captured, including problems', stage: 'site', flow: 3 },
  { id: 'review', chapter: 'Workflow', kicker: 'Geometry review', title: 'A second person checks where the work was recorded', stage: 'site', flow: 4 },
  { id: 'qa', chapter: 'Workflow', kicker: 'Evidence & provenance QA', title: 'Check the sources, then derive the public label', stage: 'site', flow: 5 },
  { id: 'gate', chapter: 'Workflow', kicker: 'Publication gate', title: 'Nothing is public until an authorised publisher releases it', stage: 'site', flow: 6 },
  { id: 'public', chapter: 'Workflow', kicker: 'Public map', title: 'What reaches the public map, and what it can and cannot mean', stage: 'site', flow: 7 },
  { id: 'history', chapter: 'Workflow', kicker: 'Site history & crew handover', title: 'The next crew starts from the record, not from memory', stage: 'site', flow: 7 },
  { id: 'pilot', chapter: 'Evaluation', kicker: 'How an evaluation could work', title: 'A small, reversible evaluation alongside the systems you already use', stage: 'maroondah' },
];

const ROLE: Record<string, string> = { 'demo-capturer': 'Field officer', 'demo-reviewer': 'Reviewer', 'demo-publisher': 'Publisher' };
const ALL_POINTS = [...SEGMENT_1, ...SEGMENT_2];
const VIC_VIEW: [number, number, number, number] = [140.9, -39.2, 150.0, -33.9];

function stepFromHash(): number {
  const m = /^#step-(\d+)$/.exec(typeof window === 'undefined' ? '' : window.location.hash);
  const n = m ? Number(m[1]) - 1 : 0;
  return n >= 0 && n < STEPS.length ? n : 0;
}

export function DemoMaroondah() {
  const [step, setStep] = useState(stepFromHash);
  const [drawer, setDrawer] = useState(false);
  const [manifest, setManifest] = useState<LevelManifest | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [results, setResults] = useState<Partial<Record<MapLevel, LoadResult>>>({});
  const [tiles, setTiles] = useState<TileLoad | null>(null);
  const trace = useMemo(() => runDemo(), []);
  const sensitiveTrace = useMemo(() => runDemo({ sensitive: true }), []);
  const now = useMemo(() => new Date(), []);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  const current = STEPS[step];

  useEffect(() => {
    document.title = 'Land-manager demonstration (DEMO data) · Substriva';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/atlas/levels/manifest.json', { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const m = validateManifest(await res.json());
        if (cancelled) return;
        setManifest(m);
        for (const k of ['australia', 'victoria', 'maroondah'] as const) {
          const r = await loadLevel(m, k);
          if (!cancelled) setResults((prev) => ({ ...prev, [k]: r }));
        }
        const vic = m.levels.find((l) => l.level === 'victoria');
        if (vic?.tiles) {
          const t = await loadTileLayer(vic.tiles, VIC_VIEW);
          if (!cancelled) setTiles(t);
        }
      } catch (e) {
        if (!cancelled) setManifestError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const go = useCallback((n: number) => {
    const next = Math.max(0, Math.min(STEPS.length - 1, n));
    setStep(next);
    history.replaceState(null, '', `#step-${next + 1}`);
  }, []);

  useEffect(() => {
    const onHash = () => setStep(stepFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [data-drawer], summary')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(step + 1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(step - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, step]);

  // ---------- record (validated against the existing sites rules) ----------
  const [record, setRecord] = useState<ContextRecord>(DEMO_RECORD);
  const [sourceKind, setSourceKind] = useState<'document' | 'observation'>('document');
  const [corroborated, setCorroborated] = useState(false);
  const editableRecord = useMemo<ContextRecord>(() => ({
    ...record,
    sources: [sourceKind === 'document' ? SAMPLE_WORKS_ORDER : SAMPLE_FIELD_NOTE],
    known: [`Activity type (${EVENT_TYPE_LABEL[record.activity].toLowerCase()})`, ...DEMO_RECORD.known.slice(1)],
  }), [record, sourceKind]);

  // ---------- capture (runs the real engine) ----------
  const [cap, setCap] = useState<{ s: CaptureSession; ledger: Ledger; cursor: number; playing: boolean; rejection: string | null }>(() => ({
    s: newSession('ui-session', DEMO_SITE, ACTORS.capturer, 'Demo phone (synthetic)'), ledger: new Ledger(), cursor: 0, playing: false, rejection: null,
  }));
  useEffect(() => {
    if (!cap.playing) return;
    const instant = prefersReducedMotion();
    const id = window.setInterval(() => {
      setCap((c) => {
        if (!c.playing || c.s.state !== 'ACTIVE') return { ...c, playing: false };
        const end = c.cursor < SEGMENT_1.length ? SEGMENT_1.length : ALL_POINTS.length;
        let s = c.s, cur = c.cursor;
        const n = instant ? end - cur : 1;
        for (let i = 0; i < n && cur < end; i++) s = addPoint(s, ALL_POINTS[cur++]);
        return { ...c, s, cursor: cur, playing: cur < end };
      });
    }, instant ? 0 : 45);
    return () => window.clearInterval(id);
  }, [cap.playing]);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const setCapAction = (kind: 'START' | 'PAUSE' | 'RESUME' | 'FINISH') => setCap((c) => {
    const t = { START: T_START, PAUSE: T_PAUSE, RESUME: T_RESUME, FINISH: T_FINISH }[kind];
    const s = transition(c.s, kind, t, c.ledger);
    return { ...c, s, playing: kind === 'START' || kind === 'RESUME', rejection: null };
  });
  const act = (kind: 'START' | 'PAUSE' | 'RESUME' | 'FINISH') => {
    window.setTimeout(() => statusRef.current?.focus(), 0);   // the pressed button disappears; keep focus on the status
    setCapAction(kind);
  };
  const tryPausedPoint = () => setCap((c) => {
    try { addPoint(c.s, { t: T_PAUSED_ATTEMPT, x: 100, y: 60, accuracyM: 5 }); return { ...c, rejection: 'Accepted (this should never happen)' }; } catch (e) {
      return { ...c, rejection: e instanceof GovernanceError ? e.message : String(e) };
    }
  });
  const resetCapture = () => setCap({ s: newSession('ui-session', DEMO_SITE, ACTORS.capturer, 'Demo phone (synthetic)'), ledger: new Ledger(), cursor: 0, playing: false, rejection: null });
  const captureDone = cap.s.state === 'FINISHED';
  const captured = captureDone ? cap.s : trace.finished;               // later steps work even if the presenter skipped capture
  const capturedAnomalies = useMemo(() => detectAnomalies(captured, DEMO_SITE), [captured]);

  // ---------- review / QA / gate / public ----------
  const [selfTry, setSelfTry] = useState(false);
  const [resolved, setResolved] = useState(false);
  const [verified, setVerified] = useState(false);
  const [chainCheck, setChainCheck] = useState<null | 'ok' | 'tampered'>(null);
  const [publishTry, setPublishTry] = useState(false);
  const [sensitive, setSensitive] = useState(false);
  const [staffView, setStaffView] = useState(true);
  const [publicView, setPublicView] = useState<'preview' | 'today'>('preview');

  const reviewedOk = verified || step > 7;       // later steps assume review happened
  const qaRecord: ContextRecord = {
    ...editableRecord, geometryReviewed: reviewedOk, openAnomalies: reviewedOk ? 0 : capturedAnomalies.length,
    sources: [...editableRecord.sources, ...(corroborated ? [SAMPLE_CONTRACTOR_NOTE] : [])],
  };
  const derivation = deriveState(qaRecord);
  const wouldBe = deriveState({ ...qaRecord, published: true });

  const stageLevel: LevelKey = current.id === 'public' && publicView === 'today' ? 'maroondah' : current.stage;
  const entry = manifest?.levels.find((l) => l.level === stageLevel);
  const f = freshness(entry, now);
  const projection = sensitive ? sensitiveTrace.projection : trace.projection;
  const tileFeatures: Feature[] = tiles?.ok ? tiles.features : [];

  let stage: ReactNode;
  if (stageLevel === 'site') {
    const mode: PlanMode = current.id === 'site' || current.id === 'record' ? 'site' : current.id === 'capture' ? 'capture'
      : current.id === 'finish' ? 'anomaly' : current.id === 'public' ? 'public' : current.id === 'history' ? 'history' : 'review';
    const segs = current.id === 'capture' ? cap.s.segments : captured.segments;
    const excluded = current.id === 'review' && !resolved ? [] : trace.verified.excluded;
    stage = <SitePlan mode={mode} site={sensitive && current.id === 'public' ? sensitiveTrace.site : DEMO_SITE} segments={segs}
      anomalies={capturedAnomalies} excluded={excluded} projection={current.id === 'public' ? projection : null}
      history={DEMO_HISTORY} staffView={staffView} />;
  } else {
    stage = <HierarchyMap level={stageLevel as MapLevel} results={results} tileFeatures={tileFeatures} publicToday={current.id === 'public' || current.id === 'pilot'} />;
  }

  return (
    <div className="dm">
      <div className="dm-truth" role="note" aria-label="Demonstration notice"><span>{DEMO_TRUTH_BANNER}</span></div>
      <a className="skip-link" href="#dm-main">Skip to content</a>
      <header className="dm-head">
        <Link to="/" className="dm-lockup" aria-label="Substriva home"><SubstrivaBrandLockup /></Link>
        <div className="dm-head-meta">
          <span className="dm-head-title">Land-manager demonstration · <Link to="/land-managers">About Substriva for land managers</Link></span>
          <span className="dm-head-count" aria-live="polite">{current.chapter} · Step {step + 1} of {STEPS.length}</span>
        </div>
        <button type="button" className="dm-btn" aria-expanded={drawer} onClick={() => setDrawer((v) => !v)}>Sources</button>
      </header>

      <main id="dm-main" className="dm-main">
        <section className="dm-stage" aria-label="Map and site view">
          {stage}
          <div className="dm-chip" data-testid="provenance-chip">
            {stageLevel === 'site' ? (
              <><strong>DEMO site · <SampleTag /></strong><span>Invented, drawn in a local metre grid, not placed on real land · can never be published</span>
                <button type="button" className="dm-linkbtn" onClick={() => setDrawer(true)}>Sources</button></>
            ) : entry ? (
              <>
                <strong>{entry.label} · <span className={`dm-pill dm-pill-${entry.status.toLowerCase()}`}>{entry.status}</span></strong>
                <span>{entry.sources?.filter((s, i, a) => a.findIndex((x) => x.custodian === s.custodian) === i).map((s) => `${s.custodian.split(' (')[0]} · ${s.licence}`).join(' + ')}</span>
                <span>{COVERAGE_LABEL[entry.coverage ?? ''] ?? 'Coverage not stated'}</span>
                <span data-freshness={f}>{FRESHNESS_LABEL[f]} · retrieved {entry.retrieved_at_oldest?.slice(0, 10)}</span>
                <button type="button" className="dm-linkbtn" onClick={() => setDrawer(true)}>Full provenance</button>
              </>
            ) : manifestError ? <strong role="alert">Sources unavailable: nothing drawn ({manifestError})</strong> : <span>Checking sources…</span>}
          </div>
        </section>

        <section className="dm-panel" aria-labelledby="dm-step-title">
          {current.flow !== undefined && <FlowRail current={current.flow} />}
          <p className="dm-kicker"><span>{String(step + 1).padStart(2, '0')}</span> {current.kicker}</p>
          <h1 id="dm-step-title" tabIndex={-1} ref={headingRef}>{current.title}</h1>
          <div className="dm-body">
            {current.id === 'what' && <>
              <p>Substriva shows <strong>who the public record says manages</strong> a piece of public land, <strong>what has been documented</strong> about work done there, and <strong>what is still unknown</strong>.</p>
              <p>The workflow is designed so authorised land managers can review works records and decide what, if anything, is published. This demonstration walks through that process with sample data.</p>
              <p className="dm-principle"><strong>Context, not clearance.</strong> A record tells you what was documented. It is never a safety assessment, and the absence of a record never means nothing happened.</p>
              <details className="dm-more"><summary>How the sources stack</summary><SourceLadder /><p className="dm-note">{nationalCoverageStatement(manifest?.levels.find((l) => l.level === 'australia'))}</p></details>
            </>}
            {current.id === 'victoria' && <>
              <p>Victoria is where Substriva is deepest. Its base data comes from two openly licensed state sources: <strong>Vicmap</strong> (municipal boundaries) and DEECA’s <strong>PLM25</strong> (public-land parcels and their recorded manager).</p>
              <LevelStatus manifest={manifest} level="victoria" />
              <details className="dm-more"><summary>How statewide data is delivered</summary>
                <p>Statewide public land is too large to send as one file (22.98 MB, against a 4 MB limit Substriva keeps on purpose). It is served as <strong>vector tiles</strong>: the browser fetches only the tiles for what is on screen.</p>
                {tiles && (tiles.ok
                  ? <p className="dm-note">This view: {tiles.tilesRequested} tile{tiles.tilesRequested === 1 ? '' : 's'} requested at zoom {tiles.zoom}, {tiles.tilesFound} present, {tiles.features.length} shapes. Integrity: {tiles.integrity === 'FULL_SHA256' ? 'whole archive SHA-256 verified' : 'header and source metadata verified (full hash checked at build)'}.</p>
                  : <p className="dm-alert" role="alert">Tiles not drawn: {tiles.reason}</p>)}
              </details>
            </>}
            {current.id === 'maroondah' && <>
              <p>The map uses <strong>a real Victorian municipal boundary</strong> from Vicmap and the <strong>{parcelCount(results)}</strong> public-land parcels PLM25 records inside it to demonstrate map hierarchy. No operational council records are used, and <strong>no council participates in this demonstration.</strong></p>
              <WhatYouSee />
              <ReferenceMunicipalityStatus manifest={manifest} />
              <details className="dm-more"><summary>Map key and manager attribute</summary><Legend /></details>
            </>}
            {current.id === 'site' && <>
              <p>A land manager starts from an area they already look after. In this demonstration that is <strong>Demo Reserve D-01</strong>, an invented reserve deliberately placed away from the reference municipality, so nobody can mistake it for a real site.</p>
              <div className="dm-cards">
                <div className="dm-card" data-selected="true"><p className="dm-card-k">Selected <SampleTag /></p><p className="dm-card-t">Demo Reserve D-01</p><p className="dm-card-d">Reserve · boundary supplied by the land manager (sample) · manager: Demo land manager</p></div>
                <div className="dm-card"><p className="dm-card-k">Create a managed area</p><p className="dm-card-t">Name, type and boundary</p><p className="dm-card-d">Boundary from your own GIS, a PLM25 parcel, or walked with the phone. <em>Not available in this demonstration.</em></p></div>
              </div>
            </>}
            {current.id === 'record' && <>
              <p>Before anything is captured, the operator writes a short record: what was done, when, and <strong>what the record does not establish</strong>. Try switching the activity to herbicide with only a field observation.</p>
              <RecordEditor record={editableRecord} onChange={(r) => setRecord(r)} sourceKind={sourceKind} onSourceKind={setSourceKind} />
            </>}
            {current.id === 'capture' && <>
              <p>The operator presses <strong>Start</strong> and puts the phone away. Location is recorded only while the screen says RECORDING. <strong>Pause</strong> stops recording completely.</p>
              <PocketPhone s={cap.s} playing={cap.playing} points={cap.s.segments.flat().length} finishReady={!cap.playing && cap.cursor === ALL_POINTS.length}
                onStart={() => act('START')} onPause={() => act('PAUSE')} onResume={() => act('RESUME')} onFinish={() => act('FINISH')} />
              <p className="dm-status" aria-live="polite" tabIndex={-1} ref={statusRef}>
                State: <strong>{cap.s.state}</strong> · {cap.s.segments.flat().length} points · {cap.s.segments.length} segment{cap.s.segments.length === 1 ? '' : 's'}
                {cap.s.state === 'ACTIVE' && !cap.playing && cap.cursor === SEGMENT_1.length && ' · The operator stops to answer a resident: press Pause.'}
                {cap.s.state === 'ACTIVE' && !cap.playing && cap.cursor === ALL_POINTS.length && ' · Walk complete: press Finish.'}
                {cap.playing && ' · recording…'}
              </p>
              {cap.s.state === 'PAUSED' && <button type="button" className="dm-btn dm-btn-quiet" onClick={tryPausedPoint}>Try to record a point while paused</button>}
              {cap.rejection && <p className="dm-alert" role="alert">Rejected: {cap.rejection}</p>}
              {captureDone && <p className="dm-ok">Finished and sent for review. <button type="button" className="dm-linkbtn" onClick={resetCapture}>Replay</button></p>}
            </>}
            {current.id === 'finish' && <>
              <p>The capture summary shows everything, including what went wrong. Under tree canopy the phone’s accuracy dropped and one point jumped about 110 m outside the site.</p>
              <dl className="dm-kv dm-kv-public">
                <dt>Points</dt><dd>{captured.segments.flat().length} in {captured.segments.length} segments (the pause is a gap, not a line)</dd>
                <dt>Anomaly</dt><dd>1 event, {capturedAnomalies.length} signals</dd>
                <dt>Status</dt><dd>Awaiting geometry review · not public</dd>
              </dl>
              <ul className="dm-list">{capturedAnomalies.map((a) => <li key={a.kind}><strong>{ANOMALY_LABEL[a.kind]}</strong>: {a.detail}</li>)}</ul>
              <p className="dm-note">Substriva flags problems. It never silently corrects them.</p>
            </>}
            {current.id === 'review' && <>
              <p>A reviewer, who must be someone other than the person who captured it, checks the track against the site and decides what to do with the flagged points.</p>
              <div className="dm-controls"><button type="button" className="dm-btn dm-btn-quiet" onClick={() => setSelfTry(true)}>Try to review as the field officer</button></div>
              {selfTry && <p className="dm-alert" role="alert">Blocked: {trace.selfVerifyRejection}</p>}
              <div className="dm-controls">
                <button type="button" className="dm-btn" onClick={() => setResolved(true)} disabled={resolved}>Exclude the 3 degraded fixes</button>
                <button type="button" className="dm-btn dm-btn-primary" onClick={() => setVerified(true)} disabled={!resolved || verified}>Approve geometry</button>
              </div>
              {!resolved && <p className="dm-note">Approve stays disabled until every flagged point is dealt with.</p>}
              {verified && <p className="dm-ok" role="status"><span aria-hidden="true">✓</span> Geometry approved by a reviewer. <strong>Still not public.</strong></p>}
            </>}
            {current.id === 'qa' && <>
              <p>Before anything can be published, the record’s sources are checked, and its <strong>public label</strong> is worked out from them. Labels are never chosen by hand.</p>
              <ul className="dm-checks">
                <li data-pass={qaRecord.sources.some((s) => s.evidenceClass === 'DOCUMENT')}><span aria-hidden="true">{qaRecord.sources.some((s) => s.evidenceClass === 'DOCUMENT') ? '✓' : '•'}</span> Primary source is a document: {qaRecord.sources[0].title}</li>
                <li data-pass="true"><span aria-hidden="true">✓</span> Date given to the month ({qaRecord.occurredMonth})</li>
                <li data-pass="true"><span aria-hidden="true">✓</span> What is <em>not</em> known is stated ({qaRecord.unknown.length} items)</li>
                <li data-pass={qaRecord.geometryReviewed}><span aria-hidden="true">{qaRecord.geometryReviewed ? '✓' : '•'}</span> Geometry reviewed by a second person</li>
              </ul>
              <label className="dm-toggle"><input type="checkbox" checked={corroborated} onChange={(e) => setCorroborated(e.target.checked)} /> Attach an independent source: contractor completion note <SampleTag>SAMPLE</SampleTag></label>
              <DerivationPanel d={derivation} />
              <details className="dm-more"><summary>What each label means</summary><StatesLegend /></details>
              <details className="dm-more"><summary>Verification ledger ({trace.ledger.entries.length} entries)</summary>
                <p className="dm-note">Every step writes an entry that includes a fingerprint of the one before, so history cannot be edited unnoticed.</p>
                <LedgerTable entries={trace.ledger.entries} />
                <div className="dm-controls">
                  <button type="button" className="dm-btn" onClick={() => setChainCheck('ok')}>Check the chain</button>
                  <button type="button" className="dm-btn dm-btn-quiet" onClick={() => setChainCheck('tampered')}>Simulate editing entry 4</button>
                </div>
                {chainCheck === 'ok' && (() => { const r = verifyChain(trace.ledger.entries); return <p className={r.ok ? 'dm-ok' : 'dm-alert'} role="status">{r.ok ? `Chain intact: ${trace.ledger.entries.length} entries, head ${trace.ledger.head.slice(0, 12)}…` : 'Chain broken'}</p>; })()}
                {chainCheck === 'tampered' && (() => {
                  const r = verifyChain(trace.ledger.entries.map((e) => (e.seq === 4 ? { ...e, actor: 'someone-else' } : e)));
                  return <p className="dm-alert" role="alert">{r.ok ? 'Not detected' : `Tampering detected at entry ${r.brokenAt}.`}</p>;
                })()}
              </details>
            </>}
            {current.id === 'gate' && <>
              <p>Reviewed is not published. Publishing needs a separate person holding an explicit publisher grant from the land manager. <strong>Demo and sample records can never be published, whoever asks.</strong></p>
              <ul className="dm-checks">{trace.gate.map((g) => <li key={g.id} data-pass={g.pass}><span aria-hidden="true">{g.pass ? '✓' : '✕'}</span> {g.label}<span className="dm-sr"> {g.pass ? '(passes)' : '(fails)'}</span></li>)}</ul>
              <button type="button" className="dm-btn dm-btn-primary" onClick={() => setPublishTry(true)}>Attempt to publish</button>
              {publishTry && <p className="dm-alert" role="alert">Refused: {trace.publishRejection} The refusal is itself written to the ledger.</p>}
              <details className="dm-more"><summary>Corrections after publication</summary>
                <p>Published records are never edited. A correction is a <strong>new record that supersedes</strong> the old one. The public sees the current version; the history keeps both, with dates.</p>
                <ol className="dm-supersede"><li><span>Record v1</span> published</li><li><span>Record v2</span> supersedes v1 (for example, corrected month)</li><li><span>Public view</span> shows v2 and notes it was corrected</li></ol>
              </details>
            </>}
            {current.id === 'public' && <>
              <div className="dm-seg" role="radiogroup" aria-label="Public view">
                <button type="button" role="radio" aria-checked={publicView === 'preview'} onClick={() => setPublicView('preview')}>This record, if it were real</button>
                <button type="button" role="radio" aria-checked={publicView === 'today'} onClick={() => setPublicView('today')}>Reference municipality on the public map today</button>
              </div>
              {publicView === 'preview' ? <>
                <p>A <strong>preview</strong>: sample records never reach the public map. The work area is shown as 25 m squares, and dates only to the month.</p>
                <dl className="dm-kv dm-kv-public">
                  <dt>Label</dt><dd><StateChip state={wouldBe.state} /> {wouldBe.applies.filter((s) => s !== wouldBe.state).map((s) => <StateChip key={s} state={s} />)}</dd>
                  <dt>Site</dt><dd>{projection.site}</dd>
                  <dt>Period</dt><dd>{projection.period}</dd>
                  <dt>Treatment</dt><dd>{projection.treatment}</dd>
                  <dt>Geometry</dt><dd>{projection.geometryMode === 'generalised' ? `${projection.cells?.length} squares of 25 m` : projection.geometryMode === 'site_only' ? 'Site outline only (sensitive site)' : 'None (sensitive site)'}</dd>
                  <dt>Never shown</dt><dd>{projection.withheld.join(' · ')}</dd>
                </dl>
                <label className="dm-toggle"><input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} /> Treat as a sensitive site</label>
              </> : <>
                <p>In this synthetic demonstration there are <strong>0 published operational records</strong> for the reference municipality. Every parcel is therefore <StateChip state="UNKNOWN" />. That means nothing is published either way. It does <strong>not</strong> mean untreated.</p>
              </>}
              <InferencePanel />
              <p className="dm-note">If nothing is recorded, the public wording is “{publicTreatmentLabel('UNKNOWN')}”. <strong>Context, not clearance.</strong></p>
            </>}
            {current.id === 'history' && <>
              <p>Treatment history belongs to the <strong>site</strong>, not to whoever happened to do the work. When crews, contractors or staff change, the next person opens the site and sees every earlier visit: where, when, what was done, on what evidence, and what is still open.</p>
              <div className="dm-seg" role="radiogroup" aria-label="Who is looking">
                <button type="button" role="radio" aria-checked={staffView} onClick={() => setStaffView(true)}>Authorised staff</button>
                <button type="button" role="radio" aria-checked={!staffView} onClick={() => setStaffView(false)}>Public (if these were real)</button>
              </div>
              <ol className="dm-history">
                {DEMO_HISTORY.filter((h) => staffView || h.visibility === 'public').map((h) => (
                  <li key={h.id} data-basis={h.basis} data-restricted={h.visibility === 'restricted'}>
                    <span className="dm-n" aria-hidden="true">{DEMO_HISTORY.indexOf(h) + 1}</span>
                    <strong>{h.month} · {h.activity}</strong>
                    <span className="dm-h-meta">{h.who} · {h.evidence}</span>
                    <span className="dm-h-basis">{h.basis === 'Observation' ? 'Observation, not an outcome' : 'Recorded'}{h.visibility === 'restricted' ? ' · Sensitive location: staff only' : ''}</span>
                  </li>
                ))}
              </ol>
              {!staffView && <p className="dm-note">One earlier visit is inside a sensitive-habitat buffer. The public sees that the site has a restricted record, never where it is. Sensitive locations stay hidden by default.</p>}
              {staffView && <>
                <h3 className="dm-sub">Handed over, still open</h3>
                <ul className="dm-checks">{DEMO_HANDOVER_OPEN.map((o) => <li key={o} data-pass="false"><span aria-hidden="true">?</span> {o}</li>)}</ul>
              </>}
              <p className="dm-note">Works orders, treatment records and GIS layers stay in the systems you already use. Substriva keeps the reference, the evidence fingerprint and the review trail, so the history survives sites, seasons and changing crews. <strong>A recorded treatment is not a verified outcome.</strong></p>
            </>}
            {current.id === 'pilot' && <>
              <ol className="dm-pilot">{PILOT_STEPS.map(([t, d]) => <li key={t}><strong>{t}</strong><span>{d}</span></li>)}</ol>
              <p className="dm-question">Which one bounded reserve or corridor, and which existing records, would be most useful to test in a 6–8 week evaluation?</p>
              <p className="dm-note">Approved evaluations carry no software licence fee. Hosting, implementation and support are practical matters agreed separately. Substriva is moving towards an open-source release.</p>
              <p className="dm-note">No data leaves this screen. Nothing here is stored or sent. <Link to="/land-managers">Read the land-manager overview</Link>.</p>
            </>}
          </div>
          <nav className="dm-nav" aria-label="Demonstration steps">
            <button type="button" className="dm-btn" onClick={() => go(step - 1)} disabled={step === 0}>← Back</button>
            <ol className="dm-dots">
              {STEPS.map((s, i) => (
                <li key={s.id}><button type="button" aria-current={i === step ? 'step' : undefined} onClick={() => go(i)} aria-label={`Step ${i + 1}: ${s.kicker}`} data-chapter={s.chapter}><span aria-hidden="true">{i + 1}</span></button></li>
              ))}
            </ol>
            <button type="button" className="dm-btn dm-btn-primary" onClick={() => go(step + 1)} disabled={step === STEPS.length - 1}>Next →</button>
          </nav>
          <p className="dm-keys">Keyboard: ← → move between steps. Esc closes Sources.</p>
        </section>
      </main>

      <footer className="dm-foot">
        <p>Substriva is independent and is not a government service. The reference boundary is used only to demonstrate map mechanics. No council has reviewed, endorsed or partnered with Substriva through this demonstration. All operational records here are DEMO / SAMPLE.</p>
        <p className="dm-build">Build {buildLabel(BUILD)}{manifest ? ` · atlas manifest ${manifest.levels.find((l) => l.level === 'maroondah')?.sha256?.slice(0, 10) ?? ''}` : ''}</p>
      </footer>

      <ProvenanceDrawer open={drawer} onClose={() => setDrawer(false)} manifest={manifest} manifestError={manifestError} results={results} focusLevel={stageLevel} now={now} />
    </div>
  );
}

const ANOMALY_LABEL = { POOR_GPS: 'Poor GPS', JUMP: 'Jump', OUTSIDE_SITE: 'Outside site', TRAVEL_SPEED: 'Travel speed' } as const;

function parcelCount(results: Partial<Record<MapLevel, LoadResult>>): string {
  const r = results.maroondah;
  return r?.ok ? String(r.doc.features.filter((f) => f.properties.layer === 'public_land_parcel').length) : '…';
}

function SourceLadder() {
  const rungs = ['Australia', 'State or territory', 'Authoritative agency source', 'Land manager', 'Site / parcels', 'Evidence'];
  return <ol className="dm-ladder" aria-label="Source ladder">{rungs.map((r, i) => <li key={r} data-here={i < 1 ? 'true' : 'false'}><span>{i + 1}</span>{r}</li>)}</ol>;
}

function WhatYouSee() {
  return (
    <ul className="dm-layers" aria-label="What this map contains">
      <li data-kind="base"><strong>Authoritative base data</strong><span>Vicmap boundary and PLM25 parcels. Real, public, CC BY.</span></li>
      <li data-kind="sample"><strong>DEMO / SAMPLE records</strong><span>None on this map. The demo site is kept off it.</span></li>
      <li data-kind="evidence"><strong>Published evidence</strong><span>0 operational records in the reference municipality.</span></li>
      <li data-kind="unknown"><strong>Unknown</strong><span>Everything else, which today is everything. Unknown is not safe.</span></li>
    </ul>
  );
}

function LevelStatus({ manifest, level }: { manifest: LevelManifest | null; level: LevelKey }) {
  const e = manifest?.levels.find((l) => l.level === level);
  if (!e) return null;
  return (
    <p className="dm-status-box" data-status={e.status}>
      <strong>In this build:</strong> {e.coverage_note ?? COVERAGE_LABEL[e.coverage ?? ''] ?? e.coverage}
    </p>
  );
}

function ReferenceMunicipalityStatus({ manifest }: { manifest: LevelManifest | null }) {
  const e = manifest?.levels.find((l) => l.level === 'maroondah');
  if (!e) return null;
  const boundaryPending = e.pending?.includes('vicmap_admin_lga_polygon');
  return (
    <div className="dm-status-box" data-status={e.status}>
      {boundaryPending
        ? <p><strong>Boundary not in this build.</strong> The authoritative Vicmap boundary has not been fetched, so none is drawn. Substriva does not approximate it.</p>
        : <p><strong>Boundary:</strong> {LEGAL_STATUS_LABEL.ADMINISTRATIVE_BOUNDARY_ALIGNED_TO_PROPERTY}.</p>}
      <p><strong>Parcels:</strong> {e.coverage_note ?? COVERAGE_LABEL[e.coverage ?? '']}</p>
    </div>
  );
}

function Legend() {
  return (
    <ul className="dm-legend" aria-label="Map legend">
      <li><span className="dm-sw dm-sw-attr" aria-hidden="true" />Manager named in PLM25 (the custodian says this field needs checking)</li>
      <li><span className="dm-sw dm-sw-unres" aria-hidden="true" />Manager unresolved (never inferred from the council area)</li>
      <li><span className="dm-sw dm-sw-lga" aria-hidden="true" />Municipal boundary (Vicmap)</li>
    </ul>
  );
}

function LedgerTable({ entries }: { entries: readonly import('../demo/engine').LedgerEntry[] }) {
  return (
    <ol className="dm-ledger" aria-label="Verification ledger">
      {entries.map((e) => (
        <li key={e.seq}>
          <span className="dm-ledger-seq">{e.seq}</span>
          <span className="dm-ledger-act">{e.action.replaceAll('_', ' ').toLowerCase()}</span>
          <span className="dm-ledger-who">{ROLE[e.actor] ?? e.actor}</span>
          <code className="dm-ledger-hash" title={`hash ${e.hash}\nprev ${e.prevHash}`}>{e.hash.slice(0, 10)}… ← {e.prevHash.slice(0, 6)}…</code>
        </li>
      ))}
    </ol>
  );
}
