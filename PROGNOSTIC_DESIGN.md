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

---

# Revision — painted layer with queryable values

Supersedes §4.1 and §4.2. The forecast is **not** folded into the score in any
form, not even as a boost. It becomes a map layer you paint in, with the
framework's tiers drawn on top, plus per-country values you can query alongside
the score.

This dissolves §4.3 and §4.4 rather than solving them. No weight is assigned to
a forecast, so no skill-weighting scheme has to be invented; "susceptibility,
not a forecast" stays literally true because susceptibility is untouched.

The layer stack already expresses it. Inserting `gProg` after `gLand` puts
borders, disturbance markers and hotspot dots above the forecast field by
construction:

```
gSphere -> gGrat -> gLand -> [gProg] -> gBorders -> gLabels -> gDist -> gDots
```

## Making it queryable

A raw anomaly cannot be ranked or filtered: -0.5 mm/day is catastrophic in the
Sahel and noise in Indonesia. Two derived fields fix that, both from products
published alongside the forecast in `hindcasts_test/`:

- **percent of normal**, from `climatology/monthly/1991-2020/`
- **tercile category**, from `terciles/seasonal/1991-2020/`

So the query is a join, never a sum:

> *Elevated-and-above countries where MAM precipitation is below normal with
> at least 5 of 6 models agreeing.*

Verified on the December 2026 initialisation: Philippines 51.5% of normal,
below tercile, 6/6 agreement; Fiji 57.1%; Mexico 61.3%.

## Tercile constraints, all measured

1. **Six windows only** — AMJ, ASO, JJA, MAM, MJJ, NDJ. For a December
   initialisation that is 5 of 10 leads; DJF, JFM, FMA, JAS and SON report
   `tercile: null` rather than a guess.
2. **Model subset.** Thresholds exist for COLA-RSMAS-CCSM4, CanESM5,
   GEM5.2-NEMO, NASA-GEOSS2S and NCEP-CFSv2. The forecast's COLA-RSMAS-CESM1
   and NOAA-SFS have none; NASA-GEOSS2S has thresholds but is not in the
   current forecast. Each model is therefore classified against **its own**
   thresholds and the result is a vote. Comparing a 6-model MME against
   4-model thresholds would be incoherent.
3. **Two file conventions, not duplicates.** `{model}.prec.{WIN}.terciles.nc`
   carries an ensemble-member axis (20, 181, 360, ~20 MB).
   `{model}.prec_sfc.{WIN}.terciles.nc` is the ensemble-mean estimator
   (181, 360, ~1 MB) and differs from the member-mean by ~19%, so it is not
   merely a collapsed copy. **Use the `_sfc` / `_2m` form** — it is what an
   MME anomaly should be judged against, and 20x smaller. This also corrects
   the earlier cost estimate: terciles are tens of MB, not ~4 GB.

## Two judgements made, and why

**Season labels mark the FIRST month of the window.** Verified rather than
assumed, by reproducing `seasonal['Mar']` from the monthly file as
`mean(Mar, Apr, May)`, RMS 0.000000. `Mar` is MAM. Had it been the centre
month every value would have been silently mislabelled by a month.

**Percent of normal is suppressed below a 0.25 mm/day climatology.** The ratio
divides by the baseline, so it explodes where there is no rainy season: Kuwait's
JAS baseline is 0.003 mm/day, which turned a trivial absolute anomaly into
7868% of normal. 162 of 1639 country-windows are suppressed this way, and one
more where the implied total fell below zero — physically impossible rainfall,
produced when an MME anomaly meets a climatology from a different model subset.
Both report `pct_suppressed` with a reason; the raw anomaly and the tercile
survive. Temperature never gets a ratio at all: a percentage of a 297 K
climatology would be meaningless, so it reports a K departure.

## Skill — surfaced, not encoded

`skill/plots/` holds 504 anomaly-correlation maps by variable, initialisation
month and season, but they are PNGs, so skill cannot be applied
programmatically. Link the matching ACC plot beside the layer and let the
analyst judge. That fits the tool's provenance-first posture better than a
weighting scheme invented here.

## Tooling

`tools/prognostic_precompute.py`, two stages:

