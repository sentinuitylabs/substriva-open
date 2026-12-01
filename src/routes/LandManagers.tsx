/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { NO_ADOPTION_CLAIM, NO_LICENCE_FEE, OPEN_SOURCE_STATUS, PRACTICAL_COSTS, SUPPORTING } from '../config/publicBenefit';
import { useEffect as usePilotAnchorEffect } from 'react';
import { ReserveReviewFilm } from '../components/ReserveReviewFilm';
import { Link } from 'react-router-dom';
import { NO_RECORD_EXPLANATION } from '../evidence/invariant';
import { publishedRecordCount } from '../evidence/counts';
import { MAY_INFER, MAY_NOT_INFER, PILOT_STEPS, STATE_MEANING, STATE_SHORT, type PublicState } from '../demo/records';
import '../styles/land-managers.css';
import { InstitutionalWorkflowDemo } from '../components/InstitutionalWorkflowDemo';

const contactEmail = import.meta.env.VITE_PILOT_CONTACT_EMAIL ?? 'substriva@gmail.com';

const JOURNEY: [string, string][] = [
  ['Managed area', 'Start from a reserve, park or zone you already look after. Its boundary comes from your own GIS, a public-land parcel, or a walk.'],
  ['Treatment / context record', 'What was done, the month, the source it rests on (for example a works order), and what the record does not establish.'],
  ['Pocket-mode capture', 'Press Start, put the phone away, walk the work area. Location is recorded only while it says RECORDING. Pause means nothing is recorded.'],
  ['Finish', 'The summary shows everything that was captured, including GPS problems, which are flagged, never silently fixed.'],
  ['Geometry review', 'Someone other than the person who captured it checks the track and resolves anything flagged.'],
  ['Evidence QA', 'Sources are checked and the public label is derived from them. Labels are never chosen by hand.'],
  ['Publication gate', 'Only a person you grant publishing rights can release a record. If you publish nothing, nothing is public.'],
  ['Public map', 'A generalised, dated, sourced record, with its limits stated beside it.'],
];

const STATES: PublicState[] = ['OFFICIAL', 'CORROBORATED', 'LOCATION-RECORDED', 'UNKNOWN', 'CAUTION'];

/**
 * /land-managers: the council and land-manager entry point. It explains the model in plain
 * language and links to the synthetic demonstration. It sits beside the existing public site
 * (Atlas, Councils, Stewardship) and does not replace any of it.
 */
