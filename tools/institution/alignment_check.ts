/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Alignment / CRS acceptance check, run WITH the council GIS officer (docs/pilot/ALIGNMENT_ACCEPTANCE_PROCEDURE.md).
 *
 * For each control feature it fetches the council's own geometry three ways, read-only (GET), and compares:
 *   N  native     the layer's declared CRS (e.g. MGA2020 zone 55 metres, or GDA94)            -> source truth
 *   S  server     outSR=7844: the council server's own GDA2020 output                         -> what a GIS client sees
 *   P  path       the Substriva path: outSR=7844 for GDA2020 sources (projection only),
 *                 outSR=4283 + EPSG:8048 for GDA94 sources                                    -> what Substriva stores
 *   I  independent N converted here by an independent Transverse Mercator (MGA sources)       -> check on S and P
 *   W  workspace  optional: the features JSON exported from the Substriva workspace           -> what the officer saw
 *
 * Every difference is REPORTED in metres. Nothing is corrected, averaged or snapped. A comparison that cannot be
 * made (e.g. a VicGrid source, which this tool does not project) is reported as NOT CHECKED, never as a pass.
 * Position against IMAGERY is judged by the officer at native zoom and recorded in the report template; this tool
 * does not claim imagery alignment.
 */
import { classifyWkid, gda94ToGda2020, requestCrsFor, type CrsInfo } from '../../src/spatial/crs';
import { esriToGeoJson, type Geometry } from '../../src/spatial/geometry';
import { metresBetween, mgaToGeographic, mgaZone } from '../../src/spatial/tm';

export type Fetcher = (url: string) => Promise<Response>;
type Pos = [number, number];

export interface FeatureComparison {
  id: string;
  vertices: number;
  comparisons: { name: string; between: string; max_m: number | null; mean_m: number | null; verdict: 'WITHIN_TOLERANCE' | 'REVIEW' | 'NOT_CHECKED'; note: string }[];
}
export interface AlignmentReport {
  layer_url: string; declared_wkid: number | null; declared_crs: string; datum: string | null; substriva_method: string;
  tolerance_m: number; features: FeatureComparison[]; notes: string[]; generated_at: string;
}

function positions(g: Geometry | null): Pos[] {
  if (!g) return [];
  const c = (g as { coordinates: unknown }).coordinates;
  const out: Pos[] = [];
  const walk = (v: unknown) => { if (Array.isArray(v) && typeof v[0] === 'number') out.push([v[0] as number, v[1] as number]); else if (Array.isArray(v)) v.forEach(walk); };
  walk(c);
  return out;
}

function compare(a: Pos[], b: Pos[], tol: number, name: string, between: string, note = ''): FeatureComparison['comparisons'][number] {
  if (a.length === 0 || b.length === 0) return { name, between, max_m: null, mean_m: null, verdict: 'NOT_CHECKED', note: note || 'one side has no geometry' };
  if (a.length !== b.length) return { name, between, max_m: null, mean_m: null, verdict: 'REVIEW', note: `vertex counts differ (${a.length} vs ${b.length}): the shapes are not the same geometry` };
  const d = a.map((p, i) => metresBetween(p, b[i]));
  const max = Math.max(...d);
  const mean = d.reduce((s, x) => s + x, 0) / d.length;
  return { name, between, max_m: max, mean_m: mean, verdict: max <= tol ? 'WITHIN_TOLERANCE' : 'REVIEW', note };
}

