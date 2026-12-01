/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Contribution in the workspace, in plain language first:
 *   record what was done -> attach the evidence -> submit for review -> someone else reviews ->
 *   a person holding the publisher grant decides whether it is published.
 * Every step is enforced by the server and the database; these controls only show what the role allows.
 */
import { useEffect, useState } from 'react';
import { apiGet, apiPost, ApiError, explain } from './api';
import type { SiteView, SubmissionRow, Workspace } from './types';
import { sha256HexOf } from '../import/model';

const ACTIVITY: [string, string][] = [
  ['MULCH_REPLACEMENT', 'Mulch replaced or topped up'], ['PLANTING', 'Planting'], ['REVEGETATION', 'Revegetation'],
  ['MAINTENANCE', 'General maintenance'], ['MOWING', 'Mowing or slashing'], ['REMOVAL', 'Removal (weeds, plants, material)'],
  ['SUBSTRATE_WORK', 'Soil or substrate work'], ['REHABILITATION', 'Rehabilitation'], ['INFRASTRUCTURE_WORK', 'Infrastructure work'],
  ['HERBICIDE_APPLICATION', 'Herbicide application'], ['PESTICIDE_APPLICATION', 'Pesticide application'], ['OTHER', 'Other activity'],
];
const EVIDENCE: [string, string][] = [
  ['DOCUMENT', 'A document: works order, contractor report, invoice, plan'],
  ['INSTRUMENT', 'A device record: spray-unit log, GPS track, sensor'],
  ['WITNESS', 'Someone saw it: an officer’s or contractor’s observation'],
  ['INFERENCE', 'Inferred from other information (not observed)'],
  ['HYPOTHESIS', 'A hypothesis to check (not established)'],
];
const STAGE_LABEL: Record<string, string> = { SUBMITTED: 'Submitted for review', REVIEW: 'Reviewed, awaiting publisher', PUBLISHED: 'Published', WITHDRAWN: 'Rejected' };
const lines = (t: string) => t.split('\n').map((x) => x.trim()).filter(Boolean);

