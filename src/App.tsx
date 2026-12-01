/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { About } from './routes/About';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Home } from './routes/Home';
import { Places, PlaceDossier, ManagerPage } from './routes/Place';
import { HowItWorks, NotFound } from './routes/HowItWorks';
import { Correct } from './routes/Correct';
import { Councils } from './routes/Councils';
import { Woodchip } from './routes/Woodchip';
import { Participate } from './routes/Participate';
import { Atlas, Walk, Soil, Exchange, Research, Community } from './routes/Surfaces';
import { AustraliaAtlas } from './routes/AustraliaAtlas';
import { Stewardship } from './routes/Stewardship';
import { Evaluate } from './routes/Evaluate';
import { Mission } from './routes/Mission';
import { Access, Privacy, Security, Terms } from './routes/Trust';
import { Help } from './routes/Help';
import { ResearchAccess } from './routes/ResearchAccess';

/* Land-manager integration (30 Sep 2026): both routes lazy-loaded so the main bundle is unchanged. */
const LandManagers = lazy(() => import('./routes/LandManagers').then((m) => ({ default: m.LandManagers })));
/* Council pilot workspace: Cloudflare Access protects /app* at the edge; the API re-verifies every request. */
const Workspace = lazy(() => import('./app/Workspace').then((m) => ({ default: m.Workspace })));
const DemoMaroondah = lazy(() => import('./routes/DemoMaroondah').then((m) => ({ default: m.DemoMaroondah })));

/** The route tree, without a router, so the build can pre-render public routes (tools/ssr/prerender_routes.tsx). */
export function AppRoutes() {
  return (
      <Routes>
        <Route element={<Suspense fallback={<p style={{ padding: '2rem' }}>Loading demonstration…</p>}><DemoMaroondah /></Suspense>} path="demo/sample-reserve" />
        <Route element={<Navigate replace to="/demo/sample-reserve" />} path="demo/maroondah" />
        <Route element={<Suspense fallback={<p style={{ padding: '2rem' }}>Opening workspace…</p>}><Workspace /></Suspense>} path="app/*" />
        <Route element={<Layout />} path="/">
          <Route element={<Home />} index />
          <Route element={<AustraliaAtlas />} path="atlas" />
          <Route element={<Mission />} path="mission" />
          <Route element={<Atlas />} path="atlas/victoria" />
          <Route element={<Walk />} path="walk" />
          <Route element={<Soil />} path="soil" />
          <Route element={<Exchange />} path="exchange" />
          <Route element={<Research />} path="research" />
          <Route element={<ResearchAccess />} path="research-access" />
          <Route element={<Community />} path="community" />
          <Route element={<Places />} path="places" />
          <Route element={<PlaceDossier />} path="place/:slug" />
          <Route element={<ManagerPage />} path="manager/:id" />
          <Route element={<HowItWorks />} path="how-it-works" />
          <Route element={<About />} path="about" />
          <Route element={<Help />} path="help" />
          <Route element={<Correct />} path="correct" />
          <Route element={<Councils />} path="councils" />
          <Route element={<Woodchip />} path="woodchip" />
          <Route element={<Participate />} path="participate" />
          <Route element={<Stewardship />} path="stewardship" />
          <Route element={<Evaluate />} path="evaluate" />
          <Route element={<Suspense fallback={null}><LandManagers /></Suspense>} path="land-managers" />
          <Route element={<Access />} path="access" />
          <Route element={<Security />} path="security" />
          <Route element={<Privacy />} path="privacy" />
          <Route element={<Terms />} path="terms" />
          <Route element={<NotFound />} path="*" />
        </Route>
      </Routes>
  );
}

export function App() {
  return <BrowserRouter><AppRoutes /></BrowserRouter>;
}
