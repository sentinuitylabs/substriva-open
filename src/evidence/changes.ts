/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * WHAT CHANGED.
 *
 * A site that shows movement when nothing has moved is lying in a way that is
 * hard to catch, because the lie is in the rhythm rather than in any single
 * statement. This module returns real change events or an empty array, and the
 * component that renders it returns nothing at all when the array is empty.
 * There is no filler, no "last updated just now", no animation standing in for
 * activity.
 */

import type { ChangeEvent, ChangeKind } from './v02types';
import { CHANGE_KINDS } from './v02types';
import changeLogJson from '../../data/change_log.json';

const raw = changeLogJson as unknown as ChangeEvent[];

/** Anything with an unrecognised kind is dropped rather than rendered loosely. */
export const changes: ChangeEvent[] = raw
  .filter((c) => (CHANGE_KINDS as readonly string[]).includes(c.kind))
  .sort((a, b) => b.at.localeCompare(a.at));

export const CHANGE_KIND_LABEL: Record<ChangeKind, string> = {
  SOURCE_VERIFIED: 'Source verified',
  MANAGER_CHECKED: 'Manager checked',
  CORRECTION_ACCEPTED: 'Correction accepted',
  RECORD_SUPERSEDED: 'Record superseded',
  PROJECT_ADDED: 'Project added',
  WOODCHIP_SUPPLY_CHANGED: 'Material supply changed',
};

export function recentChanges(limit = 6): ChangeEvent[] {
  return changes.slice(0, limit);
}
