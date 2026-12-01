/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Public trust pages: institutional access, security, privacy, terms.
 *
 * Every statement here is either established by the code in this repository, established by the hosting provider's
 * own documentation, or explicitly deferred to the written evaluation agreement. Nothing claims a certification,
 * accreditation, compliance status or data-residency guarantee. Pre-rendered for crawlers (tools/ssr/).
 */
import { Link } from 'react-router-dom';
import { OPERATOR, operatorLine } from '../config/operator';

const Mail = ({ to, subject }: { to: string; subject?: string }) => (
  <a href={`mailto:${to}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`}>{to}</a>
);

function Page({ eyebrow, title, lead, children }: { eyebrow: string; title: string; lead: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="trust">
      <section className="hero compact-hero">
        <div className="wrap">
          <span className="eyebrow">{eyebrow}</span>
          <h1>{title}</h1>
          <div className="prose"><p>{lead}</p></div>
        </div>
      </section>
      {children}
    </div>
  );
}

const Section = ({ id, title, children }: { id: string; title: string; children: React.ReactNode }) => (
  <section className="section" aria-labelledby={id}>
    <div className="wrap"><h2 id={id}>{title}</h2><div className="prose">{children}</div></div>
  </section>
);

// ------------------------------------------------------------------------------------------- /access
export function Access() {
  return (
    <Page eyebrow="FOR COUNCILS AND LAND MANAGERS" title="Institutional access"
      lead={<>Substriva is a provenance and evidence layer for public land. It works <strong>alongside your GIS</strong>, not instead of it: your
        layers stay where they are, and Substriva records who did what, from which source, what that source establishes and what it does not.
        <strong> Context, not clearance.</strong></>}>
      <Section id="ac-what" title="What an evaluation workspace is built to do">
        <p>Workspaces are opened only for an organisation taking part in an agreed evaluation.</p>
        <ul>
          <li><strong>See your area on one map:</strong> your organisation’s extent, your own GIS layers, the State’s public-land (PLM25) reference and your licensed imagery, each labelled with its source, date and coordinate system.</li>
          <li><strong>Use the data you already have:</strong> connect an ArcGIS Feature or Map Server layer read-only, or import a zipped Shapefile, GeoPackage, GeoJSON or CSV. GDA2020 and GDA94, geographic, MGA zones and Vicgrid are supported; the coordinate system is confirmed by you, never guessed, and every conversion is recorded.</li>
          <li><strong>Find a parcel</strong> by SPI or lot on plan (Vicmap Property, where enabled). A parcel boundary is shown as a reference; it does not establish who manages the land.</li>
          <li><strong>Record what was done</strong> against a managed area, with its evidence, and send it for review by someone else in your organisation.</li>
          <li><strong>Export everything</strong> at any time as GeoPackage, GeoJSON or CSV, with sources and coordinate systems kept.</li>
        </ul>
      </Section>
      <Section id="ac-private" title="Nothing becomes public automatically">
        <p>Imports, connections and records are visible only to your organisation. A record is published only after it has been reviewed by a different person
          and a person holding your organisation’s separate publisher authority chooses to publish it. Substriva never writes to your GIS.</p>
        <p>Where Substriva has no record, it says <strong>unknown / no current evidence on record</strong>. That never means untreated, safe or clear.</p>
      </Section>
      <Section id="ac-enter" title="How sign-in works">
        <p>Use <strong>Land manager sign in</strong>. You are sent to your own organisation’s sign-in (for example Microsoft Entra ID), through Cloudflare Access.
          Substriva issues no passwords. After signing in you land in your organisation’s workspace.</p>
        <p>Signing in with a council or government email address does <strong>not</strong>, by itself, open a council workspace or give publishing authority.
          Each person is linked to their organisation and role by that organisation’s administrator, or by Substriva with the organisation’s written agreement.</p>
        <p><a className="btn btn-primary" href="/app">Land manager sign in</a> <Link className="btn" to="/demo/sample-reserve">See the representative demonstration</Link></p>
        <p className="lm-note">The demonstration uses synthetic data only. It is not an official council record and cannot publish anything.</p>
      </Section>
      <Section id="ac-start" title="Starting an evaluation">
        <ol>
          <li>Name the people who will capture, review and publish, and who administers access.</li>
          <li>Tell us the GIS and imagery hosts you want to connect. Substriva approves each host for your organisation before a layer can be added.</li>
          <li>Confirm the licence basis for any imagery you want shown. Substriva does not supply or resell imagery.</li>
          <li>Agree in writing what the evaluation covers, how long data is kept and how it is returned at the end.</li>
        </ol>
        <p>Write to <Mail to={OPERATOR.pilot} subject="Council evaluation enquiry" />. Taking part implies no endorsement of Substriva by your organisation, and Substriva will not describe you as a partner unless you agree in writing.</p>
        <p>See also <Link to="/security">Security</Link>, <Link to="/privacy">Privacy</Link> and <Link to="/terms">Terms</Link>.</p>
      </Section>
    </Page>
  );
}

