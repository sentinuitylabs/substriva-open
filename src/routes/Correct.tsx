/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { placesBySlug } from '../evidence/dataset';

/**
 * Corrections never overwrite. A submission creates a reviewable item; the
 * original record stays published with its revision history until a person
 * supersedes it. When server persistence is switched off, the form degrades to
 * a copyable block rather than pretending to have saved something.
 */

const persistenceEnabled = import.meta.env.VITE_CORRECTIONS_ENDPOINT_ENABLED === 'true';
const contactEmail = import.meta.env.VITE_CONTACT_EMAIL ?? 'substriva@gmail.com';

type State = 'idle' | 'sending' | 'sent' | 'failed';

export function Correct() {
  const [params] = useSearchParams();
  const place = params.get('place') ? placesBySlug.get(params.get('place')!) : undefined;

  const [correctionText, setCorrectionText] = useState('');
  const [supportingUrl, setSupportingUrl] = useState('');
  const [name, setName] = useState('');
  const [organisation, setOrganisation] = useState('');
  const [contact, setContact] = useState('');
  const [state, setState] = useState<State>('idle');

  const payload = {
    target_place_id: place?.id ?? null,
    target_record_id: null,
    submitter_name: name || undefined,
    organisation: organisation || undefined,
    contact: contact || undefined,
    correction_text: correctionText,
    supporting_url: supportingUrl || undefined,
  };

  async function submit() {
    setState('sending');
    try {
      const response = await fetch('/api/corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setState(response.ok ? 'sent' : 'failed');
    } catch {
      setState('failed');
    }
  }

  return (
    <section className="section">
      <div className="wrap">
        <h2>Correct a record</h2>
        <div className="prose" style={{ marginBottom: '1.5rem' }}>
          <p>
            Council source searches on this site are automated and can be wrong, out of date, or
            attributed to the wrong body. Records are checked by a person before they are published,
            and can still be wrong. Tell us what is wrong and point at a document if you have
            one.
          </p>
          <p>
            Corrections do not delete anything. A reviewed correction supersedes the old record: the
            public page shows the current version, and the earlier version is kept in the record
            history rather than edited or removed.
          </p>
          <p>
            A submission is a request for review, not a change. Nothing you send is published or
            alters a record until a person has checked it against a source.
          </p>
        </div>

        {place && (
          <div className="notice" style={{ marginBottom: '1.5rem' }}>
            About <strong>{place.canonical_name}</strong>
          </div>
        )}

        <div className="form-field">
          <label htmlFor="correction">What is wrong, or what did we miss?</label>
          <textarea
            id="correction"
            value={correctionText}
            onChange={(e) => setCorrectionText(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label htmlFor="supporting">Link to a document that shows it (optional)</label>
          <input
            id="supporting"
            type="url"
            value={supportingUrl}
            onChange={(e) => setSupportingUrl(e.target.value)}
            placeholder="https://"
          />
        </div>

        <div className="form-field">
          <label htmlFor="name">Your name (optional)</label>
          <input id="name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>

        <div className="form-field">
          <label htmlFor="org">Organisation (optional)</label>
          <input id="org" value={organisation} onChange={(e) => setOrganisation(e.target.value)} />
        </div>

        <div className="form-field">
          <label htmlFor="contact">How to reach you (optional)</label>
          <input id="contact" value={contact} onChange={(e) => setContact(e.target.value)} />
          <p className="form-hint">
            Kept private. Used only to ask follow-up questions about this correction.
          </p>
        </div>

        {persistenceEnabled ? (
          <>
            <button
              className="btn btn-primary"
              type="button"
              disabled={correctionText.trim().length < 10 || state === 'sending'}
              onClick={submit}
            >
              {state === 'sending' ? 'Sending' : 'Send correction'}
            </button>
            {state === 'sent' && (
              <p className="form-hint" style={{ marginTop: '0.75rem', color: 'var(--living)' }}>
                Correction received. A person will review it before anything changes.
              </p>
            )}
            {state === 'failed' && (
              <p className="form-hint" style={{ marginTop: '0.75rem', color: 'var(--warning)' }}>
                That did not send. Copy the text below and email it to {contactEmail} instead.
              </p>
            )}
          </>
        ) : (
          <div className="notice">
            Correction storage is switched off in this build, so nothing here is saved. Copy your
            correction and email it to <a href={`mailto:${contactEmail}`}>{contactEmail}</a>.
          </div>
        )}
      </div>
    </section>
  );
}
