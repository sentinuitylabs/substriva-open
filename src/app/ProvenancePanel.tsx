/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useState } from 'react';
import type { ConnectionView, Evidence, ParcelSearch, ParcelView, Selection, SiteView, Workspace } from './types';
import { apiGet, apiPost, explain } from './api';
import { crsProvenance, type GeometryCrsProvenance } from '../spatial/crs';
import { RecordActivity } from './Contribute';
import { FLAG_TEXT, SERIOUS_FLAGS, type ValidationFlag } from '../import/validate';

const SITE_KINDS = ['GARDEN_BED', 'LANDSCAPE_BED', 'RESERVE', 'RESERVE_SECTION', 'PARK', 'MANAGEMENT_ZONE', 'REVEGETATION_ZONE', 'PATH_VERGE',
  'DRAINAGE_AREA', 'WATERWAY_FRONTAGE', 'PUBLIC_LAND_PARCEL'];

function Field({ k, children }: { k: React.ReactNode; children: React.ReactNode }) {
  return <div className="ws-field"><dt>{k}</dt><dd>{children}</dd></div>;
}

const Unknown = ({ children = 'UNKNOWN' }: { children?: React.ReactNode }) => <span className="ws-unknown">{children}</span>;

function CrsBlock({ crs, note }: { crs: GeometryCrsProvenance; note?: string }) {
  return (
    <section className="ws-block" aria-label="Coordinate reference">
      <h4>Coordinates <span className={`ws-chip ${crs.state === 'RECORDED' ? 'ws-chip-ok' : 'ws-chip-unknown'}`}>{crs.state === 'RECORDED' ? 'CRS recorded' : 'CRS UNRECORDED'}</span></h4>
      <dl>
        <Field k="Source CRS">{crs.source_crs ?? <Unknown>Not recorded</Unknown>}</Field>
        <Field k="Datum">{crs.horizontal_datum ?? <Unknown>Not recorded</Unknown>}</Field>
        <Field k="Stored / served as">{crs.storage_crs ?? <Unknown>Not recorded</Unknown>}</Field>
        <Field k="Transformation">{crs.transform_method ?? <Unknown>Not recorded</Unknown>}</Field>
      </dl>
      <p className="ws-note">{note ?? crs.transform_note} {crs.display_note}</p>
    </section>
  );
}

function EvidenceBlock({ site, workspace }: { site: SiteView; workspace: Workspace }) {
  const [ev, setEv] = useState<Evidence | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setEv(null); setErr(null);
    apiGet<Evidence>(`/api/institution/sites/${encodeURIComponent(site.site_id)}/evidence`).then(setEv).catch((e) => setErr(explain(e)));
  }, [site.site_id, tick]);
  return (
    <section className="ws-block" aria-label="Substriva evidence">
      <h4>Substriva record: {site.name}</h4>
      {err && <p className="ws-error">{err}</p>}
      {!ev && !err && <p className="ws-note">Loading evidence…</p>}
      {ev && (
        <>
          {ev.events.length === 0 && ev.submissions.length === 0 && (
            <p><span className="ws-chip ws-chip-unknown">EVIDENCE: UNKNOWN</span> No treatment or activity has been recorded for this area in Substriva. That is not evidence that nothing was done.</p>
          )}
          {ev.events.map((e) => (
            <article key={e.event_id} className="ws-event">
              <strong>{e.event_type.replaceAll('_', ' ')}</strong> · {e.occurred_from ?? 'date unknown'} ({e.date_precision.toLowerCase()} precision)
              {e.superseded && <span className="ws-chip ws-chip-warn">superseded</span>}{e.withdrawn && <span className="ws-chip ws-chip-warn">withdrawn</span>}
              <p>{e.summary}</p>
              <p className="ws-note">Evidence class {e.evidence_class} · {e.provenance_class.replaceAll('_', ' ').toLowerCase()} · published {e.published_at.slice(0, 10)}</p>
              {e.unknown.length > 0 && <p className="ws-note">Not established: {e.unknown.join('; ')}</p>}
              <ul>{e.sources.map((s) => <li key={s.source_id}>{s.role.toLowerCase()}: {s.source_title}{s.content_sha256 ? ` · sha256 ${s.content_sha256.slice(0, 12)}…` : ''}</li>)}</ul>
            </article>
          ))}
          {ev.submissions.filter((x) => x.stage !== 'PUBLISHED').length > 0 && (
            <p className="ws-note">Private, not published: {ev.submissions.filter((x) => x.stage !== 'PUBLISHED').map((x) => `${x.title} (v${x.record_version}, ${x.stage === 'SUBMITTED' ? 'submitted for review' : x.stage === 'REVIEW' ? 'reviewed, awaiting publisher' : x.stage.toLowerCase()})`).join(' · ')}</p>
          )}
        </>
      )}
      {workspace.user.capabilities.includes('CAPTURE') && <RecordActivity site={site} onDone={() => setTick((t) => t + 1)} />}
    </section>
  );
}

