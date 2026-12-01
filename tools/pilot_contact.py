# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
import re

ANCHOR_HOOK='SUBSTRIVA_PILOT_ANCHOR_R2'

def patch_component(text):
    if ANCHOR_HOOK in text:
        old="document.getElementById('pilot')?.scrollIntoView({ block: 'start', behavior: 'auto' });"
        replacement="""const pilot = document.getElementById('pilot');
        if (!pilot) return;
        // SUBSTRIVA_PILOT_HEADER_OFFSET_R3: keep the heading below the sticky header.
        const headerHeight = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
        pilot.style.scrollMarginTop = `${headerHeight + 24}px`;
        pilot.scrollIntoView({ block: 'start', behavior: 'auto' });"""
        if 'SUBSTRIVA_PILOT_HEADER_OFFSET_R3' in text: return text
        if text.count(old) != 1: raise ValueError('Unexpected existing pilot scroll hook; no edits made')
        return text.replace(old, replacement, 1)
    declaration='export function LandManagers() {'
    if text.count(declaration)!=1:
        raise ValueError('Expected one exported LandManagers function; no edits made')
    if not re.search(r'id=[\"\']pilot[\"\']', text):
        raise ValueError('LandManagers is missing the pilot section; no edits made')
    hook='''
  // SUBSTRIVA_PILOT_ANCHOR_R2: the lazy route mounts after the browser's initial hash jump.
  usePilotAnchorEffect(() => {
    let frame = 0;
    const moveToPilot = () => {
      if (window.location.hash !== '#pilot') return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        document.getElementById('pilot')?.scrollIntoView({ block: 'start', behavior: 'auto' });
      });
    };
    moveToPilot();
    window.addEventListener('hashchange', moveToPilot);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', moveToPilot);
    };
  }, []);
'''
    return patch_component("import { useEffect as usePilotAnchorEffect } from 'react';\n"+text.replace(declaration,declaration+hook,1))

PILOT_LINK=re.compile(r'<a\b[^>]*\bhref=[\"\']mailto:(?:pilots@substriva\.com\.au|substriva@gmail\.com)(?:\?[^\"\']*)?[\"\'][^>]*>.*?</a>',re.S|re.I)

def protect_contact(html):
    if not re.search(r'id=[\"\']pilot[\"\']',html):raise ValueError('Built pilot page lacks #pilot')
    if not PILOT_LINK.search(html):raise ValueError('Built page lacks the expected pilot-contact mailto link')
    def wrap(m):
        if html[max(0,m.start()-16):m.start()].endswith('<!--email_off-->'): return m[0]
        return '<!--email_off-->'+m[0]+'<!--/email_off-->'
    return PILOT_LINK.sub(wrap,html)
