/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import type { CoverageStatus, Place, EvidenceRecord, Source } from '../evidence/types';
import { FRESHNESS_LABEL, FRESHNESS_TOKEN } from '../evidence/freshness';
import { describeAbsence } from '../evidence/invariant';
import { sourcesForRecord } from '../evidence/dataset';

const COVERAGE_PRESENTATION: Record<CoverageStatus, { label: string; color: string }> = {
  PILOT_VERIFIED: { label: 'Checked by hand', color: 'var(--document)' },
  PILOT_PARTIAL: { label: 'Partly checked', color: 'var(--stale)' },
  NOT_YET_COVERED: { label: 'Not yet checked', color: 'var(--ink-faint)' },
};

export function CoverageBadge({ status }: { status: CoverageStatus }) {
  const { label, color } = COVERAGE_PRESENTATION[status];
  return (
    <span className="badge" style={{ ['--badge-color' as string]: color }}>
      {label}
    </span>
  );
}

const CLAIM_TYPE_COLOR: Record<string, string> = {
  management_responsibility: 'var(--document)',
  treatment_program_published: 'var(--document)',
  treatment_event_published: 'var(--document)',
  notification_practice_published: 'var(--document)',
  method_statement_published: 'var(--document)',
  restoration_activity_published: 'var(--living)',
  monitoring_published: 'var(--living)',
};

const CLAIM_TYPE_LABEL: Record<string, string> = {
  management_responsibility: 'Who manages it',
  treatment_program_published: 'A published treatment program',
  treatment_event_published: 'A published treatment event',
  notification_practice_published: 'How residents are notified',
  method_statement_published: 'A published method statement',
  restoration_activity_published: 'Published restoration work',
  monitoring_published: 'Published monitoring',
};

/**
 * The core sample. Documented records are bands; undocumented depth is drawn as
 * substrate rather than left out, so a place with little evidence looks empty
 * on purpose instead of looking finished.
 */
export function SoilCore({ records }: { records: EvidenceRecord[] }) {
  const bands = records.slice(0, 6);
  const substrateBands = Math.max(2, 7 - bands.length);
  return (
    <div className="core">
      <div className="core-column" aria-hidden="true">
        {bands.map((record) => (
          <div
            key={record.id}
            className="core-band"
            data-kind="record"
            style={{
              ['--band-color' as string]: CLAIM_TYPE_COLOR[record.claim_type] ?? 'var(--document)',
            }}
          />
        ))}
        {Array.from({ length: substrateBands }, (_, i) => (
          <div key={`substrate-${i}`} className="core-band" data-kind="substrate" />
        ))}
      </div>
      <div className="core-legend">
        {bands.length === 0 && (
          <p className="core-legend-row" style={{ margin: 0 }}>
            Nothing documented in the sources we checked.
          </p>
        )}
        {bands.map((record) => (
          <div
            key={record.id}
            className="core-legend-row"
            style={{
              ['--swatch-color' as string]:
                CLAIM_TYPE_COLOR[record.claim_type] ?? 'var(--document)',
            }}
          >
            <span className="swatch" />
            <span>{CLAIM_TYPE_LABEL[record.claim_type] ?? record.claim_type}</span>
          </div>
        ))}
        <div className="core-legend-row" style={{ ['--swatch-color' as string]: 'var(--hairline-bright)' }}>
          <span className="swatch" />
          <span>Not documented in the sources we checked</span>
        </div>
      </div>
    </div>
  );
}

function SourceBlock({ source }: { source: Source }) {
  return (
    <div className="source">
      <a className="source-title" href={source.url} rel="noreferrer noopener" target="_blank">
        {source.title}
      </a>
      <div className="meta">
        {source.publisher}
        {source.publication_date ? ` · published ${source.publication_date}` : ' · no publication date'}
        {` · retrieved ${source.retrieved_at}`}
        <br />
        {source.content_hash}
      </div>
    </div>
  );
}

export function RecordCard({ record }: { record: EvidenceRecord }) {
  const sources = sourcesForRecord(record);
  const accent = CLAIM_TYPE_COLOR[record.claim_type] ?? 'var(--document)';
  return (
    <article className="record" style={{ borderLeftColor: accent }}>
      <p className="record-claim">{record.claim}</p>

      <div style={{ color: FRESHNESS_TOKEN[record.freshness_class], fontSize: 'var(--step--1)' }}>
        {FRESHNESS_LABEL[record.freshness_class]}
      </div>

      <div className="kv">
        <div>
          <h4>What the source establishes</h4>
          <ul>
            {record.known.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="kv-unknown">
          <h4>What it does not establish</h4>
          <ul>
            {record.unknown.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      {sources.map((source) => (
        <SourceBlock key={source.id} source={source} />
      ))}
    </article>
  );
}

/**
 * Absence rendering. The wording is produced by describeAbsence and cannot be
 * overridden from here, which is what keeps the invariant to a single door.
 */
export function AbsencePanel({
  place,
  sourcesChecked,
}: {
  place: Place;
  sourcesChecked: Source[];
}) {
  const statement = describeAbsence(place, sourcesChecked);
  return (
    <div className="absence">
      <h3>{statement.headline}</h3>
      <p>{statement.explanation}</p>
      {statement.sourcesChecked.length > 0 && (
        <>
          <h4 style={{ fontSize: 'var(--step--1)', margin: '0 0 0.5rem' }}>Sources we checked</h4>
          <ul style={{ margin: 0, paddingLeft: '1.05rem', fontSize: 'var(--step--1)' }}>
            {statement.sourcesChecked.map((source) => (
              <li key={source.id}>
                <a href={source.url} rel="noreferrer noopener" target="_blank">
                  {source.title}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      <p style={{ marginTop: '1rem', marginBottom: 0 }}>
        <Link to={`/correct?place=${place.slug}`}>Tell us about a record we missed</Link>
      </p>
    </div>
  );
}
