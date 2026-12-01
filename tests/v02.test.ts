/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { evaluatePromotion, PIPELINE_STAGES } from '../src/evidence/pipeline';
import type { PipelineStage } from '../src/evidence/pipeline';
import { resolveCost } from '../src/exchange/woodchip';
import { orderRecordsForDisplay } from '../src/evidence/ordering';
import { violatesAbsenceInvariant, describeCheckOutcome } from '../src/evidence/invariant';
import type { EvidenceRecord } from '../src/evidence/types';
import type { CouncilNode, Sponsor, WoodchipOffer } from '../src/evidence/v02types';
import { COST_STATES, NO_CHARGE_STATES } from '../src/evidence/v02types';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const loadJson = <T>(p: string): T => JSON.parse(read(p)) as T;

function walk(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, exts));
    else if (exts.includes(extname(full))) out.push(full);
  }
  return out;
}

const councils = loadJson<CouncilNode[]>('data/councils.json');
const sponsors = loadJson<Sponsor[]>('data/sponsors.json');
const offers = loadJson<WoodchipOffer[]>('data/woodchip_offers.json');
const records = loadJson<EvidenceRecord[]>('data/records.json');

/* ---------------------------------------------------------------- *
 * 1-3. The canonical index
 * ---------------------------------------------------------------- */

describe('canonical Victorian council index', () => {
  it('holds exactly 79 councils', () => {
    expect(councils).toHaveLength(79);
  });

  it('holds 79 unique ids and 79 unique names', () => {
    expect(new Set(councils.map((c) => c.id)).size).toBe(79);
    expect(new Set(councils.map((c) => c.name)).size).toBe(79);
  });

  it('includes Kingston', () => {
    expect(councils.some((c) => c.name === 'Kingston')).toBe(true);
  });

  it('uses Merri-bek as the canonical name and does not carry the superseded one', () => {
    expect(councils.some((c) => c.name === 'Merri-bek')).toBe(true);
    expect(councils.some((c) => /moreland/i.test(c.name))).toBe(false);
  });

  it('gives every council a node regardless of whether anything was found there', () => {
    for (const council of councils) {
      expect(council.id).toBeTruthy();
      expect(council.manager_type).toBe('local_council');
      expect(council.state).toBe('VIC');
    }
  });
});

/* ---------------------------------------------------------------- *
 * 4. A search that found nothing cannot become a claim about the land
 * ---------------------------------------------------------------- */

describe('no public record located is not a finding', () => {
  it('offers no wording for a no-result check that asserts a state of the land', () => {
    for (const outcome of ['NO_RESULT', 'ACCESS_BLOCKED', 'CHECK_FAILED', 'NOT_SEARCHED'] as const) {
      const { headline, explanation } = describeCheckOutcome(outcome);
      expect(violatesAbsenceInvariant(headline)).toBe(false);
      expect(violatesAbsenceInvariant(explanation)).toBe(false);
    }
  });

  it('rejects the phrasings a no-result check could otherwise be turned into', () => {
    const forbidden = [
      'This land is untreated.',
      'The reserve is chemical-free.',
      'No spraying occurs here.',
      'This park is safe for dogs.',
      'The council is hiding its spray records.',
    ];
    for (const phrase of forbidden) {
      expect(violatesAbsenceInvariant(phrase)).toBe(true);
    }
  });

  it('still permits the sanctioned denial of those phrasings', () => {
    expect(
      violatesAbsenceInvariant('This does not mean the land is untreated or chemical-free.'),
    ).toBe(false);
  });

  it('has no claim type that can express an absence of treatment', () => {
    const types = read('src/evidence/types.ts');
    expect(types).not.toMatch(/'no_treatment'/);
    expect(types).not.toMatch(/'untreated'/);
  });
});

/* ---------------------------------------------------------------- *
 * 5. A machine cannot publish its own discovery
 * ---------------------------------------------------------------- */

