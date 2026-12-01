# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Materialise known public client routes; preserve SSR pages and protected routes."""
from pathlib import Path
import re
import argparse
import json
from pilot_contact import protect_contact, ANCHOR_HOOK

ROUTES = ('/atlas/victoria', '/walk', '/soil', '/exchange', '/community', '/woodchip', '/demo/sample-reserve')

def repair_redirects(text):
    kept = []
    for line in text.splitlines():
        parts = line.split()
        if parts and not line.lstrip().startswith('#'):
            source = parts[0]
            if source.rstrip('/') in ROUTES or source == '/demo/*':
                if len(parts) != 3 or parts[1] not in ('/shell.html', '/shell') or parts[2] != '200':
                    raise ValueError('Unexpected redirect for '+source+'; review before changing it')
                continue
        kept.append(line)
    return '\n'.join(kept).rstrip()+'\n'

def finalize(root):
    dist = root / 'dist'
    shell = dist / 'shell.html'
    if not shell.is_file():
        raise ValueError('Missing dist/shell.html. Run the existing prerender:routes script first.')
    content = shell.read_text(encoding='utf-8')
    if not re.search(r'<div\s+id=[\"\']root[\"\']\s*>\s*</div>', content):
        raise ValueError('shell.html is not an empty application shell')
    if 'noindex' not in content.lower() or not re.search(r'<script[^>]+src=', content):
        raise ValueError('shell.html must retain its noindex label and script entry')
    redirect_file = dist / '_redirects'
    text = repair_redirects(redirect_file.read_text(encoding='utf-8'))
    for route in ROUTES:
        page = dist / route.lstrip('/') / 'index.html'
        page.parent.mkdir(parents=True, exist_ok=True)
        page.write_text(content+'\n<!-- SUBSTRIVA_ROUTE_REPAIR_20261011 '+route+' -->\n', encoding='utf-8')
    redirect_file.write_text(text, encoding='utf-8')
    pilot_page = dist / 'land-managers/index.html'
    pilot_page.write_text(protect_contact(pilot_page.read_text(encoding='utf-8')), encoding='utf-8')
    verify(root)
    print('PUBLIC ROUTE FILES: PASS ('+str(len(ROUTES))+' routes)')

def verify(root):
    dist = root / 'dist'
    text = (dist / '_redirects').read_text(encoding='utf-8')
    assert text == repair_redirects(text), 'Client-route rewrites still override route entry files'
    for route in ROUTES:
        page = dist / route.lstrip('/') / 'index.html'
        content = page.read_text(encoding='utf-8')
        assert 'SUBSTRIVA_ROUTE_REPAIR_20261011 '+route in content, route+' marker missing'
        for src in re.findall(r'<script[^>]+src=[\"\']([^\"\']+)', content):
            if src.startswith('/'):
                assert (dist / src.lstrip('/')).is_file(), 'Missing script '+src
    pilot = (dist / 'land-managers/index.html').read_text(encoding='utf-8')
    assert '<!--email_off-->' in pilot and '<!--/email_off-->' in pilot, 'Pilot contact exception missing'
    assert protect_contact(pilot) == pilot, 'Pilot mailto is not protected'
    assert ANCHOR_HOOK in (root / 'src/routes/LandManagers.tsx').read_text(encoding='utf-8'), 'Pilot scroll hook missing'
    home = (root / 'src/routes/Home.tsx').read_text(encoding='utf-8')
    assert re.search(r'(?:to|href)=[\"\']/land-managers/#pilot[\"\'][^>]*>\s*Ask about an evaluation', home), 'Homepage evaluation CTA incorrect'

if __name__ == '__main__':
    p=argparse.ArgumentParser();p.add_argument('--root',default='.');p.add_argument('--verify',action='store_true');args=p.parse_args()
    root=Path(args.root).resolve()
    if args.verify: verify(root); print('PUBLIC ROUTE VERIFICATION: PASS')
    else: finalize(root)
