/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('stewardship and strategic enquiries', () => {
  it('exposes a stewardship route without presenting Substriva as simply for sale', () => {
    const app = read('src/App.tsx');
    const layout = read('src/components/Layout.tsx');
    const page = read('src/routes/Stewardship.tsx');
    expect(app).toContain('path="stewardship"');
    expect(layout).not.toContain("['Stewardship', '/stewardship']");
    expect(page).toContain('Built to outlast any one custodian.');
    expect(page).toContain('It is not an offer or a legally binding commitment.');
    expect(page).not.toMatch(/acquisition|strategic backing|as well as price/i);
  });

  it('states the continuity principles without weakening evidence independence', () => {
    const page = read('src/routes/Stewardship.tsx');
    for (const phrase of ['Continuity first', 'Evidence history stays intact', 'Equal evidence terms for everyone', 'Unknown stays unknown', 'Privacy and source obligations survive']) {
      expect(page).toContain(phrase);
    }
    expect(page).toContain('Taking part in an evaluation is never a promise of preferential treatment.');
  });
});