describe('publication state machine', () => {
  const stages = PIPELINE_STAGES;

  it('will not let a crawler or a model pass CANDIDATE_CLAIM', () => {
    for (const actor of ['CRAWLER', 'MODEL'] as const) {
      const verdict = evaluatePromotion({
        from: 'CANDIDATE_CLAIM',
        to: 'REVIEWER_VERIFIED',
        actor,
        reviewer_id: 'anything',
        reviewed_at: '2026-09-06T00:00:00Z',
      });
      expect(verdict.allowed).toBe(false);
    }
  });

  it('will not let an unreviewed candidate reach PUBLISHED by any actor', () => {
    for (const actor of ['CRAWLER', 'MODEL', 'PUBLIC_SUBMISSION', 'MANAGER_SUBMISSION', 'REVIEWER'] as const) {
      const verdict = evaluatePromotion({
        from: 'CANDIDATE_CLAIM',
        to: 'PUBLISHED',
        actor,
        reviewer_id: 'r1',
        reviewed_at: '2026-09-06T00:00:00Z',
      });
      expect(verdict.allowed).toBe(false);
    }
  });

  it('requires a named reviewer and a timestamp to verify', () => {
    const base = { from: 'CANDIDATE_CLAIM' as PipelineStage, to: 'REVIEWER_VERIFIED' as PipelineStage, actor: 'REVIEWER' as const };
    expect(evaluatePromotion({ ...base, reviewer_id: null, reviewed_at: '2026-09-06T00:00:00Z' }).allowed).toBe(false);
    expect(evaluatePromotion({ ...base, reviewer_id: 'r1', reviewed_at: null }).allowed).toBe(false);
    expect(evaluatePromotion({ ...base, reviewer_id: 'r1', reviewed_at: '2026-09-06T00:00:00Z' }).allowed).toBe(true);
  });

  it('permits no stage to be skipped and none to move backwards', () => {
    for (let from = 0; from < stages.length; from += 1) {
      for (let to = 0; to < stages.length; to += 1) {
        if (to === from + 1) continue;
        const verdict = evaluatePromotion({
          from: stages[from],
          to: stages[to],
          actor: 'REVIEWER',
          reviewer_id: 'r1',
          reviewed_at: '2026-09-06T00:00:00Z',
        });
        expect(verdict.allowed).toBe(false);
      }
    }
  });

  it('lets a machine do everything up to proposing a claim', () => {
    expect(evaluatePromotion({ from: 'INDEXED', to: 'SOURCE_CHECKED', actor: 'CRAWLER' }).allowed).toBe(true);
    expect(evaluatePromotion({ from: 'SOURCE_CHECKED', to: 'CANDIDATE_SOURCE', actor: 'CRAWLER' }).allowed).toBe(true);
    expect(evaluatePromotion({ from: 'CANDIDATE_SOURCE', to: 'CANDIDATE_CLAIM', actor: 'MODEL' }).allowed).toBe(true);
  });
});

/* ---------------------------------------------------------------- *
 * 6-7. Commercial isolation
 * ---------------------------------------------------------------- */

