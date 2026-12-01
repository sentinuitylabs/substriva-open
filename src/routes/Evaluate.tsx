/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { OPERATOR } from '../config/operator';
import {
  NO_ADOPTION_CLAIM, NO_LICENCE_FEE, NOT_A_CLAIM, OPEN_SOURCE_STATUS, PRACTICAL_COSTS, PROPOSITION, SECONDARY, SUPPORTING,
} from '../config/publicBenefit';

/**
 * /evaluate — concise institutional evaluation page (directive 2 Dec 2026, section E).
 * Every statement here must match the deployed site and the outreach messaging.
 */
export function Evaluate() {
  const mail = `mailto:${OPERATOR.pilot}?subject=${encodeURIComponent('Substriva evaluation enquiry')}`;
  return (
    <>
      <section className="hero compact-hero">
        <div className="wrap">
          <span className="eyebrow">EVALUATE SUBSTRIVA</span>
          <h1>{PROPOSITION}</h1>
          <p className="af-secondary">{SECONDARY}</p>
          <p>{SUPPORTING}</p>
          <div className="af-actions">
            <Link className="btn btn-primary" to="/demo/sample-reserve">Walk through the demonstration</Link>
            <a className="btn" href={mail}>Ask about an evaluation</a>
          </div>
          <p className="lm-trust"><strong>{OPEN_SOURCE_STATUS}</strong> {NO_LICENCE_FEE}</p>
        </div>
      </section>

      <section className="section" aria-labelledby="ev-what">
        <div className="wrap lm-two">
          <div className="prose">
            <h2 id="ev-what">What it does</h2>
            <p>Substriva keeps a site’s treatment history together: where work was done, when, what was done, on what evidence, who reviewed it, and what is still unknown. The history stays with the site when crews, contractors and staff change.</p>
            <p>It sits <strong>alongside your GIS and operational records, not instead of them</strong>. Works orders, treatment records and layers stay in your systems; Substriva keeps the reference, an evidence fingerprint, the review trail and the decision about what, if anything, is published.</p>
          </div>
          <div className="prose">
            <h2>Who it is designed for</h2>
            <p>Councils, park agencies, committees of management, environmental contractors and other authorised land managers who need treatment history to survive sites, seasons and changing crews.</p>
            <h2>Why treatment history matters</h2>
            <p>A condition seen today cannot reconstruct what happened at the same place months earlier. When the record leaves with the person who made it, the next crew starts from memory. Substriva keeps recorded work, observations and open questions distinct, so nothing missing is mistaken for nothing done.</p>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="ev-status">
        <div className="wrap lm-two">
          <div className="prose">
            <h2 id="ev-status">Current development status</h2>
            <ul>
              <li>A working public site, a Victorian evidence layer and a 13-step demonstration using synthetic records only.</li>
              <li>A land-manager workspace with review and publication controls, opened only for an agreed evaluation.</li>
              <li>{NO_ADOPTION_CLAIM}</li>
              <li>{OPEN_SOURCE_STATUS} The code, its licence and documentation are being prepared for independent review. The Substriva name and marks, third-party datasets and environmental records are not covered by a software licence.</li>
            </ul>
          </div>
          <div className="prose">
            <h2>The evaluation proposition</h2>
            <ul>
              <li><strong>{NO_LICENCE_FEE}</strong></li>
              <li>One land manager, one bounded reserve or corridor, about 6–8 weeks.</li>
              <li>Scope and data handling are agreed in writing before anything is captured. {PRACTICAL_COSTS}</li>
              <li>Your reviewer checks and your publisher decides. Sensitive locations stay hidden by default, and nothing is public unless you publish it.</li>
              <li>At the end you receive an export of the records and a short findings summary.</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="ev-limits">
        <div className="wrap lm-two">
          <div className="prose">
            <h2 id="ev-limits">Technical limitations</h2>
            <ul>
              <li>Victoria is the only jurisdiction with a working evidence layer; elsewhere is labelled by status.</li>
              <li>GIS connections are read-only and limited to the services and formats confirmed for your organisation.</li>
              <li>Phone GPS degrades under canopy; flagged points are reviewed by a person before anything is published.</li>
              <li>A recorded treatment is not a verified outcome, and Substriva makes no safety, compliance or clearance claim.</li>
              <li>No security certification is claimed. See <Link to="/security">Security</Link> and <Link to="/access">Institutional access</Link>.</li>
            </ul>
          </div>
          <div className="prose">
            <h2>Contribute or evaluate</h2>
            <p>Land managers can ask about an evaluation. Researchers, GIS specialists and careful public users can stress-test the method, report a correction or help verify a source.</p>
            <p><a href={mail}>{OPERATOR.pilot}</a> · <Link to="/mission">Ways to contribute</Link> · <Link to="/correct">Report a correction</Link></p>
            <p className="lm-note">{NOT_A_CLAIM} Taking part implies no endorsement of Substriva by your organisation.</p>
          </div>
        </div>
      </section>
    </>
  );
}
