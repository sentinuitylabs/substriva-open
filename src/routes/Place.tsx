/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link, useParams } from 'react-router-dom';
import {
  dataset,
  managersById,
  placesBySlug,
  recordsForPlace,
  sourcesCheckedWithoutResult,
  placesForManager,
  recordsForManager,
} from '../evidence/dataset';
import { AbsencePanel, CoverageBadge, RecordCard, SoilCore } from '../components/Evidence';

export function Places() {
  return (
    <section className="section">
      <div className="wrap">
        <h2>Places in the reference corridor</h2>
        <p className="prose" style={{ marginBottom: '1.5rem' }}>
          Only places inside the Gardiners Creek reference corridor appear here. Everywhere else is unchecked rather
          than clear.
        </p>
        {dataset.places.length === 0 ? (
          <div className="absence">
            <h3>No place-level records published yet</h3>
            <p>
              The place layer is intentionally empty while source material is re-fetched,
              byte-verified and reviewed. Statewide council searches are tracked separately from
              place-level evidence.
            </p>
          </div>
        ) : (
          <ul className="place-list">
            {dataset.places.map((place) => {
              const records = recordsForPlace(place.id);
              return (
                <li key={place.id}>
                  <Link className="place-row" to={`/place/${place.slug}`}>
                    <div>
                      <h3>{place.canonical_name}</h3>
                      <p>
                        {place.lga}
                        {' · '}
                        {records.length === 0
                          ? 'no public record located'
                          : `${records.length} record${records.length === 1 ? '' : 's'}`}
                      </p>
                    </div>
                    <CoverageBadge status={place.coverage_status} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

export function PlaceDossier() {
  const { slug } = useParams();
  const place = slug ? placesBySlug.get(slug) : undefined;

  if (!place) {
    return (
      <section className="section">
        <div className="wrap">
          <h2>We have no page for that place</h2>
          <p className="prose">
            It may sit outside the reference corridor, which means it has not been checked.{' '}
            <Link to="/places">See what the reference corridor covers</Link>.
          </p>
        </div>
      </section>
    );
  }

  const records = recordsForPlace(place.id);
  const primaryManager = place.primary_manager_id
    ? managersById.get(place.primary_manager_id)
    : undefined;
  const secondaryManagers = place.secondary_manager_ids
    .map((id) => managersById.get(id))
    .filter((m) => m !== undefined);

  return (
    <>
      <section className="section">
        <div className="wrap">
          <div
            style={{
              display: 'flex',
              gap: '1rem',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
            }}
          >
            <h2 style={{ fontSize: 'var(--step-3)', margin: 0 }}>{place.canonical_name}</h2>
            <CoverageBadge status={place.coverage_status} />
          </div>
          <p className="prose" style={{ margin: '0.5rem 0 1.75rem' }}>
            {place.lga}
            {place.catchment ? ` · ${place.catchment} catchment` : ''}
          </p>

          <SoilCore records={records} />
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Who appears to manage it</h2>
          {primaryManager ? (
            <div className="prose">
              <p>
                <Link to={`/manager/${primaryManager.id}`}>{primaryManager.display_name}</Link> is
                recorded as the primary manager.
                {secondaryManagers.length > 0 && (
                  <>
                    {' '}
                    Other bodies with a recorded interest:{' '}
                    {secondaryManagers.map((m, i) => (
                      <span key={m!.id}>
                        {i > 0 && ', '}
                        <Link to={`/manager/${m!.id}`}>{m!.display_name}</Link>
                      </span>
                    ))}
                    .
                  </>
                )}
              </p>
              <p>
                Management attribution comes from published registers and can be out of date or
                split across bodies within a single reserve.
              </p>
            </div>
          ) : (
            <p className="prose">
              We have not established who manages this place from the sources we checked.
            </p>
          )}
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>What is documented</h2>
          {records.length > 0 ? (
            records.map((record) => <RecordCard key={record.id} record={record} />)
          ) : (
            <AbsencePanel place={place} sourcesChecked={sourcesCheckedWithoutResult(place)} />
          )}
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <p className="prose" style={{ margin: 0 }}>
            Something here wrong or missing?{' '}
            <Link to={`/correct?place=${place.slug}`}>Submit a correction</Link>. Corrections are
            reviewed by a person; the earlier entry is kept in the record history, not deleted.
          </p>
        </div>
      </section>
    </>
  );
}

export function ManagerPage() {
  const { id } = useParams();
  const manager = id ? managersById.get(id) : undefined;

  if (!manager) {
    return (
      <section className="section">
        <div className="wrap">
          <h2>We have no page for that land manager</h2>
          <p className="prose">
            <Link to="/places">Back to the reference corridor</Link>
          </p>
        </div>
      </section>
    );
  }

  const places = placesForManager(manager.id);
  const records = recordsForManager(manager.id);

  return (
    <>
      <section className="section">
        <div className="wrap">
          <h2 style={{ fontSize: 'var(--step-3)' }}>{manager.display_name}</h2>
          <div className="prose">
            <p>
              {manager.legal_name}.{' '}
              <a href={manager.canonical_url} rel="noreferrer noopener" target="_blank">
                Official site
              </a>
            </p>
            <p>
              Within the reference corridor we have checked {places.length} place
              {places.length === 1 ? '' : 's'} associated with this body and published{' '}
              {records.length} record{records.length === 1 ? '' : 's'}.
            </p>
          </div>
          <div className="notice">
            These counts describe our search, not this body&rsquo;s performance. A low count most
            often means we have checked few places here, or that documents exist in forms we have
            not located. It is not a score and should not be read as one.
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2>Places</h2>
          {places.length === 0 ? (
            <p className="prose">No places in the reference corridor are associated with this body yet.</p>
          ) : (
            <ul className="place-list">
              {places.map((place) => (
                <li key={place.id}>
                  <Link className="place-row" to={`/place/${place.slug}`}>
                    <div>
                      <h3>{place.canonical_name}</h3>
                      <p>{place.lga}</p>
                    </div>
                    <CoverageBadge status={place.coverage_status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
