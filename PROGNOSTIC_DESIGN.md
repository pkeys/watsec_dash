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

Both have now been run at full width (all five threshold-bearing models); the
committed outputs are from that run.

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


---

# Painting it: two renderings, side by side (prototype)

Both renderings are live behind a switch in the map's forecast panel
(**Off / Countries / Field**), using the same palette, breaks, legend and
cursor readout so the comparison is only about the geometry.

| | Countries | Field |
|---|---|---|
| source | `/api/prognostic` (the queryable table) | `/api/prognostic/grid?var=&win=` |
| unit painted | country area-weighted average | 1° cell |
| matches the query | exactly | no: per-cell ratio, differs at borders |
| shows within-country gradients | no | yes |
| cost | none beyond the table | ~87 KB per window, contoured once in the browser |

**Grid stage.** `--stage grid` writes `seed_cache/prognostic_grid.json`
(1.7 MB, never shipped whole; the server serves one variable and window at a
time). One signed byte per cell: precipitation as `40·log2(pct/100)` (1.7%
steps over 1/9x-9x; log so that half and double are equal and opposite),
temperature as `20·K`. `-128` = withheld on land, `-127` = off land. The
ensemble climatology loop was factored out of the static stage so both use the
same code; the static output was re-run and compared equal afterwards.

**Why the grid is cut to land plus a two-cell margin.** Temperature has no
gaps, so uncut, its lowest band would be one polygon covering the sphere,
whose inside d3-geo cannot determine. Land plus margin is 40% of cells and less
by area. Antarctica (south of 60°S) is left unpainted: no country, and its
polygons would pass through the pole.

## Defects found while verifying the field

Verified by scanning the rendered page: at every sampled land pixel, compare
the topmost painted band with the band the grid value calls for. The final
state is at most 0.12% of pixels wrong (cell boundaries) in Robinson, Equal
Earth and six globe rotations, for both variables. Getting there exposed five
problems, one of them in data that had already been committed.

1. **Russia's country mask included 602 cells of Arctic Ocean (17% of its
   cells), and so did its forecast averages.** world-atlas does not cut rings at
   the antimeridian; Russia's ring runs through Chukotka with longitude jumping
   from +180 to -180, which the flat even-odd test read as an edge across the
   map, flipping inside/outside between ~65 and 75°N. Both rasterisers now
   unwrap longitudes and test at the three 360° shifts. Only Russia's mask
   changed (3524 -> 2922 cells), and only its table entries moved, but
   materially: DJF temperature departure +0.92 -> +0.52 K (sea-ice loss inflates
   the ocean cells), MAM temperature tercile above -> near, JJA precipitation
   tercile near -> mixed. The same bug cut a one-row hole through the land mask
   at 67°N across Eurasia, which is how it was found.
2. **Winding.** d3.contours always winds rings opposite to d3-geo (unreversed,
   it paints the complement on 95% of land), so every ring is reversed. That is
   exact; area-based guesses are unnecessary, and a per-ring one is wrong,
   because rings that encircle the pole cannot be oriented by area.
3. **Globe clip at 89.9°, not 90°.** At exactly 90° d3's circle clip mis-fills
   when polygon geometry meets the horizon: up to 8% of land wrong in some
   rotations (a dry arc across Siberia where the data reads 100%). 0% at 89.9°.
4. **Half-cell gaps beside withheld cells.** Withheld cells now take their
   neighbours' values for contouring only, so bands run under the hatch, which
   has an opaque land-coloured ground. Never shown: the readout reads the true
   state.
5. **Readout outside the map.** Robinson and Equal Earth invert to finite
   nonsense outside their outlines (latitudes past 1000°), which the lookup
   wrapped into a real cell. The readout now requires an exact round trip.

Not causes, though tested: antimeridian stitching (`d3.geoStitch`) and splitting
the grid into longitude strips made no difference.

**Palettes.** Precipitation brown (dry) to blue (wet); temperature blue (cool)
to rust (warm); grey midpoint. The wet arm was first green, and failed for
colour-blind readers: both arms share lightness by design, so a dry and a wet
step of equal magnitude differ only in hue, and brown/green is a red-green
pair. Under simulated deuteranopia they were 3.3-4.6 dE apart ("75%" and
"133%" alike); with blue they are >= 12.9 dE under protan, deutan and tritan.
Temperature (blue/rust) was already >= 11 dE. Wetter and cooler now share blue
and drier and warmer share warm tones, which is the usual convention; the
variable toggle and legend say which is shown. Every step sits between the land (OKLab L 0.26)
and the darkest tier dot (L 0.57), so ringed marks stay on top. Each arm passes
the ordinal checks (one hue, monotone, ΔL ≥ 0.06). The closest field colour to
any mark is 11.7 ΔE (9.6 under simulated CVD); a first attempt put the cool pole
7.0 from Watch. Two costs, both measured and both deliberate:

- Neighbouring bands are close (ΔE ≈ 7; protan ≈ 4.7). The lightness budget
  between land and dots leaves room for a neutral plus three steps per arm and
  no more. Mitigated by thin band edges and a numeric readout; the alternative
  is two steps per arm.
- No step reaches 2:1 contrast against the land, which would lift it into the
  dots' range. "Near normal" and "withheld" therefore cannot be told apart by
  colour (5.2 ΔE), so withheld cells are hatched rather than coloured.

**Light theme (the default since 2026-12-10).** The figures above are for the
dark theme. The light theme does not invert them. It has its own steps from the
same hues, checked against its own surface (land #f4f3f0). The layering is the
mirror image of dark: the field is kept *lighter* than every mark (field
L ≥ 0.765, marks ≤ 0.69), so on a light map the field recedes and the white-ringed
dots read on top. Measured:
- mirror steps are ≥ 7.2 ΔE apart under protan, deutan and tritan;
- neighbouring bands are ≈ 6.4 ΔE apart (protan 5.5);
- the closest field colour to any mark is 6.7 ΔE under CVD, with the
  lightness gap as the main separator;
- "near normal" sits 3.0 ΔE from the land, so withheld cells stay hatched.

The light tiers are re-chosen as a lightness ramp, watch (L 0.69) to critical
(L 0.43): #55a4d8, #a28200, #b24600, #901344. Adjacent tiers are ≥ 8.2 ΔE apart
under simulated deutan and protan and ≥ 9.8 under tritan. With normal vision
they are ≥ 14.4 apart, against 13.2 for the dark tiers. The light disturbance
hue is #773ac1, ≥ 20 ΔE from every tier under CVD. All of these live in
`PAL` in `web/app.js` and in the CSS tokens.

Breaks: precipitation 50/75/90/110/133/200% of normal; temperature
±0.25/0.75/1.5 K. Against a 1991-2020 baseline the temperature field leans warm
almost everywhere (grid median +0.87 K), which is the forecast, not a palette
artefact.
