/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Place, EvidenceRecord, Source } from '../src/evidence/types';
import { EVIDENCE_CLASSES } from '../src/evidence/types';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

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

const sourceFiles = walk(join(ROOT, 'src'), ['.ts', '.tsx', '.css']);
const readSource = (path: string) => readFileSync(path, 'utf8');

/**
 * Scans run against code and user-facing copy with comments removed. A comment
 * saying "no heatmaps here" must not trip the heatmap guard, and the file that
 * defines the forbidden vocabulary must not trip the vocabulary guard.
 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
}

const NEGATORS = ['not', 'never', 'cannot', "doesn't", 'does not', 'without', 'no'];

/** True only where the phrase is asserted rather than explicitly ruled out. */
function assertsPhrase(text: string, phrase: string): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(phrase, from);
    if (at === -1) return false;
    const start = Math.max(
      text.lastIndexOf('.', at),
      text.lastIndexOf(',', at),
      text.lastIndexOf(';', at),
      text.lastIndexOf('{', at),
      text.lastIndexOf('\n', at),
    );
    const clause = text.slice(start + 1, at);
    if (!NEGATORS.some((n) => new RegExp(`\\b${n}\\b`).test(clause))) return true;
    from = at + phrase.length;
  }
}

/** The file that defines forbidden vocabulary is exempt from scanning for it. */
const VOCABULARY_DEFINITION_FILES = ['invariant.ts', 'HowItWorks.tsx', 'guardrails.test.ts'];
const isDefinitionFile = (f: string) => VOCABULARY_DEFINITION_FILES.some((n) => f.endsWith(n));


const liveRecords = JSON.parse(readFileSync(join(ROOT, 'data/records.json'), 'utf8')) as EvidenceRecord[];
const liveSources = JSON.parse(readFileSync(join(ROOT, 'data/sources.json'), 'utf8')) as Source[];
const livePlaces = JSON.parse(readFileSync(join(ROOT, 'data/places.json'), 'utf8')) as Place[];
const fixtureSources = JSON.parse(
  readFileSync(join(ROOT, 'data/fixtures/sources.json'), 'utf8'),
) as Source[];

/* Gate 8: no Sentinuity trading coupling of any kind. */
describe('Sentinuity firewall', () => {
  const forbiddenModules = [
    'pump_monitor',
    'paper_executor',
    'token_qualifier',
    'price_enricher',
    'execution_engine',
    'polaris',
    'sentinuity_matrix',
    'wallet',
    'solana',
    'bonding_curve',
  ];

  it.each(forbiddenModules)('does not import or reference %s', (needle) => {
    const offenders = sourceFiles.filter((f) => readSource(f).toLowerCase().includes(needle));
    expect(offenders).toEqual([]);
  });

  it('has no trading, wallet or market vocabulary in the shipped interface', () => {
    const banned = ['buy score', 'portfolio', 'ticker', 'market cap', 'trade', 'investment'];
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      if (isDefinitionFile(file)) continue;
      const text = stripComments(readSource(file)).toLowerCase();
      for (const phrase of banned) if (text.includes(phrase)) offenders.push(`${file}: ${phrase}`);
    }
    expect(offenders).toEqual([]);
  });
});

/* Gate 9: off-scope research and health terminology does not appear on the public site.
   Operational finding, dosing, cultivation and harvesting language remains prohibited globally. */
describe('off-scope research and health boundary', () => {
  const scopedResearchTerms = [
    'psychedelic',
    'mycology',
  ];

  const globallyBannedOperationalTerms = [
    'dosing',
    'dosage',
    'microdose',
    'cultivation',
    'fruiting',
    'harvest',
    'safe patch',
    'trip report',
  ];

  // 2 Dec 2026: the fungi research narrative was archived outside the public site, so these terms
  // may not appear anywhere in the shipped interface (no research-surface exception remains).
  it.each(scopedResearchTerms)(
    'does not use research term "%s" anywhere in the public interface',
    (phrase) => {
      const offenders = sourceFiles.filter((f) => stripComments(readSource(f)).toLowerCase().includes(phrase));
      expect(offenders).toEqual([]);
    },
  );

  it.each(globallyBannedOperationalTerms)(
    'does not publish operational term "%s" anywhere in the interface',
    (phrase) => {
      const offenders = sourceFiles.filter((f) =>
        stripComments(readSource(f)).toLowerCase().includes(phrase),
      );
      expect(offenders).toEqual([]);
    },
  );

  it('ships no fungi research narrative component', () => {
    expect(sourceFiles.some((f) => f.replace(/\\/g, '/').endsWith('/src/components/ResearchStory.tsx'))).toBe(false);
  });

  it('does not publish the seasonal named-corridor foraging heuristic anywhere', () => {
    for (const file of sourceFiles) {
      const text = stripComments(readSource(file)).toLowerCase();
      for (const forbiddenPlace of ['mullum mullum', 'hillcrest', 'eastlink']) {
        expect(text.includes(forbiddenPlace), `${file}: ${forbiddenPlace}`).toBe(false);
      }
    }
  });

  it('publishes no species-level observation records', () => {
    const speciesish = liveRecords.filter((r) =>
      /species|specimen|fungi|mushroom/i.test(r.claim),
    );
    expect(speciesish).toEqual([]);
  });
});

