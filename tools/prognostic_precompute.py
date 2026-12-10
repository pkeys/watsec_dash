#!/usr/bin/env python3
"""Precompute NMME seasonal forecasts into queryable per-country values.

BUILD-TIME TOOL. Unlike server.py this is NOT stdlib-only: it needs h5py and
numpy. That is the point of the split. The heavy, dependency-laden work happens
here, on a laptop, when someone runs it; the committed outputs are small JSONs
the server reads with nothing but `json`. The stdlib-only runtime constraint in
requirements.txt is untouched.

Two stages, because the costs differ by three orders of magnitude.

  --stage static     ONE-TIME. Downloads the 1991-2020 hindcast climatology and
                     tercile thresholds (~900 MB, transient) and distils them to
                     seed_cache/prognostic_static.json (~450 KB). These are fixed
                     products; rerun only to change the country set or baseline.

  --stage forecast   MONTHLY. Downloads one initialisation (~73 MB, transient)
                     and writes seed_cache/prognostic.json, joining the static
                     tables to give percent-of-normal and tercile categories.

Outputs per country, per 3-month window:

  anom            MME anomaly, mm/day (precip) or K (temperature)
  clim            1991-2020 model climatology, same units
  pct_of_normal   100*(clim+anom)/clim  -- comparable across climates, unlike
                  a raw anomaly, which is why it is the queryable field
  tercile         below / near / above, by majority vote of the models that
                  have thresholds for that window
  n_below/near/above, models_scored   the vote, so confidence is visible
  model_agree     how many of the forecast's models share the MME's sign

WHAT THIS DOES NOT DO: nothing here enters the susceptibility score. The
framework's composite is unchanged. These values exist to be painted as a map
layer and queried alongside the score, never folded into it.

Known constraints, all verified rather than assumed:
  * Season labels mark the FIRST month of the 3-month window. Confirmed by
    reproducing seasonal['Mar'] from the monthly file as mean(Mar,Apr,May),
    RMS 0.000000. 'Mar' is MAM, not FMA.
  * Forecast longitudes run -180..179; hindcast longitudes run 0..359. The
    hindcast grids are rolled to match. Getting this wrong puts the Sahel in
    the Pacific.
  * Tercile thresholds exist for only six windows -- AMJ, ASO, JJA, MAM, MJJ,
    NDJ -- so roughly half the leads of any initialisation have no tercile.
    Those report tercile: null rather than a guess.
  * Thresholds exist for a subset of the forecast's models. Each model is
    classified against its OWN thresholds and the result is a vote, which is
    both internally consistent and how operational tercile probabilities are
    built. Comparing a 6-model MME to 4-model thresholds would not be.
  * Use the `{var}_sfc` / `{var}_2m` tercile files, not the `{var}` ones. The
    latter carry an ensemble-member axis; the former are the ensemble-mean
    estimator, 20x smaller, and are what an MME anomaly should be judged by.
"""

import argparse, json, os, sys, urllib.request
import h5py
import numpy as np

BASE = "https://weather.ou.edu/~kpegion/nmme"
UA = {"User-Agent": "water-security-research-bot/1.0"}
VARS = {"prec": "prec_sfc", "tref": "tref_2m"}
TERCILE_WINDOWS = ["AMJ", "ASO", "JJA", "MAM", "MJJ", "NDJ"]

# Percent-of-normal divides by the climatology, so it explodes where the
# climatology is near zero. Kuwait's JAS baseline is 0.003 mm/day: a trivial
# absolute anomaly there reads as 7868% of normal, which is arithmetic, not
# signal. Below this floor a place has no meaningful rainy season in that
# window and the ratio is suppressed -- the raw anomaly is still reported.
PCT_CLIM_FLOOR = 0.25          # mm/day
MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]


def window_code(first_month):
    """'Mar' -> 'MAM'. The label is the window's FIRST month (verified)."""
    i = MONTHS.index(first_month)
    return "".join(MONTHS[(i + k) % 12][0] for k in range(3))


# --------------------------------------------------------------------------
# country masks on the 1-degree grid
# --------------------------------------------------------------------------