| stage | when | download | output |
|---|---|---|---|
| `static` | once | ~900 MB climatology + ~60 MB terciles | `prognostic_static.json`, ~730 KB |
| `forecast` | monthly | ~73 MB | `prognostic.json`, ~560 KB |

Both verified end to end. Static 30 s, forecast 6 s, 164 countries.

**Not yet run at full width.** The committed tool was exercised with a single
model, so tercile votes in any test output read n/1. A real run needs all five
threshold-bearing models; the ~900 MB static download is a one-time cost that
has not been incurred.

---

# Running it: four defects the data surfaced

The tool ran against all five models. Every one of these would have produced
plausible-looking numbers rather than an error, so each is recorded.

### 1. The models do not share a grid, a lead count, or a calendar

| model | shape (month, lead, lat, lon) | grid |
|---|---|---|
| CCSM4, CanESM5, GEM5.2-NEMO | (12, 12, 181, 360) | 1 deg |
| NCEP-CFSv2 | (12, **10**, 181, 360) | 1 deg |
| NOAA-SFS | (**4**, 12, **361, 720**) | **0.5 deg** |

NOAA-SFS publishes half-degree and only four initialisation months (3, 4, 5,
11); CFSv2 is two leads short. The first version stacked them positionally,
which would have aligned CFSv2's lead 9 with another model's lead 9 meaning a
different month, and NOAA-SFS's March with December. Each model is now placed
into a canonical (12, 12, 181, 360) array **by its own month and lead
coordinates**, NaN elsewhere, so a model that does not cover a window drops out
of the ensemble mean arithmetically. Finer grids are subsampled, not
interpolated: the half-degree axes contain the whole-degree axes exactly, so
every target point is a published value. An irreconcilable grid drops the model
with a message rather than being forced into shape.

### 2. Thresholds come in two conventions, undeclared

The worst of the four, because it was silent and looked like signal.

| model | t33 | t66 | measures |
|---|---|---|---|
| CanESM5 | -0.211 | +0.240 | **anomaly** |
| GEM5.2-NEMO | -0.150 | +0.127 | **anomaly** |
| NCEP-CFSv2 | +1.035 | +2.956 | **total** |
| NOAA-SFS | +2.912 | +4.213 | **total** |

Nothing in the files says which. Comparing an anomaly of +0.119 against a
rainfall *total* threshold of +2.912 made those two models vote "below" every
time, whatever the forecast — so Ethiopia came out "below normal" on a forecast
that was 116% of normal, with all six models agreeing it was wetter.

A first fix guessed the convention per country and was unstable, flipping
between neighbours. The convention is a property of the file, so it is now
settled once per file from the global field: **a precipitation total can never
be negative**, so any appreciable fraction of negative t33 proves anomalies.
The test is unambiguous in practice -- 100% of grid negative versus 0% -- and
the chosen basis is recorded per model in `threshold_basis` for audit.

### 3. Ties were broken by dictionary order

With four voters a 2-2 split is common: **169 of 820 classifications, 21%**.
`max()` resolved those by insertion order, which is arbitrary and, once
written out, indistinguishable from a real majority. Ties now report
`tercile: "mixed"` with the counts intact, so a query for below-normal cannot
match one.

### 4. Percent of normal needs a floor

Unchanged from the earlier note, but the count improved with a five-model
climatology: 120 country-windows suppressed, down from 162.

## Result

164 countries, 820 tercile classifications: 293 above, 233 near, 125 below,
169 mixed. 1520 percent-of-normal values spanning 24-316%, none negative.

33 classifications still disagree with the sign of the MME anomaly. These are
**not** errors: the MME averages six models while only four have thresholds, so
the ensemble mean can legitimately lean one way while the voting majority leans
the other. The vote counts are published so the disagreement is visible rather
than hidden behind a single label.

Spot check, December 2026, driest MAM outlooks with at least three of four
models below normal: Philippines 45.5% of normal (4/4), Mexico 67.4% (4/4),
Cambodia 77.2% (3/4), Thailand 78.2% (3/4), Vietnam 82.4% (3/4), Chile 88.6%
(4/4).
