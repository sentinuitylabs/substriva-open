/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  COST_STATE_LABEL,
  DELIVERY_MODE_LABEL,
  MATERIAL_CAUTIONS,
  displayOffers,
  offersForPostcode,
  requests,
} from '../exchange/woodchip';
import { SponsorRail } from '../components/SponsorRail';

export function Woodchip() {
  const [postcode, setPostcode] = useState('');
  const [side, setSide] = useState<'supply' | 'demand'>('supply');

  const matches = useMemo(() => offersForPostcode(postcode), [postcode]);
  const openRequests = useMemo(() => {
    const p = postcode.trim();
    return p ? requests.filter((r) => r.postcode === p) : requests;
  }, [postcode]);

  const noCharge = displayOffers.filter((o) => o.cost.displayed !== 'PAID' && o.cost.displayed !== 'UNKNOWN');

  return (
    <>
      <section className="hero compact-hero">
        <div className="wrap">
          <span className="eyebrow">CIRCULAR MATERIAL EXCHANGE</span>
          <h1>Keep local wood in local soil.</h1>
          <p>
            Arborists pay to dispose of material that restoration projects pay to buy. This page
            puts the two sides in the same postcode without pretending a volume match is an
            ecological judgement.
          </p>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="exchange-switch" role="tablist" aria-label="Exchange side">
            <button
              type="button"
              role="tab"
              aria-selected={side === 'supply'}
              className={side === 'supply' ? 'is-active' : ''}
              onClick={() => setSide('supply')}
            >
              I need material ({displayOffers.length} listed)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={side === 'demand'}
              className={side === 'demand' ? 'is-active' : ''}
              onClick={() => setSide('demand')}
            >
              I have material ({requests.length} projects waiting)
            </button>
          </div>

          <div className="search exchange-search">
            <input
              aria-label="Postcode"
              inputMode="numeric"
              maxLength={4}
              placeholder="Postcode, e.g. 3146"
              value={postcode}
              onChange={(e) => setPostcode(e.target.value.replace(/\D/g, ''))}
            />
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap exchange-layout">
          <div>
            {side === 'supply' ? (
              <>
                <h2>Material offered near this postcode</h2>
                <div className="exchange-results">
                  {matches.length === 0 ? (
                    <div className="empty-state">
                      <strong>No sourced offers published yet.</strong>
                      <p>
                        The exchange holds offers that carry a public page or a supplier submission
                        a person has checked. Nothing appears here because a business happens to be
                        an arborist. If you supply material,{' '}
                        <Link to="/participate">list it and we will verify it</Link>.
                      </p>
                    </div>
                  ) : (
                    matches.map((o) => (
                      <article className="offer-card" key={o.id}>
                        <div>
                          <h3>{o.supplier_name}</h3>
                          <p>
                            {DELIVERY_MODE_LABEL[o.delivery_mode]}
                            {o.typical_load_m3 ? ` · about ${o.typical_load_m3} m³` : ' · volume varies'}
                          </p>
                          <p className="offer-material">{o.material_description}</p>
                          {o.exclusions.length > 0 && (
                            <p className="offer-exclusions">Will not include: {o.exclusions.join(', ')}</p>
                          )}
                          {o.access_constraints.length > 0 && (
                            <p className="offer-exclusions">Access: {o.access_constraints.join(', ')}</p>
                          )}
                          <p className="offer-provenance">
                            {o.source_url ? (
                              <a href={o.source_url} rel="noopener" target="_blank">
                                {o.source_title ?? o.source_url}
                              </a>
                            ) : (
                              'Supplier submission'
                            )}
                            {o.last_verified ? ` · checked ${o.last_verified.slice(0, 10)}` : ''}
                          </p>
                          {o.cost.downgraded && (
                            <p className="offer-downgrade">
                              Listed by the supplier as {COST_STATE_LABEL[o.cost.claimed]}, shown as
                              not established. {o.cost.reason}
                            </p>
                          )}
                        </div>
                        <span className="state-pill" data-state={o.cost.displayed.toLowerCase()}>
                          {COST_STATE_LABEL[o.cost.displayed]}
                        </span>
                      </article>
                    ))
                  )}
                </div>
              </>
            ) : (
              <>
                <h2>Projects that need material</h2>
                <div className="exchange-results">
                  {openRequests.length === 0 ? (
                    <div className="empty-state">
                      <strong>No projects listed yet.</strong>
                      <p>
                        Restoration projects can publish a postcode, a volume, a delivery window,
                        vehicle access and the material they cannot accept.{' '}
                        <Link to="/participate">Add a project</Link>.
                      </p>
                    </div>
                  ) : (
                    openRequests.map((r) => (
                      <article className="offer-card" key={r.id}>
                        <div>
                          <h3>{r.project_name}</h3>
                          <p>
                            {r.responsible_organisation} · {r.postcode}
                            {r.volume_needed_m3 ? ` · ${r.volume_needed_m3} m³ needed` : ''}
                          </p>
                          {(r.window_start ?? r.window_end) && (
                            <p className="offer-material">
                              Window: {r.window_start?.slice(0, 10) ?? 'open'} to{' '}
                              {r.window_end?.slice(0, 10) ?? 'open'}
                            </p>
                          )}
                          {r.material_requirements.length > 0 && (
                            <p className="offer-material">
                              Needs: {r.material_requirements.join(', ')}
                            </p>
                          )}
                          {r.exclusions.length > 0 && (
                            <p className="offer-exclusions">
                              Cannot accept: {r.exclusions.join(', ')}
                            </p>
                          )}
                        </div>
                        <span className="state-pill" data-state={r.contact_state.toLowerCase()}>
                          {r.contact_state === 'OPEN' ? 'Open' : 'Contact on request'}
                        </span>
                      </article>
                    ))
                  )}
                </div>
              </>
            )}

            <div className="caution-block">
              <h3>Before material goes on the ground</h3>
              <ul>
                {MATERIAL_CAUTIONS.map((c) => (
                  <li key={c.slice(0, 24)}>{c}</li>
                ))}
              </ul>
            </div>
          </div>

          <aside className="exchange-rail">
            <h3>How an offer gets listed</h3>
            <p>
              Either it appears on a public page we can cite, or the supplier submits it and a
              person checks it. An offer with neither is shown with its cost not established, and it
              says so on the card rather than disappearing.
            </p>
            <p className="method-note">
              {noCharge.length} of {displayOffers.length} listed offers currently carry an
              established no-charge state.
            </p>
            <SponsorRail postcode={postcode} />
          </aside>
        </div>
      </section>
    </>
  );
}