function CreateSite({ selection, onCreated }: { selection: Extract<Selection, { kind: 'council' }>; onCreated: () => void }) {
  const f = selection.feature;
  const display = selection.connection.display_field ? String(f.properties[selection.connection.display_field] ?? '') : '';
  const [name, setName] = useState(display);
  const [slug, setSlug] = useState(display.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60));
  const [kind, setKind] = useState('GARDEN_BED');
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('Creating…');
    try {
      await apiPost('/api/institution/sites/from-feature', { connection_id: selection.connection.id, source_feature_id: f.substriva.source_feature_id, name, slug, site_kind: kind });
      setMsg(null); onCreated();
    } catch (err) { setMsg(explain(err)); }
  };
  return (
    <form className="ws-block ws-form" onSubmit={submit}>
      <h4>Track this feature in Substriva</h4>
      <p className="ws-note">Creates a managed area that references this council feature. The shape stays in your GIS; Substriva keeps its fingerprint so later changes are visible.</p>
      <label>Name <input value={name} onChange={(e) => setName(e.target.value)} required /></label>
      <label>Short id <input value={slug} onChange={(e) => setSlug(e.target.value)} pattern="[a-z0-9][a-z0-9-]{1,79}" required /></label>
      <label>Kind <select value={kind} onChange={(e) => setKind(e.target.value)}>{SITE_KINDS.map((k) => <option key={k} value={k}>{k.replaceAll('_', ' ').toLowerCase()}</option>)}</select></label>
      <button className="ws-btn" type="submit">Create managed area</button>
      {msg && <p className="ws-note">{msg}</p>}
    </form>
  );
}

