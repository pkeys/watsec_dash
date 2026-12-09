#!/usr/bin/env python3
"""Precompute NMME seasonal forecast anomalies into a per-country summary.

BUILD-TIME TOOL. Unlike server.py this is NOT stdlib-only: it needs h5py and
numpy. That is the whole point of the split. The heavy, dependency-laden work
happens here, on a laptop, when someone chooses to run it; the committed output
is a ~76 KB JSON that the server reads with nothing but `json`. The runtime
constraint in requirements.txt is preserved exactly as it stands.

Run monthly, when NMME publishes a new initialisation:

  python3 tools/prognostic_precompute.py \
      <prec_sfc.nc> <tref_2m.nc> \
      seed_cache/world-110m.json seed_cache/m49_iso3.json \
      seed_cache/prognostic.json

Source files (~36 MB each, transient — do not commit):
  https://weather.ou.edu/~kpegion/nmme/forecasts_test/data/<YYYYMM>/seasonal/
    NMME_fcst_<YYYYMM>.anom.seas.prec_sfc.emean.nc
    NMME_fcst_<YYYYMM>.anom.seas.tref_2m.emean.nc

Method: take the MME (multi-model ensemble) variable, mask to each country's
polygon by testing 1-degree grid-cell centres, and area-weight by cos(latitude).
Countries too small to contain a cell centre fall back to their nearest cell and
are marked cells=1, which the server should treat as low confidence.
"""

import json, sys
import h5py, numpy as np

prec_p, tref_p, topo_p, m49_p, out_p = sys.argv[1:6]

# ---- 1. decode TopoJSON (quantized, delta-encoded) into lon/lat rings ----
topo = json.load(open(topo_p))
sx, sy = topo["transform"]["scale"]
tx, ty = topo["transform"]["translate"]
raw_arcs = topo["arcs"]

def decode(arc):
    x = y = 0
    pts = []
    for dx, dy in arc:
        x += dx; y += dy
        pts.append((x * sx + tx, y * sy + ty))
    return pts

ARCS = [decode(a) for a in raw_arcs]

def ring(idxs):
    pts = []
    for i in idxs:
        a = ARCS[~i][::-1] if i < 0 else ARCS[i]
        pts.extend(a[1:] if pts else a)
    return pts

def polys(geom):
    t, c = geom["type"], geom["arcs"]
    return [[ring(r) for r in c]] if t == "Polygon" else [[ring(r) for r in p] for p in c]

countries = {}
for g in topo["objects"]["countries"]["geometries"]:
    if g.get("id") is None:
        continue
    countries[str(g["id"]).zfill(3)] = {
        "name": (g.get("properties") or {}).get("name", "?"),
        "polys": polys(g),
    }
print(f"decoded {len(countries)} country geometries", file=sys.stderr)

# ---- 2. load the NMME multi-model ensemble on its 1-degree grid ----
def load(path):
    with h5py.File(path, "r") as f:
        seas = [s.decode() if isinstance(s, bytes) else s for s in f["season"][...]]
        return f["MME"][...], f["lat"][...], f["lon"][...], seas

P, lat, lon, seasons = load(prec_p)
T, _, _, _ = load(tref_p)
LON, LAT = np.meshgrid(lon, lat)          # (181, 360)
WEIGHT = np.cos(np.deg2rad(LAT))          # area weight

def inside(px, py, rings):
    """Ray-cast point-in-polygon; holes subtract."""
    c = False
    for k, r in enumerate(rings):
        xs = np.array([p[0] for p in r]); ys = np.array([p[1] for p in r])
        x1, y1 = xs[:-1], ys[:-1]; x2, y2 = xs[1:], ys[1:]
        cross = ((y1 > py) != (y2 > py))
        with np.errstate(divide="ignore", invalid="ignore"):
            xint = (x2 - x1) * (py - y1) / (y2 - y1) + x1
        hit = int(np.sum(cross & (px < xint)))
        if hit % 2:
            c = not c if k else True
        elif k == 0:
            return False
    return c

m49 = json.load(open(m49_p))["map"]
out, skipped = {}, []
for code, c in countries.items():
    iso = m49.get(code)
    if not iso:
        skipped.append(c["name"]); continue
    # bbox prefilter, then exact test on candidate cell centres
    allpts = [p for poly in c["polys"] for r in poly for p in r]
    xs = [p[0] for p in allpts]; ys = [p[1] for p in allpts]
    box = (LON >= min(xs)) & (LON <= max(xs)) & (LAT >= min(ys)) & (LAT <= max(ys))
    ij = np.argwhere(box)
    mask = np.zeros(LON.shape, bool)
    for i, j in ij:
        if any(inside(LON[i, j], LAT[i, j], poly) for poly in c["polys"]):
            mask[i, j] = True
    if not mask.any():                     # too small for a 1-deg grid: nearest cell
        cx, cy = np.mean(xs), np.mean(ys)
        mask[np.argmin(np.abs(lat - cy)), np.argmin(np.abs(lon - cx))] = True
    w = WEIGHT[mask]
    rec = {"name": c["name"], "cells": int(mask.sum()), "leads": {}}
    for li, s in enumerate(seasons):
        rec["leads"][s] = {
            "prec": round(float(np.average(P[li][mask], weights=w)), 4),
            "tref": round(float(np.average(T[li][mask], weights=w)), 4),
        }
    out[iso] = rec

json.dump({"_meta": {"source": "NMME MME seasonal anomaly, 1-deg",
                     "seasons": seasons, "countries": len(out)},
           "data": out}, open(out_p, "w"))
print(f"wrote {len(out)} countries; unmapped: {len(skipped)} {skipped[:6]}", file=sys.stderr)
