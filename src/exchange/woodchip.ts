/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * The Woodchip Exchange.
 *
 * Two things this module refuses to do:
 *
 * 1. It never infers that material is free. An arborist is not a free-chip
 *    supplier because of what industry they are in. A no-charge state has to be
 *    carried by a citable public page or by a submission from the supplier that
 *    a person has checked; anything else displays as UNKNOWN with the reason
 *    attached, rather than being quietly dropped or quietly promoted.
 *
 * 2. It never implies ecological approval. A match here is a statement about
 *    postcodes, volumes, dates and vehicle access. Whether a given pile of
 *    material belongs on a given restoration site is a decision for the people
 *    responsible for that site, and the interface says so at the point of match
 *    rather than in a footer.
 */

import type {
  CostState,
  DeliveryMode,
  WoodchipOffer,
  WoodchipRequest,
} from '../evidence/v02types';
import { NO_CHARGE_STATES } from '../evidence/v02types';

import offersJson from '../../data/woodchip_offers.json';
import requestsJson from '../../data/woodchip_requests.json';

export const offers = offersJson as unknown as WoodchipOffer[];
export const requests = requestsJson as unknown as WoodchipRequest[];

export const COST_STATE_LABEL: Record<CostState, string> = {
  FREE: 'No charge',
  FREE_IF_ON_ROUTE: 'No charge if a crew is already nearby',
  PICKUP_FREE: 'No charge, collect it yourself',
  PAID: 'Paid',
  UNKNOWN: 'Cost not established',
};

export const DELIVERY_MODE_LABEL: Record<DeliveryMode, string> = {
  DELIVERY: 'Delivered',
  PICKUP: 'Collection only',
  DELIVERY_OR_PICKUP: 'Delivery or collection',
};

export interface ResolvedCost {
  displayed: CostState;
  /** The state the record claims, before the evidence gate is applied. */
  claimed: CostState;
  downgraded: boolean;
  reason: string;
}

/**
 * The gate. A no-charge claim without evidence behind it is shown as UNKNOWN.
 */
export function resolveCost(offer: WoodchipOffer): ResolvedCost {
  const claimed = offer.cost_state;
  if (!NO_CHARGE_STATES.includes(claimed)) {
    return { displayed: claimed, claimed, downgraded: false, reason: '' };
  }

  const downgrade = (reason: string): ResolvedCost => ({
    displayed: 'UNKNOWN',
    claimed,
    downgraded: true,
    reason,
  });

  if (offer.evidence_basis === 'UNVERIFIED_SUBMISSION') {
    return downgrade('Submitted but not yet checked by a person.');
  }
  if (offer.evidence_basis === 'PUBLIC_SOURCE') {
    if (!offer.source_url) return downgrade('No public page was recorded for this offer.');
    if (!offer.last_verified) return downgrade('The public page has not been re-checked.');
    return { displayed: claimed, claimed, downgraded: false, reason: '' };
  }
  if (offer.evidence_basis === 'VERIFIED_SUPPLIER_SUBMISSION') {
    if (!offer.verified_by) return downgrade('No reviewer is recorded against this submission.');
    if (!offer.last_verified) return downgrade('The submission has no verification date.');
    return { displayed: claimed, claimed, downgraded: false, reason: '' };
  }
  return downgrade('Evidence basis not recognised.');
}

export interface DisplayOffer extends WoodchipOffer {
  cost: ResolvedCost;
}

/** Every offer, with the cost gate already applied. Nothing is hidden. */
export const displayOffers: DisplayOffer[] = offers.map((offer) => ({
  ...offer,
  cost: resolveCost(offer),
}));

/* ------------------------------------------------------------------ *
 * Matching — logistics only
 * ------------------------------------------------------------------ */

export interface MatchReason {
  /** Why these two rows appear together. Every entry is a logistics fact. */
  postcodeMatch: boolean;
  volumeCovered: boolean | null;
  modeCompatible: boolean;
}

export interface Match {
  offer: DisplayOffer;
  request: WoodchipRequest;
  reason: MatchReason;
}

function postcodeTokenMatches(token: string, postcode: string): boolean {
  if (token === postcode) return true;
  const range = token.match(/^(\d{4})-(\d{4})$/);
  if (!range) return false;
  const p = Number(postcode);
  return p >= Number(range[1]) && p <= Number(range[2]);
}

export function servesPostcode(offer: WoodchipOffer, postcode: string): boolean {
  if (!postcode) return false;
  return offer.base_postcode === postcode ||
    offer.service_postcodes.some((token) => postcodeTokenMatches(token, postcode));
}

export function offersForPostcode(postcode: string): DisplayOffer[] {
  const p = postcode.trim();
  if (!p) return displayOffers;
  return displayOffers.filter((o) => servesPostcode(o, p));
}

/**
 * Pairs an offer with a request where the geography and the volume line up.
 * This is the entire matching logic, deliberately: anything cleverer would be
 * making a judgement about material suitability that we are not in a position
 * to make.
 */
export function matchesFor(request: WoodchipRequest): Match[] {
  return displayOffers
    .filter((offer) => servesPostcode(offer, request.postcode))
    .map((offer) => ({
      offer,
      request,
      reason: {
        postcodeMatch: true,
        volumeCovered:
          request.volume_needed_m3 === null || offer.typical_load_m3 === null
            ? null
            : offer.typical_load_m3 >= request.volume_needed_m3,
        modeCompatible: offer.delivery_mode !== 'PICKUP' || request.access_notes.length > 0,
      },
    }));
}

/* ------------------------------------------------------------------ *
 * Cautions shown at the point of match, not in a footer
 * ------------------------------------------------------------------ */

export const MATERIAL_CAUTIONS = [
  'A match here is about postcodes, load size, dates and vehicle access. It is not an assessment of whether this material belongs on this site.',
  'Material can carry weed propagules, plant pathogens and soil from other sites. Receiving sites are responsible for their own biosecurity conditions, and some sites and catchments have conditions that rule out imported material entirely.',
  'Chipped material may include treated timber, painted timber or species a site will not accept. Ask what went into the load before it is on the ground.',
  'Depth, placement and timing affect whether mulch helps or smothers. Restoration projects should follow their own specifications, not a volume match.',
] as const;
