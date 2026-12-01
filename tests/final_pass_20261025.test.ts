/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Final production pass, 25 Oct 2026. Locks in:
 *  1. Victorian discovery is stated as attempted / assessable / blocked, and never as participation;
 *  2. no public surface hard-codes a council or benchmark count that the data could contradict;
 *  3. the place-layer reference corridor is not called a "pilot" (which reads as a council pilot);
 *  4. corrections wording matches the code: the public view shows the current version only;
 *  5. the pilot offer states its bounds, and demonstration film is labelled as synthetic.
 * Never weaken these to pass a build.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Source text with whitespace collapsed, so a phrase wrapped across lines (or CRLF files) still matches. */
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8').replace(/\s+/g, ' ');

describe('1. Victorian council discovery sentence', () => {
  it('names attempted, assessable and blocked, and rules out participation', async () => {
    const { councilSearchSentence } = await import('../src/evidence/counts');
    const s = councilSearchSentence(79, 79, 8, 71);
    expect(s).toContain('All 79 Victorian councils are listed');
    expect(s).toContain('first-pass attempt: a logged automated search');
    expect(s).toContain('71 of those searches completed and could be assessed');
    expect(s).toContain('8 of those searches were not completed');
    expect(s).toContain('does not mean a council takes part in Substriva');
    expect(s).not.toMatch(/79 (councils )?(participate|records|publish)/i);
  });
});

describe('2. no hand-typed coverage figures on public surfaces', () => {
  it.each([
    ['src/routes/Surfaces.tsx', /'79 indexed'|<strong>170<\/strong>/],
    ['src/routes/HowItWorks.tsx', /All 79 councils are indexed/],
    ['src/routes/Mission.tsx', /indexed \/ 79\)/],
    ['src/routes/Home.tsx', /\/ 79`/],
  ])('%s', (file, banned) => {
    expect(read(file)).not.toMatch(banned);
  });
});

describe('3. the reference corridor is not a pilot', () => {
  it.each(['src/routes/Place.tsx', 'src/components/Layout.tsx', 'src/routes/HowItWorks.tsx'])('%s', (file) => {
    const src = read(file);
    for (const phrase of ['Places in the pilot', 'pilot corridor', 'Back to the pilot', 'Place-layer pilot', 'in the pilot are associated', 'Places in the pilot', 'this pilot.']) {
      expect(src).not.toContain(phrase);
    }
  });
});

describe('4. corrections wording matches the implementation', () => {
  it('does not promise that superseded records stay publicly visible', () => {
    expect(read('src/routes/Correct.tsx')).not.toContain('both stay visible');
    expect(read('src/routes/Correct.tsx')).toContain('the public page shows the current version');
    expect(read('src/routes/Place.tsx')).not.toContain('the original entry stays in the history');
  });
});

describe('5. pilot offer and demonstration labelling', () => {
  it('states the evaluation bounds and claims no adoption (public-benefit wording, 2 Dec 2026)', () => {
    const lm = read('src/routes/LandManagers.tsx');
    expect(lm).toContain('One land manager. One bounded reserve or corridor. About 6–8 weeks.');
    expect(lm).toContain('Scope and data handling agreed in writing');
    expect(lm).toContain('{NO_LICENCE_FEE}');
    expect(lm).toContain('an export of the records and a short findings summary');
    expect(lm).toContain('{NO_ADOPTION_CLAIM}');
    expect(read('src/config/publicBenefit.ts')).toContain('No council adoption or active evaluation is claimed on this site.');
    expect(read('src/demo/records.ts')).toContain('Agree the scope and data handling in writing');
  });
  it('labels the workflow film as demonstration with synthetic records', () => {
    const film = read('src/components/InstitutionalWorkflowDemo.tsx');
    expect(film).toContain('Demonstration film.');
    expect(film).toContain('synthetic sample data');
    expect(film).toContain('No council participation or endorsement is implied.');
  });
});
