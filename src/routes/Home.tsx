/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { NO_ADOPTION_CLAIM, NO_LICENCE_FEE, OPEN_SOURCE_STATUS, PRACTICAL_COSTS, PROPOSITION, SECONDARY, SUPPORTING } from '../config/publicBenefit';
import { Link } from 'react-router-dom';
import { CoverageStatus } from '../components/CoverageStatus';
import { NationalAtlas } from '../national/NationalAtlas';
import { councilSearchSentence, councilsSearchBlocked, councilsSearched, councilsSearchLogged, publishedRecordCount, VICTORIAN_COUNCILS } from '../evidence/counts';
import { formatDay, recheckSummary } from '../evidence/coverage';
import { COVERAGE_LABEL, liveJurisdictionNames } from '../coverage/states';

import { InstitutionalWorkflowDemo } from '../components/InstitutionalWorkflowDemo';

/** Victoria's land-manager classes. Only the council search is evidenced today; the rest are UNKNOWN. */
const victorianEstate = [
  ['Councils with a first-pass automated search', `${councilsSearchLogged} / ${VICTORIAN_COUNCILS}`],
  ['Searches completed and assessable', `${councilsSearched}`],
  ['Searches not completed (reason not established)', `${councilsSearchBlocked}`],
  ['Parks Victoria', COVERAGE_LABEL.UNKNOWN],
  ['DEECA / Crown', COVERAGE_LABEL.UNKNOWN],
  ['Waterway managers', COVERAGE_LABEL.UNKNOWN],
  ['Transport / VicTrack', COVERAGE_LABEL.UNKNOWN],
  ['GORCAPA', COVERAGE_LABEL.UNKNOWN],
  ['Alpine Resorts Victoria', COVERAGE_LABEL.UNKNOWN],
  ['Committees of Management', COVERAGE_LABEL.UNKNOWN],
  ['Traditional Owner joint management', COVERAGE_LABEL.UNKNOWN],
] as const;

/** Recheck status, computed when the page renders so a static build cannot present an overdue search as current. */
function RecheckNote() {
  const r = recheckSummary();
  if (r.overdue === 0 || !r.earliestDue) return null;
  return (
    <p className="recheck-overdue">
      {r.overdue === r.withDueDate ? 'All council searches are' : `${r.overdue} council searches are`} overdue for recheck (due {formatDay(r.earliestDue)}).
    </p>
  );
}

const surfaces = [
  ['Atlas', '/atlas', 'National view, Victorian workbench.', 'Start with the national view, then open the Victorian workbench: public-land geometry, manager evidence, source dates and unresolved roles.'],
  ['Walk', '/walk', 'Walk context planner (preview).', 'Routing is not active. The design contract is shown so it can be checked before anything is enabled.'],
  ['Soil', '/soil', 'Keep provenance attached to every layer.', 'Documented events, measurements, models, submissions, inference and unknowns stay distinct instead of collapsing into one score.'],
  ['Exchange', '/exchange', 'Material flow, not a generic store.', 'Woodchip and stewardship logistics remain gated until destinations, provenance and permissions are real.'],
  ['Research', '/research', 'Methods before conclusions.', 'Why Substriva exists, the reference corridor, evidence contracts and corrections.'],
  ['For land managers', '/land-managers', 'Publish your works records, with evidence attached.', 'How councils and land managers record works, review them and choose what is published. Includes a walk-through with sample data.'],
] as const;

/** Computed from coverage data, never hardcoded: which jurisdictions have a live layer today. */
function todayCoverageSentence(): string {
  const live = liveJurisdictionNames();
  return live.length === 0
    ? 'Today no state or territory layer is marked live. Victoria is the starting workbench for Substriva; every other jurisdiction shows its current status on the map.'
    : `Live official data today: ${live.join(', ')}, for the layers marked below. Everywhere else is shown as it stands, including not yet assessed.`;
}