// ------------------------------------------------------------------------------------------- /security
export function Security() {
  return (
    <Page eyebrow="TRUST" title="Security"
      lead={<>What is in place today, stated plainly. Substriva holds <strong>no security certification or accreditation</strong> (for example SOC 2,
        ISO/IEC 27001 or IRAP). Where an agency needs assurance, it can assess the controls below and we will answer its security questionnaire.</>}>
      <Section id="sec-identity" title="Identity and access">
        <ul>
          <li>Sign-in is through Cloudflare Access to the organisation’s own identity provider, where the organisation sets its own multi-factor authentication policy. Substriva stores no passwords.</li>
          <li>Every workspace request is checked again by Substriva itself: the signed sign-in token (issuer, audience, expiry, signature) and then an active, individually linked membership. If sign-in is not configured, the workspace shows nothing.</li>
          <li>Roles are separate: administrator, contributor, reviewer, read-only. Publishing needs a separate, revocable grant. Nobody can review their own submission; this is enforced by the application and again by the database.</li>
          <li>There is no Substriva “support” back door. If Substriva staff need to see a workspace, they are added as a read-only member with the organisation’s agreement, visibly, and removed afterwards.</li>
        </ul>
      </Section>
      <Section id="sec-tenant" title="Separation between organisations">
        <p>Every private query is bound to the signed-in person’s organisation. Another organisation’s records are reported as not found, so their existence
          cannot be probed. This is covered by automated tests that try guessed identifiers and altered requests, including for exports, imports, GIS connections, imagery and parcel lookups.</p>
      </Section>
      <Section id="sec-gis" title="Connections to your GIS and imagery">
        <ul>
          <li>Read-only. Substriva only ever reads layer metadata and features; it has no code that edits a council service.</li>
          <li>A host must be approved for your organisation before any layer on it can be connected. Only https on the standard port is accepted; IP addresses, internal names and redirects are refused; every request has a time and size limit.</li>
          <li>Credentials (for example an ArcGIS token or imagery key) are deployment secrets referenced by name, scoped to one organisation, added on the server and never sent to the browser, stored in the database or written to logs.</li>
        </ul>
      </Section>
      <Section id="sec-data" title="Data handling">
        <ul>
          <li>Encryption in transit: HTTPS everywhere, with HSTS.</li>
          <li>Hosting: Cloudflare (Pages, Workers, D1 database, R2 storage). Cloudflare states that D1 data is encrypted at rest with AES-256 in GCM mode, and that D1 keeps point-in-time recovery history (up to 30 days on paid plans).</li>
          <li>Location: Cloudflare runs a global network and does not state a location for D1 in its data-security documentation. <strong>Substriva does not currently guarantee that data stays in Australia.</strong> The database location will be stated in any evaluation agreement.</li>
          <li>Workspace imports: the original file stays on the uploader’s computer; Substriva keeps the features chosen for import and a SHA-256 fingerprint of the file. Evidence files attached to workspace records are fingerprinted, not uploaded. (Photos sent through the public community-evidence form are different: they are stored privately for review, as the <Link to="/privacy">Privacy</Link> page describes.)</li>
          <li>Audit: an append-only log records workspace openings, connections added and revoked, uploads, managed areas, submissions, reviews, publications and exports, with the signed-in identity. Individual map tile and feature reads are not logged.</li>
          <li>Export: your organisation can export all of its managed areas, sources and evidence status at any time (GeoPackage, GeoJSON, CSV), and each record’s complete history with integrity hashes.</li>
        </ul>
      </Section>
      <Section id="sec-site" title="The public website">
        <p>A strict content security policy, HSTS, clickjacking and MIME-sniffing protection, and a restrictive referrer and permissions policy. No advertising or third-party analytics scripts.
          Cloudflare Turnstile is used on the public community-evidence form to deter automated abuse.</p>
      </Section>
      <Section id="sec-report" title="Reporting a vulnerability or incident">
        <p>Write to <Mail to={OPERATOR.security} subject="Security report" />. Please include enough detail to reproduce the issue and do not access other organisations’ data while testing.
          If we become aware of unauthorised access to an organisation’s data, we will tell that organisation’s nominated contact; timeframes and responsibilities are set in the evaluation agreement.</p>
      </Section>
      <Section id="sec-public-sector" title="Victorian public-sector requirements">
        <p>The Office of the Victorian Information Commissioner does not certify contracted service providers under the Victorian Protective Data Security Standards.
          Where an engaging council or agency requires VPDSS-aligned controls, those requirements are agreed in the contract and can be assessed against this page.</p>
      </Section>
    </Page>
  );
}

