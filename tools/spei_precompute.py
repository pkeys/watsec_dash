#!/usr/bin/env python3
"""
Observed water-balance anomaly (SPEI) per country, for framework stage 2.

BUILD-TIME TOOL, like prognostic_precompute.py: it needs h5py and numpy, and
writes one small JSON (seed_cache/spei.json) that the stdlib-only server reads.

What it measures
----------------
SPEI, the Standardised Precipitation-Evapotranspiration Index (Vicente-Serrano
et al. 2010), is the climatic water balance (precipitation minus potential
evapotranspiration) over the past N months, standardised against each grid
cell's own history. It is expressed in standard deviations: 0 is normal for that
place and month, -1.5 is "severely dry" and +1.5 "severely wet" in the usual
classes. Because it is relative to local climate, a value means the same thing
in the Sahel and in Scandinavia, which is what a disturbance needs: a departure
from what the system is adapted to (§3.2 of Beames et al.: events and regime
shifts, not standing properties).

Two windows:
  SPEI-3  the past three months: seasonal, agricultural drought or wet spells
  SPEI-12 the past year: hydrological drought (reservoirs, rivers, groundwater)

Per country (world-atlas 110m polygons on the 1-degree grid; cells weighted by
cos(latitude); same masks as the forecast layer):
  spei3, spei12   area-weighted mean of the latest month
  dry3/12, wet3/12   % of land area at <= -1.5 / >= +1.5
  dry, wet        % of area severely dry (wet) on EITHER window
  extent          % of area severely dry OR severely wet on either window.
                  This is the stage-2 "disturbance state", a plain area share
                  (0-100), so it needs no normalisation and reads directly.
  hist3, hist12   the last 24 monthly area means, for sparklines

Source: the CSIC SPEI Global Drought Monitor (1 degree, monthly, from 1950).
The public files lag the monitor itself by a few months; pass --spei03/--spei12
with newer files when available. The month every value refers to is stored in
_meta and shown next to every number in the app.

Usage:
  python3 tools/spei_precompute.py --out seed_cache/spei.json
  python3 tools/spei_precompute.py --spei03 path/spei03.nc --spei12 path/spei12.nc --out ...
"""
import argparse, datetime, json, os, sys, time, urllib.request

import h5py
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prognostic_precompute import build_masks  # noqa: E402  (shared country masks)

BASE = "https://calculador11.ipe.csic.es/spei/10/nc"
UA = {"User-Agent": "water-security-research-bot/1.0"}
SEVERE = 1.5          # |SPEI| >= 1.5: "severely" dry / wet (standard classes)
HIST = 24             # months of history for sparklines
BASE_YEARS = (1991, 2020)   # re-standardisation baseline (same as the forecast layer)


def get(src, work):
    """A local path, or a URL downloaded once into `work`."""
    if not src.startswith("http"):
        return src
    os.makedirs(work, exist_ok=True)
    dest = os.path.join(work, os.path.basename(src))
    if not (os.path.exists(dest) and os.path.getsize(dest) > 0):
        print(f"  GET {src}", file=sys.stderr)
        req = urllib.request.Request(src, headers=UA)
        with urllib.request.urlopen(req, timeout=900) as r, open(dest, "wb") as f:
            f.write(r.read())
    return dest


def load(path):
    f = h5py.File(path, "r")
    lat = f["lat"][:].astype(float); lon = f["lon"][:].astype(float)
    t = f["time"][:]
    units = f["time"].attrs["units"].decode() if isinstance(f["time"].attrs["units"], bytes) \
        else f["time"].attrs["units"]
    assert units.startswith("days since 1901-01-01"), units
    dates = [datetime.date(1901, 1, 1) + datetime.timedelta(days=int(x)) for x in t]
    n = len(t)
    a = f["spei"][:].astype(np.float32)               # (time, lat, lon), whole record
    a[(a < -1e19) | (a > 1e19)] = np.nan
    z = rebase(a, dates)
    return lat, lon, dates[n - HIST:], z[n - HIST:], a[n - HIST:]


def rebase(a, dates):
    """Re-standardise each cell and calendar month against BASE_YEARS.

    Why: the monitor standardises over its whole record (1950-present) and
    estimates evaporative demand from temperature, so steady warming reads as
    ever-deeper drought. Land-mean SPEI-3 for July runs from +0.35 (1955) to
    -0.83 (2026), and the area at <= -1.5 from 3% to 32%. A disturbance is a
    departure from what a system is adapted to, so we measure against the
    recent 30-year normal instead: z = (SPEI - mean) / sd over 1991-2020,
    per cell and calendar month. Over the baseline this puts ~6% of land on
    each side of +/-1.5. It does not remove the drying since 2020 (July 2026:
    ~23% severely dry vs 1991-2020), which is partly real departure and partly
    the temperature-only evaporation estimate; that caveat is shown in the app."""
    yrs = np.array([d.year for d in dates]); mon = np.array([d.month for d in dates])
    base = (yrs >= BASE_YEARS[0]) & (yrs <= BASE_YEARS[1])
    z = np.full_like(a, np.nan)
    with np.errstate(invalid="ignore", divide="ignore"), \
            __import__("warnings").catch_warnings():
        __import__("warnings").simplefilter("ignore", RuntimeWarning)
        for m in range(1, 13):
            sel = mon == m
            mu = np.nanmean(a[base & sel], axis=0)
            sd = np.nanstd(a[base & sel], axis=0, ddof=1)
            z[sel] = (a[sel] - mu) / np.where(sd > 0.05, sd, np.nan)
    return z