def build_masks(topo_path, m49_path, lat, lon):
    topo = json.load(open(topo_path))
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        x = y = 0; pts = []
        for dx, dy in arc:
            x += dx; y += dy; pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)

    def ring(ix):
        p = []
        for i in ix:
            a = arcs[~i][::-1] if i < 0 else arcs[i]
            p.extend(a[1:] if p else a)
        return p

    LON, LAT = np.meshgrid(lon, lat)
    W = np.cos(np.deg2rad(LAT))

    def inside(px, py, rings):
        c = False
        for k, r in enumerate(rings):
            xs = np.array([p[0] for p in r]); ys = np.array([p[1] for p in r])
            x1, y1, x2, y2 = xs[:-1], ys[:-1], xs[1:], ys[1:]
            cr = (y1 > py) != (y2 > py)
            with np.errstate(divide="ignore", invalid="ignore"):
                xi = (x2 - x1) * (py - y1) / (y2 - y1) + x1
            if int(np.sum(cr & (px < xi))) % 2:
                c = not c if k else True
            elif k == 0:
                return False
        return c

    m49 = json.load(open(m49_path))["map"]
    out = {}
    for g in topo["objects"]["countries"]["geometries"]:
        if g.get("id") is None:
            continue
        iso = m49.get(str(g["id"]).zfill(3))
        if not iso:
            continue
        polys = ([[ring(r) for r in g["arcs"]]] if g["type"] == "Polygon"
                 else [[ring(r) for r in p] for p in g["arcs"]])
        pts = [p for po in polys for r in po for p in r]
        xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
        box = ((LON >= min(xs)) & (LON <= max(xs))
               & (LAT >= min(ys)) & (LAT <= max(ys)))
        mask = np.zeros(LON.shape, bool)
        for i, j in np.argwhere(box):
            if any(inside(LON[i, j], LAT[i, j], po) for po in polys):
                mask[i, j] = True
        if not mask.any():        # smaller than a grid cell: nearest centre
            mask[np.argmin(np.abs(lat - np.mean(ys))),
                 np.argmin(np.abs(lon - np.mean(xs)))] = True
        out[iso] = {"name": (g.get("properties") or {}).get("name", "?"),
                    "mask": mask, "w": W[mask], "cells": int(mask.sum())}
    return out


def avg(field, m):
    v = field[m["mask"]]
    ok = np.isfinite(v)
    if not ok.any():
        return None
    return round(float(np.average(v[ok], weights=m["w"][ok])), 4)


def fetch(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        print(f"    cached {os.path.basename(dest)}", file=sys.stderr); return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    print(f"    GET {os.path.basename(dest)}", file=sys.stderr)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=600) as r, open(dest, "wb") as f:
        f.write(r.read())
    return dest


def roll_to(lon_src, lon_dst, arr):
    """Hindcast grids run 0..359; forecasts run -180..179. Align them."""
    if np.allclose(lon_src[:3], lon_dst[:3]):
        return arr
    shift = int(np.argmin(np.abs(((lon_src + 180) % 360 - 180) - lon_dst[0])))
    return np.roll(arr, -shift, axis=-1)


# --------------------------------------------------------------------------
# stage: static
# --------------------------------------------------------------------------

def stage_static(a):
    models = a.models.split(",")
    with h5py.File(fetch(f"{BASE}/forecasts_test/data/{a.init}/seasonal/"
                         f"NMME_fcst_{a.init}.anom.seas.prec_sfc.emean.nc",
                         f"{a.work}/grid_ref.nc")) as f:
        lat, lon = f["lat"][...], f["lon"][...]
    masks = build_masks(a.topo, a.m49, lat, lon)
    print(f"  {len(masks)} country masks", file=sys.stderr)

    clim = {iso: {} for iso in masks}
    terc = {iso: {} for iso in masks}
    for var, fvar in VARS.items():
        print(f"  climatology: {var}", file=sys.stderr)
        stack = []
        for mdl in models:
            p = fetch(f"{BASE}/hindcasts_test/climatology/monthly/1991-2020/"
                      f"{mdl}.{fvar}.clim.1991-2020.nc",
                      f"{a.work}/clim_{mdl}_{fvar}.nc")
            try:
                with h5py.File(p) as f:
                    key = var if var in f else next(k for k in f
                                                    if k not in ("lat","lon","lead","month"))
                    stack.append(roll_to(f["lon"][...], lon, f[key][...]))
            except Exception as e:
                print(f"      skip {mdl}: {e}", file=sys.stderr)
        if not stack:
            continue
        C = np.nanmean(np.stack(stack), axis=0)        # (init_month, lead, lat, lon)
        for im in range(C.shape[0]):
            for li in range(C.shape[1] - 2):
                w3 = np.nanmean(C[im, li:li+3], axis=0)
                lbl = MONTHS[(im + li) % 12]
                for iso, m in masks.items():
                    v = avg(w3, m)
                    if v is not None:
                        clim[iso].setdefault(var, {}).setdefault(str(im+1), {})[lbl] = v

        print(f"  terciles: {var}", file=sys.stderr)
        for win in TERCILE_WINDOWS:
            for mdl in models:
                url = (f"{BASE}/hindcasts_test/terciles/seasonal/1991-2020/"
                       f"{mdl}.{fvar}.{win}.terciles.1991-2020.nc")
                try:
                    p = fetch(url, f"{a.work}/terc_{mdl}_{fvar}_{win}.nc")
                    with h5py.File(p) as f:
                        lo = roll_to(f["lon"][...], lon, f["t33"][...])
                        hi = roll_to(f["lon"][...], lon, f["t66"][...])
                except Exception:
                    continue                            # model has no threshold here
                for iso, m in masks.items():
                    l, h = avg(lo, m), avg(hi, m)
                    if l is None or h is None:
                        continue
                    terc[iso].setdefault(var, {}).setdefault(win, {})[mdl] = [l, h]

    out = {"_meta": {"baseline": "1991-2020", "models": models,
                     "tercile_windows": TERCILE_WINDOWS,
                     "countries": len(masks),
                     "note": "Season labels mark the FIRST month of the window."},
           "cells": {iso: m["cells"] for iso, m in masks.items()},
           "names": {iso: m["name"] for iso, m in masks.items()},
           "clim": clim, "terciles": terc}
    json.dump(out, open(a.out, "w"))
    print(f"wrote {a.out} ({os.path.getsize(a.out)/1024:.0f} KB)", file=sys.stderr)


