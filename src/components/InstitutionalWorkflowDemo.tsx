/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef } from 'react';

export function InstitutionalWorkflowDemo() {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (reduced) {
      video.pause();
      video.currentTime = 0;
      return;
    }
    void video.play().catch(() => undefined);
  }, []);

  return (
    <section className="section" aria-labelledby="substriva-workflow-heading">
      <div className="wrap">
        <div className="prose" style={{ maxWidth: '760px', marginBottom: '1.25rem' }}>
          <span className="eyebrow">INSTITUTIONAL WORKFLOW</span>
          <h2 id="substriva-workflow-heading">See the workflow before you ask your team to change theirs.</h2>
          <p>Substriva sits beside existing source systems to make land context easier to review, trace and publish without turning missing information into a claim.</p>
        </div>
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          poster="/media/SUBSTRIVA_DEMO_POSTER_1920x1080.jpg"
          aria-label="Substriva institutional workflow demo"
          style={{ width: '100%', display: 'block', borderRadius: '14px', background: '#08090A' }}
        >
          <source src="/media/SUBSTRIVA_INSTITUTIONAL_WORKFLOW_DEMO_16x9_WEB.mp4" type="video/mp4" />
        </video>
        {/* Final pass, 25 Oct 2026: demonstration material is labelled where it is shown (homepage and /land-managers). */}
        <p style={{ marginTop: '.75rem', fontSize: '.85rem', opacity: .8 }}>
          Demonstration film. Any works records shown are synthetic sample data, not council records. No council
          participation or endorsement is implied. Context, not clearance.
        </p>
        <noscript>
          <p><a href="/media/SUBSTRIVA_INSTITUTIONAL_WORKFLOW_DEMO_16x9_WEB.mp4">Open the Substriva institutional workflow demo</a>.</p>
        </noscript>
      </div>
    </section>
  );
}