export function Home() {
  return (
    <>
      {/* First frame: Australia. The national selector owns the first viewport. */}
      <section className="af-hero">
        <div className="wrap af-hero-grid">
          <div className="af-copy">
            <span className="af-eyebrow">Built for Australia.</span>
            <h1>{PROPOSITION}</h1>
            <p className="af-secondary">{SECONDARY}</p>
            <p className="af-lede">{SUPPORTING}</p>
            <p className="af-lede af-lede-2">It is a provenance-first public-land context layer: who the public record says is responsible, what the source record says, what changed, and what remains unknown. Live coverage varies by jurisdiction.</p>
            <p className="af-status"><strong>{OPEN_SOURCE_STATUS}</strong> {NO_LICENCE_FEE}</p>
            <p className="af-today">{todayCoverageSentence()}</p>
            <div className="af-actions">
              <Link className="btn btn-primary" to="/demo/sample-reserve">See the demonstration</Link>
              <Link className="btn" to="/evaluate">Evaluate Substriva</Link>
              <Link className="btn" to="/atlas">Open Australia Atlas</Link>
            </div>
            <p className="af-trust">Context, not clearance.</p>
            <p className="af-independence"><strong>Substriva is independent and is not a government service.</strong></p>
            <p className="af-architecture-line">BUILDING A LAND-CONTEXT EVIDENCE LAYER - STARTING IN VICTORIA.</p>
          </div>
          <NationalAtlas variant="hero" />
        </div>
      </section>

      <section className="section pb-band" aria-labelledby="pb-band-title">
        <div className="wrap">
          <h2 id="pb-band-title" className="pb-band-title">Free to evaluate. Built to be shared.</h2>
          <ul className="pb-band-grid">
            <li><strong>No software licence fee</strong><span>{NO_LICENCE_FEE} The software itself is not sold.</span></li>
            <li><strong>{OPEN_SOURCE_STATUS}</strong><span>So councils, contractors and researchers can evaluate, host and improve it independently.</span></li>
            <li><strong>Practical help is arranged separately</strong><span>{PRACTICAL_COSTS} Free hosting, implementation or ongoing support is not promised.</span></li>
          </ul>
          <p><Link to="/evaluate">Evaluate Substriva →</Link></p>
        </div>
      </section>

      <InstitutionalWorkflowDemo />

      <section className="section institution-band" aria-labelledby="af-institution-title">
        <div className="wrap institution-band-grid">
          <div>
            <span className="eyebrow">FOR COUNCILS AND LAND MANAGERS</span>
            <h2 id="af-institution-title">Alongside your GIS, not instead of it.</h2>
            <p>Substriva is designed to sit alongside the GIS and source records you already keep, so treatment history survives sites, seasons and changing crews. In a scoped evaluation, relevant formats and connections are confirmed against your systems, records are reviewed with their evidence attached, and your organisation retains authority over what, if anything, becomes public.</p>
            <p>{NO_LICENCE_FEE} {PRACTICAL_COSTS} {NO_ADOPTION_CLAIM}</p>
          </div>
          <div className="af-actions institution-band-actions">
            <a className="btn btn-primary" href="/app">Land manager sign in</a>
            <Link className="btn" to="/evaluate">Evaluate Substriva</Link>
            <Link className="btn" to="/access">How institutional access works</Link>
            <Link className="btn" to="/security">Security</Link>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="af-national-title">
        <div className="wrap">
          <div className="af-section-head">
            <span className="eyebrow">JURISDICTION BY JURISDICTION</span>
            <h2 id="af-national-title">Evidence expands jurisdiction by jurisdiction.</h2>
            <p>Start with the national view, then open the evidence layer available for each state or territory. Victoria is the starting workbench for Substriva; other jurisdictions display their current status without implying coverage that does not yet exist.</p>
          </div>
          <p className="launch-contract"><strong>No public record located means only that we did not find one in the sources we checked.</strong> It is not evidence about treatment, condition or conduct, and the interface keeps that distinction everywhere.</p>
        </div>
      </section>

      <section className="section" aria-labelledby="mission-callout-title">
        <div className="wrap mission-rules-grid">
          <div><span className="eyebrow">ANYONE CAN IMPROVE THE RECORD</span><h2 id="mission-callout-title">The map gets stronger when useful work is visible.</h2></div>
          <div><p>Substriva can feel inviting without turning uncertainty into a game. The public mission surface gives people clear contributions: verify a manager source, correct a record, help a land manager connect authoritative data, or stress-test the method.</p><p><Link to="/mission">Open the mission board →</Link></p></div>
        </div>
      </section>

      <CoverageStatus />

      <section className="section" aria-labelledby="temporal-context-title">
        <div className="wrap">
          <div className="af-section-head">
            <span className="eyebrow">TEMPORAL CONTEXT</span>
            <h2 id="temporal-context-title">Place is a timeline, not a snapshot.</h2>
            <p>A condition observed today cannot reconstruct what happened at the same place weeks or months earlier. Substriva keeps dates, sources, documented interventions, later changes and uncertainty together so past context can be examined without turning sequence into causation.</p>
          </div>
          <p className="launch-contract"><strong>UNKNOWN remains UNKNOWN.</strong> A missing record is not proof that an event did not occur, and a recorded intervention is not proof that it caused a later biological or environmental observation.</p>
        </div>
      </section>

      <section className="section" aria-labelledby="af-origin-title">
        <div className="wrap af-origin">
          <div>
            <span className="eyebrow">VICTORIA · WHERE THIS STARTED</span>
            <h2 id="af-origin-title">Where Substriva began</h2>
            <p>Substriva began with a question about a managed area of public land: what land-management activity, if any, was documented there, when did it occur, and which organisation held the relevant record? The condition of the ground could raise a question, but it could not answer one.</p>
            <p>Establishing responsibility meant working out where reserve land ended, where the transport corridor began, who managed each part, and where the relevant records would actually sit. That difficulty became the starting point for Substriva: make place, responsibility, source and treatment history easier to read together, without turning an observation or a missing record into a conclusion.</p>
            <p><strong>Gardiners Creek came later as a reference corridor.</strong> Boroondara’s documented no-glyphosate trial along its section of Gardiners Creek, running from December 2022 to April 2025, showed what a time-bounded public record can look like when a land-management program is actually documented. It also made the structural problem clearer: a continuous creek corridor is not a single management boundary. Responsibility can move between councils, state agencies, waterway managers, committees of management and contractors, with different organisations holding different parts of the record.</p>
            <p>A council list is therefore not a map of responsibility. One organisation may manage the reserve, another the adjoining transport land, another the waterway, and another may carry out works under contract. Substriva’s Victorian workbench is built around that reality: <strong>land, manager, source, date and scope</strong>, rather than assuming a council boundary tells the whole story.</p>
            <p>That is the thread Substriva has kept: observations remain observations, documented records remain documented records, and anything not established by the available evidence stays explicitly unknown.</p>
            <div className="launch-readout" aria-label="Published record count">
              <span className="research-kicker">THE PUBLIC RECORD TODAY</span>
              <strong>Published records today: {publishedRecordCount}.</strong>
              <p>{councilSearchSentence()}</p>
              <RecheckNote />
              <p>Coverage is incomplete on purpose. What exists is shown; everything else is labelled not yet assessed.</p>
              <Link to="/councils">See every council search →</Link>
            </div>
          </div>
          <div className="coverage-meter-section" aria-labelledby="victoria-estate-title">
            <h3 id="victoria-estate-title">{`Victoria is more than ${VICTORIAN_COUNCILS} councils.`}</h3>
            <div className="statewide-meter">
              {victorianEstate.map(([label, value]) => (
                <div className="statewide-meter-row" key={label}><span>{label}</span><strong>{value}</strong></div>
              ))}
            </div>
            <p className="map-note"><Link to="/atlas/victoria">Open the Victorian workbench →</Link></p>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="af-invite-title">
        <div className="wrap">
          <div className="af-invite">
            <span className="eyebrow">STRESS-TESTING</span>
            <h2 id="af-invite-title">Use is how a public evidence record improves.</h2>
            <p>If you are willing to help stress-test how public-land evidence should be read, corrected and improved, whether as a land manager, a researcher or a careful everyday user, Substriva is ready for that conversation. Every organisation is invited on the same terms, and taking part never changes what a record says.</p>
            <div className="af-actions"><a className="btn" href="/land-managers/#pilot">Ask about an evaluation</a><Link className="btn" to="/correct">Report a correction</Link></div>
          </div>
        </div>
      </section>

      <section className="section product-surfaces">
        <div className="wrap">
          <div className="section-heading"><div><span className="eyebrow">FIVE SURFACES · ONE EVIDENCE CONTRACT</span><h2>The homepage is the trailer. The map is the instrument.</h2></div></div>
          <div className="surface-grid">
            {surfaces.map(([name, href, title, text]) => (
              <Link className="surface-card" to={href} key={name}>
                <span>{name}</span><h3>{title}</h3><p>{text}</p><b>Open {name} →</b>
              </Link>
            ))}
          </div>
          <p className="map-note">Status labels describe Substriva&apos;s own integration work, not the quality or conduct of any land manager.</p>
        </div>
      </section>
    </>
  );
}