export function ProvenancePanel({ selection, workspace, onClose, onChanged }: { selection: Selection | null; workspace: Workspace; onClose: () => void; onChanged: () => void }) {
  if (!selection) {
    return (
      <aside className="ws-panel" aria-label="Provenance">
        <h3>Select a feature</h3>
        <p className="ws-note">Click a council feature, a PLM25 parcel or a Substriva area to see where its geometry came from, its coordinate system and any evidence held against it.</p>
        <dl className="ws-legend">
          <Field k={<><i className="ws-key ws-key-council" /> Council GIS</>}>Your authoritative source, read-only</Field>
          <Field k={<><i className="ws-key ws-key-linked" /> Tracked in Substriva</>}>Council feature with a Substriva record</Field>
          <Field k={<><i className="ws-key ws-key-authority" /> PLM25</>}>State authority, 1:25,000</Field>
        </dl>
      </aside>
    );
  }

  if (selection.kind === 'council') {
    const f = selection.feature;
    const c = selection.connection;
    const s = f.substriva;
    const links = workspace.sites.flatMap((site) => site.links.filter((l) => l.connection_id === s.connection_id && l.source_feature_id === s.source_feature_id).map((l) => ({ site, link: l })));
    const crs: GeometryCrsProvenance = crsProvenance({ storage_crs: s.storage_crs, horizontal_datum: s.horizontal_datum, source_crs: s.source_crs, transform_method: s.transform_method });
    const attrs = Object.entries(f.properties);
    const flags = (s.validation_flags ?? []) as ValidationFlag[];
    return (
      <aside className="ws-panel" aria-label="Provenance">
        <button className="ws-close" onClick={onClose} aria-label="Close">×</button>
        <span className="ws-kicker">COUNCIL GIS · AUTHORITATIVE SOURCE · READ-ONLY</span>
        <h3>{c.display_field ? String(f.properties[c.display_field] ?? `Feature ${s.source_feature_id}`) : `Feature ${s.source_feature_id}`}</h3>
        <dl>
          <Field k="Source">{c.display_name}{c.source_layer_name ? ` (${c.source_layer_name})` : ''}</Field>
          <Field k="Host">{c.host ?? 'Uploaded snapshot'}</Field>
          <Field k="Source id">{c.object_id_field ?? 'id'} {s.source_feature_id}{s.source_global_id ? ` · ${s.source_global_id}` : ''}</Field>
          <Field k="Source last edited">{s.source_edited_at ?? <Unknown>Not provided by source</Unknown>}</Field>
          <Field k="Positional accuracy">{<Unknown>Not stated by source</Unknown>}</Field>
          <Field k="Geometry fingerprint"><code>{s.geometry_sha256.slice(0, 16)}…</code></Field>
          {c.copyright && <Field k="Copyright">{c.copyright}</Field>}
        </dl>
        <CrsBlock crs={crs} note={s.transform_note} />
        {flags.length > 0 && (
          <section className="ws-block" aria-label="Geometry checks">
            <h4>Geometry checks</h4>
            {flags.map((fl) => <p key={fl} className={SERIOUS_FLAGS.includes(fl) ? 'ws-warn' : 'ws-note'}>{FLAG_TEXT[fl]}</p>)}
          </section>
        )}
        {links.length === 0 && (
          <section className="ws-block"><h4>Substriva record</h4>
            <p><span className="ws-chip ws-chip-unknown">EVIDENCE: UNKNOWN</span> No Substriva record is linked to this feature.</p></section>
        )}
        {links.map(({ site, link }) => (
          <div key={link.link_id}>
            <p className={link.geometry_sha256 === s.geometry_sha256 ? 'ws-ok' : 'ws-warn'}>
              {link.geometry_sha256 === s.geometry_sha256
                ? `Source geometry unchanged since linked on ${link.linked_at.slice(0, 10)}.`
                : `Source geometry has CHANGED since it was linked on ${link.linked_at.slice(0, 10)}. Check the record still describes this shape.`}
            </p>
            <EvidenceBlock site={site} workspace={workspace} />
          </div>
        ))}
        {links.length === 0 && workspace.user.capabilities.includes('MANAGE_SITES') && <CreateSite selection={selection} onCreated={onChanged} />}
        <details className="ws-block"><summary>Source attributes ({attrs.length}{s.attributes_omitted ? ` of ${attrs.length + s.attributes_omitted}` : ''})</summary>
          <dl>{attrs.map(([k, v]) => <Field key={k} k={k}>{v === null ? <Unknown>null</Unknown> : String(v)}</Field>)}</dl>
          {s.attributes_omitted > 0 && <p className="ws-warn">{s.attributes_omitted} further attribute{s.attributes_omitted === 1 ? ' is' : 's are'} not shown here (display limit). They are not lost: they remain in your source.</p>}
          {s.attribute_values_shortened > 0 && <p className="ws-note">{s.attribute_values_shortened} long value{s.attribute_values_shortened === 1 ? ' is' : 's are'} shortened for display.</p>}
        </details>
        <ImportRecordBlock connection={c} />
      </aside>
    );
  }

  if (selection.kind === 'authority') {
    const p = selection.properties;
    const crs = crsProvenance({ storage_crs: selection.layer.crs.storage_crs, horizontal_datum: selection.layer.crs.horizontal_datum,
                                source_crs: selection.layer.crs.source_crs, transform_method: selection.layer.crs.transform_method });
    return (
      <aside className="ws-panel" aria-label="Provenance">
        <button className="ws-close" onClick={onClose} aria-label="Close">×</button>
        <span className="ws-kicker">STATE AUTHORITY · PLM25 · 1:25,000</span>
        <h3>{String(p.name ?? 'Unnamed public-land parcel')}</h3>
        <dl>
          <Field k="Recorded manager">{String(p.manager_display ?? '') || <Unknown>Unresolved</Unknown>}</Field>
          <Field k="Resolution state">{String(p.resolution_state ?? 'UNRESOLVED').replaceAll('_', ' ')}</Field>
          <Field k="PLM25 manager field">{String(p.source_manager_specific ?? p.source_manager_group ?? '') || <Unknown>Not supplied</Unknown>}</Field>
          <Field k="Municipality">{String(p.lga_context ?? '') || <Unknown>Not supplied</Unknown>} <small>context only, never used to infer the manager</small></Field>
          <Field k="Land category">{String(p.land_category ?? '') || <Unknown>Not supplied</Unknown>}</Field>
          <Field k="Source version">{String(p.source_version_date ?? '').slice(0, 10) || <Unknown>Not supplied</Unknown>}</Field>
          <Field k="Source feature">{String(p.source_feature_id ?? '')}</Field>
          <Field k="Positional accuracy"><Unknown>Not asserted (1:25,000 scale)</Unknown></Field>
        </dl>
        <CrsBlock crs={crs} />
        <p className="ws-warn">{selection.layer.caveat}</p>
        <p className="ws-note">{selection.layer.custodian} · {selection.layer.licence}</p>
      </aside>
    );
  }

  if (selection.kind === 'parcel') return <ParcelPanel parcel={selection.parcel} search={selection.search} onClose={onClose} />;

  const g = selection.geometry;
  return (
    <aside className="ws-panel" aria-label="Provenance">
      <button className="ws-close" onClick={onClose} aria-label="Close">×</button>
      <span className="ws-kicker">SUBSTRIVA · MANAGED AREA · ORGANISATION ONLY</span>
      <h3>{selection.site.name}</h3>
      {g ? (
        <>
          <dl>
            <Field k="Geometry">Operational geometry held by Substriva (never the public generalised view)</Field>
            <Field k="Capture method">{g.capture_method ?? <Unknown>Not recorded</Unknown>}</Field>
            <Field k="Source scale">{g.source_scale ?? <Unknown>Not recorded</Unknown>}</Field>
            <Field k="Positional accuracy">{g.positional_accuracy_m ? `±${g.positional_accuracy_m} m` : <Unknown>Not recorded</Unknown>}</Field>
            <Field k="Published">{g.published_at.slice(0, 10)}</Field>
          </dl>
          <CrsBlock crs={g.crs} />
        </>
      ) : (
        <p className="ws-note">This managed area references {selection.site.links.length} feature{selection.site.links.length === 1 ? '' : 's'} in your GIS layers; its shape stays there. Zoom to the area and select the feature to see its source and coordinates.</p>
      )}
      <EvidenceBlock site={selection.site} workspace={workspace} />
    </aside>
  );
}

