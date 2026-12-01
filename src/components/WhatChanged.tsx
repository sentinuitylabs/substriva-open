/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { Link } from 'react-router-dom';
import { CHANGE_KIND_LABEL, recentChanges } from '../evidence/changes';

/**
 * When nothing has changed, this component renders nothing. There is no
 * "no recent activity" panel, because an empty panel still occupies the part of
 * the page where movement is supposed to live and still implies that movement
 * is expected. Silence is the honest state.
 */
export function WhatChanged({ limit = 6 }: { limit?: number }) {
  const events = recentChanges(limit);
  if (events.length === 0) return null;

  return (
    <section className="change-rail" aria-label="What changed">
      <h2 className="change-rail-title">What changed</h2>
      <ol className="change-list">
        {events.map((event) => (
          <li key={event.id}>
            <span className="change-kind" data-kind={event.kind}>
              {CHANGE_KIND_LABEL[event.kind]}
            </span>
            <div>
              <strong>{event.subject}</strong>
              <p>{event.detail}</p>
            </div>
            <time dateTime={event.at}>{event.at.slice(0, 10)}</time>
            {event.href ? <Link to={event.href}>Open</Link> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
