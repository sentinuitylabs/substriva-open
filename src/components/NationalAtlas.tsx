/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useMemo, useState } from 'react';
import { AtlasMap } from '../map/LazyAtlasMap';
import {
  COVERAGE_LABEL,
  JURISDICTION_NAME,
  displayState,
  type JurisdictionCode,
} from '../coverage/states';
import { useCoverageRows } from '../coverage/live';

type StateCode = Exclude<JurisdictionCode, 'AU' | 'OT'>;

type Shape = {
  code: StateCode;
  labelX: number;
  labelY: number;
  points?: string;
  path?: string;
};

// Deliberately simplified navigation geometry: this is a jurisdiction selector,
// not a legal boundary product. The real parcel geometry only appears in the
// Victoria workbench below.
const SHAPES: Shape[] = [
  { code: 'WA', labelX: 205, labelY: 305, points: '78,132 114,103 159,97 192,112 235,109 268,127 268,382 235,393 198,414 158,410 125,380 100,345 81,303 70,252 71,195' },
  { code: 'NT', labelX: 354, labelY: 205, points: '268,127 337,113 398,116 432,140 431,285 268,285' },
  { code: 'SA', labelX: 359, labelY: 353, points: '268,285 431,285 452,404 420,430 386,429 363,414 333,423 303,408 268,382' },
  { code: 'QLD', labelX: 532, labelY: 217, points: '431,140 483,118 534,119 574,141 603,176 619,215 608,253 589,282 566,298 535,288 504,287 475,292 431,285' },
  { code: 'NSW', labelX: 530, labelY: 346, points: '431,285 475,292 504,287 535,288 566,298 586,327 580,359 561,386 535,402 503,400 475,414 452,404' },
  { code: 'VIC', labelX: 508, labelY: 431, points: '452,404 475,414 503,400 535,402 548,420 529,441 497,452 464,444 420,430' },
  { code: 'TAS', labelX: 502, labelY: 505, points: '475,471 500,463 525,474 522,501 505,522 484,513 470,493' },
];

function StateButton({ shape, selected, onSelect }: { shape: Shape; selected: boolean; onSelect: (code: StateCode) => void }) {
  const common = {
    className: `national-state${selected ? ' is-selected' : ''}${shape.code === 'VIC' ? ' is-origin' : ''}`,
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': `${JURISDICTION_NAME[shape.code]} — open jurisdiction status`,
    onClick: () => onSelect(shape.code),
    onKeyDown: (event: React.KeyboardEvent<SVGElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onSelect(shape.code);
      }
    },
  };

  return (
    <g>
      {shape.points ? <polygon points={shape.points} {...common} /> : <path d={shape.path} {...common} />}
      <text className="national-state-label" x={shape.labelX} y={shape.labelY} textAnchor="middle">{shape.code}</text>
    </g>
  );
}

function CoveragePanel({ code }: { code: StateCode }) {
  const rows = useCoverageRows(code);
  return (
    <aside className="national-state-panel" aria-live="polite">
      <div className="national-panel-head">
        <div>
          <span className="research-kicker">JURISDICTION STATUS</span>
          <h3>{JURISDICTION_NAME[code]}</h3>
        </div>
        <span className={`national-jurisdiction-code${code === 'VIC' ? ' is-origin' : ''}`}>{code}</span>
      </div>
      <p className="national-panel-intro">
        {code === 'VIC'
          ? 'Victoria is the current detailed Atlas benchmark. Select the workbench below to inspect real PLM25 parcel geometry.'
          : 'The national spine can carry this jurisdiction now, but only the layer states below are asserted. No detailed parcel Atlas is implied.'}
      </p>
      <div className="national-layer-list">
        {rows.length === 0 ? (
          <div className="national-layer-row is-empty"><span>No registered layer</span><strong>{COVERAGE_LABEL.UNKNOWN}</strong></div>
        ) : rows.map((row) => {
          const shown = displayState(row);
          return (
            <div className="national-layer-row" key={`${row.product}-${row.layer}`}>
              <div><span>{row.layer_label}</span><small>{row.product}</small></div>
              <strong data-state={shown.toLowerCase()}>{COVERAGE_LABEL[shown]}</strong>
            </div>
          );
        })}
      </div>
      <p className="map-note">These labels describe Substriva&apos;s integration state only. They do not describe land condition, treatment status or management quality.</p>
    </aside>
  );
}

