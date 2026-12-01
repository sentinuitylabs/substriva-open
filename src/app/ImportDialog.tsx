/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Import a council layer from a file, without redrawing anything:
 *   1 choose file -> 2 confirm coordinate system -> 3 decide every field -> 4 preview on the map -> 5 commit.
 *
 * Nothing is stored until step 5. The file itself never leaves the browser: Substriva receives the features the
 * officer chose to keep, a SHA-256 fingerprint of the original file and a manifest of every decision made here.
 */
import { useMemo, useState } from 'react';
import { apiPost, explain } from './api';
import { classifyWkid, gda94ToGda2020 } from '../spatial/crs';
import { mapPositions, type Geometry } from '../spatial/geometry';
import { DECLARABLE_UPLOAD_WKIDS, VICTORIAN_UPLOAD_WKIDS, plausibleForProjected, toGeographicSameDatum } from '../spatial/project';
import { ImportError, sha256HexOf, type ParsedLayer } from '../import/model';
import { readShapefileZip, shapefileLayers } from '../import/shapefile';
import { listEntries, ZipError } from '../import/zip';
import { readGeoJson } from '../import/geojson';
import { csvToLayer, parseCsvText, suggestCsvGeometry, type CsvTable } from '../import/csv';
import { mappingProblems, ROLE_LABEL, suggestMapping, type FieldMapping, type FieldRole } from '../import/schema';
import { FLAG_TEXT, SERIOUS_FLAGS, validationFlags, type ValidationFlag } from '../import/validate';
import { buildUploadRequest, requestBytes } from '../import/upload';

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_REQUEST_BYTES = 1_150_000;

type Stage =
  | { s: 'pick' }
  | { s: 'choose-layer'; bytes: Uint8Array; file: File; kind: 'zip' | 'gpkg'; layers: string[] }
  | { s: 'csv-geometry'; table: CsvTable; file: File; bytes: Uint8Array }
  | { s: 'layer'; layer: ParsedLayer; file: File; bytes: Uint8Array };

export interface PreviewCollection { type: 'FeatureCollection'; features: { type: 'Feature'; geometry: Geometry; properties: Record<string, unknown> }[] }

const crsLabel = (w: number) => `EPSG:${w} · ${classifyWkid(w)?.label ?? 'unknown'}`;

async function loadSql() {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm.wasm?url')]);
  return initSqlJs({ locateFile: () => wasmUrl });
}

async function readGpkg(bytes: Uint8Array, layer?: string): Promise<{ layers: string[]; parsed?: ParsedLayer }> {
  const { openGeoPackage, geoPackageLayers, readGeoPackageLayer } = await import('../import/geopackage');
  const db = openGeoPackage(await loadSql(), bytes);
  try {
    const layers = geoPackageLayers(db);
    if (layers.length === 0) throw new ImportError('The GeoPackage has no feature layers.');
    const chosen = layer ?? (layers.length === 1 ? layers[0] : undefined);
    return { layers, parsed: chosen ? readGeoPackageLayer(db, chosen) : undefined };
  } finally { db.close(); }
}

/** Preview geometry in GDA2020 (or WGS 84) lon/lat, converted exactly as the server will convert it. */
function previewOf(layer: ParsedLayer, wkid: number): PreviewCollection {
  return {
    type: 'FeatureCollection',
    features: layer.features.slice(0, 2000).map((f) => {
      const { geometry, info } = toGeographicSameDatum(wkid, f.geometry);
      return { type: 'Feature', geometry: info.datum === 'GDA94' ? mapPositions(geometry, ([x, y]) => gda94ToGda2020(x, y)) : geometry,
               properties: { __flags: validationFlags(f.geometry).join(',') } };
    }),
  };
}

