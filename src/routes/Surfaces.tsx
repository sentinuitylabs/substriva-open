/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { AtlasMap } from '../map/LazyAtlasMap';
import { NationalAtlas } from '../components/NationalAtlas';
import { CommunityEvidence } from '../components/CommunityEvidence';
import { coverageTotals } from '../evidence/coverage';
import { publishedRecordCount } from '../evidence/counts';
import benchmark from '../../data/atlas/benchmarks/eastern_benchmark_benchmark.json';

/* Final pass, 25 Oct 2026: council and benchmark figures are derived, never typed in, so this page cannot drift
   from the homepage, /councils or the national atlas. */
const benchmarkPolygons = (benchmark as { feature_count: number }).feature_count;

const managerClasses = [
  ['Municipal councils', `${coverageTotals.indexed} listed · ${coverageTotals.checked} searches assessable · ${coverageTotals.searchBlocked} not completed`, 'indexed'],
  ['Parks Victoria', 'not yet connected', 'building'],
  ['DEECA / Crown', 'not yet connected', 'building'],
  ['Melbourne Water + regional CMAs', 'not yet connected', 'building'],
  ['Transport / VicTrack', 'not yet connected', 'building'],
  ['Great Ocean Road Coast and Parks Authority', 'not yet connected', 'building'],
  ['Alpine Resorts Victoria', 'not yet connected', 'building'],
  ['Committees of Management', 'discovery', 'discovery'],
  ['Traditional Owner / joint-management bodies', 'discovery', 'discovery'],
] as const;

export function Atlas() {
  return <>
    <section className="surface-hero"><div className="wrap"><span className="eyebrow">ATLAS · AUSTRALIA</span><h1>Australia as one spine. Evidence stays local.</h1><p>Start nationally, then expand a jurisdiction without flattening owner, manager, waterway authority, municipality or contractor into one field. Victoria currently carries the detailed parcel benchmark.</p><div className="launch-actions"><Link className="btn" to="/community">Contribute field evidence</Link></div></div></section>
    <section className="section national-atlas-section"><div className="wrap"><div className="atlas-stats"><div><strong>AU</strong><span>national responsibility spine</span></div><div><strong>{coverageTotals.indexed}</strong><span>Victorian councils listed in the statewide index (listed, not participating)</span></div><div><strong>{publishedRecordCount}</strong><span>published records</span></div></div><NationalAtlas /></div></section>
    <section className="section"><div className="wrap"><nav className="map-note" aria-label="Breadcrumb"><Link to="/atlas">Australia</Link> › Victoria</nav><div className="section-heading"><div><span className="eyebrow">VICTORIA · DETAILED WORKBENCH</span><h2>Public-land geometry and manager evidence.</h2></div></div><div className="atlas-stats"><div><strong>{benchmarkPolygons}</strong><span>PLM25 polygons in the eastern benchmark box — partial extent, not statewide coverage</span></div><div><strong>{coverageTotals.searchLogged}</strong><span>{`councils with a first-pass automated search (${coverageTotals.checked} assessable, ${coverageTotals.searchBlocked} not completed, reason not established)`}</span></div><div><strong>{publishedRecordCount}</strong><span>published records</span></div></div><AtlasMap /></div></section>
    <section className="section estate-classes"><div className="wrap"><div className="section-heading"><div><span className="eyebrow">VICTORIA · ESTATE GRAPH · BUILD STATUS</span><h2>Land-management classes belong on the map, not in a footnote.</h2></div></div><div className="estate-class-grid">{managerClasses.map(([name,status,state])=><div className="estate-class" key={name}><strong>{name}</strong><span className={`meter-${state}`}>{status}</span></div>)}</div><p className="map-note">“Not yet connected” and “discovery” describe Substriva’s own work only. They do not imply any engagement with, or endorsement by, these bodies, and they do not imply absence of records, poor management or any treatment status.</p></div></section>
  </>;
}

export function Walk() {
  return <>
    <section className="surface-hero"><div className="wrap"><span className="eyebrow">WALK · CONTEXT PLANNER</span><h1>Plan a walk with more context.</h1><p>The route layer is designed to prefer evidence completeness and authoritative access rules. It will never label a route as clean, cleared or untreated: context, not clearance.</p></div></section>
    <section className="section"><div className="wrap walk-grid"><aside className="walk-controls"><span className="research-kicker">ROUTE PREFERENCES · DESIGN CONTRACT</span><label><input type="checkbox" disabled /> Prefer areas with more complete management records</label><label><input type="checkbox" disabled /> Prefer park / waterway / bush settings</label><label><input type="checkbox" disabled /> Apply current dog-access rules where an authoritative source is loaded</label><label><input type="checkbox" disabled /> Consider documented treatment windows only when date and place are sufficiently precise</label><p>Route computation is not active in this release. Controls are shown now so the public contract is visible before routing is enabled.</p></aside><div><AtlasMap /></div></div></section>
    <section className="section"><div className="wrap privacy-strip"><div><span className="eyebrow">PRIVACY DEFAULT</span><h2>A walk does not need to become a behavioural profile.</h2></div><p>Substriva&apos;s route design defaults to ephemeral location use. Permanent walk history should be opt-in, not the price of using the map.</p></div></section>
  </>;
}

