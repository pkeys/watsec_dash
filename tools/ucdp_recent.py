#!/usr/bin/env python3
"""Recent observed instability from UCDP, for framework stage 7 (context, not scored).

The annual GED release ends with the previous full year. Two other open UCDP
products bring the outcome closer to now and widen it beyond battle deaths:

  * GED Candidate: the same organised-violence events, coded monthly and
    released about a month behind. Preliminary: UCDP revises them before the
    annual release, and many carry "check" flags.
  * Violent Political Protest (VPP): deadly protest and riots (type of
    violence 4), events 2011 to the latest full year.

This script reads both from UCDP's open downloads (no token: only the API is
gated) and writes seed_cache/ucdp_recent.json, keyed by UCDP's own country
names. The server maps those names to ISO3 with the same lookup it uses for
GED, so the two never disagree. Standard library only.

Candidate files are found on the downloads page by name:
  GEDEvent_v26_01_26_09.csv  consolidated, Jan-Sep 2026
  GEDEvent_v26_0_10.csv      one month, Oct 2026 (may re-issue earlier events)
For each year after --after-year, the latest consolidated file is used plus
every later monthly file; events are de-duplicated by id, later files winning.

Usage:
  python3 tools/ucdp_recent.py --after-year 2025 --out seed_cache/ucdp_recent.json
  python3 tools/ucdp_recent.py --cand a.csv --cand b.csv --vpp v.csv --after-year 2025 --out ...
"""
import argparse
import csv
import io
import json
import os
import re
import sys
import time
import urllib.request

DOWNLOADS = "https://ucdp.uu.se/downloads/"
UA = {"User-Agent": "Headwaters-ucdp-recent/1.0"}
WINDOW = 5   # years of VPP history summarised


def get(url):
    print(f"  GET {url}", file=sys.stderr)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=600) as r:
        return r.read()


def rows_of(src):
    """A local path or a URL -> list of dict rows."""
    if src.startswith("http"):
        text = get(src).decode("utf-8-sig", errors="replace")
    else:
        with open(src, encoding="utf-8-sig", newline="") as f:
            text = f.read()
    return list(csv.DictReader(io.StringIO(text)))


def discover(after_year):
    """Candidate CSVs to use (oldest first), and the VPP event CSV."""
    html = get(DOWNLOADS).decode("utf-8", errors="replace")
    links = set(re.findall(r'href="([^"]+\.csv)"', html))
    cons, monthly, vpp = {}, {}, None
    for u in links:
        name = u.rsplit("/", 1)[-1]
        if "/vpp/" in u and name.startswith("GEDEvent"):
            vpp = u
            continue
        if "candidateged" not in u:
            continue
        m = re.match(r"GEDEvent_v(\d\d)_01_(\d\d)_(\d\d)\.csv$", name, re.I)
        if m:                                   # consolidated Jan..mm
            yr, mm = 2000 + int(m.group(1)), int(m.group(3))
            if yr > after_year and mm > cons.get(yr, (0, ""))[0]:
                cons[yr] = (mm, u)
            continue
        m = re.match(r"GEDEvent_v(\d\d)_0_(\d{1,2})\.csv$", name, re.I)
        if m:                                   # a single month
            yr, mm = 2000 + int(m.group(1)), int(m.group(2))
            if yr > after_year:
                monthly.setdefault(yr, {})[mm] = u
    files = []
    for yr in sorted(set(cons) | set(monthly)):
        upto, cu = cons.get(yr, (0, None))
        if cu:
            files.append(cu)
        files += [monthly[yr][mm] for mm in sorted(monthly.get(yr, {})) if mm > upto]
    return files, vpp


def summarise_candidate(sources, after_year):
    events = {}
    for src in sources:                          # later files win on the same id
        for r in rows_of(src):
            if int(r["year"]) > after_year:
                events[r["id"]] = r
    out, months = {}, set()
    for r in events.values():
        ym = (r.get("date_start") or "")[:7]
        months.add(ym)
        c = out.setdefault(r["country"], {"deaths": 0, "events": 0, "flagged": 0,
                                         "by_type": {"1": 0, "2": 0, "3": 0}})
        best = int(r["best"] or 0)
        c["deaths"] += best
        c["events"] += 1
        c["by_type"][r["type_of_violence"]] = c["by_type"].get(r["type_of_violence"], 0) + best
        if (r.get("code_status") or "Clear") != "Clear":
            c["flagged"] += 1
    months.discard("")
    return out, (min(months) if months else None), (max(months) if months else None), len(events)


def summarise_vpp(src):
    rows = rows_of(src)
    latest = max(int(r["year"]) for r in rows)
    since = latest - WINDOW + 1
    out = {}
    for r in rows:
        y = int(r["year"])
        if y < since:
            continue
        c = out.setdefault(r["country"], {"latest_events": 0, "latest_deaths": 0,
                                         "window_events": 0, "window_deaths": 0})
        best = int(r["best"] or 0)
        c["window_events"] += 1
        c["window_deaths"] += best
        if y == latest:
            c["latest_events"] += 1
            c["latest_deaths"] += best
    return out, latest, f"{since}–{latest}"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--after-year", type=int, required=True,
                    help="last year covered by the annual GED in use (e.g. 2025)")
    ap.add_argument("--cand", action="append", help="candidate CSV (path or URL), oldest first")
    ap.add_argument("--vpp", help="VPP event CSV (path or URL)")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    cand, vpp = a.cand, a.vpp
    if not cand or not vpp:
        found_c, found_v = discover(a.after_year)
        cand = cand or found_c
        vpp = vpp or found_v
    if not cand:
        raise SystemExit(f"no candidate files after {a.after_year} found on {DOWNLOADS}")

    cdata, first, last, n = summarise_candidate(cand, a.after_year)
    vdata, vlatest, vwindow = summarise_vpp(vpp) if vpp else ({}, None, None)
    out = {
        "_meta": {
            "generated_at": int(time.time()),
            "candidate": {
                "source": "UCDP GED Candidate Events (preliminary, monthly)",
                "url": DOWNLOADS, "files": [s.rsplit("/", 1)[-1] for s in cand],
                "from": first, "through": last, "events": n, "after_year": a.after_year,
                "licence": "CC BY 4.0", "citation": "Hegre et al. (2020), Res. Politics 7(2)",
            },
            "vpp": {
                "source": "UCDP Violent Political Protest dataset (events)",
                "url": DOWNLOADS, "file": vpp.rsplit("/", 1)[-1] if vpp else None,
                "latest_year": vlatest, "window": vwindow, "licence": "CC BY 4.0",
            },
        },
        "candidate": cdata,
        "vpp": vdata,
    }
    # Leave the file untouched when only the timestamp would change, so the
    # monthly job commits (and redeploys) only when UCDP has released new data.
    if os.path.exists(a.out):
        with open(a.out, encoding="utf-8") as f:
            old = json.load(f)
        strip = lambda d: {**d, "_meta": {**d["_meta"], "generated_at": None}}
        if strip(old) == strip(out):
            print(f"  {a.out} unchanged (candidate through {last})", file=sys.stderr)
            return
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    print(f"  wrote {a.out}: candidate {first}..{last}, {n} events, {len(cdata)} countries; "
          f"VPP to {vlatest}, {len(vdata)} countries; {os.path.getsize(a.out) // 1024} KB",
          file=sys.stderr)


if __name__ == "__main__":
    main()