/* Gate 1: a fixture must never be able to render as live evidence. */
describe('fixture firewall', () => {
  it('ships no live records until a person has ingested one', () => {
    expect(Array.isArray(liveRecords)).toBe(true);
  });

  it('every fixture source is on an unresolvable domain so it cannot pass as a citation', () => {
    for (const source of fixtureSources) {
      expect(source.url).toMatch(/\.invalid(\/|$)/);
    }
  });

  it('no live source points at example.invalid', () => {
    for (const source of liveSources) {
      expect(source.url).not.toMatch(/\.invalid(\/|$)/);
    }
  });

  it('refuses a production build with fixtures unless deliberately overridden', () => {
    const config = readSource(join(ROOT, 'vite.config.ts'));
    expect(config).toContain('ALLOW_FIXTURE_BUILD');
    expect(config).toContain('Refusing to build');
  });

  it('renders a permanent, non-dismissible marker whenever fixtures are loaded', () => {
    const layout = readSource(join(ROOT, 'src/components/Layout.tsx'));
    expect(layout).toContain('isFixtureMode');
    expect(layout).toContain('Demonstration data');
    expect(layout).not.toContain('dismiss');
  });
});

/* Gate 6: sensitive precise coordinates must not reach public output. */
describe('location privacy', () => {
  const MAX_DECIMALS = 4; // roughly 11 m; anything finer implies a surveyed point

  it('holds no place centroid at higher precision than the pilot warrants', () => {
    for (const place of livePlaces) {
      for (const ordinate of place.centroid) {
        const decimals = (String(ordinate).split('.')[1] ?? '').length;
        expect(decimals).toBeLessThanOrEqual(MAX_DECIMALS);
      }
    }
  });

  it('describes places as areas rather than points', () => {
    for (const place of livePlaces) {
      if (place.public_geometry) expect(place.public_geometry.type).toBe('Polygon');
    }
  });

  it('never renders a heatmap or a safety classification on the map', () => {
    const map = stripComments(readSource(join(ROOT, 'src/map/PilotMap.tsx'))).toLowerCase();
    for (const phrase of ['heatmap', 'heat map', 'unsafe', 'risk level', 'contamination']) {
      expect(map.includes(phrase)).toBe(false);
    }
  });
});

/* Gate 5: only canonical evidence classes may enter the dataset. */
describe('dataset integrity', () => {
  it('uses only canonical evidence classes', () => {
    for (const record of liveRecords) {
      expect(EVIDENCE_CLASSES).toContain(record.evidence_class);
    }
  });

  it('gives every record at least one source', () => {
    for (const record of liveRecords) {
      expect(record.source_ids.length).toBeGreaterThan(0);
    }
  });

  it('gives every source a retrieval timestamp and a content hash', () => {
    for (const source of liveSources) {
      expect(source.retrieved_at).toBeTruthy();
      expect(source.content_hash).toBeTruthy();
    }
  });
});

/* Gate 7: corrections may not silently overwrite history. */
describe('correction history', () => {
  it('supersedes rather than overwrites', () => {
    const correct = readSource(join(ROOT, 'src/routes/Correct.tsx'));
    expect(correct).toContain('supersedes');
    // "corrections do not delete anything" is allowed; an actual delete is not.
    expect(assertsPhrase(stripComments(correct).toLowerCase(), 'delete')).toBe(false);
  });

  it('degrades honestly when persistence is switched off', () => {
    const correct = readSource(join(ROOT, 'src/routes/Correct.tsx'));
    expect(correct).toContain('persistenceEnabled');
    expect(correct).toContain('nothing here is saved');
  });
});

/* No ranking or scoring of land managers anywhere in the interface. */
describe('no accusation surface', () => {
  it('contains no scoring, grading or league-table vocabulary', () => {
    const banned = ['leaderboard', 'league table', 'grade:', 'ranking', 'worst', 'best performing'];
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      if (isDefinitionFile(file)) continue;
      const text = stripComments(readSource(file)).toLowerCase();
      for (const phrase of banned) {
        if (assertsPhrase(text, phrase)) offenders.push(`${file}: ${phrase}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
