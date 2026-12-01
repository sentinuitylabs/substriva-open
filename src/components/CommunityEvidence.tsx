/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react';

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

type GeoState = { lat: number; lng: number; accuracy: number } | null;
type SubmissionState = 'idle' | 'submitting' | 'sent' | 'error';

const activityOptions = [
  ['VEGETATION_TREATMENT', 'Vegetation treatment activity'],
  ['SIGNAGE', 'Treatment signage / notice visibility'],
  ['MAINTENANCE_ACTIVITY', 'Other land-maintenance activity'],
  ['OTHER', 'Other / unsure'],
] as const;

async function publicDerivative(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  const bitmap = await createImageBitmap(file);
  const max = 1800;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare a privacy-safe image derivative.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Could not encode image derivative.')), 'image/jpeg', 0.86),
  );
  return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}-public.jpg`, { type: 'image/jpeg' });
}

export function CommunityEvidence() {
  const [geo, setGeo] = useState<GeoState>(null);
  const [geoMessage, setGeoMessage] = useState('Location not captured.');
  const [files, setFiles] = useState<File[]>([]);
  const [state, setState] = useState<SubmissionState>('idle');
  const [result, setResult] = useState<{ id: string; packet_hash: string } | null>(null);
  const [error, setError] = useState('');

  const accuracyClass = useMemo(() => {
    if (!geo) return 'evidence-open';
    if (geo.accuracy <= 20) return 'atlas-resolved';
    return 'evidence-open';
  }, [geo]);

  const locate = () => {
    if (!navigator.geolocation) {
      setGeoMessage('This browser does not provide geolocation. You can still submit with a manually described place.');
      return;
    }
    setGeoMessage('Checking device location…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setGeo({ lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy });
        setGeoMessage(`Device location captured · ±${Math.round(position.coords.accuracy)} m reported accuracy.`);
      },
      () => setGeoMessage('Location permission was not granted. Exact coordinates are optional; describe the place instead.'),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  };

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || document.querySelector('script[data-turnstile]')) return;
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    script.async = true;
    script.dataset.turnstile = 'true';
    document.head.appendChild(script);
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setState('submitting');
    setError('');
    const form = new FormData(event.currentTarget);
    const payload = {
      observation_at: String(form.get('observation_at') || ''),
      place_description: String(form.get('place_description') || ''),
      activity_type: String(form.get('activity_type') || 'OTHER'),
      observation_text: String(form.get('observation_text') || ''),
      signage_state: String(form.get('signage_state') || 'UNKNOWN'),
      approaches_checked: String(form.get('approaches_checked') || ''),
      wind_note: String(form.get('wind_note') || ''),
      nearby_context: String(form.get('nearby_context') || ''),
      authority_name: String(form.get('authority_name') || ''),
      authority_reference: String(form.get('authority_reference') || ''),
      contact: String(form.get('contact') || ''),
      authority_first_acknowledged: form.get('authority_first_acknowledged') === 'on',
      latitude: geo?.lat ?? null,
      longitude: geo?.lng ?? null,
      horizontal_accuracy_m: geo?.accuracy ?? null,
    };

    try {
      const body = new FormData();
      body.set('payload', JSON.stringify(payload));
      body.set('cf-turnstile-response', String(form.get('cf-turnstile-response') || ''));
      for (const file of files.slice(0, 4)) {
        body.append('original_media', file, file.name);
        body.append('public_derivative', await publicDerivative(file), `${file.name}-public.jpg`);
      }
      const response = await fetch('/api/community-evidence', { method: 'POST', body });
      const data = await response.json() as { id?: string; packet_hash?: string; error?: string };
      if (!response.ok || !data.id || !data.packet_hash) throw new Error(data.error || 'The evidence intake could not accept this submission.');
      setResult({ id: data.id, packet_hash: data.packet_hash });
      setState('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The evidence intake could not accept this submission.');
      setState('error');
    }
  };

  return (
    <section className="section community-evidence-shell" id="community-evidence">
      <div className="wrap community-evidence-grid">
        <div>
          <span className="eyebrow">COMMUNITY FIELD EVIDENCE</span>
          <h2>Record what you observed — not what you assume.</h2>
          <p>Use this for a time-stamped field observation, a signage visibility record, or supporting context. The responsible land manager remains the authoritative place to raise a concern. Substriva preserves a structured copy for review and possible later publication.</p>
          <div className="evidence-principles">
            <p><strong>Authority first.</strong> Where practical, report the issue to the responsible council, Parks Victoria or other land manager and keep the reference number.</p>
            <p><strong>No automatic public pin.</strong> Every submission enters private review. Community evidence is never converted into an official record.</p>
            <p><strong>Exact location stays private.</strong> Any future public map geometry is generalised and only appears after review.</p>
            <p><strong>No health details.</strong> Do not include health or symptom information about yourself or anyone else, or other people&apos;s names. This form records land-management activity, not health effects; for a health concern, contact a doctor or the Victorian Poisons Information Centre on 13 11 26, or call 000 in an emergency.</p>
            <p><strong>Missing signage is bounded.</strong> Record the approaches you checked. “Not observed here at this time” is not “no signage existed anywhere”.</p>
          </div>
        </div>

        <form className="community-evidence-form" onSubmit={submit}>
          <label>Observation date and time<input name="observation_at" type="datetime-local" required /></label>
          <label>Place / reserve / nearest access point<input name="place_description" maxLength={240} required placeholder="Describe the public place without publishing a home address" /></label>
          <label>Observation type<select name="activity_type">{activityOptions.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>What did you directly observe?<textarea name="observation_text" minLength={10} maxLength={4000} required placeholder="Describe visible activity, signage, equipment or conditions. Avoid guessing the product, operator or legality, and leave out health details and people's names." /></label>

          <fieldset>
            <legend>Signage visibility</legend>
            <label><input name="signage_state" type="radio" value="VISIBLE" /> Signage observed</label>
            <label><input name="signage_state" type="radio" value="NOT_OBSERVED_ON_CHECKED_APPROACHES" /> Not observed on the approaches I checked</label>
            <label><input name="signage_state" type="radio" value="PARTIAL_OR_UNCLEAR" /> Partial / unclear</label>
            <label><input name="signage_state" type="radio" value="UNKNOWN" defaultChecked /> Not assessed</label>
          </fieldset>
          <label>Approaches checked<textarea name="approaches_checked" maxLength={1000} placeholder="Example: northern playground gate and eastern shared-path approach" /></label>
          <label>Wind / weather note<textarea name="wind_note" maxLength={800} placeholder="Your observation only. Nearby weather data, if added later, is external context rather than proof of conditions at the application point." /></label>
          <label>Nearby context<textarea name="nearby_context" maxLength={800} placeholder="Example: playground, creek, shared path, school boundary — factual context only" /></label>

          <div className="geo-capture-row">
            <button className="btn btn-small" type="button" onClick={locate}>Geo-support this observation</button>
            <span className={`evidence-pill ${accuracyClass}`}>{geoMessage}</span>
          </div>

          <label>Photos (up to 4)<input accept="image/*" capture="environment" multiple type="file" onChange={(event) => setFiles(Array.from(event.target.files || []).slice(0, 4))} /></label>
          <p className="form-note">The original file is retained privately for integrity review when storage is configured. A re-encoded derivative strips embedded image metadata before any reviewer can consider it for public use. Faces and plates still require human privacy review; nothing is auto-published.</p>

          <label>Responsible authority contacted (optional)<input name="authority_name" maxLength={160} placeholder="Council, Parks Victoria, DEECA, water authority…" /></label>
          <label>Complaint / enquiry reference (optional)<input name="authority_reference" maxLength={160} /></label>
          <label>Your contact for reviewer follow-up (private)<input name="contact" maxLength={240} placeholder="Email or other contact" /></label>
          <label className="checkbox-line"><input name="authority_first_acknowledged" type="checkbox" required /> I understand Substriva is not the responsible authority. I will raise urgent or actionable concerns with the relevant land manager or emergency service as appropriate.</label>

          {TURNSTILE_SITE_KEY && <div className="cf-turnstile" data-sitekey={TURNSTILE_SITE_KEY} />}
          <button className="btn" disabled={state === 'submitting'} type="submit">{state === 'submitting' ? 'Preparing evidence packet…' : 'Submit for private review'}</button>
          {state === 'error' && <p className="form-error" role="alert">{error}</p>}
          {state === 'sent' && result && <div className="submission-success" role="status"><strong>Evidence received for private review.</strong><span>Reference {result.id}</span><span>Packet SHA-256 {result.packet_hash}</span><p>No public map pin has been created.</p></div>}
        </form>
      </div>
    </section>
  );
}