export function LandManagers() {
  // SUBSTRIVA_PILOT_ANCHOR_R2: the lazy route mounts after the browser's initial hash jump.
  usePilotAnchorEffect(() => {
    let frame = 0;
    const moveToPilot = () => {
      if (window.location.hash !== '#pilot') return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const pilot = document.getElementById('pilot');
        if (!pilot) return;
        // SUBSTRIVA_PILOT_HEADER_OFFSET_R3: keep the heading below the sticky header.
        const headerHeight = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
        pilot.style.scrollMarginTop = `${headerHeight + 24}px`;
        pilot.scrollIntoView({ block: 'start', behavior: 'auto' });
      });
    };
    moveToPilot();
    window.addEventListener('hashchange', moveToPilot);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', moveToPilot);
    };
  }, []);

  return (
    <div className="lm">
      <section className="hero compact-hero">
        <div className="wrap">
          <span className="eyebrow">FOR LAND MANAGERS · EVALUATION</span>
          <h1>Publish the work you already do, with its evidence attached.</h1>
          <p>{SUPPORTING} In a scoped evaluation, councils, park agencies, committees of management and environmental contractors can test how existing records could be structured, reviewed, handed over between crews and, where authorised, prepared for publication.</p>
          <p><strong>{NO_LICENCE_FEE}</strong> {OPEN_SOURCE_STATUS}</p>
          <div className="lm-actions">
            <Link className="btn btn-primary" to="/demo/sample-reserve">Walk through the demonstration</Link>
            <a className="btn" href="#pilot">How an evaluation works</a>
            <a className="btn" href="/app">Land manager sign in</a>
          </div>
          <p className="lm-trust"><strong>Context, not clearance.</strong> Substriva is independent and is not a government service.</p>
        </div>
      </section>

      <InstitutionalWorkflowDemo />

      <section className="section" aria-labelledby="lm-why">
        <div className="wrap lm-two">
          <div>
            <h2 id="lm-why">Why a land manager would use it</h2>
            <div className="prose">
              <p>Residents, contractors and other agencies ask what was done on public land, and when. Most of the answer already exists in works orders and contractor notes, but it isn’t findable, and it doesn’t say where the work happened.</p>
              <p>Substriva turns those records into checkable public entries: each one tied to its source, to where the work was walked, and to a person who reviewed it. The record also says clearly what it does not establish.</p>
            </div>
          </div>
          <aside className="lm-fact" aria-label="Current status">
            <p className="lm-fact-k">Today</p>
            <p><strong>{publishedRecordCount}</strong> published land-manager records. No council is participating yet. The demonstration uses sample records only.</p>
          </aside>
        </div>
      </section>

      <section className="section" aria-labelledby="lm-journey">
        <div className="wrap">
          <h2 id="lm-journey">What a land manager actually does</h2>
          <ol className="lm-journey">
            {JOURNEY.map(([t, d], i) => <li key={t}><span className="lm-n" aria-hidden="true">{i + 1}</span><div><strong>{t}</strong><p>{d}</p></div></li>)}
          </ol>
          <p><Link to="/demo/sample-reserve#step-4">See each step in the demonstration</Link></p>
        </div>
      </section>

      <section className="section" aria-labelledby="lm-geo">
        <div className="wrap">
          <h2 id="lm-geo">What gets geo-recorded, and what never leaves your team</h2>
          <div className="lm-cols">
            <div><h3>Recorded</h3><ul><li>The area walked while the phone said RECORDING</li><li>The activity and the month</li><li>The source document it rests on, with a fingerprint (hash)</li></ul></div>
            <div><h3>Never public</h3><ul><li>Who captured or reviewed it</li><li>The walked track and exact times</li><li>Device and GPS accuracy</li><li>Private notes</li></ul></div>
            <div><h3>Never recorded</h3><ul><li>Anything while paused or before Start</li><li>Location outside an active session</li></ul></div>
          </div>
          <p className="lm-note">Public locations are generalised (the demonstration uses 25 m squares). Sensitive sites can show the site outline only, or nothing at all.</p>
        </div>
      </section>

      <section className="section" aria-labelledby="lm-states">
        <div className="wrap">
          <h2 id="lm-states">How evidence is labelled</h2>
          <p className="lm-lede">Every public record carries a label derived from its sources, never chosen by hand. Problems are shown loudly rather than smoothed over.</p>
          <dl className="lm-states">
            {STATES.map((s) => <div key={s}><dt><span className="lm-state" data-state={s}>{STATE_SHORT[s]}</span></dt><dd>{STATE_MEANING[s]}</dd></div>)}
          </dl>
        </div>
      </section>

      <section className="section" aria-labelledby="lm-before">
        <div className="wrap lm-two">
          <div>
            <h2 id="lm-before">What happens before anything is public</h2>
            <ol className="lm-simple">
              <li>A second person reviews where the work was recorded.</li>
              <li>Sources are checked; herbicide and pesticide work can only be recorded from a document such as a spray record, never from an observation.</li>
              <li>Someone you have granted publishing rights decides to publish, or not.</li>
              <li>Every step is written to an append-only log. Corrections add a new version that supersedes the old one; nothing is quietly edited.</li>
            </ol>
          </div>
          <div>
            <h2>What reaches the public map</h2>
            <div className="lm-infer">
              <div><h3>The public may infer</h3><ul>{MAY_INFER.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div><h3>The public may not infer</h3><ul>{MAY_NOT_INFER.map((x) => <li key={x}>{x}</li>)}</ul></div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="lm-unknown">
        <div className="wrap">
          <h2 id="lm-unknown">Unknown, and why no record never means safe</h2>
          <div className="prose">
            <p><strong>UNKNOWN</strong> means nothing published says either way. Where there is no record, Substriva says so in these words: “{NO_RECORD_EXPLANATION}”</p>
            <p><strong>Context, not clearance.</strong> A record describes what was documented. It is never a safety assessment, and a place without a record is not untreated. For conditions at a specific place, contact the land manager.</p>
          </div>
        </div>
      </section>

      <section className="section" id="pilot" aria-labelledby="lm-pilot">
        <div className="wrap">
          <h2 id="lm-pilot">How an evaluation could work</h2>
          {/* Final pass, 25 Oct 2026: the offer stated plainly before the steps. No pilot is running today. */}
          <div className="lm-two" aria-label="What an evaluation includes">
            <div className="prose">
              <p><strong>One land manager. One bounded reserve or corridor. About 6–8 weeks.</strong></p>
              <ul>
                <li>Scope and data handling agreed in writing before anything starts. {NO_LICENCE_FEE} {PRACTICAL_COSTS}</li>
                <li>Your team records and reviews; your publisher decides what, if anything, becomes public.</li>
                <li>At the end: an export of the records and a short findings summary.</li>
              </ul>
            </div>
            <aside className="lm-fact" aria-label="Evaluation status">
              <p className="lm-fact-k">Status</p>
              <p>{NO_ADOPTION_CLAIM} The demonstration uses synthetic sample records only. To discuss an evaluation, write to <a href={`mailto:${contactEmail}?subject=${encodeURIComponent('Land-manager evaluation enquiry')}`}>{contactEmail}</a> or read <Link to="/evaluate">Evaluate Substriva</Link>.</p>
            </aside>
          </div>
          <ol className="lm-journey lm-pilot">
            {PILOT_STEPS.map(([t, d], i) => <li key={t}><span className="lm-n" aria-hidden="true">{i + 1}</span><div><strong>{t}</strong><p>{d}</p></div></li>)}
          </ol>
          <ReserveReviewFilm />
          <div className="lm-actions">
            <Link className="btn btn-primary" to="/demo/sample-reserve">Walk through the demonstration</Link>
            <a className="btn" href={`mailto:${contactEmail}?subject=${encodeURIComponent('Land-manager evaluation enquiry')}`}>Ask about an evaluation</a>
          </div>
          <p className="lm-note">Taking part implies no endorsement of Substriva by your organisation, and Substriva will not describe you as a partner unless you agree in writing.</p>
        </div>
      </section>
    </div>
  );
}
