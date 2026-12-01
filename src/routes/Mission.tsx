/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { coverageTotals } from '../evidence/coverage';
import { VICTORIAN_COUNCILS } from '../evidence/counts';

const missions = [
  {
    code: '01',
    title: 'Verify who manages a place',
    detail: 'Open a place, follow the cited authority source and tell us when the manager or boundary is wrong.',
    action: 'Explore the atlas',
    href: '/atlas',
    status: 'OPEN',
  },
  {
    code: '02',
    title: 'Improve a public record',
    detail: 'Submit a correction with a stable source, date and scope. A human review is required before publication.',
    action: 'Submit a correction',
    href: '/correct',
    status: 'OPEN',
  },
  {
    code: '03',
    title: 'Bring a land manager into the loop',
    detail: 'In an evaluation, land managers can test how authoritative GIS and existing records are read alongside Substriva, review how their evidence is represented, and decide what, if anything, should become public.',
    action: 'For land managers',
    href: '/land-managers',
    status: 'PARTNER',
  },
  {
    code: '04',
    title: 'Stress-test the method',
    detail: 'Researchers and careful reviewers can challenge provenance, uncertainty and temporal claims without turning unknowns into conclusions.',
    action: 'Read the method',
    href: '/research',
    status: 'REVIEW',
  },
] as const;

export function Mission() {
  return (
    <>
      <section className="mission-hero">
        <div className="wrap mission-hero-grid">
          <div>
            <span className="eyebrow">THE SUBSTRIVA MISSION</span>
            <h1>Make land context legible, one source-checked contribution at a time.</h1>
            <p className="mission-lede">
              Substriva is built so an ordinary person, a council officer and a researcher can work from the same map without pretending they have the same authority. Contributions improve source coverage, corrections and provenance. They never become a safety score or medical claim.
            </p>
            <div className="launch-actions">
              <Link className="btn btn-primary" to="/atlas">Enter the atlas</Link>
              <Link className="btn" to="/how-it-works">How evidence works</Link>
            </div>
          </div>
          <aside className="mission-card mission-card-primary" aria-label="Current public progress">
            <span className="mission-card-kicker">PUBLIC PROGRESS</span>
            <strong>{coverageTotals.searchLogged}</strong>
            <span>{`of ${VICTORIAN_COUNCILS} councils had a first-pass automated search`}</span>
            {/* Final pass, 25 Oct 2026: the meter tracks completed, assessable searches, not council nodes, which were always 100%. */}
            <div className="mission-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, (coverageTotals.checked / VICTORIAN_COUNCILS) * 100)}%` }} /></div>
            <p>{coverageTotals.checked} of those searches completed and could be assessed; for {coverageTotals.searchBlocked}, automated retrieval could not be completed; the reason has not been established. A search is not a review of a council&apos;s records and does not mean a council takes part. {coverageTotals.publishedRecords} council-linked records, each checked against its source by a named reviewer, are published.</p>
          </aside>
        </div>
      </section>

      <section className="section" aria-labelledby="mission-grid-title">
        <div className="wrap">
          <div className="af-section-head">
            <span className="eyebrow">CHOOSE A CONTRIBUTION</span>
            <h2 id="mission-grid-title">Useful work should feel clear and finishable.</h2>
            <p>These are contribution missions, not behavioural rewards. No points are awarded for entering a location, collecting biological material or making a health claim.</p>
          </div>
          <div className="mission-grid">
            {missions.map((m) => (
              <article className="mission-card" key={m.code}>
                <div className="mission-card-top"><span>{m.code}</span><em>{m.status}</em></div>
                <h3>{m.title}</h3>
                <p>{m.detail}</p>
                <Link to={m.href}>{m.action} →</Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section mission-rules" aria-labelledby="mission-rules-title">
        <div className="wrap mission-rules-grid">
          <div>
            <span className="eyebrow">THE RULES OF THE MAP</span>
            <h2 id="mission-rules-title">The interface can be playful. The evidence cannot be.</h2>
          </div>
          <div className="mission-rule-list">
            <p><strong>Context, not clearance.</strong> No map state means a place is safe, clean or free of a treatment or biological risk.</p>
            <p><strong>Unknown stays unknown.</strong> Missing data never becomes an inferred negative.</p>
            <p><strong>Authority stays visible.</strong> Council GIS, state datasets, submissions and Substriva records are visibly different layers.</p>
            <p><strong>Time matters.</strong> A current condition does not reconstruct a past event; dates and source scope remain attached.</p>
            <p><strong>Health stays separate.</strong> Substriva can preserve environmental context without giving personalised medical advice or encouraging substance use.</p>
          </div>
        </div>
      </section>
    </>
  );
}
