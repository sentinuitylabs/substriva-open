/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { NO_RECORD_EXPLANATION } from '../evidence/invariant';
import { councilSearchSentence } from '../evidence/counts';

export function HowItWorks() {
  return (
    <>
      <section className="section">
        <div className="wrap">
          <h2 style={{ fontSize: 'var(--step-3)' }}>How this works</h2>
          <div className="prose">
            <p>
              Substriva is a record of what public documents say about public land across
              Victoria. {councilSearchSentence()} The place layer begins with the Gardiners Creek
              reference corridor.
            </p>
            <p>
              Discovery is automated. A search of each council&apos;s public pages looks for candidate
              sources and is logged with its date and outcome. A logged search is not a review.
            </p>
            <p>
              Before anything becomes a published record, a person reads the source document, enters what
              it establishes and what it leaves open, and stores the link, the date it was published, when
              it was retrieved and a hash of what was retrieved. Publication is a separate, later
              decision. Nothing appears without that trail.
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Absence is not evidence</h2>
          <div className="prose">
            <p>
              This is the rule the whole thing is built around, so it is worth stating plainly.
              When a place shows no public record:
            </p>
            <p>
              <strong>{NO_RECORD_EXPLANATION}</strong>
            </p>
            <p>
              Councils and agencies hold far more information than they publish, and publishing
              practice varies enormously between bodies. A quiet page here is a fact about our
              search, not about the land or the people managing it.
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Place has a history</h2>
          <div className="prose">
            <p>
              A present-day observation is only one point in time. Substrate, vegetation, weather,
              maintenance and other site conditions can change between an earlier intervention and
              a later observation. Substriva therefore preserves temporal context alongside place.
            </p>
            <p>
              That timeline is evidence context, not a causal conclusion. A documented intervention
              does not establish that it produced a later outcome, and a missing record does not
              establish that an intervention never occurred.
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Kinds of evidence</h2>
          <div className="prose">
            <p>
              Evidence is separated by kind and never blended. Only the first kind is published in
              this reference corridor.
            </p>
            <p>
              <strong>Document.</strong> A published record from the body responsible, or from
              another public authority. This is all you will see here for now.
            </p>
            <p>
              <strong>Witness.</strong> A person&rsquo;s direct observation, including photographs.
              A photograph of vegetation change shows vegetation change; it does not establish what
              caused it, and it is never promoted into a document claim.
            </p>
            <p>
              <strong>Instrument.</strong> A measurement from a device or a laboratory, with its
              method attached.
            </p>
            <p>
              <strong>Inference.</strong> A conclusion drawn from other evidence, shown with the
              reasoning and its inputs.
            </p>
            <p>
              <strong>Hypothesis.</strong> An open question with no settled answer, kept open rather
              than quietly resolved.
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Why there is no ranking</h2>
          <div className="prose">
            <p>
              It would be easy to turn record counts into a league table of councils, and it would
              be wrong. The number of records we hold for a body reflects how much of its area we
              have checked and how it happens to publish, not how well it manages land. Comparing
              bodies on that basis would produce a confident-looking ranking of our own search
              effort.
            </p>
            <p>
              If comparison is ever added, it will be on measurable properties of publication such
              as completeness, freshness and spatial precision, and it will say so.
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>What this is not</h2>
          <div className="prose">
            <p>
              Substriva does not tell you whether land is safe to walk on, garden in, or let a dog
              run through. It holds no soil or water measurements. It does not identify plants or
              fungi, and it will not tell you where to find any species. It is a document ledger.
            </p>
            <p>
              If you need to know about conditions at a specific place, contact the land manager
              named on that page. <Link to="/places">Places in the reference corridor</Link>.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}

export function NotFound() {
  return (
    <section className="section">
      <div className="wrap">
        <h2>No page here</h2>
        <p className="prose">
          <Link to="/">Back to the start</Link>
        </p>
      </div>
    </section>
  );
}
