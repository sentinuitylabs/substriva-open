/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import '../styles/help.css';

type QuestionType = 'Using Substriva' | 'Data & provenance' | 'Land-manager enquiry' | 'Report a data issue' | 'Evaluation enquiry' | 'Technical issue' | 'Other';

const faqs = [
  ['What is Substriva?', 'Substriva is an evidence and land-context system for keeping place, source, date, responsibility and uncertainty attached to public-land records. It is designed to make records easier to inspect without converting missing information into a claim.'],
  ['Who is Substriva designed for?', 'Substriva is designed for land managers, councils, agencies, researchers and members of the public who need clearer context around public-land records and responsibility.'],
  ['What information does Substriva use?', 'Substriva can bring together authoritative datasets, published public documents and clearly labelled observations. Each information type keeps its source and status rather than being blended into one unsupported conclusion.'],
  ['Does Substriva represent council or government endorsement?', 'No. Unless a page explicitly says otherwise, Substriva is independent and does not imply participation, approval or endorsement by a council, agency or other land manager.'],
  ['How does Substriva handle uncertainty?', 'Unknown is a valid state. A missing record, unresolved manager or incomplete source is shown as unresolved rather than treated as evidence that an activity did or did not occur.'],
  ['Where can I see source and provenance information?', 'Where available, records retain source, date, geographic scope, responsible organisation and evidence status. Use the Atlas and record views to inspect the context attached to an item.'],
  ['Can a record be corrected or challenged?', 'Yes. Corrections and data concerns are welcome. Use Report a data issue below and include the page or record you are referring to, what appears wrong and the best source you have for the correction.'],
  ['Does Substriva replace official government datasets?', 'No. Substriva is a context and evidence layer. Authoritative source systems remain authoritative; Substriva is designed to preserve links and provenance so users can inspect the underlying record.'],
  ['Can councils or agencies evaluate Substriva?', 'Yes. Land managers can request a focused evaluation or demonstration without committing to a broad rollout. Approved evaluations carry no software licence fee; hosting, implementation and support are separate practical considerations. The evaluation pathway is kept separate from general support.'],
  ['Is Substriva open source?', 'Not yet. Substriva is moving towards an open-source release. Until the repository and licence are published, nothing here should be read as a released open-source product. A software licence will not cover the Substriva name, third-party datasets or environmental records.'],
  ['Can Substriva integrate with existing GIS or data systems?', 'The product is being designed around interoperable source and provenance contracts. Integration scope depends on the organisation, source licence, access controls and the systems already in use.'],
  ['How are user-submitted observations treated?', 'An observation is not promoted into an official record simply because it was submitted. Observation, published evidence, official records and unresolved claims remain distinguishable.'],
  ['Does Substriva require an AI assistant?', 'No. The public help surface does not depend on an AI chatbot. Organisations can use the product and support pathways without sending questions to a generative model.'],
  ['Who answers support questions?', 'Support enquiries are reviewed by Substriva. Where specialist or source-specific verification is required, the response can be checked before it is sent rather than generated automatically in the browser.'],
  ['How do I report a technical problem?', 'Choose Technical issue in the help form and include the page, what you expected to happen and what happened instead. Avoid sending passwords, access tokens or sensitive personal information.'],
  ['How do I request a demonstration?', 'Choose Evaluation enquiry below or visit For land managers. Include your organisation and the workflow or dataset you want to evaluate.'],
] as const;

const categories: QuestionType[] = ['Using Substriva', 'Data & provenance', 'Land-manager enquiry', 'Report a data issue', 'Evaluation enquiry', 'Technical issue', 'Other'];

