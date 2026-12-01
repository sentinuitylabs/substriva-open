/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import type { ReactNode } from 'react';
import type { CaptureSession } from '../engine';
import { EVENT_TYPE_LABEL, type EventType } from '../../sites/types';
import { MAY_INFER, MAY_NOT_INFER, STATE_MEANING, STATE_SHORT, validateRecord, type ContextRecord, type Derivation, type PublicState } from '../records';

export const FLOW = ['Managed area', 'Record', 'Pocket capture', 'Finish', 'Geometry review', 'Evidence QA', 'Publication gate', 'Public map'] as const;

/** The operator journey, always visible during the workflow so the reviewer knows where they are. */
export function FlowRail({ current }: { current: number }) {
  return (
    <ol className="dm-flow" aria-label="Land-manager workflow">
      {FLOW.map((label, i) => (
        <li key={label} data-state={i < current ? 'done' : i === current ? 'current' : 'todo'} aria-current={i === current ? 'step' : undefined}>
          <span className="dm-flow-n" aria-hidden="true">{i < current ? '✓' : i + 1}</span>
          <span className="dm-flow-l">{label}</span>
        </li>
      ))}
    </ol>
  );
}

export function SampleTag({ children = 'DEMO / SAMPLE' }: { children?: ReactNode }) {
  return <span className="dm-sample">{children}</span>;
}

/** Pocket mode: large targets, glanceable state, safe to lock the screen. Driven by the real engine state. */
export function PocketPhone({ s, playing, points, onStart, onPause, onResume, onFinish, finishReady }: {
  s: CaptureSession; playing: boolean; points: number; finishReady: boolean;
  onStart: () => void; onPause: () => void; onResume: () => void; onFinish: () => void;
}) {
  const last = s.segments.flat().at(-1);
  return (
    <div className="dm-phone" data-state={s.state} role="group" aria-label="Phone in pocket mode (simulated)">
      <div className="dm-phone-notch" aria-hidden="true" />
      <p className="dm-phone-mode">{s.state === 'ACTIVE' ? 'POCKET MODE · RECORDING' : s.state === 'PAUSED' ? 'PAUSED · NOT RECORDING' : s.state === 'FINISHED' ? 'CAPTURE FINISHED' : 'READY'}</p>
      <p className="dm-phone-big">{points}<span> points</span></p>
      <p className="dm-phone-sub">{s.segments.length} segment{s.segments.length === 1 ? '' : 's'}{last ? ` · GPS ±${last.accuracyM} m` : ''}</p>
      <div className="dm-phone-actions">
        {s.state === 'READY' && <button type="button" className="dm-btn dm-btn-primary dm-phone-btn" onClick={onStart}>Start</button>}
        {s.state === 'ACTIVE' && <button type="button" className="dm-btn dm-phone-btn" onClick={onPause} disabled={playing}>Pause</button>}
        {s.state === 'PAUSED' && <button type="button" className="dm-btn dm-btn-primary dm-phone-btn" onClick={onResume}>Resume</button>}
        {(s.state === 'ACTIVE' || s.state === 'PAUSED') && <button type="button" className="dm-btn dm-phone-btn" onClick={onFinish} disabled={!finishReady}>Finish</button>}
      </div>
      <p className="dm-phone-foot">{s.state === 'ACTIVE' ? 'Phone can go in a pocket. Location is recorded only while this says RECORDING.' : s.state === 'PAUSED' ? 'Nothing is recorded while paused.' : s.state === 'FINISHED' ? 'Sent for review. Not public.' : 'Nothing is recorded until Start.'}</p>
    </div>
  );
}

const ACTIVITIES: EventType[] = ['REMOVAL', 'PLANTING', 'MOWING', 'HERBICIDE_APPLICATION'];

export function RecordEditor({ record, onChange, sourceKind, onSourceKind }: {
  record: ContextRecord; onChange: (r: ContextRecord) => void;
  sourceKind: 'document' | 'observation'; onSourceKind: (k: 'document' | 'observation') => void;
}) {
  const issues = validateRecord(record);
  return (
    <div className="dm-record">
      <div className="dm-record-head"><strong>Treatment / context record</strong> <SampleTag /></div>
      <label className="dm-field"><span>Activity</span>
        <select value={record.activity} onChange={(e) => onChange({ ...record, activity: e.target.value as EventType })}>
          {ACTIVITIES.map((a) => <option key={a} value={a}>{EVENT_TYPE_LABEL[a]}</option>)}
        </select>
      </label>
      <label className="dm-field"><span>Month</span><input value={record.occurredMonth} readOnly aria-readonly="true" /></label>
      <fieldset className="dm-field dm-radio">
        <legend>Primary source</legend>
        <label><input type="radio" name="dm-src" checked={sourceKind === 'document'} onChange={() => onSourceKind('document')} /> Works order WO-DEMO-0142 <SampleTag>SAMPLE</SampleTag></label>
        <label><input type="radio" name="dm-src" checked={sourceKind === 'observation'} onChange={() => onSourceKind('observation')} /> Field observation only <SampleTag>SAMPLE</SampleTag></label>
      </fieldset>
      <div className="dm-kn">
        <div><span>Known</span><ul>{record.known.map((k) => <li key={k}>{k}</li>)}</ul></div>
        <div><span>Not known</span><ul>{record.unknown.map((k) => <li key={k}>{k}</li>)}</ul></div>
      </div>
      {issues.length ? (
        <div className="dm-alert" role="alert"><strong>Cannot save yet.</strong><ul>{issues.map((i) => <li key={i.field + i.message}>{i.message}</li>)}</ul></div>
      ) : <p className="dm-ok" role="status"><span aria-hidden="true">✓</span> Record valid. Saved as a draft: not public.</p>}
    </div>
  );
}

export function StateChip({ state }: { state: PublicState | 'NOT_PUBLIC' }) {
  const label = state === 'NOT_PUBLIC' ? 'Not public' : STATE_SHORT[state];
  return <span className="dm-state" data-state={state}>{label}</span>;
}

export function DerivationPanel({ d }: { d: Derivation }) {
  return (
    <div className="dm-derive">
      <p><strong>Public label:</strong> <StateChip state={d.state} />{d.state === 'NOT_PUBLIC' && <> <span className="dm-note">would carry: {d.applies.map((s) => STATE_SHORT[s]).join(' · ') || 'Unknown'}</span></>}</p>
      <ul className="dm-derive-list">{d.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
    </div>
  );
}

export function StatesLegend({ compact = false }: { compact?: boolean }) {
  const order: PublicState[] = ['OFFICIAL', 'CORROBORATED', 'LOCATION-RECORDED', 'UNKNOWN', 'CAUTION'];
  return (
    <dl className={compact ? 'dm-states dm-states-compact' : 'dm-states'}>
      {order.map((s) => <div key={s}><dt><StateChip state={s} /></dt><dd>{STATE_MEANING[s]}</dd></div>)}
    </dl>
  );
}

export function InferencePanel() {
  return (
    <div className="dm-infer">
      <div><h3>The public may infer</h3><ul>{MAY_INFER.map((x) => <li key={x}>{x}</li>)}</ul></div>
      <div><h3>The public may not infer</h3><ul>{MAY_NOT_INFER.map((x) => <li key={x}>{x}</li>)}</ul></div>
    </div>
  );
}

export { PILOT_STEPS } from '../records';