export function Soil() {
  const provenanceClasses = [
    ['DOCUMENTED EVENT', 'A dated record that an intervention, action or land-management event was documented by a source.'],
    ['MEASURED RESULT', 'A laboratory or instrument result with method, date, spatial scope and uncertainty where available.'],
    ['MODELLED CONTEXT', 'A derived environmental surface that keeps its model, version, assumptions and uncertainty attached.'],
    ['LATER OBSERVATION', 'A subsequent observation kept separate from earlier events and models; sequence alone does not establish causation.'],
  ] as const;
  const evidenceStates = ['MEASURED', 'DOCUMENTED', 'MODELLED', 'SUBMITTED', 'INFERRED', 'UNKNOWN'] as const;

  return <>
    <section className="surface-hero"><div className="wrap"><span className="eyebrow">SOIL</span><h1>Soil intelligence needs provenance before colour.</h1><p>Substriva keeps documented events, measurements, models, submissions, inference and unknowns distinct instead of flattening them into one health score.</p></div></section>
    <section className="section soil-provenance" aria-labelledby="soil-provenance-title"><div className="wrap">
      <div className="section-heading"><div><span className="eyebrow">PROVENANCE CLASS - NOT A CAUSAL SEQUENCE</span><h2 id="soil-provenance-title">Keep the evidence type attached to the claim.</h2><p>These classes can sit beside one another in time without implying that one caused the next. Source, date, place, method and uncertainty remain visible wherever the evidence allows them.</p></div></div>
      <div className="soil-provenance-grid">{provenanceClasses.map(([title,text]) => <article key={title}><strong>{title}</strong><p>{text}</p></article>)}</div>
      <div className="soil-state-strip" aria-label="Soil evidence states">{evidenceStates.map((state) => <span key={state}>{state}</span>)}</div>
      <p className="map-note"><strong>Metadata travels with the record:</strong> source, date, place, method and uncertainty. A later observation does not validate an earlier model, and a documented event does not by itself explain a later biological or environmental condition.</p>
    </div></section>
  </>;
}
export function Exchange() {
  return <>
    <section className="surface-hero"><div className="wrap"><span className="eyebrow">EXCHANGE</span><h1>Material flow first. Store later.</h1><p>Substriva&apos;s exchange is intended to connect documented supply, approved destinations and stewardship services. It is not a generic marketplace and it is not operating until the permissions and provenance exist.</p></div></section>
    <section className="section"><div className="wrap"><div className="exchange-gates">{[
      ['01','Destination permission','Do not route material onto public or Crown land without an authorised destination.'],
      ['02','Supply provenance','Record supplier, material description, timing and what has or has not been verified.'],
      ['03','Commercial separation','Sponsored placement cannot alter Atlas evidence, corrections or publication order.'],
      ['04','Certification restraint','Future organic/certification claims remain supplier claims until independently checked.'],
    ].map(([n,t,p])=><article key={n}><span>{n}</span><h3>{t}</h3><p>{p}</p></article>)}</div><p><Link to="/woodchip">See the current Woodchip Exchange verification status →</Link></p></div></section>
  </>;
}

export function Research() {
  return <>
    <section className="surface-hero"><div className="wrap"><span className="eyebrow">RESEARCH</span><h1>Methods, unknowns and questions that can lose.</h1><p>Research is deliberately separated from Walk so a scientific question cannot silently become a route recommendation or location service.</p><div className="launch-actions"><Link className="btn" to="/how-it-works">Evidence method</Link><Link className="btn" to="/correct">Corrections</Link></div></div></section>
    <section className="section"><div className="wrap prose"><h2>Research & Education sandbox</h2><p>Explore Substriva's evidence model using synthetic records, examine how provenance and UNKNOWN are represented, and provide structured feedback without entering the land-manager workspace.</p><p><Link className="btn" to="/research-access">Explore the research sandbox</Link></p></div></section>
  </>;
}


export function Community() {
  return <>
    <section className="surface-hero"><div className="wrap"><span className="eyebrow">COMMUNITY EVIDENCE</span><h1>Help build the record without turning observation into accusation.</h1><p>Document what you saw, where and when. The responsible land manager remains the first authority for actionable concerns; Substriva preserves a structured copy for review.</p></div></section>
    <CommunityEvidence />
  </>;
}