export function RecordActivity({ site, onDone }: { site: SiteView; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('MULCH_REPLACEMENT');
  const [summary, setSummary] = useState('');
  const [date, setDate] = useState('');
  const [precision, setPrecision] = useState<'DAY' | 'MONTH' | 'YEAR' | 'UNKNOWN'>('DAY');
  const [evidence, setEvidence] = useState('DOCUMENT');
  const [known, setKnown] = useState('');
  const [unknown, setUnknown] = useState('');
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<{ name: string; sha: string; bytes: number } | null>(null);
  const [workOrder, setWorkOrder] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const chemical = type === 'HERBICIDE_APPLICATION' || type === 'PESTICIDE_APPLICATION';

  if (!open) return <button className="ws-btn" onClick={() => setOpen(true)}>Record an activity here</button>;

  const pickFile = async (f: File | undefined) => {
    if (!f) { setFile(null); return; }
    setMsg('Fingerprinting the file on your computer…');
    setFile({ name: f.name, bytes: f.size, sha: await sha256HexOf(new Uint8Array(await f.arrayBuffer())) });
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
    setMsg(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('Submitting…');
    const occurred = !date ? null : precision === 'YEAR' ? date.slice(0, 4) : precision === 'MONTH' ? date.slice(0, 7) : date;
    try {
      await apiPost('/api/institution/submissions', {
        site_id: site.site_id, event_type: type, summary: summary.trim(), occurred_from: precision === 'UNKNOWN' ? null : occurred,
        date_precision: precision === 'UNKNOWN' || !date ? 'UNKNOWN' : precision, evidence_class: evidence,
        known: lines(known), unknown: lines(unknown), work_order_ref: workOrder.trim() || null,
        sources: [{ source_id: file ? `file_${file.sha.slice(0, 24)}` : `ref_${Date.now().toString(36)}`, role: 'PRIMARY', title: title.trim(),
                    url: link.trim() || null, content_sha256: file?.sha ?? null, retrieved_at: new Date().toISOString() }],
      });
      setMsg(null); setOpen(false); onDone();
    } catch (err) { setMsg(explain(err)); }
  };

  return (
    <form className="ws-block ws-form ws-record" onSubmit={submit}>
      <h4>Record an activity at {site.name}</h4>
      <p className="ws-note">Saved privately to your organisation and sent for review by someone else. Nothing is public unless a person holding your organisation’s publisher authority publishes it.</p>
      <label>What was done <select value={type} onChange={(e) => { setType(e.target.value); if ((e.target.value === 'HERBICIDE_APPLICATION' || e.target.value === 'PESTICIDE_APPLICATION') && !['DOCUMENT', 'INSTRUMENT'].includes(evidence)) setEvidence('DOCUMENT'); }}>
        {ACTIVITY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>In plain words <textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} required maxLength={2000} placeholder="e.g. Mulch replaced across the front bed after the path works" /></label>
      <div className="ws-row">
        <label>When <input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={precision === 'UNKNOWN'} /></label>
        <label>How precise <select value={precision} onChange={(e) => setPrecision(e.target.value as typeof precision)}>
          <option value="DAY">That day</option><option value="MONTH">That month</option><option value="YEAR">That year</option><option value="UNKNOWN">Date not known</option></select></label>
      </div>
      <label>Kind of evidence <select value={evidence} onChange={(e) => setEvidence(e.target.value)}>
        {EVIDENCE.filter(([v]) => !chemical || v === 'DOCUMENT' || v === 'INSTRUMENT').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {chemical && <p className="ws-note">Chemical applications can only be recorded from a document or a device record.</p>}
      <fieldset className="ws-fieldset">
        <legend>Evidence</legend>
        <label>Title <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="e.g. Works order WO-123" /></label>
        <label>File (optional) <input type="file" onChange={(e) => void pickFile(e.target.files?.[0])} /></label>
        {file && <p className="ws-note">Fingerprint <code>{file.sha.slice(0, 16)}…</code> of {file.name}. <strong>The file is not uploaded.</strong> Keep the original in your records system; the fingerprint proves later that a copy is the same file.</p>}
        <label>Link (optional, https) <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://records.council.vic.gov.au/…" /></label>
        <label>Works order reference (optional) <input value={workOrder} onChange={(e) => setWorkOrder(e.target.value)} /></label>
      </fieldset>
      <label>What this evidence establishes <small>one per line</small><textarea rows={2} value={known} onChange={(e) => setKnown(e.target.value)} placeholder="e.g. A works order records mulch replacement on this date" /></label>
      <label>What it does NOT establish <small>required, one per line</small><textarea rows={2} value={unknown} onChange={(e) => setUnknown(e.target.value)} required placeholder="e.g. The mulch depth or product used" /></label>
      <p className="ws-note">If this record is ever published, its description, the evidence title and link, and what it does and does not establish are shown publicly, under your organisation’s name (never a person’s). Do not link internal-only systems or include people, number plates or private details. The file itself is never uploaded.</p>
      <p><button className="ws-btn" type="submit">Submit for review</button> <button className="ws-link" type="button" onClick={() => setOpen(false)}>Cancel</button></p>
      {msg && <p className="ws-note" role="status">{msg}</p>}
    </form>
  );
}

export function ReviewQueue({ workspace, onClose, onChanged }: { workspace: Workspace; onClose: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState<SubmissionRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const can = (c: string) => workspace.user.capabilities.includes(c);
  const load = () => apiGet<SubmissionRow[]>('/api/institution/submissions').then(setRows).catch((e) => setErr(explain(e)));
  useEffect(() => { void load(); }, []);
  const act = async (id: string, path: string, body: unknown) => {
    setBusy(id); setErr(null);
    try { await apiPost(`/api/institution/submissions/${encodeURIComponent(id)}/${path}`, body); await load(); onChanged(); }
    catch (e) { setErr(e instanceof ApiError && e.code === 'SEPARATION_OF_DUTIES' ? 'You cannot review your own submission. Someone else in your organisation must review it.' : explain(e)); }
    setBusy(null);
  };
  const exportRecord = async (key: string) => {
    try {
      const data = await apiGet<unknown>(`/api/institution/export/${encodeURIComponent(key)}`);
      download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `substriva-record-${key}.json`);
    } catch (e) { setErr(explain(e)); }
  };
  return (
    <aside className="ws-panel ws-queue" aria-label="Records and review">
      <button className="ws-close" onClick={onClose} aria-label="Close review queue">×</button>
      <span className="ws-kicker">YOUR ORGANISATION · PRIVATE</span>
      <h3>Records and review</h3>
      <ol className="ws-steps"><li>Recorded privately and submitted for review</li><li>Reviewed by someone else in your organisation</li>
        <li>Published only if a person with publisher authority decides to; otherwise it stays private</li></ol>
      <p className="ws-note">Corrections create a new version that supersedes the old one. Nothing is deleted.</p>
      {!rows && !err && <p className="ws-note">Loading…</p>}
      {rows && rows.length === 0 && <p className="ws-note">No records yet. Select a managed area and choose “Record an activity here”.</p>}
      {rows?.map((r) => {
        const mine = r.submitted_by === workspace.user.user_id;
        return (
          <article key={r.submission_id} className="ws-event">
            <strong>{r.title}</strong> <span className={`ws-chip ${r.stage === 'PUBLISHED' ? 'ws-chip-ok' : r.stage === 'WITHDRAWN' ? 'ws-chip-warn' : 'ws-chip-unknown'}`}>{STAGE_LABEL[r.stage] ?? r.stage}</span>
            <p className="ws-note">v{r.record_version} · submitted {r.submitted_at.slice(0, 10)}{mine ? ' by you' : ''}{r.published_at ? ` · published ${r.published_at.slice(0, 10)}` : ''}</p>
            <p className="ws-actions">
              {r.stage === 'SUBMITTED' && can('REVIEW') && (mine
                ? <span className="ws-note">You submitted this, so you cannot review it.</span>
                : <><button className="ws-btn" disabled={busy === r.submission_id} onClick={() => void act(r.submission_id, 'review', { decision: 'APPROVE' })}>Confirm reviewed</button>{' '}
                    <button className="ws-link" disabled={busy === r.submission_id} onClick={() => void act(r.submission_id, 'review', { decision: 'REJECT' })}>Reject</button></>)}
              {r.stage === 'REVIEW' && workspace.user.can_publish && (
                <button className="ws-btn" disabled={busy === r.submission_id} onClick={() => { if (window.confirm('Publish this record? It becomes visible on the public Substriva site, with its sources and what it does not establish.')) void act(r.submission_id, 'publish', {}); }}>Publish…</button>)}
              {r.stage === 'REVIEW' && !workspace.user.can_publish && <span className="ws-note">Awaiting a person with publisher authority.</span>}
              {can('EXPORT') && <button className="ws-link" onClick={() => void exportRecord(r.record_key)}>Download full record (JSON)</button>}
            </p>
          </article>
        );
      })}
      {err && <p className="ws-error" role="alert">{err}</p>}
    </aside>
  );
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function loadSql() {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm.wasm?url')]);
  return initSqlJs({ locateFile: () => wasmUrl });
}

export function ExportMenu() {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async (fmt: 'geojson' | 'csv' | 'gpkg') => {
    setMsg('Preparing export…');
    try {
      const res = await fetch(`/api/institution/export/workspace?format=${fmt === 'gpkg' ? 'geojson' : fmt}`, { credentials: 'same-origin' });
      if (!res.ok) { const j = await res.json().catch(() => ({})) as { error?: string }; throw new ApiError(res.status, j.error ?? `HTTP_${res.status}`); }
      const stamp = new Date().toISOString().slice(0, 10);
      if (fmt === 'gpkg') {
        const [{ workspaceToGeoPackage }, SQL] = await Promise.all([import('../export/geopackage'), loadSql()]);
        const bytes = workspaceToGeoPackage(SQL, await res.json());
        download(new Blob([bytes as BlobPart], { type: 'application/geopackage+sqlite3' }), `substriva-workspace-${stamp}.gpkg`);
      } else {
        download(await res.blob(), `substriva-workspace-${stamp}.${fmt}`);
      }
      setMsg(null); setOpen(false);
    } catch (e) { setMsg(explain(e)); }
  };
  return (
    <div className="ws-menu">
      <button className="ws-btn ws-btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>Export</button>
      {open && (
        <div className="ws-menu-pop" role="menu">
          <p className="ws-note">All your managed areas, with geometry, coordinate system, sources and evidence status. Opens in QGIS, ArcGIS Pro and spreadsheets.</p>
          <button role="menuitem" className="ws-link" onClick={() => void run('gpkg')}>GeoPackage (.gpkg)</button>
          <button role="menuitem" className="ws-link" onClick={() => void run('geojson')}>GeoJSON</button>
          <button role="menuitem" className="ws-link" onClick={() => void run('csv')}>CSV with WKT geometry</button>
          {msg && <p className="ws-note" role="status">{msg}</p>}
        </div>
      )}
    </div>
  );
}
