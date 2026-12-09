# Prognostic conditions — design note

**Status: design + working prototype. Not wired into the server.**

An extension to the HEADWATERS implementation that does **not** exist in
Beames et al. (2025). It must be labelled as such everywhere it surfaces.

---

## 1. What was investigated

### NMME (weather.ou.edu/~kpegion/nmme) — viable

Open, no key, no auth. Monthly initialisations `YYYYMM/`, currently 202605–202612.
One directory is marked `.unpublished`; it was left alone.

Three products per initialisation:

| product | contents | global? |
|---|---|---|
| `seasonal/` | 4 ensemble-mean anomaly files: `prec_sfc`, `tref_2m`, `sst_sfc`, `h200_200` | **yes** |
| `monthly/` | the same four, monthly | **yes** |
| `tercile_probs/` | below/normal/above probabilities | **no — 6 regions only** |

`tercile_probs/` would have been the natural fit, but it covers only C.Asia,
CONUS, E.Africa, Iran, Mexico and Venezuela — a research selection, not a global
field. **The `seasonal/` anomaly files are the only global product.**

Structure, confirmed by inspection rather than assumed:

- NetCDF-4, i.e. HDF5 (`\x89HDF` magic). **Not parseable by the Python stdlib.**
- 1° global grid, 181 lat × 360 lon, fully populated (651,600/651,600 finite).
- 10 monthly leads, currently Dec through Sep.
- **7 model variables plus `MME`**, the multi-model ensemble: COLA-RSMAS-CCSM4,
  COLA-RSMAS-CESM1, CanESM5, GEM5.2-NEMO, NCEP-CFSv2, NOAA-SFS.
- ~36 MB per variable per initialisation.

This corrects an earlier assessment in which I reported NMME as having no model
axis. It has seven, plus the ensemble mean. All three axes the original idea
wanted — lead, model, variable — are present.

### IRI Data Library — blocked

`iridl.ldeo.columbia.edu/SOURCES/.IRI/.FD/.NMME_Seasonal_Forecast/` now 302s to a
login page offering GitHub and Google OAuth. The Data Library's format-conversion
endpoints (`data.json`, `data.csv`) would have sidestepped NetCDF entirely, so
this is a real loss. Reopening it requires an account, which is the user's to
create, not Claude's.

---

## 2. Architecture: precompute, don't parse at runtime

`requirements.txt` commits the server to the stdlib. NetCDF-4 cannot be read that
way, and that constraint is worth keeping — it is why this project deploys
without a build step.

The repository already solves this, in `seed_cache/`: heavy work happens offline,
a small artefact is committed, the server reads it with `json`. `m49_iso3.json`
was built exactly this way.

```
  NMME .nc (~73 MB, transient)
        |
        |  tools/prognostic_precompute.py   <- h5py + numpy, run on a laptop
        v
  seed_cache/prognostic.json (~76 KB, committed)
        |
        |  json.load()                      <- server.py, stdlib only
        v
  prog_boost
```

The server never sees NetCDF, h5py or numpy. The runtime constraint is untouched.

## 3. Prototype — `tools/prognostic_precompute.py`

Working, run against the real December 2026 initialisation.

- Decodes `world-110m.json` TopoJSON (quantized, delta-encoded arcs) to rings.
- Masks the 1° grid by ray-cast point-in-polygon on cell centres; holes subtract.
- Area-weights by cos(latitude).
- **Runtime 4.4 s. Output 76 KB for 164 countries × 10 leads × 2 variables.**

Spot check, Ethiopia — a coherent decaying warm anomaly, not noise:

```
  Dec: prec +0.373  temp +1.88        Jun: prec +0.519  temp +1.03
  Mar: prec +0.461  temp +1.41        Sep: prec +0.639  temp +0.71
```

### Known limitations

1. **17 countries resolve to a single grid cell** and 164 of 211 resolve at all.
   A 1° grid cannot represent small island states; those fall back to the nearest
   cell. They should be marked low-confidence, not silently scored.
2. **`m49_iso3.json` is FAOSTAT-derived**, so it omits countries with no food
   price series — Cuba, North Korea and Guyana drop out for that reason alone.
   A complete M49 table would recover them.
3. **Grid-cell centres, not areal intersection.** Good enough at 1°; it slightly
   mis-weights countries with ragged coastlines.

---

## 4. Open design decisions

### 4.1 Modulator, not a stage — recommended

Prognostic conditions should enter `alert_score` as a fourth boost beside
`dist_boost`, `media_boost` and `election_boost`, **not** as an eighth stage
inside `susceptibility`.

Susceptibility is a standing structural property. Folding a forecast into it
would make the number swing with each new initialisation, break comparison
against a country's own history, and confound "this place became more fragile"
with "the forecast changed". That is the same category error as water stress
sitting alone in stage 2.

### 4.2 Frame it as stage 2 in the future tense

Stage 2 now holds no structural indicator: the live GDACS layer *is* the
water-disturbance category. A seasonal forecast of drought is not a new category
— it is an **anticipated** stage-2 disturbance. `dist_boost` for observed,
`prog_boost` for anticipated. The extension then follows the paper's structure
instead of bolting a foreign category onto it.

### 4.3 Forecast skill is not uniform — unresolved

Seasonal precipitation skill is reasonable in ENSO-teleconnected regions and
close to useless across much of the mid-latitudes. A uniform boost would inject
noise where skill is low and signal where it is high, and the countries it
flags most confidently would be the ENSO-sensitive ones — so the layer could
look informative while largely re-encoding ENSO state.

Options: weight the boost by hindcast skill; restrict it to region/season
combinations with demonstrated skill; or publish it as a separate advisory
rather than folding it into the score. **Not resolved. Needs a judgement call.**

### 4.4 It changes what the tool claims

The banner reads "susceptibility, not a forecast" — deliberate and defensible.
A forward-looking layer partly undoes that. Survivable if the prognostic
contribution stays visually and numerically separable and the copy is rewritten
honestly; not survivable if it is folded silently into one number.
