/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * THE PUBLICATION STATE MACHINE
 *
 *   INDEXED
 *     -> SOURCE_CHECKED
 *       -> CANDIDATE_SOURCE
 *         -> CANDIDATE_CLAIM
 *           -> REVIEWER_VERIFIED
 *             -> PUBLISHED
 *
 * A crawler or a model may move an item as far as CANDIDATE_CLAIM and no
 * further. The step from CANDIDATE_CLAIM to REVIEWER_VERIFIED is the only
 * place where something becomes true enough to show a member of the public,
 * and a machine cannot take it. That is the whole point of the module.
 *
 * The gate is a pure function so it can be called from the ingest tool, the
 * build verifier and the test suite alike, and so there is exactly one
 * definition of who may promote what.
 */

import type { PipelineActor } from './v02types';
import { MACHINE_ACTORS } from './v02types';

export const PIPELINE_STAGES = [
  'INDEXED',
  'SOURCE_CHECKED',
  'CANDIDATE_SOURCE',
  'CANDIDATE_CLAIM',
  'REVIEWER_VERIFIED',
  'PUBLISHED',
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

/** The furthest a machine actor may advance anything, ever. */
export const MACHINE_CEILING: PipelineStage = 'CANDIDATE_CLAIM';

/** Stages whose contents may be rendered on a public route. */
export const PUBLIC_STAGES: readonly PipelineStage[] = ['PUBLISHED'];

const ORDER = new Map<PipelineStage, number>(PIPELINE_STAGES.map((s, i) => [s, i]));

export interface Promotion {
  from: PipelineStage;
  to: PipelineStage;
  actor: PipelineActor;
  /** Required for any promotion into REVIEWER_VERIFIED or beyond. */
  reviewer_id?: string | null;
  reviewed_at?: string | null;
}

export interface PromotionVerdict {
  allowed: boolean;
  reason: string;
}

const OK: PromotionVerdict = { allowed: true, reason: 'promotion permitted' };
const deny = (reason: string): PromotionVerdict => ({ allowed: false, reason });

/**
 * The single gate. Every path that changes an item's stage runs through here.
 */
export function evaluatePromotion(promotion: Promotion): PromotionVerdict {
  const { from, to, actor } = promotion;
  const fromIndex = ORDER.get(from);
  const toIndex = ORDER.get(to);

  if (fromIndex === undefined) return deny(`unknown stage "${from}"`);
  if (toIndex === undefined) return deny(`unknown stage "${to}"`);
  if (toIndex <= fromIndex) return deny('a stage may only move forward');
  if (toIndex - fromIndex > 1) return deny('stages may not be skipped');

  if (MACHINE_ACTORS.includes(actor) && toIndex > ORDER.get(MACHINE_CEILING)!) {
    return deny(
      `${actor} may propose up to ${MACHINE_CEILING}; a person must carry it further`,
    );
  }

  if (to === 'REVIEWER_VERIFIED' || to === 'PUBLISHED') {
    if (actor !== 'REVIEWER') {
      return deny(`only a REVIEWER may promote to ${to}`);
    }
    if (!promotion.reviewer_id) {
      return deny(`promotion to ${to} requires an identified reviewer`);
    }
    if (!promotion.reviewed_at) {
      return deny(`promotion to ${to} requires a review timestamp`);
    }
  }

  return OK;
}

export function canPublish(stage: PipelineStage): boolean {
  return PUBLIC_STAGES.includes(stage);
}

/**
 * Convenience for the ingest tool: the stage an item lands in when a machine
 * has done everything it is permitted to do.
 */
export function machineTerminalStage(hasClaim: boolean, hasSource: boolean): PipelineStage {
  if (hasClaim) return 'CANDIDATE_CLAIM';
  if (hasSource) return 'CANDIDATE_SOURCE';
  return 'SOURCE_CHECKED';
}