async function getJson(fetcher: Fetcher, url: string): Promise<Record<string, unknown>> {
  const r = await fetcher(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).hostname}`);
  const j = (await r.json()) as Record<string, unknown>;
  if (j.error) throw new Error(`service error ${(j.error as { code?: unknown }).code ?? ''} from ${new URL(url).hostname}`);
  return j;
}

export async function runAlignmentCheck(opts: { layerUrl: string; ids: string[]; fetcher: Fetcher; token?: string | null; toleranceM: number;
                                                workspaceFeatures?: { features: { substriva?: { source_feature_id: string }; geometry: Geometry }[] } | null; now?: string }): Promise<AlignmentReport> {
  const tok = opts.token ? `&token=${encodeURIComponent(opts.token)}` : '';
  const meta = await getJson(opts.fetcher, `${opts.layerUrl}?f=json${tok}`);
  const sr = ((meta.extent as { spatialReference?: { wkid?: number; latestWkid?: number } })?.spatialReference) ?? {};
  const wkid = (sr.latestWkid ?? sr.wkid ?? null) as number | null;
  const crs: CrsInfo | null = classifyWkid(wkid);
  const notes: string[] = [];
  if (!crs) notes.push(`The layer declares wkid ${wkid ?? 'none'}, which Substriva does not recognise. Substriva refuses such a layer rather than guess; nothing below is a GDA2020 claim.`);
  const plan = crs ? requestCrsFor(crs) : null;
  const query = async (outSR: number) => {
    const j = await getJson(opts.fetcher, `${opts.layerUrl}/query?f=json&objectIds=${opts.ids.join(',')}&outFields=${encodeURIComponent(String(meta.objectIdField ?? 'OBJECTID'))}&returnGeometry=true&outSR=${outSR}${tok}`);
    const got = (j.spatialReference as { wkid?: number; latestWkid?: number } | undefined) ?? {};
    const returned = classifyWkid(got.latestWkid ?? got.wkid ?? null)?.wkid ?? null;
    const byId = new Map<string, Pos[]>();
    for (const f of (j.features as { attributes: Record<string, unknown>; geometry: unknown }[]) ?? []) {
      byId.set(String(f.attributes[String(meta.objectIdField ?? 'OBJECTID')]), positions(esriToGeoJson(f.geometry)));
    }
    return { byId, returned };
  };
  const zone = wkid ? mgaZone(wkid) : null;
  const native = crs ? await query(crs.wkid) : null;
  const server = crs && crs.datum !== 'WGS84_UNSPECIFIED_REALISATION' ? await query(7844) : null;
  const path = plan ? (plan.requestWkid === 7844 && server ? server : await query(plan.requestWkid)) : null;
  if (server && server.returned !== 7844) notes.push(`The server answered outSR=7844 with wkid ${server.returned}: its GDA2020 output cannot be used.`);
  if (crs?.datum === 'GDA94') notes.push('GDA94 source. Substriva applies EPSG:8048 (7-parameter conformal). It does not model local GDA94 network distortion (NSW reports up to 0.3 m). If the council server output (S) differs from the Substriva path (P) by decimetres, the two are using different transformations: decide with the officer which is authoritative; do not average.');
  if (crs?.datum === 'WGS84_UNSPECIFIED_REALISATION') notes.push('WGS 84 (realisation not stated): about 3 m. Substriva stores it as EPSG:4326 and never calls it GDA2020.');
  if (crs && !zone && crs.kind === 'PROJECTED') notes.push(`${crs.label}: this tool has no independent projection for it, so the independent check is NOT CHECKED (server projection is trusted as stated).`);

  const wsById = new Map<string, Pos[]>();
  for (const f of opts.workspaceFeatures?.features ?? []) if (f.substriva?.source_feature_id) wsById.set(f.substriva.source_feature_id, positions(f.geometry));

  const features: FeatureComparison[] = [];
  for (const id of opts.ids) {
    const n = native?.byId.get(id) ?? [];
    const s = server?.byId.get(id) ?? [];
    let p = path?.byId.get(id) ?? [];
    if (crs?.datum === 'GDA94') p = p.map(([x, y]) => gda94ToGda2020(x, y));
    // Independent: native MGA metres -> geographic on the same datum (then EPSG:8048 for GDA94).
    let ind: Pos[] = [];
    if (zone && n.length) {
      ind = n.map(([e, nn]) => mgaToGeographic(e, nn, zone));
      if (crs?.datum === 'GDA94') ind = ind.map(([x, y]) => gda94ToGda2020(x, y));
    } else if (crs?.kind === 'GEOGRAPHIC' && n.length) {
      ind = crs.datum === 'GDA94' ? n.map(([x, y]) => gda94ToGda2020(x, y)) : n;
    }
    const tol = opts.toleranceM;
    const comps: FeatureComparison['comparisons'] = [
      zone || crs?.kind === 'GEOGRAPHIC'
        ? compare(ind, p, tol, 'Substriva path vs independent conversion of the native coordinates', 'P vs I', 'expected ~0: both start from the council\'s own coordinates')
        : { name: 'Substriva path vs independent conversion', between: 'P vs I', max_m: null, mean_m: null, verdict: 'NOT_CHECKED', note: 'no independent projection for this CRS' },
      server ? compare(s, p, tol, 'Council server GDA2020 output vs Substriva path', 'S vs P',
        crs?.datum === 'GDA94' ? 'non-zero means the server and Substriva use different GDA94->GDA2020 transformations' : 'expected ~0 for GDA2020 sources')
        : { name: 'Council server GDA2020 output vs Substriva path', between: 'S vs P', max_m: null, mean_m: null, verdict: 'NOT_CHECKED', note: 'no GDA2020 output requested for this datum' },
    ];
    if (opts.workspaceFeatures) comps.push(compare(wsById.get(id) ?? [], p, Math.min(tol, 0.005), 'Workspace export vs Substriva path', 'W vs P', 'what the officer saw in Substriva; expected identical (mm)'));
    features.push({ id, vertices: n.length, comparisons: comps });
  }
  return { layer_url: opts.layerUrl, declared_wkid: wkid, declared_crs: crs?.label ?? 'UNRECOGNISED', datum: crs?.datum ?? null,
           substriva_method: plan?.method ?? 'REFUSED', tolerance_m: opts.toleranceM, features, notes, generated_at: opts.now ?? new Date().toISOString() };
}

const fmt = (m: number | null) => (m === null ? 'n/a' : m < 0.01 ? `${(m * 1000).toFixed(1)} mm` : `${m.toFixed(3)} m`);

export function alignmentMarkdown(r: AlignmentReport): string {
  const lines = [
    '# Substriva alignment / CRS acceptance - numeric section', '',
    `Generated ${r.generated_at} by tools/institution/alignment_check.ts (read-only GET requests to the council layer).`, '',
    '| | |', '| --- | --- |',
    `| Layer | ${r.layer_url} |`, `| Declared CRS | ${r.declared_crs} (wkid ${r.declared_wkid ?? 'none'}) |`, `| Datum | ${r.datum ?? 'UNRECOGNISED'} |`,
    `| Substriva method | ${r.substriva_method} |`, `| Tolerance used | ${fmt(r.tolerance_m)} |`, '',
    'Nothing in this table was corrected or adjusted. REVIEW means "discuss with the officer", not "fixed".', '',
    '| Feature | Vertices | Comparison | Max | Mean | Verdict | Note |', '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const f of r.features) for (const c of f.comparisons) lines.push(`| ${f.id} | ${f.vertices} | ${c.between}: ${c.name} | ${fmt(c.max_m)} | ${fmt(c.mean_m)} | ${c.verdict} | ${c.note} |`);
  if (r.notes.length) lines.push('', '## Notes', '', ...r.notes.map((n) => `- ${n}`));
  lines.push('', 'Imagery alignment is NOT assessed by this tool. Record it in docs/pilot/ALIGNMENT_ACCEPTANCE_REPORT_TEMPLATE.md, section C.', '');
  return lines.join('\n');
}

export function alignmentCsv(r: AlignmentReport): string {
  const rows = ['feature_id,vertices,comparison,max_m,mean_m,verdict'];
  for (const f of r.features) for (const c of f.comparisons) rows.push([f.id, f.vertices, c.between, c.max_m ?? '', c.mean_m ?? '', c.verdict].join(','));
  return rows.join('\n') + '\n';
}