function ImportRecordBlock({ connection }: { connection: ConnectionView }) {
  const r = connection.import_record;
  if (connection.kind !== 'GEOJSON_SNAPSHOT') return null;
  if (!r || r.state !== 'RECORDED') return <p className="ws-note">Uploaded before import records were kept: file fingerprint and field decisions were not recorded.</p>;
  const flags = Object.entries(r.validation_flag_totals) as [ValidationFlag, number][];
  return (
    <details className="ws-block"><summary>How this layer was imported</summary>
      <dl>
        <Field k="File">{r.file_name} ({Math.round(r.file_bytes / 1024)} KB, {r.source_format.toLowerCase()})</Field>
        <Field k="File fingerprint"><code>{r.file_sha256.slice(0, 16)}…</code> <small>SHA-256 computed in the uploader’s browser; the file was not stored</small></Field>
        <Field k="Coordinate system">{connection.source_crs}</Field>
        <Field k="Imported">{r.received_at.slice(0, 16).replace('T', ' ')} UTC</Field>
        <Field k="Features">{r.source_feature_total - r.skipped_total} of {r.source_feature_total} imported{r.skipped_total ? `; ${r.skipped_total} not readable` : ''}</Field>
        <Field k="Fields kept">{r.fields.filter((x) => x.action === 'RETAIN').map((x) => x.role ? `${x.source} (${x.role.replaceAll('_', ' ').toLowerCase()})` : x.source).join(', ') || 'none'}</Field>
        <Field k="Fields ignored">{r.ignored_fields.length ? r.ignored_fields.join(', ') : 'none'}</Field>
      </dl>
      {r.skipped.length > 0 && <ul className="ws-list">{r.skipped.map((x) => <li key={x.index}>Record {x.index + 1}: {x.reason}</li>)}</ul>}
      {flags.map(([fl, n]) => <p key={fl} className={SERIOUS_FLAGS.includes(fl) ? 'ws-warn' : 'ws-note'}>{n} feature{n === 1 ? '' : 's'}: {FLAG_TEXT[fl]}</p>)}
      {r.warnings.map((w) => <p key={w} className="ws-note">{w}</p>)}
    </details>
  );
}

