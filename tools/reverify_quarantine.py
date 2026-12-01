#!/usr/bin/env python
# Copyright (c) 2026 Zaak Cameron Nicholls (trading as SUBSTRIVA).
# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
# If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Re-fetch every quarantined council source and audit every quarantined woodchip URL.

This script NEVER publishes a claim. Successful council fetches are restored only
as byte-verified Source objects plus CANDIDATE_SOURCE rows. Failed URLs remain
quarantined and the old discovery check is annotated so it no longer points at a
missing live Source.

Woodchip URLs are fetched and hashed into a private reverification report only.
Offers are not restored automatically because existence of a page does not prove
that the old price/service terms still match.
"""
from __future__ import annotations
import hashlib, json, sys, time, urllib.parse, urllib.request, urllib.error, urllib.robotparser
from datetime import datetime, timezone
from pathlib import Path
from collections import defaultdict

ROOT=Path(__file__).resolve().parents[1]
DATA=ROOT/"data"
Q=DATA/"quarantine"
UA="SubstrivaReverify/0.2 (public evidence verification; operator run)"
TIMEOUT=30

def load(path):
    p=Path(path)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []

def save(path,obj):
    Path(path).write_text(json.dumps(obj,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")

old_sources=load(Q/"pre_reset_sources.json")
old_candidates=load(Q/"pre_reset_candidates.json")
old_offers=load(Q/"pre_reset_woodchip_offers.json")
checks=load(DATA/"source_checks.json")
sources=load(DATA/"sources.json")
candidates=load(DATA/"candidates.json")

# Backup before mutation
stamp=datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
backup=Q/f"pre_reverify_{stamp}"
backup.mkdir(parents=True,exist_ok=True)
for name in ["sources.json","candidates.json","source_checks.json","woodchip_offers.json","change_log.json"]:
    p=DATA/name
    if p.exists():
        (backup/name).write_bytes(p.read_bytes())

cand_by_source={}
for c in old_candidates:
    for sid in c.get("source_ids",[]):
        cand_by_source[sid]=c

checks_by_source=defaultdict(list)
for c in checks:
    for sid in c.get("source_ids",[]):
        checks_by_source[sid].append(c)

robots_cache={}
def allowed(url):
    parts=urllib.parse.urlparse(url)
    root=f"{parts.scheme}://{parts.netloc}"
    if root not in robots_cache:
        rp=urllib.robotparser.RobotFileParser()
        rp.set_url(root+"/robots.txt")
        try:
            rp.read()
            robots_cache[root]=rp
        except Exception:
            robots_cache[root]=None
    rp=robots_cache[root]
    # robots failure => do not automate; manual review required
    return None if rp is None else rp.can_fetch(UA,url)

def fetch(url):
    req=urllib.request.Request(url,headers={"User-Agent":UA,"Accept":"text/html,application/pdf,*/*;q=0.8"})
    with urllib.request.urlopen(req,timeout=TIMEOUT) as r:
        body=r.read()
        return {
            "ok":True,
            "status":getattr(r,"status",200),
            "final_url":r.geturl(),
            "content_type":r.headers.get("Content-Type"),
            "last_modified":r.headers.get("Last-Modified"),
            "retrieved_at":datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "bytes":len(body),
            "content_hash":"sha256:"+hashlib.sha256(body).hexdigest(),
        }

results=[]
live_ids={s.get("id") for s in sources}
candidate_ids={c.get("id") for c in candidates}

print(f"Re-verifying {len(old_sources)} quarantined council source URLs...")
for i,old in enumerate(old_sources,1):
    sid=old["id"]; url=old["url"]
    row={"kind":"council_source","id":sid,"url":url,"publisher":old.get("publisher")}
    permit=allowed(url)
    if permit is False:
        row.update(ok=False,status="ROBOTS_DENIED")
    elif permit is None:
        row.update(ok=False,status="ROBOTS_UNAVAILABLE",note="Manual browser verification required; no automated fetch attempted.")
    else:
        try:
            meta=fetch(url); row.update(meta)
            fresh=dict(old)
            fresh["url"]=meta["final_url"]
            fresh["retrieved_at"]=meta["retrieved_at"]
            fresh["content_hash"]=meta["content_hash"]
            fresh["hash_status"]="VERIFIED_BYTES"
            fresh["hash_basis"]="RAW_HTTP_RESPONSE_BYTES"
            fresh["fetch_status"]=meta["status"]
            fresh["fetch_outcome"]=f"HTTP_{meta['status']}"
            fresh["content_type"]=meta["content_type"]
            fresh["http_last_modified"]=meta["last_modified"]
            if sid in live_ids:
                sources=[fresh if s.get("id")==sid else s for s in sources]
            else:
                sources.append(fresh); live_ids.add(sid)

            oldc=cand_by_source.get(sid)
            if oldc:
                c=dict(oldc)
                c["proposed_by"]="CRAWLER"
                c["proposed_at"]=meta["retrieved_at"]
                c["reviewer_id"]=None
                c["reviewed_at"]=None
                c["review_note"]="Re-fetched from the publisher and byte-hashed. Requires human claim review before publication."
                if c["id"] in candidate_ids:
                    candidates=[c if x.get("id")==c["id"] else x for x in candidates]
                else:
                    candidates.append(c); candidate_ids.add(c["id"])
        except Exception as e:
            row.update(ok=False,status="FETCH_FAILED",error=str(e)[:500])
    results.append(row)

    if not row.get("ok"):
        for chk in checks_by_source.get(sid,[]):
            chk["source_ids"]=[x for x in chk.get("source_ids",[]) if x != sid]
            status=row.get("status","FETCH_FAILED")
            chk["outcome"]="ACCESS_BLOCKED" if status in {"ROBOTS_DENIED","ROBOTS_UNAVAILABLE"} else "CHECK_FAILED"
            suffix=(
                f" Historical discovery referenced {sid}, but current provenance verification "
                f"did not succeed ({status}); the source remains quarantined and is not live."
            )
            chk["note"]=((chk.get("note") or "").strip()+" "+suffix).strip()
    print(f"[{i:02d}/{len(old_sources)}] {sid}: {row.get('status', row.get('status_code','OK')) if not row.get('ok') else 'OK'}")
    time.sleep(0.25)

save(DATA/"sources.json",sources)
save(DATA/"candidates.json",candidates)
save(DATA/"source_checks.json",checks)

print(f"\nAuditing {len(old_offers)} quarantined woodchip offer URLs...")
wood=[]
for i,o in enumerate(old_offers,1):
    url=o.get("source_url")
    row={"kind":"woodchip_offer","id":o.get("id"),"supplier_name":o.get("supplier_name"),"url":url,
         "old_terms":{k:o.get(k) for k in ["cost_state","delivery_mode","service_postcodes","typical_load_m3","material_description"]}}
    if not url:
        row.update(ok=False,status="NO_SOURCE_URL")
    else:
        permit=allowed(url)
        if permit is False:
            row.update(ok=False,status="ROBOTS_DENIED")
        elif permit is None:
            row.update(ok=False,status="ROBOTS_UNAVAILABLE",note="Manual review required.")
        else:
            try:
                row.update(fetch(url))
                row["status"]="FETCHED_FOR_MANUAL_TERM_REVIEW"
            except Exception as e:
                row.update(ok=False,status="FETCH_FAILED",error=str(e)[:500])
    wood.append(row)
    print(f"[{i:02d}/{len(old_offers)}] {o.get('supplier_name')}: {row['status']}")
    time.sleep(0.25)

report={
    "run_at":datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "council_sources":results,
    "woodchip_offers":wood,
    "summary":{
        "council_ok":sum(1 for r in results if r.get("ok")),
        "council_failed":sum(1 for r in results if not r.get("ok")),
        "woodchip_fetched":sum(1 for r in wood if r.get("ok")),
        "woodchip_needs_manual_term_review":sum(1 for r in wood if r.get("ok")),
    },
    "important":"No claim and no woodchip offer was auto-published. Successful council URLs were restored only as byte-verified sources/candidates. Woodchip pages still require term-by-term human review."
}
save(DATA/"REVERIFICATION_REPORT.json",report)
print("\nREVERIFICATION COMPLETE")
print(json.dumps(report["summary"],indent=2))
print("Report: data/REVERIFICATION_REPORT.json")
print("Next: python tools/audit_everything.py")
