#!/usr/bin/env python3
"""Archive a dated snapshot of every country's rating, for later validation.

The dashboard keeps no history: each payload replaces the last. Stage 7 (the
observed outcome, UCDP) arrives about two years late, so the only way to ask
"did countries rated High go on to see more instability?" is to have kept what
the tool said at the time. This script keeps it.

It reads the payload the site serves (/api/hotspots), or a saved copy, and
writes a compact record to history/YYYY-MM-DD.json:
  * per country: tier, alert and susceptibility scores, the stage scores, every
    indicator's raw value, year and 0-100 stress, the live inputs to the alert
    (GDACS events, news nexus count, election boost), the SPEI disturbance
    state, and the observed outcome as known on that day;
  * the scoring constants and source dates in force, so a later reader knows
    exactly which rules produced the ratings.
It then rebuilds history/ratings.csv, one row per country per snapshot, for
analysis in R or pandas.

Nothing here feeds the dashboard. Standard library only.

Usage:
  python3 tools/snapshot.py --url https://headwaters.onrender.com/api/hotspots
  python3 tools/snapshot.py --in payload.json [--date 2026-12-01] [--out history]
"""
import argparse
import csv
import datetime
import glob
import json
import os
import sys
import time
import urllib.request

SCHEMA = 1
MIN_SCORED = 150          # refuse to archive a broken or half-built payload
UA = "Headwaters-snapshot/1.0"

CSV_COLS = ["date", "iso3", "name", "region", "income", "tier", "alert_score",
            "susceptibility", "completeness", "stage_systemic", "stage_direct",
            "stage_secondary", "stage_social", "max_alert_rank", "gdacs_events",
            "news_nexus", "news_water", "election_days", "election_boost", "spei_month",
            "spei3", "spei3_dry", "spei3_wet", "spei6", "spei6_dry", "spei6_wet",
            "spei9", "spei9_dry", "spei9_wet", "spei12", "spei12_dry", "spei12_wet",
            "obs_year", "obs_deaths", "obs_events", "obs_cur_through", "obs_cur_deaths",
            "obs_cur_events", "vpp_year", "vpp_events", "vpp_deaths"]


def fetch(url, tries=6, wait=30):
    """The free instance may be asleep: retry while it wakes."""
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=240) as r:
                return json.load(r)
        except Exception as e:  # noqa
            last = e
            print(f"  attempt {i + 1}/{tries} failed: {e}", file=sys.stderr)
            time.sleep(wait)
    raise SystemExit(f"could not fetch {url}: {last}")


def compact_country(c):
    ds = c.get("disturbance_state") or None
    ob = c.get("observed_instability") or None
    el = c.get("election") or None
    md = c.get("media") or {}
    return {
        "iso3": c["iso3"], "name": c.get("name"),
        "region": c.get("region"), "income": c.get("income"),
        "tier": c.get("tier"),
        "alert_score": c.get("alert_score"),
        "susceptibility": c.get("susceptibility"),
        "stages": c.get("stages"),
        "completeness": c.get("completeness"),
        # code -> [raw, year, stress]
        "indicators": {code: [v.get("raw"), v.get("year"), v.get("stress")]
                       for code, v in (c.get("indicators") or {}).items()},
        "max_alert_rank": c.get("max_alert_rank"),
        "gdacs": [{"id": d.get("id"), "type": d.get("type"), "alert": d.get("alert"),
                   "name": d.get("name")} for d in c.get("active_disturbances") or []],
        "news": {"water": md.get("water_articles", 0), "nexus": md.get("nexus_articles", 0),
                 "window_days": md.get("window_days")},
        "election": {"date": el.get("next_date"), "days_until": el.get("days_until"),
                     "in_window": el.get("anticipation")} if el else None,
        "election_boost": c.get("election_boost"),
        # every SPEI window: {"3": {mean, dry, wet}, "6": ..., "9": ..., "12": ...}
        "disturbance_state": {"month": ds.get("month"), "baseline": ds.get("baseline"),
                              "w": {w: {k: r.get(k) for k in ("mean", "dry", "wet")}
                                    for w, r in (ds.get("w") or {}).items()}} if ds else None,
        "observed": {**{k: ob.get(k) for k in ("latest_year", "latest_deaths", "latest_events",
                                               "window", "window_deaths")},
                     # current year so far (UCDP Candidate, preliminary) and deadly protest (VPP)
                     "current": {k: (ob.get("current") or {}).get(k)
                                 for k in ("from", "through", "deaths", "events", "flagged")}
                                if ob.get("current") else None,
                     "protest": {k: (ob.get("protest") or {}).get(k)
                                 for k in ("latest_year", "latest_events", "latest_deaths",
                                           "window", "window_events")}
                                if ob.get("protest") else None} if ob else None,
    }