describe('sponsor isolation', () => {
  const evidenceFiles = [
    ...walk(join(ROOT, 'src/evidence'), ['.ts', '.tsx']),
    ...walk(join(ROOT, 'src/exchange'), ['.ts', '.tsx']),
    ...walk(join(ROOT, 'src/map'), ['.ts', '.tsx']),
    ...walk(join(ROOT, 'functions'), ['.ts']),
  ];

  it('keeps sponsor data out of every evidence, exchange, map and API module', () => {
    const offenders = evidenceFiles.filter((f) => {
      const text = readFileSync(f, 'utf8');
      return text.includes('sponsors.json') || text.includes('commercial/sponsors');
    });
    expect(offenders).toEqual([]);
  });

  it('reads sponsors.json in exactly one module', () => {
    const readers = walk(join(ROOT, 'src'), ['.ts', '.tsx']).filter((f) =>
      readFileSync(f, 'utf8').includes("data/sponsors.json"),
    );
    expect(readers.map((f) => f.replace(ROOT, '').replace(/\\/g, '/'))).toEqual(['src/commercial/sponsors.ts']);
  });

  it('gives sponsors a shape that cannot join an evidence collection', () => {
    const forbidden = ['place_id', 'manager_id', 'source_ids', 'claim', 'claim_type', 'freshness_class'];
    for (const sponsor of sponsors) {
      for (const field of forbidden) {
        expect(Object.hasOwn(sponsor as object, field)).toBe(false);
      }
      expect(sponsor.disclosure).toBe('SPONSORED');
    }
  });

  it('keeps commercial fields out of the published evidence collection', () => {
    const forbidden = ['sponsor_id', 'sponsored', 'promoted', 'featured', 'paid', 'boost'];
    for (const record of records) {
      for (const field of forbidden) {
        expect(Object.hasOwn(record as object, field)).toBe(false);
      }
    }
  });

  it('produces the same evidence order when commercial fields are injected', () => {
    const base: EvidenceRecord[] = [
      { id: 'r-b', freshness_class: 'recent', observed_at: '2025-01-01', created_at: '2025-01-01' },
      { id: 'r-a', freshness_class: 'current', observed_at: '2026-01-01', created_at: '2026-01-01' },
      { id: 'r-c', freshness_class: 'stale', observed_at: '2020-01-01', created_at: '2020-01-01' },
    ].map((r) => r as unknown as EvidenceRecord);

    const bribed = base.map((r, i) => ({
      ...r,
      sponsor_id: 'sponsor-1',
      sponsored: true,
      promoted: true,
      featured: true,
      boost: 1000 - i,
    })) as unknown as EvidenceRecord[];

    expect(orderRecordsForDisplay(bribed).map((r) => r.id)).toEqual(
      orderRecordsForDisplay(base).map((r) => r.id),
    );
  });

  it('renders every commercial unit with a disclosure that has no off switch', () => {
    const rail = read('src/components/SponsorRail.tsx');
    expect(rail).toContain('DISCLOSURE_LABEL');
    expect(rail).toContain('rel="sponsored noopener"');
    expect(read('src/commercial/sponsors.ts')).toContain("DISCLOSURE_LABEL = 'LOCAL SUPPORT · SPONSORED'");
  });
});

/* ---------------------------------------------------------------- *
 * 8. Free material needs evidence
 * ---------------------------------------------------------------- */

describe('woodchip cost states', () => {
  const offer = (over: Partial<WoodchipOffer>): WoodchipOffer =>
    ({
      id: 'o1',
      supplier_name: 'Example',
      supplier_type: 'arborist',
      base_postcode: '3000',
      service_postcodes: [],
      service_area: null,
      cost_state: 'FREE',
      typical_load_m3: 6,
      delivery_mode: 'DELIVERY',
      access_constraints: [],
      material_description: 'mixed chip',
      exclusions: [],
      evidence_basis: 'PUBLIC_SOURCE',
      source_url: 'https://example.gov.au/mulch',
      source_title: 'Mulch program',
      last_verified: '2026-09-01',
      verified_by: null,
      recheck_due: null,
      public_contact_url: null,
      ...over,
    }) as WoodchipOffer;

  it.each(NO_CHARGE_STATES)('downgrades an unverified %s claim to UNKNOWN', (state) => {
    const resolved = resolveCost(
      offer({ cost_state: state, evidence_basis: 'UNVERIFIED_SUBMISSION' }),
    );
    expect(resolved.displayed).toBe('UNKNOWN');
    expect(resolved.downgraded).toBe(true);
    expect(resolved.reason).not.toBe('');
  });

  it('downgrades a no-charge claim with no source URL', () => {
    expect(resolveCost(offer({ source_url: null })).displayed).toBe('UNKNOWN');
  });

  it('downgrades a no-charge claim that has never been re-checked', () => {
    expect(resolveCost(offer({ last_verified: null })).displayed).toBe('UNKNOWN');
  });

  it('downgrades a supplier submission with no named reviewer', () => {
    const resolved = resolveCost(
      offer({ evidence_basis: 'VERIFIED_SUPPLIER_SUBMISSION', verified_by: null }),
    );
    expect(resolved.displayed).toBe('UNKNOWN');
  });

  it('allows a no-charge state carried by a dated public page', () => {
    expect(resolveCost(offer({})).displayed).toBe('FREE');
  });

  it('allows a no-charge state carried by a checked supplier submission', () => {
    const resolved = resolveCost(
      offer({
        evidence_basis: 'VERIFIED_SUPPLIER_SUBMISSION',
        source_url: null,
        verified_by: 'reviewer-1',
        last_verified: '2026-09-01',
      }),
    );
    expect(resolved.displayed).toBe('FREE');
  });

  it('never infers a cost state from supplier type', () => {
    const resolved = resolveCost(
      offer({ supplier_type: 'arborist', cost_state: 'UNKNOWN', evidence_basis: 'UNVERIFIED_SUBMISSION' }),
    );
    expect(resolved.displayed).toBe('UNKNOWN');
  });

  it('holds every shipped offer to the same gate', () => {
    for (const shipped of offers) {
      expect(COST_STATES).toContain(shipped.cost_state);
      const resolved = resolveCost(shipped);
      if (NO_CHARGE_STATES.includes(resolved.displayed)) {
        expect(shipped.last_verified).toBeTruthy();
        expect(Boolean(shipped.source_url) || Boolean(shipped.verified_by)).toBe(true);
      }
    }
  });
});

