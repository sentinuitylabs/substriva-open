/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  EMPTY_FILTER,
  INGESTION_STATES,
  INGESTION_STATE_LABEL,
  INGESTION_STATE_MEANING,
  PUBLICATION_PROPERTIES,
  applyCoverageFilter,
  coverage,
  coverageTotals,
  formatDay,
  isRecheckOverdue,
  recheckSummary,
} from '../evidence/coverage';
import type { CoverageFilter } from '../evidence/coverage';
import { FRESHNESS_CLASSES, SOURCE_TYPES } from '../evidence/types';
import { describeCheckOutcome } from '../evidence/invariant';
import { VICTORIAN_COUNCILS } from '../evidence/counts';

const SOURCE_TYPE_LABEL: Record<string, string> = {
  council_publication: 'Council publication',
  agency_publication: 'Agency publication',
  meeting_minutes: 'Agenda or minutes',
  policy_document: 'Policy',
  dataset: 'Open data',
  foi_release: 'FOI release',
  correspondence: 'Correspondence',
};

export function Councils() {
  const [filter, setFilter] = useState<CoverageFilter>(EMPTY_FILTER);
  const rows = useMemo(() => applyCoverageFilter(coverage, filter), [filter]);
  const set = <K extends keyof CoverageFilter>(key: K, value: CoverageFilter[K]) =>
    setFilter((f) => ({ ...f, [key]: value }));

  const notSearched = describeCheckOutcome('NOT_SEARCHED');
  const now = new Date();
  const recheck = recheckSummary(coverage, now);

  return (
    <>
      <section className="hero compact-hero">
        <div className="wrap">
          <span className="eyebrow">VICTORIA · PUBLIC LAND INDEX</span>
          <h1>Every council has a node before anyone claims anything about it.</h1>
          <p>
            A council does not join Substriva and cannot be left out of it. All {VICTORIAN_COUNCILS} are
            listed because they exist in law, not because they take part. What differs between them is
            only how far we have got, and that distance is shown rather than smoothed over.
          </p>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="metric-grid">
            <div className="metric">
              <strong>{coverageTotals.indexed}</strong>
              <span>councils listed</span>
            </div>
            <div className="metric">
              <strong>{coverageTotals.searchLogged}</strong>
              <span>councils with a first-pass automated search attempt</span>
            </div>
            <div className="metric">
              <strong>{coverageTotals.checked}</strong>
              <span>searches completed and assessable</span>
            </div>
            <div className="metric">
              <strong>{coverageTotals.searchBlocked}</strong>
              <span>searches not completed (reason not established)</span>
            </div>
            <div className="metric">
              <strong>{coverageTotals.sourcesFound}</strong>
              <span>councils where at least one candidate source was found</span>
            </div>
            <div className="metric">
              <strong>{coverageTotals.publishedRecords}</strong>
              <span>council-linked records reviewer-checked and published</span>
            </div>
          </div>

          <p className="method-note">
            <strong>{notSearched.headline}.</strong> {notSearched.explanation} A logged automated search is a search log, not a review of a council's records and not evidence of participation.
          </p>

          {recheck.overdue > 0 && recheck.earliestDue ? (
            <p className="method-note recheck-overdue" role="note">
              <strong className="recheck-overdue">
                {recheck.overdue === recheck.withDueDate ? `All ${recheck.overdue}` : recheck.overdue} searches are
                overdue for recheck (due {formatDay(recheck.earliestDue)}).
              </strong>{' '}
              {recheck.searchedAsOf ? `Results below are as of ${formatDay(recheck.searchedAsOf)}.` : null}
            </p>
          ) : null}
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="filter-bar" role="search" aria-label="Filter coverage">
            <label className="filter-field">
              <span>Council or agency</span>
              <input
                type="search"
                value={filter.query}
                placeholder="Type a name"
                onChange={(e) => set('query', e.target.value)}
              />
            </label>

            <label className="filter-field">
              <span>Ingestion state</span>
              <select value={filter.state} onChange={(e) => set('state', e.target.value as never)}>
                <option value="ANY">Any state</option>
                {INGESTION_STATES.map((s) => (
                  <option key={s} value={s}>
                    {INGESTION_STATE_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-field">
              <span>Source freshness</span>
              <select
                value={filter.freshness}
                onChange={(e) => set('freshness', e.target.value as never)}
              >
                <option value="ANY">Any age</option>
                {FRESHNESS_CLASSES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-field">
              <span>Source type</span>
              <select
                value={filter.sourceType}
                onChange={(e) => set('sourceType', e.target.value as never)}
              >
                <option value="ANY">Any type</option>
                {SOURCE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {SOURCE_TYPE_LABEL[t] ?? t}
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-field">
              <span>Postcode</span>
              <input
                inputMode="numeric"
                maxLength={4}
                value={filter.postcode}
                placeholder="3000"
                onChange={(e) => set('postcode', e.target.value.replace(/\D/g, ''))}
              />
            </label>

            <label className="filter-toggle">
              <input
                type="checkbox"
                checked={filter.withProjects}
                onChange={(e) => set('withProjects', e.target.checked)}
              />
              <span>Has a regeneration project on record</span>
            </label>

            <label className="filter-toggle">
              <input
                type="checkbox"
                checked={filter.machineReadableOnly}
                onChange={(e) => set('machineReadableOnly', e.target.checked)}
              />
              <span>Publishes structured data</span>
            </label>
          </div>

          <p className="filter-count" role="status">
            Showing {rows.length} of {coverage.length}
          </p>

          {rows.length === 0 ? (
            <div className="empty-state">
              <strong>No council matches those filters.</strong>
              <p>
                That is a statement about the filters, not about the councils. Widen the state or
                clear the postcode to see the whole index again.
              </p>
            </div>
          ) : (
            <>
            <h2 className="sr-only">Victorian councils</h2>
            <div className="council-grid" aria-label="Victorian councils">
              {rows.map((c) => (
                <article className="council-card" key={c.id}>
                  <div>
                    <h3>{c.name}</h3>
                    <p>
                      {c.checksPerformed === 0
                        ? 'Not yet searched'
                        : `${c.checksPerformed} check${c.checksPerformed === 1 ? '' : 's'} · ${c.publishedRecords} published`}
                    </p>
                    {c.lastCheckedAt ? (
                      <p className="council-meta">
                        Last searched{' '}
                        <time dateTime={c.lastCheckedAt}>{c.lastCheckedAt.slice(0, 10)}</time>
                        {c.recheckDue && isRecheckOverdue(c.recheckDue, now) ? (
                          <span className="recheck-overdue">
                            {' '}· Recheck overdue since{' '}
                            <time dateTime={c.recheckDue}>{c.recheckDue.slice(0, 10)}</time>
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  <span className="state-pill" data-state={c.state.toLowerCase()}>
                    {INGESTION_STATE_LABEL[c.state]}
                  </span>
                </article>
              ))}
            </div>
            </>
          )}
        </div>
      </section>

      <section className="section">
        <div className="wrap wrap-narrow">
          <h2>What each state means</h2>
          <dl className="state-legend">
            {INGESTION_STATES.map((s) => (
              <div key={s}>
                <dt>{INGESTION_STATE_LABEL[s]}</dt>
                <dd>{INGESTION_STATE_MEANING[s]}</dd>
              </div>
            ))}
          </dl>

          <h2>If a comparison is ever drawn</h2>
          <p className="prose">
            Substriva does not score councils and will not publish a table of who is doing badly.
            Where a comparison appears it is between measurable properties of documents a manager
            has already chosen to publish, and the method sits next to the result:
          </p>
          <dl className="state-legend">
            {PUBLICATION_PROPERTIES.map((p) => (
              <div key={p.id}>
                <dt>{p.label}</dt>
                <dd>{p.method}</dd>
              </div>
            ))}
          </dl>
          <p className="prose">
            A council with little on this page may publish thoroughly somewhere we have not looked.{' '}
            <Link to="/participate">Point us at the right page</Link>, or{' '}
            <Link to="/correct">correct what is already here</Link>.
          </p>
        </div>
      </section>
    </>
  );
}
