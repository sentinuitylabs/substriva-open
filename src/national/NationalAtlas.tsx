/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Australia-first national selector. Schematic map plus an equivalent button list (keyboard and
 * screen-reader users never depend on the geography). Every state is drawn in the same neutral
 * fill: colour never encodes coverage. Maturity is shown as a labelled chip, and each layer's
 * evidence state comes from data/coverage.json.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { LIST_ONLY, MAP_ORDER, MATURITY_LABEL, MATURITY_MEANING, jurisdictionView, stateLabel, type Maturity } from './jurisdictions';
import type { JurisdictionCode } from '../coverage/states';
import './national.css';

const ALL: readonly JurisdictionCode[] = [...MAP_ORDER, ...LIST_ONLY];
const MATURITIES: Maturity[] = ['FIRST_WORKBENCH', 'SOURCE_DISCOVERY', 'NOT_YET_ASSESSED'];

import { NationalEarthHero } from './NationalEarthHero';

export function NationalAtlas({ variant = 'full', initial = null }: { variant?: 'hero' | 'full'; initial?: JurisdictionCode | null }) {
  const [selected, setSelected] = useState<JurisdictionCode | null>(initial);
const views = useMemo(() => Object.fromEntries(ALL.map((c) => [c, jurisdictionView(c)])) as Record<JurisdictionCode, ReturnType<typeof jurisdictionView>>, []);
  const view = selected ? views[selected] : null;
return (
    <div className={`na na-${variant}`}>
      <figure className="na-map" aria-label="Explore Australia and its states and territories">
        <NationalEarthHero onReset={() => setSelected(null)}
          selected={selected && !['AU', 'OT'].includes(selected) ? selected as Exclude<JurisdictionCode, 'AU' | 'OT'> : null}
          onSelect={(code) => setSelected(code)}
        />
        <figcaption>Visual context: NASA Black Marble (2016) and Natural Earth public-domain imagery. State markers are approximate navigation anchors, not legal or cadastral boundaries.</figcaption>
      </figure>

      <div className="na-side">
        <div className="na-list" role="group" aria-label="Choose a jurisdiction">
          {ALL.map((code) => {
            const v = views[code];
            return (
              <button key={code} type="button" className={`na-pick ${selected === code ? 'is-selected' : ''}`} aria-pressed={selected === code}
                onClick={() => setSelected(code)}>
                <span className="na-pick-code">{code}</span>
                <span className="na-pick-name">{v.name}</span>
                <span className={`na-dot na-dot-${v.maturity.toLowerCase()}`} aria-hidden="true" />
                <span className="na-pick-maturity">{MATURITY_LABEL[v.maturity]}</span>
              </button>
            );
          })}
        </div>

        {(variant === 'full' || view) && <section className="na-panel" aria-live="polite" aria-label={view ? `${view.name} details` : 'National overview'}>
        <p className="na-national-status"><strong>Victoria: First workbench</strong></p>
          {!view ? (
            <>
              <span className="na-kicker">AUSTRALIA · SELECT A STATE OR TERRITORY</span>
              <p>Each jurisdiction shows how far Substriva has got there and what each evidence layer can support. Victoria is the first workbench. Elsewhere, candidate official sources have been identified but none is connected, so nothing is published from them.</p>
              <p className="na-fine">There is no national coverage figure. A blank or &ldquo;Not yet assessed&rdquo; means nothing can be concluded.</p>
            </>
          ) : (
            <>
              <span className="na-kicker">{view.code} · {MATURITY_LABEL[view.maturity].toUpperCase()}</span>
              <h3>{view.name}</h3>
              <p>{MATURITY_MEANING[view.maturity]}</p>
              {view.facts.length > 0 && <ul className="na-facts">{view.facts.map((f) => <li key={f}>{f}</li>)}</ul>}
              {view.layers.length > 0 && (
                <table className="na-layers">
                  <caption>Evidence layers</caption>
                  <tbody>{view.layers.map((l) => <tr key={`${l.product}-${l.layer}`}><th scope="row">{l.layer_label}</th><td data-state={l.shown.toLowerCase()}>{stateLabel(l.shown)}</td></tr>)}</tbody>
                </table>
              )}
              <div className="na-actions">
                {view.code === 'VIC' ? (
                  <>
                    <Link className="btn btn-primary" to="/atlas/victoria">Open the Victorian workbench</Link>
                    <Link className="btn" to="/councils">See every council search</Link>
                  </>
                ) : (
                  <Link className="btn" to="/participate">Help check these sources</Link>
                )}
              </div>
            </>
          )}
        </section>}

        {variant === 'full' ? (
          <>
            <dl className="na-legend">
              {MATURITIES.map((m) => <div key={m}><dt><span className={`na-dot na-dot-${m.toLowerCase()}`} aria-hidden="true" />{MATURITY_LABEL[m]}</dt><dd>{MATURITY_MEANING[m]}</dd></div>)}
            </dl>
            <p className="na-fine">Maturity describes Substriva&apos;s own work, not the land or anyone&apos;s management of it.</p>
          </>
        ) : !view && <p className="na-fine">Select a state or territory. Maturity describes Substriva&apos;s own work, not the land or its management. There is no national coverage figure.</p>}
      </div>
    </div>
  );
}