def pct(flag, valid, w):
    """Area share (%) of `flag` among valid cells, cos-lat weighted."""
    if not valid.any():
        return None
    return round(100.0 * float(np.sum(w[flag & valid]) / np.sum(w[valid])), 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--spei03", default=f"{BASE}/spei03.nc")
    ap.add_argument("--spei12", default=f"{BASE}/spei12.nc")
    ap.add_argument("--topo", default="seed_cache/world-110m.json")
    ap.add_argument("--m49", default="seed_cache/m49_iso3.json")
    ap.add_argument("--work", default="/tmp/spei_work")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    if not os.path.exists(a.topo) and os.path.exists("cache/world-110m.json"):
        a.topo = "cache/world-110m.json"

    lat, lon, d3, s3, r3 = load(get(a.spei03, a.work))
    lat12, lon12, d12, s12, r12 = load(get(a.spei12, a.work))
    assert np.allclose(lat, lat12) and np.allclose(lon, lon12), "grids differ"
    assert d3[-1] == d12[-1], f"latest months differ: {d3[-1]} vs {d12[-1]}"
    months = [d.strftime("%Y-%m") for d in d3]

    print("  building country masks ...", file=sys.stderr)
    masks = build_masks(a.topo, a.m49, lat, lon)

    L3, L12 = s3[-1], s12[-1]
    data = {}
    for iso, m in sorted(masks.items()):
        mk, w = m["mask"], m["w"]
        v3, v12 = L3[mk], L12[mk]
        ok3, ok12 = np.isfinite(v3), np.isfinite(v12)
        if not (ok3.any() or ok12.any()):
            continue            # e.g. a small island whose cell is ocean
        okany = ok3 | ok12
        dry3 = ok3 & (v3 <= -SEVERE); wet3 = ok3 & (v3 >= SEVERE)
        dry12 = ok12 & (v12 <= -SEVERE); wet12 = ok12 & (v12 >= SEVERE)

        def mean(v, ok):
            return round(float(np.average(v[ok], weights=w[ok])), 2) if ok.any() else None

        def hist(stack):
            out = []
            for k in range(stack.shape[0]):
                v = stack[k][mk]; ok = np.isfinite(v)
                out.append(round(float(np.average(v[ok], weights=w[ok])), 2) if ok.any() else None)
            return out

        rv3, rv12 = r3[-1][mk], r12[-1][mk]
        data[iso] = {
            "spei3": mean(v3, ok3), "spei12": mean(v12, ok12),
            # the monitor's own (whole-record) values, kept for transparency
            "spei3_raw": mean(rv3, np.isfinite(rv3)), "spei12_raw": mean(rv12, np.isfinite(rv12)),
            "dry3": pct(dry3, ok3, w), "wet3": pct(wet3, ok3, w),
            "dry12": pct(dry12, ok12, w), "wet12": pct(wet12, ok12, w),
            "dry": pct(dry3 | dry12, okany, w), "wet": pct(wet3 | wet12, okany, w),
            "extent": pct(dry3 | dry12 | wet3 | wet12, okany, w),
            "cells": int(okany.sum()),
            "hist3": hist(s3), "hist12": hist(s12),
        }

    out = {
        "_meta": {
            "source": "SPEI Global Drought Monitor (CSIC), 1 degree, monthly",
            "url": "https://spei.csic.es/map/maps.html",
            "files": [a.spei03, a.spei12],
            "latest_month": months[-1], "months": months,
            "severe_threshold": SEVERE,
            "baseline": f"{BASE_YEARS[0]}-{BASE_YEARS[1]}",
            "rebased": "per cell and calendar month: (SPEI - mean) / sd over the baseline",
            "citation": "Vicente-Serrano, Begueria & Lopez-Moreno (2010), J. Climate 23:1696-1718; "
                        "Begueria et al. (2014), Int. J. Climatol. 34:3001-3023",
            "generated_at": int(time.time()),
            "countries": len(data),
        },
        "data": data,
    }
    with open(a.out, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"  wrote {a.out}: {len(data)} countries, latest {months[-1]}, "
          f"{os.path.getsize(a.out)/1024:.0f} KB", file=sys.stderr)


if __name__ == "__main__":
    main()
