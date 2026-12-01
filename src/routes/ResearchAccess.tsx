/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

const CONTACT = 'substriva@gmail.com';
const steps = [
  ['Place', 'A record starts with a managed place.'],
  ['Evidence', 'A claim should point back to its source.'],
  ['Time', 'Works gain meaning when their timing is preserved.'],
  ['Uncertainty', 'If the evidence does not establish something, it remains UNKNOWN.'],
  ['Review', 'Review checks the record. It does not automatically make it public.'],
  ['Authority', 'An authorised publisher decides what, if anything, is released.'],
  ['Context', 'Substriva keeps the context legible. It does not make the land-management decision.'],
] as const;

const recordRows = [
  ['Place', 'Sample Reserve (fictional) · SYN-PLACE-001'],
  ['Custodian', 'Example Land Manager (fictional)'],
  ['Work type', 'Material placement on path edge'],
  ['Source', 'Field note SYN-SRC-003 (fictional)'],
  ['Retrieved', '2026-09-03 05:40 UTC'],
  ['Event date', 'UNKNOWN'],
  ['Material source', 'UNKNOWN'],
  ['Review', 'Checked by a second person'],
  ['Publication', 'Unpublished: the publisher has not released it'],
  ['Stated limits', 'Observed material only. Establishes nothing about safety, treatment status or cause.'],
] as const;

const questions = [
  'How should environmental works history be represented over time?',
  'What metadata is necessary for defensible provenance?',
  'How should uncertainty and missing evidence be communicated?',
  'How can evidence from different land managers be read together without centralising authority?',
  'What information survives staff, contractor and system changes?',
  'How useful are retrospective works histories for environmental or public-health research?',
  'How should spatial boundaries and source limitations be represented?',
];

