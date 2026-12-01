/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { apiGet, apiPost, explain, ApiError } from './api';
import type { FeaturePage, ParcelSearch, Selection, SourceFeature, Workspace as WorkspaceData } from './types';
import { ImportDialog, type PreviewCollection } from './ImportDialog';
import { ExportMenu, ReviewQueue } from './Contribute';
import { parseParcelQuery } from '../institution/parcels';
import { WorkspaceMap, MIN_FEATURE_ZOOM, type ConnectionStatus, type LayerState } from './WorkspaceMap';
import { ProvenancePanel } from './ProvenancePanel';
import { formatMetres, resolutionMessage, resolutionStatus } from '../spatial/resolution';
import { SubstrivaBrandLockup } from '../components/SubstrivaBrandLockup';
import '../styles/workspace.css';
import { parseCoordinates } from './search';

type Load = { state: 'loading' } | { state: 'error'; error: unknown } | { state: 'ok'; data: WorkspaceData };

function SignedOutOrRefused({ error }: { error: unknown }) {
  const code = error instanceof ApiError ? error.code : 'UNAVAILABLE';
  const ref = error instanceof ApiError && error.code === 'UNKNOWN_PRINCIPAL' ? error.identityReference : undefined;
  return (
    <main className="ws-refused">
      <SubstrivaBrandLockup compact showTagline={false} />
      <h1>Workspace unavailable</h1>
      <p>{explain(error)}</p>
      {ref && (
        <div className="ws-note ws-identity-ref">
          <p>Give Substriva this sign-in reference so your account can be linked. It identifies your sign-in, not your password, and is safe to share with Substriva.</p>
          <dl>
            <dt>Sign-in subject</dt><dd><code>{ref.subject}</code></dd>
            <dt>Issuer</dt><dd><code>{ref.issuer}</code></dd>
            {ref.email && <><dt>Email</dt><dd>{ref.email}</dd></>}
          </dl>
        </div>
      )}
      {code === 'UNKNOWN_PRINCIPAL' && (
        <div className="ws-note">
          <p>Signing in with a council or government email address does not, by itself, open a council workspace or give publishing authority. An administrator of your organisation, or Substriva with your organisation's written agreement, links each person to their organisation and role.</p>
          <p>While you wait, the <a href="/demo/sample-reserve">representative demonstration</a> shows the full workflow with synthetic data only. It is not an official council record and cannot publish anything.</p>
        </div>
      )}
      <p className="ws-note">Reference: {code}. No organisation data has been shown.</p>
      <p><a href="/land-managers">About Substriva for land managers</a> · <a href="/">Public site</a></p>
    </main>
  );
}

