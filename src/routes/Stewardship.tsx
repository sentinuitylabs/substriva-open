/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { NO_LICENCE_FEE, NOT_A_CLAIM, OPEN_SOURCE_STATUS, PRACTICAL_COSTS, SUPPORTING } from '../config/publicBenefit';

const principles = [
  ['Continuity first', 'Any change of custody should come with a credible operating or transition plan, so the project keeps serving the people who rely on it.'],
  ['Evidence history stays intact', 'Provenance, revisions and corrections should remain auditable through any change of custody, so sourced history is never lost.'],
  ['Equal evidence terms for everyone', 'Funding, support or participation never changes how a record is treated, and never turns participation into endorsement.'],
  ['Unknown stays unknown', 'Missing evidence must not be converted into a safety claim, a treatment claim or a score for a land manager.'],
  ['Privacy and source obligations survive', 'Any change of custody should carry forward the privacy, licensing, retention and source-specific obligations attached to the system and its records.'],
  ['Stewardship can change; purpose should not disappear', 'Custodians, hosts and maintainers can change. The public purpose, evidence contract and a transparent continuity plan are the parts intended to endure.'],
] as const;

export function Stewardship() {
  return (
    <>
      <section className="hero compact-hero stewardship-hero">
        <div className="wrap">
          <span className="eyebrow">STEWARDSHIP · CONTINUITY</span>
          <h1>Built to outlast any one custodian.</h1>
          <p className="partner-cta">
            {SUPPORTING} {OPEN_SOURCE_STATUS} The aim is that land managers, researchers and institutions can evaluate, host and continue the technology independently, without depending on one person or one company.
          </p>
          <p className="stewardship-note">
            This page describes current stewardship intent. It is not an offer or a legally binding commitment. {NOT_A_CLAIM}
          </p>
        </div>
      </section>

      <section className="section" aria-labelledby="stewardship-principles">
        <div className="wrap">
          <div className="af-section-head">
            <span className="eyebrow">CONTINUITY PRINCIPLES</span>
            <h2 id="stewardship-principles">Useful technology can have value beyond commercial ownership.</h2>
            <p>
              Substriva becomes more useful when more jurisdictions, land managers, researchers and careful public users can stress-test the evidence model. Support, hosting and maintenance should strengthen that loop rather than close it.
            </p>
          </div>
          <div className="stewardship-grid">
            {principles.map(([title, body]) => (
              <article className="stewardship-card" key={title}>
                <span className="stewardship-rule" aria-hidden="true" />
                <h3>{title}</h3>
                <p>{body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="strategic-fit">
        <div className="wrap stewardship-fit">
          <div>
            <span className="eyebrow">SUPPORTING THE PROJECT</span>
            <h2 id="strategic-fit">Help that keeps the record useful.</h2>
            <p>
              Useful contributions include independent security review, hosting and maintenance support, research or data partnerships, and an institutional home that can steward the project while preserving the evidence contract. {NO_LICENCE_FEE} {PRACTICAL_COSTS}
            </p>
            <p>
              Taking part in an evaluation is never a promise of preferential treatment. Councils, agencies and land managers remain on equal evidence terms whatever support arrangements exist.
            </p>
          </div>
          <aside className="stewardship-callout">
            <span className="research-kicker">EVALUATE OR CONTRIBUTE</span>
            <strong>Interested in evaluating or supporting Substriva?</strong>
            <p>Start with the demonstration, the evaluation page and the continuity principles above.</p>
            <div className="af-actions">
              <Link className="btn" to="/demo/sample-reserve">See the demonstration</Link>
              <Link className="btn btn-primary" to="/evaluate">Evaluate Substriva</Link>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
