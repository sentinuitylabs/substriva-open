/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT,p),'utf8').toLowerCase();

describe('community field evidence contract', () => {
  it('keeps submissions private until human approval', () => {
    const api = read('functions/api/community-evidence.ts');
    const migration = read('migrations/0002_community_evidence.sql');
    expect(api).toContain("'review_required', 'private'");
    expect(migration).toContain("publication_state != 'public' or moderation_state = 'approved'");
  });
  it('uses bounded signage language instead of a bare absence verdict', () => {
    const ui = read('src/components/CommunityEvidence.tsx');
    expect(ui).toContain('not observed on the approaches i checked');
    expect(ui).toContain('not “no signage existed anywhere”');
    expect(ui).not.toContain('signage absent');
  });
  it('keeps exact location private and only exposes reviewed public coordinates', () => {
    const api = read('functions/api/community-evidence.ts');
    const publicApi = read('functions/api/community-evidence-public.ts');
    expect(api).toContain('exact_location_private');
    expect(api).toContain("publication_state: 'private'");
    expect(publicApi).toContain("moderation_state='approved' and publication_state='public'");
  });
  it('keeps community map layer off by default', () => {
    const atlas = read('src/map/AtlasMap.tsx');
    expect(atlas).toContain('usestate(false)');
    expect(atlas).toContain("community evidence · {communityenabled ? `${communitycount} reviewed` : 'off'}");
  });
  it('requires acknowledgement that responsible authorities remain primary', () => {
    const ui = read('src/components/CommunityEvidence.tsx');
    const api = read('functions/api/community-evidence.ts');
    expect(ui).toContain('substriva is not the responsible authority');
    expect(api).toContain('authority_first_acknowledged');
  });
  it('does not claim automatic privacy redaction', () => {
    const ui = read('src/components/CommunityEvidence.tsx');
    expect(ui).toContain('faces and plates still require human privacy review');
    expect(ui).toContain('nothing is auto-published');
  });
  it('keeps weather as context rather than proof', () => {
    const ui = read('src/components/CommunityEvidence.tsx');
    expect(ui).toContain('external context rather than proof');
  });
});