function ParcelPanel({ parcel: p, search, onClose }: { parcel: ParcelView; search: ParcelSearch; onClose: () => void }) {
  return (
    <aside className="ws-panel" aria-label="Parcel">
      <button className="ws-close" onClick={onClose} aria-label="Close">×</button>
      <span className="ws-kicker">STATE CADASTRE · VICMAP PROPERTY · REFERENCE ONLY</span>
      <h3>{p.spi ?? (p.lot && p.plan ? `Lot ${p.lot} ${p.plan}` : 'Parcel')}</h3>
      <dl>
        <Field k="SPI">{p.spi ?? <Unknown>Not supplied</Unknown>}</Field>
        <Field k="Lot / plan">{p.lot || p.plan ? `${p.lot ?? '—'} / ${p.plan ?? '—'}` : <Unknown>Not supplied</Unknown>}</Field>
        <Field k="Parcel PFI">{p.pfi ?? <Unknown>Not supplied</Unknown>}</Field>
        <Field k="Status">{p.status ?? <Unknown>Not supplied</Unknown>}{p.crown_status ? ` · crown status ${p.crown_status}` : ''}</Field>
        <Field k="Source version">{p.source_version_at?.slice(0, 10) ?? <Unknown>Not supplied</Unknown>}</Field>
        <Field k="Positional uncertainty">{p.horizontal_uncertainty_m ? `±${p.horizontal_uncertainty_m} m (as stated by the dataset)` : <Unknown>Not stated</Unknown>}</Field>
        <Field k="Retrieved">{search.retrieved_at.slice(0, 16).replace('T', ' ')} UTC</Field>
        <Field k="Boundary fingerprint"><code>{p.geometry_sha256.slice(0, 16)}…</code></Field>
      </dl>
      <section className="ws-block">
        <h4>Who manages this land? <span className="ws-chip ws-chip-unknown">UNKNOWN</span></h4>
        <p>{p.management.statement}</p>
        <p className="ws-note">Turn on the PLM25 layer to see what the State’s public-land dataset records for this area, at 1:25,000.</p>
      </section>
      <section className="ws-block">
        <h4>Your Substriva records {p.substriva_records.state === 'UNKNOWN_NO_CURRENT_EVIDENCE_ON_RECORD' && <span className="ws-chip ws-chip-unknown">UNKNOWN / NO CURRENT EVIDENCE ON RECORD</span>}</h4>
        <p className="ws-note">{p.substriva_records.note}</p>
        {p.substriva_records.sites?.map((x) => <p key={x.site_id}>{x.name} <small className="ws-note">({x.basis.replaceAll('_', ' ').toLowerCase()})</small></p>)}
        {p.not_evaluated && <p className="ws-note">{p.not_evaluated.note} {p.not_evaluated.sites.map((x) => x.name).join(', ')}</p>}
      </section>
      <p className="ws-note">{search.dataset.name} · {search.dataset.attribution} {search.dataset.transform_note}</p>
    </aside>
  );
}
