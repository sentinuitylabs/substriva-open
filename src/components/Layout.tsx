/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { SubstrivaBrandLockup } from './SubstrivaBrandLockup';
import { HelpLauncher } from './HelpLauncher';
import { NavLink, Link, Outlet } from 'react-router-dom';
import { dataset, isFixtureMode, publishableRecords } from '../evidence/dataset';
import { formatDay, recheckSummary } from '../evidence/coverage';

const navItems = [
  ['For land managers', '/land-managers'],
  ['Atlas', '/atlas'],
  ['How it works', '/how-it-works'],
  ['Research & Education', '/research-access'],
  ['Security', '/security'],
  ['About', '/about'],
] as const;

export function Layout() {
  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>

      {isFixtureMode && (
        <div className="fixture-banner" role="status">
          <strong>Demonstration data.</strong> Every place, council and document on this screen is invented so the interface can be reviewed. None of it describes real land.
        </div>
      )}

      <header className="masthead">
        <div className="wrap masthead-inner">
          <Link className="wordmark wordmark-logo" to="/" aria-label="Substriva home">
            <SubstrivaBrandLockup compact showTagline={false} />
          </Link>
          <nav aria-label="Main">
            {navItems.map(([label, href]) => <NavLink key={href} to={href}>{label}</NavLink>)}
          </nav>
          <Link className="masthead-search" to="/places">Search</Link>
          {/* A full page load, so Cloudflare Access can intercept /app at the edge. */}
          <a className="masthead-signin" href="/app">Land manager sign in</a>
        </div>
      </header>

      <main id="main"><Outlet />
      <HelpLauncher /></main>

      <footer className="foot">
        <div className="wrap">
          <div className="foot-identity">
            <SubstrivaBrandLockup />
            
            <p className="foot-parent">Built for Australia. Developed under the Sentinuity Labs project name; operated by Zaak Cameron Nicholls, ABN 75 323 236 742. Moving towards an open-source release.</p>
          </div>
          <p style={{ margin: '0 0 0.5rem' }}>
            Substriva records what public documents and authoritative datasets establish about public land. Unknown is a valid state; it is never converted into a claim about treatment, condition or safety.
          </p>
          <p style={{ margin: 0 }}>
            Statewide council index: Victoria-wide. Place-layer reference corridor: {dataset.pilot.name} ({publishableRecords.length === 0 ? 'no place records published yet' : `${publishableRecords.length} place record${publishableRecords.length === 1 ? '' : 's'} published`}). Map benchmark: a partial eastern-metropolitan PLM25 extent. Dataset generated {dataset.generated_at}.{' '}<FooterRecheck />
            <Link to="/about">About</Link> · <Link to="/security">Security</Link> · <Link to="/correct">Corrections</Link> · <Link to="/help">Help & guidance</Link> · <Link to="/research-access">Research & Education</Link> · <Link to="/land-managers">For land managers</Link>
          </p>
          <p className="foot-trust">
            <Link to="/access">Institutional access</Link> · <Link to="/security">Security</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link> · Substriva is independent and is not a government service.
          </p>
        </div>
      </footer>
    </div>
  );
}

/** Council-search recheck status, computed at render; the search dates themselves are never changed. */
function FooterRecheck() {
  const r = recheckSummary();
  if (r.overdue === 0 || !r.earliestDue || !r.searchedAsOf) return null;
  return (
    <span className="recheck-overdue">
      Council searches dated {formatDay(r.searchedAsOf)}; recheck overdue since {formatDay(r.earliestDue)}.{' '}
    </span>
  );
}
