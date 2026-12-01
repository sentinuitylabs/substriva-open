/*
 * Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import '../styles/help.css';

export function HelpLauncher() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLElement>('a,button')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return <div className="help-launcher">
    {open && <div className="help-launcher-panel" ref={panelRef} role="dialog" aria-label="Substriva help">
      <div className="help-launcher-head"><div><span>SUBSTRIVA</span><strong>How can we help?</strong></div><button type="button" onClick={() => setOpen(false)} aria-label="Close help">×</button></div>
      <p>Find an answer, raise a data concern, or contact the team. Support is human-reviewed by default.</p>
      <nav aria-label="Help options">
        <Link to="/help#faq" onClick={() => setOpen(false)}>Browse common questions <span>→</span></Link>
        <Link to="/help#ask" onClick={() => setOpen(false)}>Ask for help <span>→</span></Link>
        <Link to="/help?type=data#ask" onClick={() => setOpen(false)}>Report a data issue <span>→</span></Link>
        <Link to="/land-managers" onClick={() => setOpen(false)}>Land-manager pilots <span>→</span></Link>
      </nav>
      <small>No public AI assistant. Do not send passwords, tokens or sensitive personal information.</small>
    </div>}
    <button className="help-launcher-button" type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}><span className="help-launcher-dot" aria-hidden="true" />{open ? 'Close' : 'Ask for help'}</button>
  </div>;
}
