/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef } from 'react';
import { StatesLegend } from './Workflow';
import { FRESHNESS_LABEL, LEGAL_STATUS_LABEL, coverageLabel, freshness, type LevelEntry, type LevelManifest, type LoadResult } from '../levels';

interface Props {
  open: boolean;
  onClose: () => void;
  manifest: LevelManifest | null;
  manifestError: string | null;
  results: Partial<Record<string, LoadResult>>;
  focusLevel: string;
  now: Date;
}

const d = (s?: string | null) => (s ? s.slice(0, 10) : 'not stated');

export function ProvenanceDrawer({ open, onClose, manifest, manifestError, results, focusLevel, now }: Props) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const levels = manifest?.levels ?? [];
  const ordered = [...levels.filter((l) => l.level === focusLevel), ...levels.filter((l) => l.level !== focusLevel)];
  return (
    <aside className="dm-drawer" role="dialog" aria-modal="false" aria-labelledby="dm-drawer-title" data-drawer>
      <div className="dm-drawer-head">
        <h2 id="dm-drawer-title" tabIndex={-1} ref={ref}>Sources and provenance</h2>
        <button type="button" className="dm-btn dm-btn-quiet" onClick={onClose}>Close <span aria-hidden="true">×</span></button>
      </div>
      <p className="dm-drawer-lede">Every shape on screen traces to a named source, licence, retrieval time and file hash. A level that fails its hash check is not drawn.</p>
      <details className="dm-more"><summary>What the public labels mean</summary><StatesLegend compact /></details>
      {manifestError && <p className="dm-alert" role="alert">Atlas manifest could not be verified: {manifestError}. No map geometry is shown.</p>}
      {ordered.map((l) => <LevelBlock key={l.level} entry={l} result={results[l.level]} now={now} current={l.level === focusLevel} />)}
      {manifest && <p className="dm-drawer-foot">Manifest v{manifest.version} · built by <code>{manifest.builder}</code> · source registry <code>{manifest.source_registry_sha256.slice(0, 16)}…</code></p>}
    </aside>
  );
}

function LevelBlock({ entry, result, now, current }: { entry: LevelEntry; result?: LoadResult; now: Date; current: boolean }) {
  const f = freshness(entry, now);
  const integrity = entry.status === 'SYNTHETIC' ? 'Not applicable (synthetic)' : !result ? 'Not yet checked' : result.ok ? 'Verified against manifest SHA-256' : `FAILED: ${result.reason}`;
  return (
    <section className="dm-src" data-current={current ? 'true' : 'false'} aria-label={`${entry.label} sources`}>
      <h3>{entry.label} <span className={`dm-pill dm-pill-${entry.status.toLowerCase()}`}>{entry.status}</span></h3>
      <dl className="dm-kv">
        <dt>Coverage</dt><dd>{entry.coverage_note ?? coverageLabel(entry.coverage)}</dd>
        {entry.status !== 'SYNTHETIC' && <><dt>Freshness</dt><dd data-freshness={f}>{FRESHNESS_LABEL[f]} (oldest input retrieved {d(entry.retrieved_at_oldest)})</dd></>}
        <dt>Integrity</dt><dd>{integrity}</dd>
        {entry.sha256 && <><dt>File hash</dt><dd><code>{entry.sha256}</code></dd></>}
        {entry.tolerance && <><dt>Transformation</dt><dd>{entry.tolerance}</dd></>}
        {entry.tiles && <><dt>Vector tiles</dt><dd>{entry.tiles.name}: {(entry.tiles.bytes / 1e6).toFixed(2)} MB, {entry.tiles.tile_count} tiles, zoom {entry.tiles.minzoom}–{entry.tiles.maxzoom}, largest tile {Math.round(entry.tiles.largest_tile_bytes / 1000)} KB · <code>{entry.tiles.sha256.slice(0, 16)}…</code></dd></>}
        {entry.pending?.length ? <><dt>Pending</dt><dd>Not in this build: {entry.pending.join(', ')}. {entry.pending.some((p) => p.startsWith('tiles:')) ? <>Build with <code>tools/spatial/BUILD_STATEWIDE_TILES.ps1</code>.</> : <>Run <code>tools/spatial/fetch_sources.py</code>.</>}</dd></> : null}
      </dl>
      {entry.sources?.map((s) => (
        <details key={s.id} className="dm-src-item">
          <summary>{s.name}</summary>
          <dl className="dm-kv">
            <dt>What it is</dt><dd>{LEGAL_STATUS_LABEL[s.legal_status] ?? s.legal_status}. {s.legal_status_note}</dd>
            <dt>Used for</dt><dd>{s.role}</dd>
            <dt>Custodian</dt><dd>{s.custodian}</dd>
            <dt>Licence</dt><dd>{s.licence}</dd>
            <dt>Attribution</dt><dd>{s.attribution}</dd>
            <dt>Service</dt><dd><code>{s.service}{s.type_name ? ` · ${s.type_name}` : ''}</code></dd>
            <dt>Retrieved</dt><dd>{s.retrieved_at}</dd>
            <dt>Custodian version</dt><dd>{s.custodian_version ?? 'not stated by source'}</dd>
            <dt>Refresh by</dt><dd>{d(s.stale_after)}</dd>
            <dt>Input hash</dt><dd><code>{s.input_sha256}</code></dd>
          </dl>
        </details>
      ))}
    </section>
  );
}
