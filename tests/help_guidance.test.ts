/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

describe('Help & Guidance institutional support surface', () => {
  it('keeps help human-reviewed and AI optional', () => {
    const page = read('src/routes/Help.tsx');
    expect(page).toContain('does not require a public AI assistant');
    expect(page).toContain('Human-reviewed by default');
    expect(page).not.toContain('OpenAI');
  });

  it('routes general and pilot support through existing configured addresses', () => {
    const page = read('src/routes/Help.tsx');
    expect(page).toContain('VITE_CONTACT_EMAIL');
    expect(page).toContain('substriva@gmail.com');
    expect(page).toContain('VITE_PILOT_CONTACT_EMAIL');
    // Pilot enquiries use the general address until the custom-domain inboxes are verified (Campaign 01, 24 Nov 2026).
  });

  it('contains an FAQ, data correction path and help launcher', () => {
    const page = read('src/routes/Help.tsx');
    const launcher = read('src/components/HelpLauncher.tsx');
    expect(page).toContain('Common questions, answered plainly.');
    expect(page).toContain('Report a data issue');
    expect(launcher).toContain('Ask for help');
  });
});