export function ResearchAccess() {
  const [step, setStep] = useState(0);
  const [role, setRole] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const caption = useMemo(() => steps[step][1], [step]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!role) return;
    const lines = [`Role: ${role}`, ...Object.entries(fields).filter(([, v]) => v.trim()).map(([k, v]) => `${k}: ${v.trim()}`)];
    const href = `mailto:${CONTACT}?subject=${encodeURIComponent('Research & Education sandbox feedback')}&body=${encodeURIComponent(lines.join('\n\n'))}`;
    window.location.href = href;
  };

  return (
    <>
      <section className="hero compact-hero research-access-hero">
        <div className="wrap">
          <span className="eyebrow">RESEARCH & EDUCATION</span>
          <h1>Explore the evidence model with synthetic records.</h1>
          <p>For researchers, lecturers and students examining provenance, spatial context, uncertainty and publication authority. This is a demonstration surface, not an operational land-manager workspace.</p>
          <div className="research-disclosures" role="note">
            <strong>Synthetic records.</strong><span>No council participation is implied.</span><span>Research context does not establish causation.</span>
          </div>
        </div>
      </section>

      <section className="section"><div className="wrap">
        <div className="research-audiences">
          {[
            ['Researchers', 'Environmental science, ecology, GIS, public health, governance and related fields.'],
            ['Lecturers', 'Teaching provenance, uncertainty, spatial context and institutional evidence.'],
            ['Students', 'Capstone, honours, postgraduate and research-project exploration.'],
            ['Teachers', 'Future classroom pathway. A dedicated school mode is not part of R1.'],
          ].map(([t, d]) => <article key={t}><h2>{t}</h2><p>{d}</p></article>)}
        </div>
      </div></section>

      <section className="section" aria-labelledby="re-walkthrough"><div className="wrap">
        <span className="eyebrow">GUIDED WALKTHROUGH</span>
        <h2 id="re-walkthrough">Seven decisions that keep a record legible.</h2>
        <div className="research-walkthrough">
          <ol className="research-steps">
            {steps.map(([title, text], i) => <li key={title}><button type="button" aria-pressed={step === i} onClick={() => setStep(i)}><span>{i + 1}</span><strong>{title}</strong><small>{text}</small></button></li>)}
          </ol>
          <article className="research-record" aria-live="polite">
            <div className="research-record-bar">Synthetic demonstration record</div>
            <dl>{recordRows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className={v === 'UNKNOWN' ? 'research-unknown' : ''}>{v}</dd></div>)}</dl>
            <p><strong>{steps[step][0]}:</strong> {caption}</p>
          </article>
        </div>
        <div className="lm-actions"><Link className="btn btn-primary" to="/demo/sample-reserve">Open the full synthetic demonstration</Link><a className="btn" href="#research-data">Download sample data</a></div>
      </div></section>

      <section className="section"><div className="wrap prose">
        <h2>Questions this model could help researchers examine</h2>
        <p>These are open questions. Substriva has not answered them; it provides an environment in which they can be examined.</p>
        <ul>{questions.map((q) => <li key={q}>{q}</li>)}</ul>
      </div></section>

      <section className="section"><div className="wrap prose">
        <h2>Environmental exposure research</h2>
        <p>Some environmental-health questions depend on knowing what occurred at a place before an event was observed: treatment history, substrate or material changes, vegetation works, and how these overlap in time. A provenance-first works history may help researchers reconstruct that context while keeping unknown information explicit.</p>
        <p className="research-causation"><strong>A works history can support investigation. It does not establish causation.</strong></p>
        <p>For one example of an open research question, see <Link to="/research">Research and limitations</Link>.</p>
      </div></section>

      <section className="section" id="research-data"><div className="wrap prose">
        <h2>Sample data</h2>
        <p>Eight synthetic records for one fictional place. The geometry sits in open water so it cannot be mistaken for a real reserve.</p>
        <div className="lm-actions"><a className="btn" href="/research-access/data/substriva_synthetic_sample_v1.csv" download>CSV</a><a className="btn" href="/research-access/data/substriva_synthetic_sample_v1.geojson" download>GeoJSON</a><a className="btn" href="/research-access/data/DATASET_README.md">Schema and notes</a></div>
        <p><strong>SYNTHETIC DEMONSTRATION DATA.</strong> Not a council, agency or real-site record.</p>
      </div></section>

      <section className="section" id="feedback"><div className="wrap">
        <h2>Give feedback</h2>
        <p>Critical feedback is the point. Your name is not required. Submitting prepares an email for you to review before sending.</p>
        <form className="research-feedback" onSubmit={submit}>
          <fieldset><legend>I am a</legend><div className="research-role-grid">{['Researcher','Lecturer','Student','Teacher','Land manager','Other'].map((r) => <label key={r}><input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} required /> {r}</label>)}</div></fieldset>
          {[
            ['Clearest part','Which part of the evidence model was clearest?'],['Ambiguous part','Which part was ambiguous?'],['Missing provenance metadata','What provenance metadata is missing?'],['UNKNOWN treatment','Is the treatment of UNKNOWN appropriate?'],['Useful in field','Would this structure be useful in your field? Which field?'],['Change before use','What would you change before using it in research or teaching?'],['Research conversation','Would you be interested in a research or student-project conversation?'],
          ].map(([name, label]) => <label key={name}>{label}<textarea maxLength={1200} value={fields[name] ?? ''} onChange={(e) => setFields((f) => ({ ...f, [name]: e.target.value }))} /></label>)}
          <p>Please do not include personal health information, exact locations of people, or confidential material.</p>
          <button className="btn btn-primary" type="submit">Prepare feedback email</button>
        </form>
      </div></section>

      <section className="section"><div className="wrap research-collab">
        <article><h2>Discuss a research collaboration</h2><p>Tell us your field and the question you want to examine. We do not ask for endorsement.</p><a className="btn" href={`mailto:${CONTACT}?subject=${encodeURIComponent('Research collaboration')}`}>Email us</a></article>
        <article><h2>Propose a student project</h2><p>A generic brief is available for capstone, honours or postgraduate work.</p><div className="lm-actions"><a className="btn" href="/research-access/content/student_project_brief.md">Read the brief</a><a className="btn" href={`mailto:${CONTACT}?subject=${encodeURIComponent('Student project proposal')}`}>Propose</a></div></article>
      </div></section>

      <section className="section"><div className="wrap prose research-final-note"><p><strong>Context, not clearance.</strong> UNKNOWN remains UNKNOWN. Synthetic records. No council participation is implied. Research context does not establish causation.</p><p>No university participation, ethics approval or scientific validation is implied.</p></div></section>
    </>
  );
}