export function Help() {
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [organisation, setOrganisation] = useState('');
  const [email, setEmail] = useState('');
  const initialKind = new URLSearchParams(window.location.search).get('type') === 'data' ? 'Report a data issue' : 'Using Substriva';
  const [kind, setKind] = useState<QuestionType>(initialKind);
  const [message, setMessage] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(([question, answer]) => `${question} ${answer}`.toLowerCase().includes(q));
  }, [query]);

  function sendHelp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const generalEmail = import.meta.env.VITE_CONTACT_EMAIL || import.meta.env.VITE_PRIVACY_CONTACT_EMAIL || 'substriva@gmail.com';
    const pilotEmail = import.meta.env.VITE_PILOT_CONTACT_EMAIL || 'substriva@gmail.com';
    const destination = kind === 'Evaluation enquiry' || kind === 'Land-manager enquiry' ? pilotEmail : generalEmail;
    const subject = `Substriva help — ${kind}`;
    const body = [
      `Question type: ${kind}`,
      `Name: ${name.trim()}`,
      `Organisation: ${organisation.trim() || 'Not provided'}`,
      `Reply email: ${email.trim()}`,
      `Page: ${window.location.href}`,
      '',
      message.trim(),
      '',
      'Please do not include passwords, access tokens, health information or other sensitive personal information in support enquiries.',
    ].join('\n');
    window.location.href = `mailto:${destination}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return <>
    <section className="help-hero">
      <div className="wrap help-hero-grid">
        <div>
          <span className="eyebrow">HELP &amp; GUIDANCE</span>
          <h1>Understand the record. Ask when something is unclear.</h1>
          <p>Guidance for using Substriva, interpreting evidence and provenance, raising a data concern, or discussing a land-manager evaluation.</p>
          <div className="help-actions">
            <a className="btn btn-primary" href="#ask">Ask for help</a>
            <a className="btn" href="#faq">Browse FAQ</a>
          </div>
        </div>
        <aside className="help-principle" aria-label="Support principle">
          <span className="research-kicker">SUPPORT PRINCIPLE</span>
          <strong>Human-reviewed by default.</strong>
          <p>Substriva does not require a public AI assistant. Questions can be reviewed against the product, source record and evidence status before a response is sent.</p>
        </aside>
      </div>
    </section>

    <section className="section" aria-labelledby="help-start-title">
      <div className="wrap">
        <div className="section-heading"><div><span className="eyebrow">START HERE</span><h2 id="help-start-title">Choose the kind of help you need.</h2></div></div>
        <div className="help-card-grid">
          <a className="help-card" href="#faq"><span>01</span><h3>Using Substriva</h3><p>Navigation, Atlas, records and the evidence model.</p></a>
          <Link className="help-card" to="/how-it-works"><span>02</span><h3>Evidence &amp; provenance</h3><p>How source, date, scope and unknowns stay visible.</p></Link>
          <Link className="help-card" to="/land-managers"><span>03</span><h3>Land managers</h3><p>Pilots, institutional workflows and existing GIS context.</p></Link>
          <a className="help-card" href="#ask" onClick={() => setKind('Report a data issue')}><span>04</span><h3>Report a data issue</h3><p>Raise a boundary, source, attribution, date or record concern.</p></a>
          <a className="help-card" href="#ask" onClick={() => setKind('Technical issue')}><span>05</span><h3>Technical issue</h3><p>Tell us what you expected and what happened instead.</p></a>
          <a className="help-card" href="#ask" onClick={() => setKind('Evaluation enquiry')}><span>06</span><h3>Request a demonstration</h3><p>Discuss a bounded evaluation for your organisation.</p></a>
        </div>
      </div>
    </section>

    <section className="section help-faq" id="faq" aria-labelledby="faq-title">
      <div className="wrap help-faq-layout">
        <div className="help-faq-intro">
          <span className="eyebrow">FAQ</span>
          <h2 id="faq-title">Common questions, answered plainly.</h2>
          <p>These answers describe the product and its evidence boundaries. They do not replace the underlying authoritative source.</p>
          <label className="help-search"><span>Search questions</span><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Try ‘provenance’, ‘evaluation’ or ‘AI’" /></label>
        </div>
        <div className="help-accordion">
          {filtered.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
          {filtered.length === 0 && <p className="help-empty">No FAQ matched that search. Ask Substriva below.</p>}
        </div>
      </div>
    </section>

    <section className="section" id="ask" aria-labelledby="ask-title">
      <div className="wrap help-contact-grid">
        <div>
          <span className="eyebrow">ASK SUBSTRIVA</span>
          <h2 id="ask-title">Send the question to a human-reviewed support path.</h2>
          <p>This form opens your email app with the enquiry prepared. Nothing is uploaded by this page.</p>
          <p className="help-safety">Do not include passwords, API keys, access tokens, health information or other sensitive personal information.</p>
        </div>
        <form className="help-form" onSubmit={sendHelp}>
          <label><span>Name</span><input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
          <label><span>Organisation <em>optional</em></span><input value={organisation} onChange={(e) => setOrganisation(e.target.value)} autoComplete="organization" /></label>
          <label><span>Your email</span><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
          <label><span>Question type</span><select value={kind} onChange={(e) => setKind(e.target.value as QuestionType)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="help-form-wide"><span>Question</span><textarea required rows={7} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What are you trying to understand or correct? Include a page or record name where useful." /></label>
          <div className="help-form-wide help-submit-row"><button className="btn btn-primary" type="submit">Prepare email</button><span>No chatbot. No automatic answer. You stay in control of what is sent.</span></div>
        </form>
      </div>
    </section>
  </>;
}