export function NationalAtlas() {
  const [selected, setSelected] = useState<StateCode | null>(null);
  const selectedName = useMemo(() => selected ? JURISDICTION_NAME[selected] : null, [selected]);

  return (
    <div className={`national-atlas-shell${selected ? ' has-selection' : ''}`}>
      <div className="national-atlas-toolbar">
        <div>
          <span className="research-kicker">AUSTRALIA · NATIONAL RESPONSIBILITY SPINE</span>
          <h2>{selectedName ? `${selectedName} selected` : 'Choose a jurisdiction.'}</h2>
          <p>{selected ? 'Layer status expands instantly. Victoria additionally opens the detailed parcel workbench.' : 'Australia is the scope. Each state or territory keeps its own evidence state.'}</p>
        </div>
        {selected && <button className="btn national-reset" type="button" onClick={() => setSelected(null)}>← Australia</button>}
      </div>

      <div className="national-atlas-stage">
        <div className="national-map-card">
          <svg className="national-map-svg" viewBox="40 70 610 480" role="group" aria-label="Schematic Australia jurisdiction selector">
            <defs>
              <filter id="stateGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="5" result="blur" />
                <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
            </defs>
            <g className="national-grid-lines" aria-hidden="true">
              <path d="M110 105L520 515M150 90L565 475M78 190L605 190M75 285L615 285M112 385L574 385" />
              <circle cx="430" cy="432" r="115" />
              <circle cx="430" cy="432" r="185" />
            </g>
            {SHAPES.map((shape) => <StateButton key={shape.code} shape={shape} selected={selected === shape.code} onSelect={setSelected} />)}
            <g className="national-act" role="button" tabIndex={0} aria-label="Australian Capital Territory — open jurisdiction status" onClick={() => setSelected('ACT')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') setSelected('ACT'); }}>
              <circle className={`national-act-dot${selected === 'ACT' ? ' is-selected' : ''}`} cx="551" cy="366" r="7" />
              <text x="565" y="369">ACT</text>
            </g>
            <g className="national-origin-pulse" aria-hidden="true">
              <circle cx="493" cy="429" r="9" />
              <circle cx="493" cy="429" r="18" />
            </g>
          </svg>
          <div className="national-map-caption">
            <span>SCHEMATIC NAVIGATION · NOT LEGAL BOUNDARY GEOMETRY</span>
            <span className="national-origin-key"><i /> Melbourne origin / Victoria benchmark</span>
          </div>
        </div>
        {selected ? <CoveragePanel code={selected} /> : (
          <aside className="national-state-panel national-state-panel-empty">
            <span className="research-kicker">HOW TO READ THIS</span>
            <h3>National shell. State evidence.</h3>
            <p>Substriva can present one Australian system without flattening every jurisdiction into a single coverage claim. Select a state or territory to inspect only what is actually loaded there.</p>
            <div className="national-principles">
              <span><b>01</b> Australia = product scope</span>
              <span><b>02</b> State = evidence boundary</span>
              <span><b>03</b> Parcel geometry = source-backed only</span>
            </div>
          </aside>
        )}
      </div>

      {selected === 'VIC' && (
        <div className="national-vic-expansion">
          <div className="national-vic-heading">
            <div><span className="eyebrow">AUSTRALIA → VICTORIA</span><h2>Victoria expands into the operational Atlas.</h2></div>
            <p>Real PLM25 geometry begins here. The national selector above remains intentionally schematic.</p>
          </div>
          <AtlasMap />
        </div>
      )}
    </div>
  );
}
