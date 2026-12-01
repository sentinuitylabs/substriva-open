/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import {
  COVERAGE_LABEL,
  COVERAGE_MEANING,
  COVERAGE_STATES,
  JURISDICTION_NAME,
  JURISDICTION_ORDER,
  coverageExport,
  displayState,
  type JurisdictionCode,
} from '../coverage/states';
import { useCoverageRows, useLiveAsOf } from '../coverage/live';

/**
 * Coverage by jurisdiction. The tiles are a schematic list, not a map outline,
 * and carry no colour for "covered": a tile is only a container for its layers.
 * There is no national figure because there is no honest way to compute one.
 */
export function CoverageStatus() {
  return (
    <section className="section coverage-status" aria-labelledby="coverage-status-title">
      <div className="wrap">
        <div className="section-heading compact-heading">
          <div>
            <span className="eyebrow">COVERAGE STATUS · BY JURISDICTION AND LAYER</span>
            <h2 id="coverage-status-title">Live coverage varies by jurisdiction.</h2>
          </div>
        </div>
        <p className="map-note">
          There is no national coverage figure. Each layer is reported on its own, and a blank or &ldquo;Not yet
          assessed&rdquo; row means only that Substriva has not established anything there yet.
        </p>
        <div className="coverage-grid">
          {JURISDICTION_ORDER.map((code) => <CoverageTile key={code} code={code} />)}
        </div>
        <dl className="coverage-legend">
          {COVERAGE_STATES.map((state) => (
            <div key={state}><dt>{COVERAGE_LABEL[state]}</dt><dd>{COVERAGE_MEANING[state]}</dd></div>
          ))}
        </dl>
        <StatusAsOf />
      </div>
    </section>
  );
}

/** Same rows as /api/coverage: the dated build snapshot, refreshed from the registry once the page loads. */
function StatusAsOf() {
  const live = useLiveAsOf();
  const asOf = live ?? coverageExport.exported_at;
  return (
    <p className="map-note">
      {asOf ? `Status as of ${asOf.slice(0, 10)}` : 'No coverage assertion recorded yet'}. Layers with no registered source are not yet assessed. Machine-readable: <a href="/api/coverage">/api/coverage</a>.
    </p>
  );
}

function CoverageTile({ code }: { code: JurisdictionCode }) {
  const rows = useCoverageRows(code);
  return (
              <article className="coverage-tile" aria-label={JURISDICTION_NAME[code]}>
                <h3><span>{code}</span> {JURISDICTION_NAME[code]}</h3>
                {rows.length === 0 ? (
                  <p className="coverage-empty">{COVERAGE_LABEL.UNKNOWN}: no layer registered.</p>
                ) : (
                  <ul>
                    {rows.map((row) => {
                      const shown = displayState(row);
                      return (
                        <li key={`${row.product}-${row.layer}`}>
                          <span>{row.layer_label}</span>
                          <strong data-state={shown.toLowerCase()}>{COVERAGE_LABEL[shown]}{row.as_of ? ` (as of ${row.as_of.slice(0, 10)})` : ''}</strong>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </article>
  );
}
