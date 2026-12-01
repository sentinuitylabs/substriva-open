/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useState } from 'react';

const media = '/media/SUBSTRIVA_R3_MASTER_16x9_1080p_UNDER5MB.mp4';
const poster = '/media/SUBSTRIVA_RESERVE_REVIEW_POSTER_20261010_R2.jpg';

/** A second, pilot-focused film. The existing institutional workflow film remains. */
export function ReserveReviewFilm() {
  const [loaded, setLoaded] = useState(false);

  return (
    <div aria-labelledby="reserve-review-heading" style={{ margin: '2.5rem 0' }}>
      <span className="eyebrow">YOUR FIRST RESERVE REVIEW</span>
      <h3 id="reserve-review-heading" style={{ fontSize: 'clamp(1.5rem, 3vw, 2.15rem)', margin: '.5rem 0' }}>
        One place. Its sources. Your team’s review.
      </h3>
      <p style={{ maxWidth: '760px', marginBottom: '1.25rem' }}>
        A short film showing how a reserve review could begin: understand the land context,
        inspect the sources, check the evidence and keep publication under your team’s control.
      </p>
      {loaded ? (
        <video autoPlay controls playsInline preload="metadata" poster={poster} tabIndex={0}
          onLoadedMetadata={(event) => event.currentTarget.focus()}
          aria-label="Your first reserve review: Substriva pilot film"
          style={{ display: 'block', width: '100%', aspectRatio: '16 / 9', borderRadius: '14px', background: '#08090A' }}>
          <source src={media} type="video/mp4" />
          <p><a href={media}>Open the reserve-review film</a>.</p>
        </video>
      ) : (
        <button type="button" onClick={() => setLoaded(true)} aria-label="Load the 49-second reserve-review film"
          style={{ position: 'relative', display: 'block', width: '100%', padding: 0, border: '1px solid #1F242D',
            borderRadius: '14px', overflow: 'hidden', cursor: 'pointer', color: '#F4F6F9', background: '#08090A' }}>
          <img src={poster} alt="Illustrative reserve landscape: Your first reserve review" loading="lazy"
            width="1920" height="1080" style={{ display: 'block', width: '100%', height: 'auto' }} />
          <span style={{ position: 'absolute', right: '5%', top: '8%', borderRadius: '999px',
            background: '#08090A', padding: '.8rem 1.2rem', fontWeight: 700, border: '1px solid #D6B45A' }}>
            Load film · 49 sec
          </span>
        </button>
      )}
      <p style={{ marginTop: '.75rem', fontSize: '.85rem', opacity: .8 }}>
        Illustrative AI-generated landscape and field scenes, with real Substriva demonstration screens.
        Operational records are synthetic. Conceptual overlays are not surveyed boundaries or actual site history.
        Context, not clearance. No council participation or endorsement is implied.
      </p>
      <details style={{ marginTop: '1rem' }}>
        <summary>Read the film transcript</summary>
        <p>Start with the land you look after. One place can have many records: who manages it, what is documented,
          and where those records apply. Trace each record back to its source, custodian, licence, retrieval date,
          integrity and stated coverage. Keep field observations in context and bring the record to your team.
          Check the sources and state the limits. Clearer works records sit alongside your GIS, not instead of it.
          Reviewed does not mean public: authority stays with the land manager, and a separate authorised publisher
          decides what can be released. Substriva keeps the record legible; it does not make the decision. Start with
          one land manager and one bounded reserve or corridor for about six to eight weeks, ending with a records
          export and short findings note. Scope, data handling and cost are agreed before anything starts. Context,
          not clearance. Explore the demonstration and ask about a pilot. Substriva. Land, made legible.</p>
      </details>
      <p><a href={media}>Download or open the film</a></p>
    </div>
  );
}