# --------------------------------------------------------------------------
# stage: forecast
# --------------------------------------------------------------------------

def stage_forecast(a):
    static = json.load(open(a.static))
    init_month = int(a.init[4:6])
    data = {}
    masks = None
    for var, fvar in VARS.items():
        p = fetch(f"{BASE}/forecasts_test/data/{a.init}/seasonal/"
                  f"NMME_fcst_{a.init}.anom.seas.{fvar}.emean.nc",
                  f"{a.work}/fcst_{a.init}_{fvar}.nc")
        with h5py.File(p) as f:
            lat, lon = f["lat"][...], f["lon"][...]
            labels = [s.decode() if isinstance(s, bytes) else s for s in f["season"][...]]
            mme = f["MME"][...]
            per_model = {k: f[k][...] for k in f
                         if k not in ("lat","lon","season","season_window","MME")}
        if masks is None:
            masks = build_masks(a.topo, a.m49, lat, lon)
        for iso, m in masks.items():
            rec = data.setdefault(iso, {"name": static["names"].get(iso, "?"),
                                        "cells": static["cells"].get(iso),
                                        "windows": {}})
            for li, lbl in enumerate(labels):
                win = window_code(lbl)
                anom = avg(mme[li], m)
                if anom is None:
                    continue
                w = rec["windows"].setdefault(win, {"label": lbl, "lead": li})
                cl = (static["clim"].get(iso, {}).get(var, {})
                      .get(str(init_month), {}).get(lbl))
                entry = {"anom": anom, "clim": cl}
                if var != "prec":
                    # Temperature anomalies are already in interpretable units
                    # (K departure); a ratio of absolute temperatures is not
                    # meaningful, so none is computed.
                    entry["departure_k"] = round(anom, 3)
                elif cl is None:
                    entry["pct_of_normal"] = None
                elif cl < PCT_CLIM_FLOOR:
                    entry["pct_of_normal"] = None
                    entry["pct_suppressed"] = "climatology below floor"
                elif cl + anom < 0:
                    # Implies negative rainfall. Happens when the MME anomaly is
                    # compared against a climatology built from a different model
                    # subset. Refuse the number rather than publish an impossible
                    # one; the anomaly and tercile are still usable.
                    entry["pct_of_normal"] = None
                    entry["pct_suppressed"] = "implied total below zero"
                else:
                    entry["pct_of_normal"] = round(100.0 * (cl + anom) / cl, 1)

                signs = [np.sign(avg(v[li], m) or 0.0) for v in per_model.values()]
                s0 = np.sign(anom)
                entry["model_agree"] = int(sum(1 for s in signs if s == s0 and s != 0))
                entry["models_total"] = len(signs)

                th = static["terciles"].get(iso, {}).get(var, {}).get(win, {})
                if th:
                    votes = {"below": 0, "near": 0, "above": 0}
                    for mdl, (lo, hi) in th.items():
                        mv = avg(per_model[mdl][li], m) if mdl in per_model else None
                        if mv is None:
                            continue
                        votes["below" if mv < lo else "above" if mv > hi else "near"] += 1
                    n = sum(votes.values())
                    if n:
                        entry.update(n_below=votes["below"], n_near=votes["near"],
                                     n_above=votes["above"], models_scored=n,
                                     tercile=max(votes, key=votes.get))
                    else:
                        entry["tercile"] = None
                else:
                    entry["tercile"] = None
                w[var] = entry

    out = {"_meta": {"init": a.init, "source": "NMME MME seasonal anomaly",
                     "baseline": "1991-2020", "countries": len(data),
                     "tercile_windows": TERCILE_WINDOWS,
                     "note": ("Not part of the susceptibility score. Season labels "
                              "mark the FIRST month of the 3-month window. Windows "
                              "outside the six hindcast windows report tercile: null.")},
           "data": data}
    json.dump(out, open(a.out, "w"))
    print(f"wrote {a.out} ({os.path.getsize(a.out)/1024:.0f} KB, "
          f"{len(data)} countries)", file=sys.stderr)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stage", choices=["static", "forecast"], required=True)
    ap.add_argument("--init", required=True, help="initialisation YYYYMM, e.g. 202612")
    ap.add_argument("--topo", default="seed_cache/world-110m.json")
    ap.add_argument("--m49", default="seed_cache/m49_iso3.json")
    ap.add_argument("--static", default="seed_cache/prognostic_static.json")
    ap.add_argument("--out", required=True)
    ap.add_argument("--work", default="/tmp/nmme_work",
                    help="scratch for the large transient downloads")
    ap.add_argument("--models",
                    default="COLA-RSMAS-CCSM4,CanESM5,GEM5.2-NEMO,NCEP-CFSv2,NOAA-SFS")
    a = ap.parse_args()
    (stage_static if a.stage == "static" else stage_forecast)(a)