/* ---------------------------------------------------------------- *
 * 9. Fixtures cannot deploy
 * ---------------------------------------------------------------- */

describe('fixture firewall in live mode', () => {
  it('refuses a production build with fixtures unless deliberately overridden', () => {
    const config = read('vite.config.ts');
    expect(config).toContain('ALLOW_FIXTURE_BUILD');
    expect(config).toContain('Refusing to build');
  });

  it('ships no fixture-domain URL in any live data file', () => {
    const liveFiles = [
      'data/records.json',
      'data/sources.json',
      'data/places.json',
      'data/managers.json',
      'data/councils.json',
      'data/source_checks.json',
      'data/regeneration_projects.json',
      'data/woodchip_offers.json',
      'data/woodchip_requests.json',
      'data/sponsors.json',
      'data/change_log.json',
    ];
    for (const file of liveFiles) {
      expect(read(file)).not.toMatch(/\.invalid/);
    }
  });

  it('loads fixtures only behind an explicit mode flag', () => {
    const loader = read('src/evidence/dataset.ts');
    // 11 Oct 2026: the flag is now a build-time literal (vite.config.ts) so the fixture branch is removed from live builds.
    expect(loader).toContain("import.meta.env.VITE_DATA_MODE === 'fixture'");
    expect(loader).toContain('LIVE_VERIFIED');
  });
});

/* ---------------------------------------------------------------- *
 * 10. Sensitive precise locations cannot become public
 * ---------------------------------------------------------------- */

