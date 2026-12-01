/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment jsdom
/**
 * Public-language regression checks over every public route as a reader sees it (rendered, tags stripped).
 * Added in the 11 Oct 2026 public-language review. Never weaken these to pass a build.
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/App';

const ROUTES = ['/', '/atlas', '/mission', '/atlas/victoria', '/walk', '/soil', '/exchange', '/research', '/community', '/places',
  '/how-it-works', '/about', '/help', '/correct', '/councils', '/woodchip', '/participate', '/stewardship', '/access', '/security',
  '/privacy', '/terms'];
const pages = ROUTES.map((route) => {
  const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [route] }, createElement(AppRoutes)));
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ');
  return { route, html, text, lower: text.toLowerCase() };
});

describe('every public route renders', () => {
  it.each(ROUTES)('%s renders non-trivial content', (route) => {
    expect(pages.find((p) => p.route === route)!.text.length).toBeGreaterThan(400);
  });
});

describe('coverage claims are stated at their real strength', () => {
  it('never calls an automated web search a completed check or says councils were simply "searched"', () => {
    for (const p of pages) {
      expect(p.lower, p.route).not.toContain('completed source check');
      expect(p.lower, p.route).not.toContain('searched at least once');
    }
  });
  it('does not describe agencies Substriva has not connected as integrations in progress', () => {
    for (const p of pages) expect(p.lower, p.route).not.toContain('integration building');
  });
  it('does not call the place-layer pilot the map benchmark', () => {
    for (const p of pages) expect(p.lower, p.route).not.toContain('current spatial benchmark: gardiners creek');
  });
});

describe('no build, developer or encoding artefacts reach readers', () => {
  it('shows no environment-variable names or deployment instructions', () => {
    for (const p of pages) {
      expect(p.text, p.route).not.toMatch(/\bVITE_[A-Z_]+|provision the D1|wrangler|PARTNERS_DB|ACCESS_AUD/);
    }
  });
  it('contains no mojibake', () => {
    for (const p of pages) {
      expect(p.text, p.route).not.toMatch(/\u00C2[\u00A0-\u00BF]|\u00C3.|\u00E2(?:\u20AC|\u2020)|\uFFFD/);
      expect(p.text, p.route).not.toMatch(/\s\?\?\s/);                       // a lost separator rendered as "??"
    }
  });
  it('links the machine-readable feed at a route that exists', () => {
    for (const p of pages) expect(p.html, p.route).not.toContain('/api/feed.json');
  });
});

describe('legal and endorsement boundary', () => {
  it.each(['legally approved', 'legally cleared', 'government approved', 'government certified', 'government-certified', 'endorsed by',
    'in partnership with', 'official partner', 'irap assessed', 'iso 27001 certified', 'fully compliant'])('no page asserts "%s"', (phrase) => {
    for (const p of pages) expect(p.lower, p.route).not.toContain(phrase);
  });
  it('states independence and context-not-clearance on the homepage', () => {
    const home = pages.find((p) => p.route === '/')!;
    expect(home.text).toContain('Substriva is independent and is not a government service.');
    expect(home.text).toContain('Context, not clearance.');
  });
});

describe('privacy and location boundary', () => {
  it('names neither the founder starting site nor a street anywhere public', () => {
    for (const p of pages) expect(p.lower, p.route).not.toMatch(/hillcrest|warrock/);
  });
  it('tells community contributors not to send health details', () => {
    const community = pages.find((p) => p.route === '/community')!;
    expect(community.text).toContain('Do not include health or symptom information');
  });
});
