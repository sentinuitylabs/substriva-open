#!/usr/bin/env python3
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""
Pre-render crawlable /site/<slug>/ and /record/<id>/ pages after `vite build`.

Each page is dist/index.html with its own title, description, canonical URL,
Open Graph tags and JSON-LD, plus a plain-HTML summary inside #root that React
replaces on load. Search engines and link previews therefore see the record
without running JavaScript. The sitemap gains one entry per page.

Only published material is rendered: sites from data/sites.json (the reviewed
export of the D1 public views) and evidence records with status "published".
The summary carries the same absence note as the live page, and no sentence is
generated beyond what the record states.

Deterministic: the same inputs produce the same bytes.
"""
from __future__ import annotations

import argparse
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORIGIN = "https://substriva.com.au"
SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
RECORD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
ABSENCE_NOTE = ("Only published records appear here. No record listed does not mean no activity occurred, "
                "and does not mean untreated, safe or chemical-free.")

EVENT_LABEL = {
    "MULCH_REPLACEMENT": "Mulch replacement", "PLANTING": "Planting", "MAINTENANCE": "Maintenance",
    "MOWING": "Mowing", "SUBSTRATE_WORK": "Soil / substrate work", "REHABILITATION": "Rehabilitation",
    "REMOVAL": "Removal", "REVEGETATION": "Revegetation", "INFRASTRUCTURE_WORK": "Infrastructure work",
    "HERBICIDE_APPLICATION": "Herbicide application", "PESTICIDE_APPLICATION": "Pesticide application",
    "OTHER": "Other activity",
}

e = lambda value: html.escape(str(value), quote=True)  # noqa: E731


def page(template: str, *, path: str, title: str, description: str, body: str, jsonld: dict) -> str:
    url = f"{ORIGIN}{path}"
    out = re.sub(r"<title>.*?</title>", f"<title>{e(title)}</title>", template, count=1, flags=re.S)

    def meta(pattern: str, replacement: str) -> None:
        nonlocal out
        out, n = re.subn(pattern, replacement, out, count=1)
        if n == 0:
            out = out.replace("</head>", f"    {replacement}\n  </head>", 1)

    meta(r'<meta name="description"[^>]*>', f'<meta name="description" content="{e(description)}" />')
    meta(r'<meta property="og:title"[^>]*>', f'<meta property="og:title" content="{e(title)}" />')
    meta(r'<meta property="og:description"[^>]*>', f'<meta property="og:description" content="{e(description)}" />')
    meta(r'<meta property="og:url"[^>]*>', f'<meta property="og:url" content="{e(url)}" />')
    meta(r'<link rel="canonical"[^>]*>', f'<link rel="canonical" href="{e(url)}" />')
    ld = json.dumps(jsonld, ensure_ascii=False, sort_keys=True).replace("</", "<\\/")
    out = out.replace("</head>", f'    <script type="application/ld+json">{ld}</script>\n  </head>', 1)
    out, n = re.subn(r'<div id="root">\s*</div>', f'<div id="root"><main class="prerendered">{body}</main></div>', out, count=1)
    if n != 1:
        raise SystemExit('dist/index.html has no empty <div id="root"></div> to pre-render into')
    return out


def breadcrumbs(*items: tuple[str, str]) -> dict:
    return {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": name, "item": f"{ORIGIN}{path}"} for i, (name, path) in enumerate(items)]}


def site_pages(template: str, sites: list[dict]) -> dict[str, str]:
    pages: dict[str, str] = {}
    for site in sorted(sites, key=lambda s: s["slug"]):
        if not SLUG.match(site["slug"]):
            raise SystemExit(f"refusing unsafe slug {site['slug']!r}")
        path = f"/site/{site['slug']}"
        manager = site.get("manager_display")
        events = sorted(site.get("events", []), key=lambda ev: (ev.get("occurred_from") or "", ev["event_id"]), reverse=True)
        description = (f"{site['name']}. " + (f"Managed by {manager}, as named by the source. " if manager else "Land manager not established. ")
                       + f"{len(events)} published record{'s' if len(events) != 1 else ''}, each with its source.")
        items = "".join(
            f'<li><a href="/record/{e(ev["event_id"])}">{e(EVENT_LABEL.get(ev["event_type"], "Activity"))}</a> '
            f'({e(ev.get("occurred_from") or "date not stated")}): {e(ev["summary"])}</li>' for ev in events)
        body = (f"<h1>{e(site['name'])}</h1><p>{e(description)}</p>"
                + (f"<h2>Recorded activity</h2><ul>{items}</ul>" if items else "<p>No activity records published for this site.</p>")
                + f"<p>{e(ABSENCE_NOTE)}</p>")
        jsonld = {"@context": "https://schema.org", "@graph": [
            {"@type": "Place", "name": site["name"], "url": f"{ORIGIN}{path}"},
            breadcrumbs(("Atlas", "/atlas"), (site["name"], path))]}
        pages[path] = page(template, path=path, title=f"{site['name']} — Substriva", description=description, body=body, jsonld=jsonld)
        for ev in events:
            if not RECORD_ID.match(ev["event_id"]):
                raise SystemExit(f"refusing unsafe record id {ev['event_id']!r}")
            rpath = f"/record/{ev['event_id']}"
            label = EVENT_LABEL.get(ev["event_type"], "Activity")
            sources = "".join(f"<li>{e(s['source_title'])}</li>" for s in ev.get("sources", []))
            unknown = " ".join(ev.get("unknown", []))
            rbody = (f"<h1>{e(label)}</h1><p>{e(ev['summary'])}</p><dl>"
                     f"<dt>Where</dt><dd><a href=\"{e(path)}\">{e(site['name'])}</a></dd>"
                     f"<dt>When</dt><dd>{e(ev.get('occurred_from') or 'Date not stated by the source')}</dd>"
                     f"<dt>Source</dt><dd><ul>{sources}</ul></dd>"
                     f"<dt>Not established</dt><dd>{e(unknown)}</dd></dl><p>{e(ABSENCE_NOTE)}</p>")
            rjsonld = {"@context": "https://schema.org", "@graph": [breadcrumbs(("Atlas", "/atlas"), (site["name"], path), (label, rpath))]}
            pages[rpath] = page(template, path=rpath, title=f"{label} — {site['name']} — Substriva",
                                description=ev["summary"], body=rbody, jsonld=rjsonld)
    return pages


def record_pages(template: str, records: list[dict]) -> dict[str, str]:
    pages: dict[str, str] = {}
    for record in sorted(records, key=lambda r: r["id"]):
        if record.get("status") != "published" or not record.get("unknown"):
            continue
        if not RECORD_ID.match(record["id"]):
            raise SystemExit(f"refusing unsafe record id {record['id']!r}")
        path = f"/record/{record['id']}"
        body = (f"<h1>{e(record['claim'])}</h1><p>Not established: {e(' '.join(record['unknown']))}</p><p>{e(ABSENCE_NOTE)}</p>")
        pages[path] = page(template, path=path, title=f"{record['claim']} — Substriva", description=record["claim"], body=body,
                           jsonld={"@context": "https://schema.org", "@graph": [breadcrumbs(("Activity", "/activity"), (record["claim"], path))]})
    return pages


STATIC_PAGES = {
    # Land-manager integration: the entry point gets its own crawlable title/canonical.
    "/land-managers": ("For land managers — Substriva",
                       "How councils and land managers can record works in the field, have them reviewed, and choose what is "
                       "published. Evidence labels, what the public may infer, and how a pilot works. Context, not clearance.",
                       "<h1>For land managers</h1><p>Record works in the field, have them reviewed, and choose what is published. "
                       "Every public record carries its sources and states what it does not establish.</p>"
                       f"<p>{ABSENCE_NOTE}</p>"),
}


def static_pages(template: str) -> dict[str, str]:
    return {path: page(template, path=path, title=title, description=desc, body=body,
                       jsonld={"@context": "https://schema.org", "@type": "WebPage", "name": title, "url": ORIGIN + path})
            for path, (title, desc, body) in STATIC_PAGES.items()}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", default=str(ROOT / "dist"))
    parser.add_argument("--sites", default=str(ROOT / "data" / "sites.json"))
    parser.add_argument("--records", default=str(ROOT / "data" / "records.json"))
    args = parser.parse_args()
    dist = Path(args.dist)
    template = (dist / "index.html").read_text(encoding="utf-8")
    sites = json.loads(Path(args.sites).read_text(encoding="utf-8"))["sites"]
    records = json.loads(Path(args.records).read_text(encoding="utf-8")) if Path(args.records).exists() else []

    pages = {**site_pages(template, sites), **record_pages(template, records), **static_pages(template)}
    for path, content in sorted(pages.items()):
        target = dist / path.lstrip("/") / "index.html"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8", newline="\n")

    sitemap = dist / "sitemap.xml"
    if pages and sitemap.exists():
        entries = "".join(f"  <url><loc>{e(ORIGIN + path)}</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>\n"
                          for path in sorted(pages))
        text = sitemap.read_text(encoding="utf-8")
        if "</urlset>" not in text:
            raise SystemExit("sitemap.xml has no </urlset>")
        sitemap.write_text(text.replace("</urlset>", entries + "</urlset>", 1), encoding="utf-8", newline="\n")
    print(f"PRERENDER: {sum(p.startswith('/site/') for p in pages)} site page(s), "
          f"{sum(p.startswith('/record/') for p in pages)} record page(s)")


if __name__ == "__main__":
    main()
