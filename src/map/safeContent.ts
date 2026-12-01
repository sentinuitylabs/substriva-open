/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
/**
 * Leaflet treats a string passed to bindPopup / bindTooltip as HTML. Anything that did not originate in this
 * codebase (community submissions, moderator summaries, third-party GeoJSON attributes) must reach Leaflet as a
 * DOM node built with textContent, never as an interpolated string. Security pass, 11 Oct 2026.
 */

export interface CommunityPopupInput {
  place_description?: unknown;
  public_summary?: unknown;
}

const asText = (value: unknown, fallback: string, max = 400) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;

/** A plain text element: whatever the value contains is displayed, never parsed. */
export function textElement(doc: Document, value: unknown, fallback = '', tag: 'span' | 'strong' = 'span'): HTMLElement {
  const el = doc.createElement(tag);
  el.textContent = asText(value, fallback);
  return el;
}

/** Popup body for a reviewed community observation. */
export function communityPopupContent(doc: Document, observation: CommunityPopupInput): HTMLElement {
  const root = doc.createElement('div');
  root.className = 'community-popup';
  root.appendChild(textElement(doc, observation.place_description, 'Community observation', 'strong'));
  root.appendChild(doc.createElement('br'));
  root.appendChild(textElement(doc, observation.public_summary, 'Reviewed community evidence'));
  root.appendChild(doc.createElement('br'));
  const small = doc.createElement('small');
  small.textContent = 'Community evidence · not an official treatment record';
  root.appendChild(small);
  return root;
}