export function ImportDialog({ onClose, onPreview, onImported }: {
  onClose: () => void; onPreview: (fc: PreviewCollection | null) => void; onImported: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ s: 'pick' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [wkid, setWkid] = useState<number | null>(null);
  const [crsConfirmed, setCrsConfirmed] = useState(false);
  const [mapping, setMapping] = useState<FieldMapping[]>([]);
  const [name, setName] = useState('');
  const [previewed, setPreviewed] = useState(false);
  /** While previewing, the dialog shrinks to a bar so the map underneath can actually be checked. */
  const [minimised, setMinimised] = useState(false);
  const [csvChoice, setCsvChoice] = useState<{ mode: 'XY' | 'WKT'; x?: string; y?: string; wkt?: string }>({ mode: 'XY' });

  const close = () => { onPreview(null); onClose(); };
  const fail = (e: unknown) => { setBusy(null); setErr(e instanceof ImportError || e instanceof ZipError ? e.message : e instanceof Error ? `The file could not be read: ${e.message}` : 'The file could not be read.'); };

  const enterLayer = (layer: ParsedLayer, file: File, bytes: Uint8Array) => {
    setStage({ s: 'layer', layer, file, bytes });
    setWkid(layer.crs.state === 'IDENTIFIED' ? layer.crs.wkid : null);
    setCrsConfirmed(false);
    setMapping(suggestMapping(layer));
    setName(layer.layerName || file.name.replace(/\.[^.]+$/, ''));
    setPreviewed(false);
    onPreview(null);
    setBusy(null);
  };

  const onFile = async (file: File | undefined) => {
    setErr(null);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { setErr('Files over 50 MB are not accepted here. Connect the ArcGIS service instead, or split the layer.'); return; }
    setBusy('Reading the file in your browser…');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        const layers = shapefileLayers(listEntries(bytes).map((e) => e.name));
        if (layers.length === 0) throw new ImportError('The zip contains no .shp file. Zip the .shp, .shx, .dbf and .prj together.');
        if (layers.length > 1) { setStage({ s: 'choose-layer', bytes, file, kind: 'zip', layers }); setBusy(null); return; }
        enterLayer(await readShapefileZip(bytes), file, bytes);
      } else if (lower.endsWith('.gpkg')) {
        const r = await readGpkg(bytes);
        if (!r.parsed) { setStage({ s: 'choose-layer', bytes, file, kind: 'gpkg', layers: r.layers }); setBusy(null); return; }
        enterLayer(r.parsed, file, bytes);
      } else if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
        const table = parseCsvText(new TextDecoder().decode(bytes));
        const s = suggestCsvGeometry(table.header);
        setCsvChoice(s.mode === 'WKT' ? { mode: 'WKT', wkt: s.wkt } : { mode: 'XY', x: s.x, y: s.y });
        setStage({ s: 'csv-geometry', table, file, bytes });
        setBusy(null);
      } else if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
        enterLayer(readGeoJson(new TextDecoder().decode(bytes), file.name.replace(/\.[^.]+$/, '')), file, bytes);
      } else throw new ImportError('Choose a zipped shapefile (.zip), GeoPackage (.gpkg), GeoJSON (.geojson/.json) or CSV (.csv).');
    } catch (e) { fail(e); }
  };

  const layer = stage.s === 'layer' ? stage.layer : null;
  const problems = useMemo(() => (layer ? mappingProblems(layer, mapping) : []), [layer, mapping]);
  const plausible = useMemo(() => {
    if (!layer || !wkid) return null;
    const info = classifyWkid(wkid)!;
    return layer.features.slice(0, 200).every((f) => plausibleForProjected(info, f.geometry))
      && (info.kind === 'PROJECTED' || layer.features.slice(0, 200).every((f) => {
        const ok = { v: true };
        mapPositions(f.geometry, (p) => { if (!(p[0] >= 96 && p[0] <= 169 && p[1] >= -56 && p[1] <= -8)) ok.v = false; return p; });
        return ok.v;
      }));
  }, [layer, wkid]);
  const flagTotals = useMemo(() => {
    const t: Partial<Record<ValidationFlag, number>> = {};
    for (const f of layer?.features ?? []) for (const fl of validationFlags(f.geometry)) t[fl] = (t[fl] ?? 0) + 1;
    return t;
  }, [layer]);

  const setField = (source: string, patch: Partial<FieldMapping>) => {
    setMapping((m) => m.map((x) => {
      if (patch.role && x.source !== source && x.role === patch.role) return { ...x, role: null };    // one field per role
      return x.source === source ? { ...x, ...patch, ...(patch.action === 'IGNORE' ? { role: null } : {}) } : x;
    }));
    setPreviewed(false);
  };

  const preview = () => {
    if (!layer || !wkid) return;
    try { onPreview(previewOf(layer, wkid)); setPreviewed(true); setMinimised(true); } catch (e) { fail(e); }
  };

  const commit = async () => {
    if (stage.s !== 'layer' || !wkid) return;
    setErr(null);
    setBusy('Fingerprinting the file…');
    try {
      const sha = await sha256HexOf(stage.bytes);
      const body = buildUploadRequest(stage.layer, { declaredWkid: wkid, fromFileMetadata: stage.layer.crs.state === 'IDENTIFIED' && stage.layer.crs.wkid === wkid,
        mapping, displayName: name }, { name: stage.file.name, bytes: stage.bytes.length, sha256: sha });
      if (requestBytes(body) > MAX_REQUEST_BYTES) {
        throw new ImportError('This layer is larger than one upload accepts (about 1 MB after conversion). Ignore fields you do not need, split the layer, or connect the ArcGIS service instead.');
      }
      setBusy('Checking and storing on the server…');
      await apiPost('/api/institution/connections/geojson', body);
      setBusy(null);
      onPreview(null);
      onImported();
    } catch (e) { setBusy(null); setErr(e instanceof ImportError ? e.message : explain(e)); }
  };

  const sample = (field: string) => {
    const v = layer?.features.find((f) => f.properties[field] !== null && f.properties[field] !== undefined)?.properties[field];
    return v === undefined ? '—' : String(v).slice(0, 40);
  };

  if (minimised && stage.s === 'layer' && layer) {
    const flagged = Object.values(flagTotals).reduce((n, v) => n + (v ?? 0), 0);
    return (
      <div className="ws-previewbar" role="dialog" aria-labelledby="ws-preview-title">
        <strong id="ws-preview-title">Preview: {layer.features.length} feature{layer.features.length === 1 ? '' : 's'} from “{layer.layerName}”, not yet stored</strong>
        <span className="ws-note">Orange outlines on the map, converted from {crsLabel(wkid!)} exactly as they will be stored{flagged ? `; red outlines have geometry problems (${flagged})` : ''}. Check them against the PLM25 reference and your imagery.</span>
        <span className="ws-actions">
          <button className="ws-btn ws-btn-primary" onClick={() => void commit()} disabled={problems.length > 0 || !!busy}>Import privately</button>
          <button className="ws-btn ws-btn-quiet" onClick={() => setMinimised(false)}>Back to details</button>
          <button className="ws-link" onClick={close}>Cancel</button>
        </span>
        {busy && <span className="ws-note" role="status">{busy}</span>}
        {err && <span className="ws-error" role="alert">{err}</span>}
      </div>
    );
  }

  return (
    <div className="ws-modal" role="dialog" aria-modal="true" aria-labelledby="ws-import-title">
      <div className="ws-modal-card">
        <button className="ws-close" onClick={close} aria-label="Close import">×</button>
        <h2 id="ws-import-title">Import a layer from a file</h2>
        <p className="ws-note">Private to your organisation. Nothing is published, and nothing is stored until you choose <strong>Import</strong>. Your file stays on your computer; Substriva keeps the features you choose, a fingerprint of the file and a record of every choice below.</p>

        {stage.s === 'pick' && (
          <label className="ws-drop">
            <input type="file" accept=".zip,.gpkg,.geojson,.json,.csv,.txt" onChange={(e) => void onFile(e.target.files?.[0])} />
            <strong>Choose a file</strong>
            <span>Zipped shapefile (.shp + .dbf + .prj) · GeoPackage · GeoJSON · CSV with coordinates or WKT</span>
            <span>GDA2020 or GDA94: geographic, MGA zones, Vicgrid. Also WGS 84 and Web Mercator.</span>
          </label>
        )}

        {stage.s === 'choose-layer' && (
          <section className="ws-block">
            <h4>{stage.file.name} holds {stage.layers.length} layers. Which one?</h4>
            {stage.layers.map((l) => (
              <button key={l} className="ws-btn ws-btn-row" onClick={async () => {
                setBusy('Reading the layer…');
                try {
                  if (stage.kind === 'zip') enterLayer(await readShapefileZip(stage.bytes, l), stage.file, stage.bytes);
                  else { const r = await readGpkg(stage.bytes, l); if (r.parsed) enterLayer(r.parsed, stage.file, stage.bytes); }
                } catch (e) { fail(e); }
              }}>{l}</button>
            ))}
          </section>
        )}

        {stage.s === 'csv-geometry' && (
          <section className="ws-block ws-form">
            <h4>Where are the coordinates in {stage.file.name}?</h4>
            <div className="ws-tabs">
              <button type="button" className={csvChoice.mode === 'XY' ? 'is-on' : ''} onClick={() => setCsvChoice({ ...csvChoice, mode: 'XY' })}>Two columns (x / y)</button>
              <button type="button" className={csvChoice.mode === 'WKT' ? 'is-on' : ''} onClick={() => setCsvChoice({ ...csvChoice, mode: 'WKT' })}>One WKT column</button>
            </div>
            {csvChoice.mode === 'XY' ? (
              <>
                <label>Longitude or easting column <select value={csvChoice.x ?? ''} onChange={(e) => setCsvChoice({ ...csvChoice, x: e.target.value })}><option value="">Choose…</option>{stage.table.header.map((h) => <option key={h}>{h}</option>)}</select></label>
                <label>Latitude or northing column <select value={csvChoice.y ?? ''} onChange={(e) => setCsvChoice({ ...csvChoice, y: e.target.value })}><option value="">Choose…</option>{stage.table.header.map((h) => <option key={h}>{h}</option>)}</select></label>
              </>
            ) : (
              <label>WKT column <select value={csvChoice.wkt ?? ''} onChange={(e) => setCsvChoice({ ...csvChoice, wkt: e.target.value })}><option value="">Choose…</option>{stage.table.header.map((h) => <option key={h}>{h}</option>)}</select></label>
            )}
            <button className="ws-btn" onClick={() => { try { enterLayer(csvToLayer(stage.table, csvChoice, stage.file.name.replace(/\.[^.]+$/, '')), stage.file, stage.bytes); } catch (e) { fail(e); } }}>Continue</button>
          </section>
        )}

        {stage.s === 'layer' && layer && (
          <>
            <section className="ws-block">
              <h4>1 · {layer.format === 'SHAPEFILE' ? 'Shapefile' : layer.format === 'GEOPACKAGE' ? 'GeoPackage' : layer.format === 'CSV' ? 'CSV' : 'GeoJSON'} “{layer.layerName}”</h4>
              <p>{layer.features.length} feature{layer.features.length === 1 ? '' : 's'} read{layer.skipped.length ? `, ${layer.skipped.length} not readable (listed below)` : ''}.</p>
              {layer.warnings.map((w) => <p key={w} className="ws-note">{w}</p>)}
              {layer.skipped.length > 0 && (
                <details><summary className="ws-warn">{layer.skipped.length} record{layer.skipped.length === 1 ? '' : 's'} will not be imported — see why</summary>
                  <ul className="ws-list">{layer.skipped.slice(0, 50).map((s) => <li key={s.index}>Record {s.index + 1}: {s.reason}</li>)}</ul>
                  {layer.skipped.length > 50 && <p className="ws-note">…and {layer.skipped.length - 50} more. All are recorded with the import.</p>}
                </details>
              )}
            </section>

            <section className="ws-block ws-form">
              <h4>2 · Coordinate system</h4>
              {layer.crs.state === 'IDENTIFIED'
                ? <p>The file declares <strong>{crsLabel(layer.crs.wkid)}</strong> <span className="ws-note">({layer.crs.name}; from {layer.crs.basis.replaceAll('_', ' ').toLowerCase()})</span>. Confirm it matches what you know about this data.</p>
                : <p className="ws-warn"><strong>Substriva cannot tell the coordinate system from this file.</strong> {layer.crs.reason} Choose it below; a wrong choice can move features by kilometres or by about 1.8 m (GDA94 vs GDA2020).</p>}
              <label>The file's coordinate system
                <select value={wkid ?? ''} onChange={(e) => { setWkid(e.target.value ? Number(e.target.value) : null); setCrsConfirmed(false); setPreviewed(false); }}>
                  <option value="">Choose…</option>
                  <optgroup label="Common in Victoria">{VICTORIAN_UPLOAD_WKIDS.map((w) => <option key={w} value={w}>{crsLabel(w)}</option>)}</optgroup>
                  <optgroup label="Other supported">{DECLARABLE_UPLOAD_WKIDS.filter((w) => !VICTORIAN_UPLOAD_WKIDS.includes(w)).map((w) => <option key={w} value={w}>{crsLabel(w)}</option>)}</optgroup>
                </select>
              </label>
              {wkid && plausible === false && <p className="ws-error">These coordinates cannot be {crsLabel(wkid)}. Check the coordinate system before continuing.</p>}
              {wkid && plausible && (
                <label className="ws-check"><input type="checkbox" checked={crsConfirmed} onChange={(e) => setCrsConfirmed(e.target.checked)} />
                  <span>I confirm this layer is in {crsLabel(wkid)}.{layer.crs.state === 'IDENTIFIED' && layer.crs.wkid !== wkid ? ' (This differs from what the file declares.)' : ''}</span></label>
              )}
            </section>

            <section className="ws-block">
              <h4>3 · Your fields → Substriva</h4>
              <p className="ws-note">Every field is kept unless you choose to ignore it. Ignored fields are listed in the import record, so nothing disappears unnoticed. Suggestions are based on field names; check them.</p>
              <div className="ws-tablewrap">
                <table className="ws-table">
                  <thead><tr><th>Your field</th><th>Example</th><th>Keep?</th><th>Use in Substriva as</th></tr></thead>
                  <tbody>
                    {mapping.map((m) => (
                      <tr key={m.source}>
                        <td><code>{m.source}</code><small>{m.type}</small></td>
                        <td className="ws-sample">{sample(m.source)}</td>
                        <td><select aria-label={`Keep ${m.source}`} value={m.action} onChange={(e) => setField(m.source, { action: e.target.value as FieldMapping['action'] })}>
                          <option value="RETAIN">Keep</option><option value="IGNORE">Ignore deliberately</option></select></td>
                        <td><select aria-label={`Role of ${m.source}`} value={m.role ?? ''} disabled={m.action === 'IGNORE'} onChange={(e) => setField(m.source, { role: (e.target.value || null) as FieldRole | null })}>
                          <option value="">Source attribute only</option>
                          {(Object.keys(ROLE_LABEL) as FieldRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                        </select></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!mapping.some((m) => m.role === 'STABLE_ID') && <p className="ws-warn">No stable id chosen. Substriva will number features by row, so links to them cannot survive a re-import. Choose your asset id if the layer has one.</p>}
              {problems.map((p) => <p key={p} className="ws-error">{p}</p>)}
            </section>

            <section className="ws-block">
              <h4>4 · Check before importing</h4>
              {Object.keys(flagTotals).length === 0 ? <p className="ws-ok">No geometry problems found.</p> : (
                <ul className="ws-list">{(Object.entries(flagTotals) as [ValidationFlag, number][]).map(([fl, n]) => (
                  <li key={fl} className={SERIOUS_FLAGS.includes(fl) ? 'ws-warn' : 'ws-note'}>{n} feature{n === 1 ? '' : 's'}: {FLAG_TEXT[fl]}</li>))}</ul>
              )}
              {Object.keys(flagTotals).length > 0 && <p className="ws-note">Problems are recorded with the features, not repaired. Fix them in your GIS and import again when you can.</p>}
              <label>Name in your layer list <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
              <p>
                <button className="ws-btn" onClick={preview} disabled={!wkid || !crsConfirmed || !plausible}>Preview on the map</button>{' '}
                {previewed && <span className="ws-note">Shown in orange. Compare it with the PLM25 reference and your imagery before importing.</span>}
              </p>
            </section>

            <p className="ws-actions">
              <button className="ws-btn ws-btn-primary" onClick={() => void commit()} disabled={!previewed || problems.length > 0 || !crsConfirmed || !!busy}>Import privately</button>{' '}
              <button className="ws-link" onClick={() => { setStage({ s: 'pick' }); onPreview(null); }}>Choose another file</button>
            </p>
          </>
        )}
        {busy && <p className="ws-note" role="status">{busy}</p>}
        {err && <p className="ws-error" role="alert">{err}</p>}
      </div>
    </div>
  );
}
