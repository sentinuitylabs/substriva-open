/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { Layout } from '../src/components/Layout';
import { parseCoordinates } from '../src/app/search';

describe('sign-in entry and routing', () => {
  it('the public masthead sends land managers to the public overview before authentication', () => {
    const html = renderToString(createElement(MemoryRouter, null, createElement(Layout)));
    expect(html).toMatch(/<a class="masthead-signin" href="\/app">Land manager sign in<\/a>/);
  });
  it('the land-managers page links to the same sign-in', () => {
    expect(readFileSync('src/routes/LandManagers.tsx', 'utf8')).toContain('<a className="btn" href="/app">Land manager sign in</a>');
  });
  it('the app routes /app/* to the workspace, outside the public layout', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    expect(app).toMatch(/<Workspace \/><\/Suspense>} path="app\/\*"/);
  });
  it('the workspace never renders organisation data before /api/institution/workspace succeeds', () => {
    const src = readFileSync('src/app/Workspace.tsx', 'utf8');
    expect(src).toContain("if (load.state === 'error') return <SignedOutOrRefused error={load.error} />;");
    expect(src).not.toMatch(/localStorage|sessionStorage/);
    expect(src + readFileSync('src/app/WorkspaceMap.tsx', 'utf8')).not.toMatch(/VITE_[A-Z_]*(KEY|TOKEN|SECRET)/);
  });
});

describe('coordinate search', () => {
  it('accepts lat,lon or lon,lat in Australian ranges', () => {
    expect(parseCoordinates('-37.7784, 145.2148')).toEqual([-37.7784, 145.2148]);
    expect(parseCoordinates('145.2148 -37.7784')).toEqual([-37.7784, 145.2148]);
  });
  it('refuses ambiguous or non-Australian input rather than guessing', () => {
    expect(parseCoordinates('37.7, 145.2')).toBeNull();
    expect(parseCoordinates('339000, 5818000')).toBeNull();
    expect(parseCoordinates('Entry garden bed')).toBeNull();
  });
});