// ------------------------------------------------------------------------------------------- /privacy
export function Privacy() {
  return (
    <Page eyebrow="TRUST" title="Privacy"
      lead={<>{operatorLine()} Privacy questions and requests: <Mail to={OPERATOR.privacy} subject="Privacy request" />.</>}>
      <Section id="pr-law" title="Which rules apply">
        <p>We aim to handle personal information consistently with the Australian Privacy Principles. Whether the Privacy Act 1988 (Cth) applies to Substriva depends on its circumstances,
          for example the small business exemption; we do not claim a compliance status. Victorian councils remain bound by the Victorian Information Privacy Principles for information they hold and supply,
          and a evaluation agreement may add further privacy and security obligations, which we follow where they apply.</p>
      </Section>
      <Section id="pr-what" title="What we collect, and why">
        <ul>
          <li><strong>Visiting the public site:</strong> Substriva sets no advertising or analytics cookies and runs no third-party analytics. Cloudflare, our host, processes request information such as IP address and browser details to deliver the site and protect it from abuse.</li>
          <li><strong>Signing in to a workspace:</strong> from your organisation’s sign-in we receive an identifier, its issuer and your email address. We use them to link you to your organisation and role, and to record who did what in the audit log.</li>
          <li><strong>Workspace content:</strong> layers your organisation imports or connects, managed areas, records, reviews and publication decisions, and evidence details (titles, links, dates and file fingerprints; files themselves are not uploaded). This belongs to your organisation and is used only to provide the workspace.</li>
          <li><strong>Corrections and community evidence:</strong> what you choose to send, including any contact details. Exact locations are kept private; any public location is generalised. Photos are kept privately as sent, which can include location metadata, so reviewers can check them; any copy that could be shown publicly has that metadata removed.</li>
        </ul>
        <p>We do not collect information just because it might become useful later, and we do not sell personal information.</p>
      </Section>
      <Section id="pr-disclose" title="Who sees it">
        <ul>
          <li>Workspace content is visible only to members of your organisation, according to their role.</li>
          <li>A published record shows your organisation’s name, never the names or emails of the people who captured, reviewed or published it.</li>
          <li>Service providers: Cloudflare (hosting, database, storage, sign-in gateway and abuse protection). Your organisation’s identity provider handles your sign-in under its own terms.</li>
          <li>Information may be processed outside Australia on Cloudflare’s network. We do not currently guarantee Australian data residency.</li>
          <li>We disclose information if required by law.</li>
        </ul>
      </Section>
      <Section id="pr-keep" title="How long we keep it, and your choices">
        <ul>
          <li>Workspace content is kept for the term of the evaluation agreement, then returned by export and deleted as that agreement sets out.</li>
          <li>The audit log is append-only by design, so its entries are not edited; it records identifiers, not the content of your work.</li>
          <li>Private details sent with community evidence are intended to be erased after 90 days. Until that process is confirmed running, ask us to delete them and we will.</li>
          <li>You can ask to see or correct personal information we hold about you, or complain about how we handled it, by writing to <Mail to={OPERATOR.privacy} subject="Privacy request" />. If you are not satisfied with our answer you can contact the Office of the Australian Information Commissioner, or for Victorian public-sector information the Office of the Victorian Information Commissioner.</li>
        </ul>
      </Section>
    </Page>
  );
}

