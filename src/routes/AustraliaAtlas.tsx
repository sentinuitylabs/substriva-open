/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { NationalAtlas } from '../national/NationalAtlas';

/** /atlas: the national entry point. Victoria's workbench lives at /atlas/victoria. */
export function AustraliaAtlas() {
  return <>
    <section className="af-atlas-hero"><div className="wrap"><span className="eyebrow">ATLAS · AUSTRALIA</span><h1>Australia first. Evidence expands jurisdiction by jurisdiction.</h1><p>Choose a state or territory. Victoria opens into the first workbench; elsewhere you see which official sources have been identified and what each evidence layer can support today. Context, not clearance.</p></div></section>
    <section className="section" style={{ paddingTop: 0 }}><div className="wrap"><NationalAtlas variant="full" /></div></section>
  </>;
}