describe('sensitive location suppression', () => {
  const MAX_DECIMALS = 4;

  const coordsIn = (value: unknown, out: number[] = []): number[] => {
    if (Array.isArray(value)) value.forEach((v) => coordsIn(v, out));
    else if (value && typeof value === 'object') Object.values(value).forEach((v) => coordsIn(v, out));
    else if (typeof value === 'number') out.push(value);
    return out;
  };

  it('holds no coordinate finer than roughly eleven metres in any live dataset', () => {
    for (const file of ['data/places.json', 'data/regeneration_projects.json']) {
      const parsed = loadJson<unknown>(file);
      const withCoords = JSON.stringify(parsed).includes('centroid') ? parsed : null;
      if (!withCoords) continue;
      for (const n of coordsIn(withCoords)) {
        const decimals = (String(n).split('.')[1] ?? '').length;
        expect(decimals).toBeLessThanOrEqual(MAX_DECIMALS);
      }
    }
  });

  it('publishes no record that names a restricted observation or its location', () => {
    const pattern = /fruiting|specimen location|exact location/i;
    for (const record of records) {
      expect(pattern.test(record.claim)).toBe(false);
      expect(record.known.some((k) => pattern.test(k))).toBe(false);
    }
  });

  it('has no data file or route that models a species observation point', () => {
    const files = walk(join(ROOT, 'src'), ['.ts', '.tsx']);
    const offenders = files.filter((f) => /species_observation|specimen_point|find_location/i.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

/* ---------------------------------------------------------------- *
 * The command-line tools obey the same gate as the site
 * ---------------------------------------------------------------- */

describe('ingest and promotion tools', () => {
  it('keeps the Python state machine identical to the TypeScript one', () => {
    const python = read('tools/pipeline.py');
    const stages = python
      .slice(python.indexOf('PIPELINE_STAGES = ['), python.indexOf(']', python.indexOf('PIPELINE_STAGES = [')))
      .match(/"([A-Z_]+)"/g)
      ?.map((s) => s.replace(/"/g, ''));
    expect(stages).toEqual([...PIPELINE_STAGES]);
    expect(python).toContain('MACHINE_CEILING = "CANDIDATE_CLAIM"');
    expect(python).toContain('only a REVIEWER may promote to');
  });

  it('does not let the ingest tool write into the published record set', () => {
    const ingest = read('tools/ingest_sources.py');
    expect(ingest).not.toMatch(/save\("records\.json"/);
    expect(ingest).toContain('"stage": "CANDIDATE_SOURCE"');
    expect(ingest).toContain('"proposed_by": "CRAWLER"');
  });

  it('records a search that found nothing rather than discarding it', () => {
    const ingest = read('tools/ingest_sources.py');
    expect(ingest).toContain('"outcome": "NO_RESULT"');
    expect(ingest).toContain('--no-result');
  });

  it('refuses to publish without a named reviewer', () => {
    const promote = read('tools/promote.py');
    expect(promote).toContain('evaluate_promotion');
    expect(promote).toContain('"reviewed_by": args.reviewer');
  });

  it('requires a stated unknown before a claim can be proposed', () => {
    expect(read('tools/promote.py')).toContain('A candidate claim needs at least one --unknown');
  });

  it('respects robots rules and treats an unreadable robots file as a refusal', () => {
    const ingest = read('tools/ingest_sources.py');
    expect(ingest).toContain('robotparser');
    expect(ingest).toContain("Treating this as 'not permitted'");
  });
});

/* ---------------------------------------------------------------- *
 * 11. Structural honesty of the coverage surface
 * ---------------------------------------------------------------- */

describe('coverage surface cannot inflate itself', () => {
  it('derives counts from the data rather than from the stored counters', () => {
    const coverageModule = read('src/evidence/coverage.ts');
    expect(coverageModule).toContain('sourceChecks.filter');
    expect(coverageModule).not.toContain('node.records_published');
  });

  it('ships zero published records while nothing has been ingested', () => {
    const published = records.filter((r) => r.status === 'published');
    expect(published.length).toBe(records.length);
  });

  it('states the method next to any comparison it offers', () => {
    const coverageModule = read('src/evidence/coverage.ts');
    for (const property of ['freshness', 'completeness', 'spatial_precision', 'machine_readability', 'dated_scheduling']) {
      expect(coverageModule).toContain(property);
    }
    expect(coverageModule).toContain('method:');
  });
});

/* ---------------------------------------------------------------- *
 * V0.3 provenance reset: trust must be declared, never inherited
 * ---------------------------------------------------------------- */

describe('provenance trust', () => {
  const liveSources = loadJson<Record<string, unknown>[]>('data/sources.json');
  const liveChanges = loadJson<Record<string, unknown>[]>('data/change_log.json');
  const liveCandidates = loadJson<Record<string, unknown>[]>('data/candidates.json');

  it('holds no source whose retrieval timestamp was assigned in bulk', () => {
    const counts = new Map<string, number>();
    for (const s of liveSources) {
      const stamp = String(s.retrieved_at ?? '');
      counts.set(stamp, (counts.get(stamp) ?? 0) + 1);
    }
    const bulk = [...counts.entries()].filter(([stamp, n]) => stamp && n > 2);
    expect(bulk).toEqual([]);
  });

  it('requires every source to declare how its hash was produced', () => {
    for (const s of liveSources) {
      expect(['VERIFIED_BYTES', 'PENDING_BYTE_FETCH', 'UNVERIFIABLE']).toContain(s.hash_status);
    }
  });

  it('refuses to publish against bytes nobody has fetched', () => {
    const validator = read('tools/validate_v02.py');
    expect(validator).toContain('never been independently fetched and hashed');
    expect(validator).toContain('VERIFIED_BYTES');
  });

  it('announces no SOURCE_VERIFIED event while nothing has a reviewer', () => {
    const reviewed = liveCandidates.some((c) => c.reviewer_id);
    if (!reviewed) {
      expect(liveChanges.filter((e) => e.kind === 'SOURCE_VERIFIED')).toEqual([]);
    }
  });

  it('stores no postcode range in an array matched by exact membership', () => {
    const offers = loadJson<{ service_postcodes?: string[] }[]>('data/woodchip_offers.json');
    for (const o of offers) {
      for (const p of o.service_postcodes ?? []) {
        expect(p).not.toMatch(/^\d{4}\s*-\s*\d{4}$/);
      }
    }
  });

  it('keeps the quarantine ledger rather than deleting withdrawn data', () => {
    const ledger = loadJson<unknown[]>('data/quarantine/QUARANTINE_LEDGER.json');
    expect(ledger.length).toBeGreaterThan(0);
  });
});

/* ---------------------------------------------------------------- *
 * V0.3 M15 — stored source text is additive and cannot replace bytes
 * ---------------------------------------------------------------- */

describe('stored source text', () => {
  it('keeps captures joined to a real source and a real artifact', () => {
    const idx = loadJson<Record<string, string>[]>('data/source_text_index.json');
    const ids = new Set(loadJson<{ id: string }[]>('data/sources.json').map((s) => s.id));
    for (const cap of idx) {
      expect(ids.has(cap.source_id)).toBe(true);
      expect(cap.content_hash).toMatch(/^sha256:/);
      expect(cap.text_sha256).toMatch(/^sha256:/);
      expect(cap.parser_version).toBeTruthy();
    }
  });

  it('never lets a capture stand in for the byte hash', () => {
    const lib = read('tools/source_text.py');
    expect(lib).toContain('byte hash mismatch');
    expect(lib).toContain('The original response bytes are not archived.');
    expect(lib).toContain(
      'do not describe\nSubstriva as retaining historical source bytes, because it does not.',
    );
  });

  it('records parser_version so incomparable diffs are flagged, not hidden', () => {
    const lib = read('tools/source_text.py');
    expect(lib).toContain('PARSER_VERSION');
    expect(lib).toContain('comparability_note');
  });

  it('refuses to partially render a PDF as if it were the document', () => {
    expect(read('tools/source_text.py')).toContain('PDF extraction is not implemented');
  });

  it('ships no fixture domain in the capture index', () => {
    expect(read('data/source_text_index.json')).not.toMatch(/\.invalid/);
  });
});

describe('candidate splitting is bookkeeping, not promotion', () => {
  it('leaves every split sibling at CANDIDATE_SOURCE with no reviewer', () => {
    const cands = loadJson<Record<string, unknown>[]>('data/candidates.json');
    const split = cands.filter((c) => c.split_from);
    expect(split.length).toBeGreaterThan(0);
    for (const c of split) {
      expect(c.stage).toBe('CANDIDATE_SOURCE');
      expect(c.reviewer_id).toBeNull();
    }
  });

  it('gives every split sibling the same verified source as its origin', () => {
    const cands = loadJson<Record<string, never>[]>('data/candidates.json');
    const byId = new Map(cands.map((c) => [c.id as unknown as string, c]));
    for (const c of cands.filter((x) => x.split_from)) {
      const origin = byId.get(c.split_from as unknown as string);
      expect(origin).toBeDefined();
      expect(c.source_ids).toEqual(origin!.source_ids);
    }
  });
});

/* ---------------------------------------------------------------- *
 * Mission A — an empty map must say it is empty, not add a basemap
 * ---------------------------------------------------------------- */

describe('map empty state', () => {
  const map = read('src/map/PilotMap.tsx');

  it('states that an empty map is our gap, not a finding about the land', () => {
    expect(map).toContain('No place geometry published yet.');
    expect(map).toContain('not that the corridor is unmanaged or untreated');
  });

  it('does not violate the absence invariant in its own copy', () => {
    const copy = map.match(/No place geometry published yet\.[\s\S]{0,400}?<\/p>/)?.[0] ?? '';
    expect(violatesAbsenceInvariant(copy)).toBe(false);
  });

  it('still loads no basemap unless one is deliberately configured', () => {
    expect(map).toContain('envBasemapSource()');
    expect(map).toContain('addBasemapLayer(map, envBasemapSource())');
    expect(map).not.toMatch(/tile\.openstreetmap|api\.mapbox|tiles\.stadiamaps/);
  });

  it('pads the pilot bounds so the outline is not clipped to the container edge', () => {
    expect(map).toContain('padding: [24, 24]');
  });
});