export function Workspace() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [layers, setLayers] = useState<LayerState | null>(null);
  const [view, setView] = useState<{ zoom: number; lat: number } | null>(null);
  const [connStatus, setConnStatus] = useState<Record<string, ConnectionStatus>>({});
  const [query, setQuery] = useState('');
  const [searchMsg, setSearchMsg] = useState<string | null>(null);
  const features = useRef<Record<string, SourceFeature[]>>({});
  const mapRef = useRef<L.Map | null>(null);
  const searchMarker = useRef<L.Layer | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewCollection | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [parcelGeom, setParcelGeom] = useState<GeoJSON.Geometry | null>(null);
  // First-run orientation: shown while the workspace is still empty. Nothing is written to browser storage
  // (the workspace keeps no organisation state in the browser), so dismissal lasts for this page load.
  const [orientationDismissed, setOrientationDismissed] = useState(false);
  const dismissOrientation = () => setOrientationDismissed(true);

  const refresh = useCallback(() => {
    apiGet<WorkspaceData>('/api/institution/workspace')
      .then((data) => {
        setLoad({ state: 'ok', data });
        setLayers((prev) => prev ?? {
          imageryId: data.imagery[0]?.id ?? null, imageryOpacity: 1,
          connections: Object.fromEntries(data.connections.map((c) => [c.id, true])),
          authority: Object.fromEntries(data.authority_layers.map((a) => [a.id, true])),
          sites: true,
        });
      })
      .catch((error) => setLoad({ state: 'error', error }));
  }, []);

  useEffect(() => {
    document.title = 'Workspace · Substriva';
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    refresh();
    return () => { meta.remove(); };
  }, [refresh]);

  const data = load.state === 'ok' ? load.data : null;
  const linkedKeys = useMemo(() => new Set((data?.sites ?? []).flatMap((s) => s.links.map((l) => `${l.connection_id}:${l.source_feature_id}`))), [data]);
  const imagery = data?.imagery.find((i) => i.id === layers?.imageryId) ?? null;
  const res = imagery && view ? resolutionMessage(resolutionStatus(view.zoom, view.lat, imagery.native_gsd_m, imagery.tile_max_zoom)) : null;

  if (load.state === 'loading') return <main className="ws-refused"><p>Opening your workspace…</p></main>;
  if (load.state === 'error') return <SignedOutOrRefused error={load.error} />;
  const ws = load.data;
  if (!layers) return null;

  const showParcels = (r: ParcelSearch, label: string) => {
    if (r.parcels.length === 0) { setParcelGeom(null); setSearchMsg(`No parcel found for ${label} in Vicmap Property.${r.rejected_geometries ? ` ${r.rejected_geometries} result(s) were refused because their coordinates were not valid GDA2020.` : ''}`); return; }
    const first = r.parcels[0];
    setParcelGeom(first.geometry);
    setSelection({ kind: 'parcel', parcel: first, search: r });
    setSearchMsg(`${r.parcels.length} parcel${r.parcels.length === 1 ? '' : 's'} from Vicmap Property${r.truncated ? ' (more exist; refine the search)' : ''}. Outlined in white. A parcel boundary is not a management boundary.`);
  };

  const parcelHere = async () => {
    const map = mapRef.current;
    if (!map) return;
    const c = map.getCenter();
    setSearchMsg('Looking up the parcel at the map centre…');
    try { showParcels(await apiGet<ParcelSearch>(`/api/institution/parcels/at?lon=${c.lng.toFixed(7)}&lat=${c.lat.toFixed(7)}`), 'the map centre'); }
    catch (err) {
      if (err instanceof ApiError && err.code === 'PARCEL_SEARCH_NOT_ENABLED') {
        setSearchMsg('Parcel lookup is not enabled for this workspace.');
      } else {
        setSearchMsg(explain(err));
      }
    }
  };

  const onSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const map = mapRef.current;
    if (!map || !query.trim()) return;
    searchMarker.current?.remove();
    const coords = parseCoordinates(query);
    if (coords) {
      map.setView(coords, Math.max(map.getZoom(), 19));
      searchMarker.current = L.circleMarker(coords, { radius: 7, color: '#fff', weight: 2 }).addTo(map);
      setSearchMsg(`Centred on ${coords[0].toFixed(6)}, ${coords[1].toFixed(6)} (as typed; datum not stated)`);
      return;
    }
    if (parseParcelQuery(query)) {
      setSearchMsg('Searching Vicmap Property…');
      try { showParcels(await apiGet<ParcelSearch>(`/api/institution/parcels?q=${encodeURIComponent(query)}`), query.trim()); }
      catch (err) { setSearchMsg(explain(err)); }
      return;
    }
    const q = query.trim().toLowerCase();
    const site = ws.sites.find((s) => s.name.toLowerCase().includes(q) || s.slug.includes(q));
    if (site) {
      const linked = Object.values(features.current).flat().find((f) => site.links.some((l) => l.connection_id === f.substriva.connection_id && l.source_feature_id === f.substriva.source_feature_id));
      const geom = site.geometries[0]?.geojson ?? linked?.geometry;
      setSelection({ kind: 'site', site, geometry: site.geometries[0] ?? null });
      if (geom) { map.fitBounds(L.geoJSON(geom as GeoJSON.Geometry).getBounds(), { maxZoom: 21, padding: [40, 40] }); setSearchMsg(`Managed area: ${site.name}`); return; }
      setSearchMsg(`${site.name} is linked to council features not currently loaded. Zoom to the pilot area to load them.`);
      return;
    }
    for (const conn of ws.connections) {
      const hit = (features.current[conn.id] ?? []).find((f) => Object.values(f.properties).some((v) => typeof v === 'string' && v.toLowerCase().includes(q)));
      if (hit) {
        map.fitBounds(L.geoJSON(hit.geometry as GeoJSON.Geometry).getBounds(), { maxZoom: 21, padding: [40, 40] });
        setSelection({ kind: 'council', feature: hit, connection: conn });
        setSearchMsg(`Found in ${conn.display_name} (features currently loaded)`);
        return;
      }
    }
    if (/\d/.test(q) && /[a-z]{3}/.test(q)) {
      try {
        const r = await apiGet<{ addresses: { address: string; point: [number, number] }[]; note: string }>(`/api/institution/addresses?q=${encodeURIComponent(query)}`);
        const a = r.addresses[0];
        if (a) {
          map.setView([a.point[1], a.point[0]], 19);
          searchMarker.current = L.circleMarker([a.point[1], a.point[0]], { radius: 7, color: '#fff', weight: 2 }).addTo(map);
          setSearchMsg(`${a.address} (Vicmap Address point). ${r.note}`);
          return;
        }
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ADDRESS_SEARCH_NOT_ENABLED') {
          setSearchMsg('Address search is not switched on yet. Search by SPI (12\\LP12345), lot on plan (Lot 12 LP12345), a managed area or coordinates, or use “Parcel here”.');
          return;
        }
      }
    }
    setSearchMsg('No match among parcels, managed areas, loaded council features or coordinates.');
  };

  const can = (c: string) => ws.user.capabilities.includes(c);

  return (
    <div className="ws">
      {(ws.deployment.environment === 'staging' || ws.deployment.environment === 'local') && (
        <div className="ws-staging-banner" role="note">REPRESENTATIVE DEMONSTRATION — NOT AN OFFICIAL COUNCIL RECORD · {ws.deployment.environment.toUpperCase()} deployment ({ws.deployment.build_ref}). Not for operational decisions.</div>
      )}
      <header className="ws-top">
        <a className="ws-brand" href="/" aria-label="Substriva public site"><SubstrivaBrandLockup compact showTagline={false} /></a>
        <div className="ws-org">
          <strong>{ws.organisation.name}</strong>
          <span>{ws.pilot ? `Pilot: ${ws.pilot.name}` : 'No pilot area configured'}</span>
        </div>
        <form className="ws-search" onSubmit={(e) => void onSearch(e)} role="search">
          <input value={query} onChange={(e) => { setQuery(e.target.value); setSearchMsg(null); }} placeholder="SPI, Lot 12 LP12345, managed area, feature or -37.78, 145.21" aria-label="Search parcels, managed areas, features or coordinates" />
          <button className="ws-btn" type="submit">Find</button>
        </form>
        <div className="ws-user">
          <span>{ws.user.email ?? ws.user.user_id}</span>
          <span className="ws-role">{ws.user.role.replace('_', ' ')}{ws.user.can_publish ? ' · publisher' : ''}</span>
          <a href="/cdn-cgi/access/logout">Sign out</a>
        </div>
      </header>
      <nav className="ws-toolbar" aria-label="Workspace actions">
        {can('MANAGE_SOURCES') && <button className="ws-btn ws-btn-quiet" onClick={() => setImportOpen(true)}>Import a file</button>}
        {can('EXPORT') && <ExportMenu />}
        <button className="ws-btn ws-btn-quiet" aria-pressed={queueOpen} onClick={() => setQueueOpen(!queueOpen)}>Records and review</button>
        <button className="ws-btn ws-btn-quiet" onClick={() => void parcelHere()}>Parcel at map centre</button>
        {parcelGeom && <button className="ws-link" onClick={() => { setParcelGeom(null); setSelection(null); }}>Clear parcel</button>}
        <span className="ws-toolbar-note">Private to {ws.organisation.name}. Nothing here is public unless your publisher publishes it.</span>
      </nav>
      {searchMsg && <div className="ws-searchmsg" role="status">{searchMsg}</div>}

      <div className="ws-body">
        <aside className="ws-layers" aria-label="Layers and sources">
          <section>
            <h3>Imagery</h3>
            {ws.imagery_status === 'NO_PROVIDER_SELECTED' && <p className="ws-note ws-imagery-status"><strong>No imagery provider has been selected for {ws.organisation.name} yet.</strong> Nothing on this map is production imagery. Substriva connects your licensed imagery once the provider and licence basis are confirmed.</p>}
            {ws.imagery_status === 'NO_USABLE_SOURCE' && <p className="ws-warn ws-imagery-status"><strong>No imagery source is usable.</strong> A source is registered but cannot be shown (reasons below). Nothing on this map is production imagery.</p>}
            {ws.imagery_status === 'TEST_FIXTURE_ONLY' && <p className="ws-warn ws-imagery-status"><strong>Synthetic test imagery only.</strong> No real provider is connected. These tiles are generated for testing and are not a capture of the ground.</p>}
            {ws.imagery.map((i) => (
              <label key={i.id} className="ws-radio">
                <input type="radio" name="imagery" checked={layers.imageryId === i.id} onChange={() => setLayers({ ...layers, imageryId: i.id })} />
                <span>{i.label}{i.test_fixture && <em className="ws-chip ws-chip-warn">TEST</em>}<small>{i.provider} · {i.native_gsd_m ? `${formatMetres(i.native_gsd_m)}/px` : 'resolution not stated'}</small></span>
              </label>
            ))}
            {ws.imagery.length > 0 && <label className="ws-radio"><input type="radio" name="imagery" checked={layers.imageryId === null} onChange={() => setLayers({ ...layers, imageryId: null })} /><span>None</span></label>}
            {ws.imagery_unavailable.map((u) => <p key={u.id} className="ws-warn">{u.label}: unavailable ({u.reason})</p>)}
            {imagery && <label className="ws-opacity">Opacity <input type="range" min={0.2} max={1} step={0.1} value={layers.imageryOpacity} onChange={(e) => setLayers({ ...layers, imageryOpacity: Number(e.target.value) })} /></label>}
          </section>
          <section>
            <h3>Your GIS <small>read-only</small></h3>
            {ws.connections.length === 0 && <p className="ws-note">No council GIS source connected yet.</p>}
            {ws.connections.map((c) => (
              <label key={c.id} className="ws-check">
                <input type="checkbox" checked={layers.connections[c.id] ?? false} onChange={(e) => setLayers({ ...layers, connections: { ...layers.connections, [c.id]: e.target.checked } })} />
                <span><i className="ws-key ws-key-council" />{c.display_name}
                  <small>{c.source_crs} · {c.transform_method.replaceAll('_', ' ').toLowerCase()}</small>
                  <small className={connStatus[c.id]?.state === 'error' ? 'ws-error' : ''}>{connStatus[c.id]?.message ?? ''}</small></span>
              </label>
            ))}
            {can('MANAGE_SOURCES') && <AddSource onAdded={refresh} onImport={() => setImportOpen(true)} />}
          </section>
          <section>
            <h3>Authority</h3>
            {ws.authority_layers.map((a) => (
              <label key={a.id} className="ws-check">
                <input type="checkbox" checked={layers.authority[a.id] ?? false} onChange={(e) => setLayers({ ...layers, authority: { ...layers.authority, [a.id]: e.target.checked } })} />
                <span><i className="ws-key ws-key-authority" />{a.label}<small>{a.source_scale} · {a.custodian}</small></span>
              </label>
            ))}
          </section>
          <section>
            <h3>Substriva</h3>
            <label className="ws-check"><input type="checkbox" checked={layers.sites} onChange={(e) => setLayers({ ...layers, sites: e.target.checked })} />
              <span><i className="ws-key ws-key-linked" />Managed areas ({ws.sites.length})<small>{ws.sites.reduce((n, s) => n + s.links.length, 0)} linked to council features</small></span></label>
            <p className="ws-note ws-disabled"><i className="ws-key ws-key-public" />Public generalised view (±25 m squares) is not shown here. It is a public representation, never an operational layer.</p>
          </section>
        </aside>

        <main className="ws-mapwrap">
          <WorkspaceMap
            bbox={ws.pilot?.bbox ?? null} imagery={ws.imagery} connections={ws.connections} authority={ws.authority_layers}
            sites={ws.sites} layers={layers} linkedKeys={linkedKeys} mapRef={mapRef}
            onSelect={setSelection}
            onView={(zoom, lat) => setView({ zoom, lat })}
            onConnectionStatus={(id, s) => setConnStatus((prev) => ({ ...prev, [id]: s }))}
            onFeatures={(id, f) => { features.current[id] = f; }}
            preview={preview as GeoJSON.FeatureCollection | null} parcel={parcelGeom}
          />
          {!orientationDismissed && ws.connections.length === 0 && ws.sites.length === 0 && (
            <div className="ws-orient" role="dialog" aria-labelledby="ws-orient-title">
              <h2 id="ws-orient-title">Your workspace</h2>
              <ul>
                <li><strong>Alongside your GIS, not instead of it.</strong> Your layers stay in your GIS; Substriva reads them (read-only) or keeps a copy you import, and adds who-recorded-what, sources and what is not known.</li>
                <li><strong>Private by default.</strong> Imports and records are visible only to {ws.organisation.name}. Publication needs a reviewer and a separate publisher.</li>
                <li><strong>Unknown stays unknown.</strong> No record means no current evidence on record, never “untreated” or “safe”.</li>
                <li><strong>Take it with you.</strong> Export everything as GeoPackage, GeoJSON or CSV at any time.</li>
              </ul>
              <p className="ws-note">Start by importing a layer, connecting an ArcGIS layer, or searching an SPI.</p>
              <button className="ws-btn" onClick={dismissOrientation}>Got it</button>
            </div>
          )}
          {res && res.tone !== 'ok' && <div className={`ws-overzoom ws-overzoom-${res.tone}`} role="alert">{res.text}</div>}
          <footer className="ws-imagery-strip" aria-live="polite">
            {imagery ? (
              <>
                <strong>{imagery.provider}</strong>
                <span>Captured {imagery.capture_date ?? 'date not stated'}{imagery.capture_date_basis !== 'NOT_STATED' ? ` (${imagery.capture_date_basis.replaceAll('_', ' ').toLowerCase()})` : ''}</span>
                <span>Native {imagery.native_gsd_m ? `${formatMetres(imagery.native_gsd_m)}/px` : 'resolution not stated'}</span>
                <span>Accuracy {imagery.positional_accuracy_m ? `±${formatMetres(imagery.positional_accuracy_m)}${imagery.accuracy_basis ? ` (${imagery.accuracy_basis})` : ''}` : 'not stated'}</span>
                <span>{imagery.horizontal_datum ?? 'datum not stated'}</span>
                {res && <span className={`ws-res ws-res-${res.tone}`}>{res.text}</span>}
                {imagery.test_fixture && <span className="ws-chip ws-chip-warn">SYNTHETIC TEST IMAGERY</span>}
              </>
            ) : <span>No imagery shown. Geometry is drawn on a plain background.</span>}
            {view && <span className="ws-zoom">zoom {view.zoom}{view.zoom < MIN_FEATURE_ZOOM ? ` · council features load from zoom ${MIN_FEATURE_ZOOM}` : ''}</span>}
          </footer>
        </main>

        {queueOpen
          ? <ReviewQueue workspace={ws} onClose={() => setQueueOpen(false)} onChanged={refresh} />
          : <ProvenancePanel selection={selection} workspace={ws} onClose={() => { setSelection(null); setParcelGeom(null); }} onChanged={() => { setSelection(null); refresh(); }} />}
      </div>
      {importOpen && <ImportDialog onClose={() => setImportOpen(false)} onPreview={setPreview} onImported={() => { setImportOpen(false); refresh(); setSearchMsg('Layer imported privately. Turn it on under “Your GIS”.'); }} />}
    </div>
  );
}

function AddSource({ onAdded, onImport }: { onAdded: () => void; onImport: () => void }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  if (!open) return <><button className="ws-link" onClick={() => setOpen(true)}>+ Connect an ArcGIS layer</button><br /><button className="ws-link" onClick={onImport}>+ Import a file (Shapefile, GeoPackage, GeoJSON, CSV)</button></>;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('Checking the source…');
    try {
      await apiPost('/api/institution/connections/arcgis', { url, display_name: name });
      setMsg(null); setOpen(false); onAdded();
    } catch (err) { setMsg(explain(err)); }
  };
  return (
    <form className="ws-form" onSubmit={submit}>
      <label>ArcGIS layer URL <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://gis.council.vic.gov.au/arcgis/rest/services/Parks/FeatureServer/3" required /></label>
      <label>Display name <input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <p className="ws-note">Read-only. Substriva never writes to your GIS. Only hosts Substriva has approved with your organisation can be connected; the layer must declare its coordinate system.</p>
      <button className="ws-btn" type="submit">Connect</button> <button type="button" className="ws-link" onClick={() => setOpen(false)}>Cancel</button>
      {msg && <p className="ws-note" role="status">{msg}</p>}
    </form>
  );
}

export type { FeaturePage };
