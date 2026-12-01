/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { coverageTotals } from '../evidence/coverage';
import { PIPELINE_STAGES } from '../evidence/pipeline';

const contactEmail = import.meta.env.VITE_CONTACT_EMAIL ?? 'substriva@gmail.com';

/**
 * Written for the land manager, not about them.
 *
 * The question this page answers is the one that decides whether Substriva is a
 * public utility or an activist site: what does a council officer get out of
 * opening it? The answer has to be practical, low-risk and available without
 * signing anything, which is why every item below either reduces work for the
 * officer or gives them a lever over what appears.
 */

const CHECKLIST = [
  {
    item: 'The document carries a visible publication date',
    why: 'Undated documents cannot be classified for freshness, so they read as older than they may be.',
  },
  {
    item: 'Planned works carry dates rather than a season',
    why: 'A resident asking "when" gets an answer, and we can show a schedule instead of a policy.',
  },
  {
    item: 'The page states which sites or reserves it covers',
    why: 'Without a named site a document cannot be attached to a place, so it sits at organisation level only.',
  },
  {
    item: 'Method is named, including non-chemical methods',
    why: 'Steam, mechanical and manual programs are frequently invisible in published material even where they are the larger part of the work.',
  },
  {
    item: 'The same information exists as structured data, not only as a PDF',
    why: 'A feed or a spreadsheet can be re-read automatically, so it stays current here without anyone re-typing it.',
  },
  {
    item: 'The page has a stable URL',
    why: 'A URL that survives a website rebuild keeps every citation to it alive.',
  },
] as const;

export function Participate() {
  return (
    <>
      <section className="hero compact-hero">
        <div className="wrap">
          <span className="eyebrow">FOR LAND MANAGERS</span>
          <h1>Better environmental records begin with collaboration.</h1>
          <p>
            Substriva draws on information that councils and agencies already publish, and it works best
            when the people who manage the land help keep it accurate. Pointing us to the right page,
            correcting a record or confirming who manages a site makes the public record clearer for
            everyone. Corrections are reviewed against their sources and recorded openly, and Substriva
            works alongside your existing land-management systems rather than replacing them.
          </p>
        </div>
      </section>

      <section className="section">
        <div className="wrap wrap-narrow">
          <h2>Claim your manager profile</h2>
          <p className="prose">
            An officer with a council or agency address can be listed as the contact for their
            node. A claimed profile gets a named route for corrections, advance notice before a new
            record about that manager is published, and the ability to register the URLs you would
            rather we read than the ones we found.
          </p>
          <p className="prose">
            Write to <a href={`mailto:${contactEmail}`}>{contactEmail}</a> from an official address
            with the manager name and the pages you want indexed. A claim is recorded as a
            submission and reviewed like any other; it does not go live because it was asserted.
          </p>

          <h2>Send us the right pages</h2>
          <p className="prose">
            The most common reason a node is thin is that we searched the wrong part of a large
            site. Point us at the correct page and the check is re-run and re-dated. Every
            submission enters the same pipeline as everything else:
          </p>
          <ol className="stage-list">
            {PIPELINE_STAGES.map((stage) => (
              <li key={stage}>{stage.replace(/_/g, ' ').toLowerCase()}</li>
            ))}
          </ol>
          <p className="prose">
            Software can move an item as far as a candidate claim. Only a person can carry it past
            that, and their name and the date go on the record.
          </p>

          <h2>Publish once, be read everywhere</h2>
          <p className="prose">
            Everything published here is available as a machine-readable feed at{' '}
            <a href="/api/feed"><code>/api/feed</code></a>, including full provenance for each claim and the list of
            searches that returned nothing. Councils are welcome to consume their own node, and to
            use it to check what a resident sees.
          </p>

          <h2>What makes a page usable</h2>
          <p className="prose">
            This is not a score. It is the checklist we use when reading public documents, shared
            so that a manager can see what makes a document straightforward to cite.
          </p>
          <dl className="state-legend">
            {CHECKLIST.map((c) => (
              <div key={c.item}>
                <dt>{c.item}</dt>
                <dd>{c.why}</dd>
              </div>
            ))}
          </dl>

          <h2>Where the index stands today</h2>
          <p className="prose">
            {coverageTotals.indexed} councils indexed, {coverageTotals.checked} with a completed automated
            search and {coverageTotals.searchBlocked} where automated retrieval could not be completed, reason not established (a search, not a review of the council&apos;s records), {coverageTotals.publishedRecords} reviewer-checked records published.
            These numbers are computed from the data files at build time and are not adjusted
            upward for presentation. <Link to="/councils">See the coverage surface</Link> or{' '}
            <Link to="/correct">correct a record</Link>.
          </p>
        </div>
      </section>
    </>
  );
}