def provenance_summary(p):
    def pick(d, *keys):
        return {k: d.get(k) for k in keys if d and k in d} if d else None
    return {
        "gdacs": pick(p.get("disturbances"), "fetched_at", "ok"),
        "ucdp": pick(p.get("conflict"), "source", "window", "latest_year", "via"),
        "ucdp_recent": {"candidate_through": ((p.get("ucdp_recent") or {}).get("candidate") or {}).get("through"),
                        "vpp_latest_year": ((p.get("ucdp_recent") or {}).get("vpp") or {}).get("latest_year")},
        "coups": pick(p.get("coups"), "source", "window", "latest_event", "ok", "stale"),
        "news": pick(p.get("news"), "window_days", "window_depth_days", "window_articles",
                     "feeds_ok", "feeds_total"),
        "elections": pick(p.get("elections"), "source", "anticipation_window_days",
                          "in_anticipation"),
        "spei": pick(p.get("spei"), "latest_month", "baseline", "severe_threshold"),
    }


def build_snapshot(payload, date, source):
    countries = payload.get("countries") or []
    scored = payload.get("counts", {}).get("countries_scored", 0)
    if scored < MIN_SCORED:
        raise SystemExit(f"refusing to archive: only {scored} countries scored "
                         f"(threshold {MIN_SCORED}); the payload looks incomplete")
    return {
        "_meta": {
            "schema": SCHEMA,
            "date": date,
            "taken_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "payload_generated_at": payload.get("generated_at"),
            "source": source,
            "scoring": payload.get("scoring"),
            "indicator_codes": [d["code"] for d in payload.get("indicator_defs", [])],
            "counts": payload.get("counts"),
            "provenance": provenance_summary(payload.get("provenance") or {}),
            "note": ("What HEADWATERS said on this date. Ratings are susceptibility "
                     "and alert, not forecasts. Kept to test the read-out against "
                     "later observed instability; never fed back into the tool."),
        },
        "countries": [compact_country(c) for c in countries],
    }


def csv_row(date, c):
    st = c.get("stages") or {}
    ds = c.get("disturbance_state") or {}
    sw = ds.get("w") or {}
    spei = []
    for w in ("3", "6", "9", "12"):
        r = sw.get(w) or {}
        spei += [r.get("mean"), r.get("dry"), r.get("wet")]
    ob = c.get("observed") or {}
    el = c.get("election") or {}
    return [date, c["iso3"], c.get("name"), c.get("region"), c.get("income"),
            c.get("tier"), c.get("alert_score"), c.get("susceptibility"),
            c.get("completeness"), st.get("systemic"), st.get("direct"),
            st.get("secondary"), st.get("social"), c.get("max_alert_rank"),
            len(c.get("gdacs") or []), (c.get("news") or {}).get("nexus"),
            (c.get("news") or {}).get("water"), el.get("days_until"),
            c.get("election_boost"), ds.get("month"), *spei,
            ob.get("latest_year"), ob.get("latest_deaths"), ob.get("latest_events"),
            (ob.get("current") or {}).get("through"), (ob.get("current") or {}).get("deaths"),
            (ob.get("current") or {}).get("events"), (ob.get("protest") or {}).get("latest_year"),
            (ob.get("protest") or {}).get("latest_events"), (ob.get("protest") or {}).get("latest_deaths")]


def rebuild_csv(out_dir):
    files = sorted(glob.glob(os.path.join(out_dir, "[0-9]" * 4 + "-*.json")))
    path = os.path.join(out_dir, "ratings.csv")
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(CSV_COLS)
        for fp in files:
            with open(fp, encoding="utf-8") as g:
                snap = json.load(g)
            date = snap["_meta"]["date"]
            for c in snap["countries"]:
                w.writerow(csv_row(date, c))
    return path, len(files)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--url", help="live payload URL (/api/hotspots)")
    src.add_argument("--in", dest="inp", help="a saved payload JSON")
    ap.add_argument("--out", default="history", help="archive folder (default: history)")
    ap.add_argument("--date", help="snapshot date YYYY-MM-DD (default: today, UTC)")
    ap.add_argument("--force", action="store_true", help="overwrite that date's snapshot")
    a = ap.parse_args()

    date = a.date or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    datetime.date.fromisoformat(date)  # validate
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, f"{date}.json")
    if os.path.exists(path) and not a.force:
        print(f"{path} exists; pass --force to replace it")
        return

    if a.url:
        payload, source = fetch(a.url), a.url
    else:
        with open(a.inp, encoding="utf-8") as f:
            payload = json.load(f)
        source = "file"
    snap = build_snapshot(payload, date, source)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(snap, f, separators=(",", ":"))
    csv_path, n = rebuild_csv(a.out)
    tiers = {}
    for c in snap["countries"]:
        tiers[c["tier"]] = tiers.get(c["tier"], 0) + 1
    print(f"wrote {path} ({os.path.getsize(path) // 1024} KB, "
          f"{len(snap['countries'])} countries; tiers {tiers})")
    print(f"rebuilt {csv_path} from {n} snapshot(s)")


if __name__ == "__main__":
    main()
