#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Sign-off for tools/prerender.py against a fictional fixture in a temporary dist."""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = """<!doctype html><html><head><meta charset="utf-8" /><title>Substriva</title>
<meta name="description" content="default" /><meta property="og:title" content="d" />
<meta property="og:description" content="d" /><meta property="og:url" content="https://substriva.com.au/" />
</head><body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>"""
SITEMAP = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n'


def run(dist: Path, sites: Path, records: Path) -> str:
    out = subprocess.run([sys.executable, str(ROOT / 'tools/prerender.py'), '--dist', str(dist), '--sites', str(sites),
                          '--records', str(records)], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return out.stdout


with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    dist = tmp / 'dist'; dist.mkdir()
    (dist / 'index.html').write_text(TEMPLATE, encoding='utf-8')
    (dist / 'sitemap.xml').write_text(SITEMAP, encoding='utf-8')
    records = tmp / 'records.json'; records.write_text('[]', encoding='utf-8')

    print(run(dist, ROOT / 'tests/fixtures/sites_fixture.json', records).strip())
    site = (dist / 'site/qa-fixture-reserve-bed-1/index.html').read_text(encoding='utf-8')
    record = (dist / 'record/evt_qa_1/index.html').read_text(encoding='utf-8')

    assert '<title>QA Fixture Reserve — bed 1 — Substriva</title>' in site
    assert '<link rel="canonical" href="https://substriva.com.au/site/qa-fixture-reserve-bed-1" />' in site
    assert '<meta property="og:url" content="https://substriva.com.au/site/qa-fixture-reserve-bed-1" />' in site
    assert '"@type": "Place"' in site and '"@type": "BreadcrumbList"' in site
    assert '&lt;fixture&gt;' in site and '<fixture>' not in site, 'record text must be HTML-escaped'
    assert 'does not mean untreated, safe or chemical-free' in site
    assert 'Not established' in record and 'The mulch source and depth are not stated.' in record
    assert '<script type="module" src="/assets/index.js"></script>' in site, 'the app still boots over the pre-rendered page'
    for leak in ('published_by', 'u-pub', 'email'):
        assert leak not in site + record, f'personal field leaked: {leak}'
    sitemap = (dist / 'sitemap.xml').read_text(encoding='utf-8')
    assert sitemap.count('<url>') == 3 and '/record/evt_qa_1' in sitemap and '/land-managers' in sitemap

    # Deterministic: a second run over fresh inputs produces identical bytes.
    first = site
    (dist / 'index.html').write_text(TEMPLATE, encoding='utf-8')
    (dist / 'sitemap.xml').write_text(SITEMAP, encoding='utf-8')
    shutil.rmtree(dist / 'site'); shutil.rmtree(dist / 'record')
    run(dist, ROOT / 'tests/fixtures/sites_fixture.json', records)
    assert (dist / 'site/qa-fixture-reserve-bed-1/index.html').read_text(encoding='utf-8') == first

    # Unsafe slugs are refused rather than written outside dist.
    bad = json.loads((ROOT / 'tests/fixtures/sites_fixture.json').read_text(encoding='utf-8'))
    bad['sites'][0]['slug'] = '../../etc'
    bad_path = tmp / 'bad.json'; bad_path.write_text(json.dumps(bad), encoding='utf-8')
    refused = subprocess.run([sys.executable, str(ROOT / 'tools/prerender.py'), '--dist', str(dist), '--sites', str(bad_path),
                              '--records', str(records)], capture_output=True, text=True)
    assert refused.returncode != 0 and 'unsafe slug' in (refused.stderr + refused.stdout)

    # Empty export (the live state): nothing written, sitemap untouched.
    empty = tmp / 'empty'; empty.mkdir()
    (empty / 'index.html').write_text(TEMPLATE, encoding='utf-8'); (empty / 'sitemap.xml').write_text(SITEMAP, encoding='utf-8')
    run(empty, ROOT / 'data/sites.json', records)
    sm = (empty / 'sitemap.xml').read_text(encoding='utf-8')
    assert not (empty / 'site').exists() and sm.count('<url>') == SITEMAP.count('<url>') + 1 and '/land-managers' in sm

print('SUBSTRIVA PRERENDER: PASS')