// ------------------------------------------------------------------------------------------- /terms
export function Terms() {
  return (
    <Page eyebrow="TRUST" title="Terms of use"
      lead={<>{operatorLine()} These terms cover the public site and summarise how workspaces are used. Institutional use is governed by a written evaluation agreement,
        which prevails over this page where they differ.</>}>
      <Section id="tm-what" title="What Substriva is, and is not">
        <p>Substriva shows what sources say about public land: who the public record says is responsible, what a source states, what changed and what remains unknown.
          It is contextual and evidentiary information. It is <strong>not</strong> legal, title, survey, planning, environmental or safety advice or clearance, and it is not a government service or an official register.
          Absence of a record is not evidence that nothing happened. <strong>Context, not clearance.</strong></p>
        <p>Boundaries, imagery and records come from their stated sources, at their stated scale, date and accuracy. Check anything you rely on against the source and, where it matters, a qualified professional.</p>
      </Section>
      <Section id="tm-third" title="Third-party data">
        <p>Map layers and datasets remain subject to their owners’ licences, shown with each source (for example Vicmap and PLM25 data under Creative Commons Attribution 4.0).
          Attribution is not endorsement: showing a source does not mean its owner has reviewed or endorsed Substriva. Representative demonstration content is marked as such and is not an official record.</p>
      </Section>
      <Section id="tm-yours" title="Your data and your responsibilities">
        <ul>
          <li>Your organisation keeps its rights in the data it imports, connects and records. It gives Substriva permission to store and process that data to provide the workspace, and to publish a record only when your publisher chooses to.</li>
          <li>Only provide data your organisation is entitled to use this way, including any licence conditions on imagery or GIS layers. Do not upload personal information that is not needed.</li>
          <li>Keep sign-in credentials secure under your organisation’s policies, and tell us promptly about suspected misuse.</li>
          <li>Do not attempt to access other organisations’ data, disrupt the service, or use it to harass anyone or to make claims about land that its sources do not support.</li>
          <li>You can export your organisation’s data at any time.</li>
        </ul>
      </Section>
      <Section id="tm-service" title="The service">
        <p>Substriva is under active development. Features may change, and availability is not guaranteed except as a evaluation agreement provides. We will give notice of material changes that affect a workspace.</p>
        <p>To the extent the law allows, Substriva is not liable for decisions made in reliance on information it displays. Nothing in these terms excludes rights you have under the Australian Consumer Law that cannot be excluded.</p>
        <p>Questions: <Mail to={OPERATOR.contact} subject="Terms question" />. See also <Link to="/privacy">Privacy</Link> and <Link to="/security">Security</Link>.</p>
      </Section>
    </Page>
  );
}
