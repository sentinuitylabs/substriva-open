/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { OPERATOR, operatorLine } from '../config/operator';
import { NO_ADOPTION_CLAIM, NO_LICENCE_FEE, NOT_A_CLAIM, OPEN_SOURCE_STATUS, PRACTICAL_COSTS, PROPOSITION, SECONDARY, SUPPORTING } from '../config/publicBenefit';

/**
 * /about (institutional front door, 9 Oct 2026). Separates founder provenance from product claims:
 * the origin is stated briefly and neutrally; research questions live under /research; strategic
 * enquiries live under /stewardship. Nothing here is a claim about any land, land manager or health outcome.
 */
export function About() {
  return (
    <>
      <section className="hero compact-hero">
        <div className="wrap">
          <span className="eyebrow">ABOUT SUBSTRIVA</span>
          <h1>Land, made legible.</h1>
          <p>
            Substriva is an independent provenance layer for land-management records. It helps councils and land managers keep
            works records with their source, location, review and publication history attached, alongside the GIS and
            statutory systems they already use. It is not a government service and not a safety or clearance service.
          </p>
          <p><strong>{PROPOSITION}</strong> {SECONDARY} {SUPPORTING} {OPEN_SOURCE_STATUS}</p>
        </div>
      </section>

      <section className="section" aria-labelledby="about-origin">
        <div className="wrap lm-two">
          <div className="prose">
            <h2 id="about-origin">Where it started</h2>
            <p>
              Substriva began with an ordinary question about a strip of public land: what
              land-management activity was documented there, when, and which organisation held the record. The answer was
              spread across reserve, transport-corridor and contractor records, and even establishing who managed each part
              took real work.
            </p>
            <p>
              That difficulty is common to public land across Australia, and it is what Substriva is built to address: make
              responsibility, source, date and scope easy to read together, and keep anything the records do not establish
              explicitly unknown. Built for Australia.
            </p>
          </div>
          <div className="prose">
            <h2>Who operates it</h2>
            <p>{operatorLine()}</p>
            <p>Founder: Zaak Nicholls.</p>
            <p>Contact: <a href={`mailto:${OPERATOR.contact}`}>{OPERATOR.contact}</a></p>
            <p><Link to="/security">Security</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link> · <Link to="/access">Institutional access</Link></p>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="about-founder">
        <div className="wrap prose">
          <h2 id="about-founder">A public-benefit statement from the founder</h2>
          <blockquote className="founder-statement">
            <p>I built Substriva because treatment history on public land too often lives with whoever happened to do the work. When crews, contractors and seasons change, that knowledge should stay with the place.</p>
            <p>I have decided that Substriva’s value lies in being used well, not in being owned. It is being developed as freely accessible environmental record technology and is moving towards an open-source release, so councils, contractors, researchers and conservation organisations can evaluate it, host it and improve it without depending on one person.</p>
            <p>Software licence fees are not the goal. Hosting, implementation and support still take real work, and I will always be clear about what I can and cannot provide.</p>
            <footer>Zaak Nicholls, founder</footer>
          </blockquote>
        </div>
      </section>
      <section className="section" aria-labelledby="about-direction">
        <div className="wrap prose">
          <h2 id="about-direction">Direction: public-benefit environmental record technology</h2>
          <p>Direct software revenue is no longer the primary objective. The aim is meaningful use by councils, environmental contractors and land managers, and a credible pathway for independent evaluation, hosting and continuation.</p>
          <ul>
            <li>{NO_LICENCE_FEE} {PRACTICAL_COSTS}</li>
            <li>{OPEN_SOURCE_STATUS} A software licence will cover appropriately licensed code only. It does not extend to the Substriva name and marks, third-party datasets or environmental records.</li>
            <li>{NO_ADOPTION_CLAIM}</li>
            <li>{NOT_A_CLAIM}</li>
          </ul>
          <p><Link to="/evaluate">Evaluate Substriva</Link></p>
        </div>
      </section>
      <section className="section" aria-labelledby="about-independence">
        <div className="wrap prose">
          <h2 id="about-independence">How it stays independent</h2>
          <ul>
            <li>A missing record is shown as unknown. It is never presented as untreated, safe or compliant.</li>
            <li>Taking part never changes what a record says, and no organisation is described as a partner without written agreement.</li>
            <li>Corrections add a new version; earlier versions are kept.</li>
            <li>Research questions are kept separate from the product and are labelled as open questions, not findings. <Link to="/research">Research and limitations</Link>.</li>
          </ul>
        </div>
      </section>
    </>
  );
}
