# Red-team review: indicator categorisation vs. Beames et al. (2025)

Reviewed 2026-12-09 against the framework paper in this repo
(`beames-et-al-2025-...pdf`), §§3.1–3.7 and the Syria application in §§4.1–4.8.

The question asked: are the 13 indicators in `INDICATORS` (`server.py`) assigned to
the right framework categories, where should food price shocks go, and what is missing?

Short answer: the pipeline is sound, but **four indicators sit in categories the paper
assigns elsewhere**, one measures a different construct from the one its rationale
claims, and there are **three substantive gaps** in conditions the paper names
explicitly. Food price shocks belong in Secondary impacts, and the paper's own worked
example says so.

---

## A structural note that frames everything below

The framework's middle categories — Direct impacts, Secondary impacts — are defined
**relative to a particular water disturbance**. A secondary impact is an impact *of that
disturbance*. This tool computes standing susceptibility with no disturbance specified,
so it necessarily reads stages 3 and 4 as *"how severe the impacts would be if a
disturbance landed here"* — exposure and vulnerability, not observed impact.

That reinterpretation is defensible and probably unavoidable for a watch-list. It is
currently **undeclared**, and it should not be: it is the single biggest interpretive
move the tool makes. Recommend stating it in `/api/sources` and the methodology panel.

A second consequence of the current design: `susceptibility` is the mean of the
**stage means**, so a category holding one indicator gives that indicator the same
weight as six. Water stress alone is 20% of every country's score. Any recategorisation
below therefore changes weights, not just labels. Flagged per finding.

---

## Findings, most consequential first

### 1. GDP per capita is in the wrong category — MAJOR

**Current:** stage 4, Secondary impacts. Rationale: "thinner buffers … capacity to absorb
economic secondary impacts."

**Paper:** §3.1 names this as an *antecedent systemic condition* outright — poorer
countries with larger, younger populations show higher likelihood of instability
(Acemoglu et al. 2020; Flückiger & Ludwig 2017; Ide, Brzoska et al. 2020; Oka et al. 2017).
It is listed as a standing structural property, not an impact.

**Recommend:** move to stage 1. The buffer argument is real but secondary to the paper's
primary framing.

**Weight effect:** stage 1 → 7 indicators, stage 4 → 2. Raises the influence of the
remaining stage-4 indicators.

---

### 2. Internet penetration is in the wrong category — MAJOR

**Current:** stage 5, Antecedent social conditions. Rationale cites Almeida 2018 and
Leenders 2012 on networked mobilisation.

**Paper:** those are the *same two citations* §3.1 uses — and it places them in
**antecedent systemic conditions**: densely networked societies may more readily mobilise
and sustain collective action. The indicator's own rationale cites the paper's systemic
passage while filing it under social.

**Recommend:** move to stage 1.

**Weight effect:** leaves stage 5 holding Gini alone — i.e. one indicator carrying a full
20% of susceptibility. See finding 3; the two should be resolved together.

---

### 3. Gini measures a different inequality from the one the mechanism needs — MAJOR

**Current:** stage 5, labelled "Gini index (income inequality)", rationale: "Horizontal
inequality is the framework's most strongly evidenced grievance driver (von Uexkull
et al. 2016; Cederman et al. 2011)."

**Paper:** §3.5 is explicit that the evidenced driver is **horizontal** inequality —
"the inequalities between groups in a society". Gini is a **vertical** (interpersonal)
measure. It can be high where between-group disparity is low, and vice versa. The
rationale cites the horizontal literature to justify a vertical proxy.

Page 11 also draws a distinction the tool currently collapses: political exclusion is
the formal or de facto power structure (systemic), while inequality is the sentiment
that results (social).

**Recommend:** keep Gini — it is the best open global series — but relabel it honestly
as a vertical-inequality proxy, and **declare horizontal inequality as a data gap** with
Ethnic Power Relations (EPR) or V-Dem group-exclusion measures named as the fill, exactly
as the Actors gap is declared today. The current wording asserts a match that is not there.

---

### 4. Water stress is not a water disturbance — MAJOR

**Current:** stage 2, Water disturbance, as the standing baseline beside live GDACS.

**Paper:** §3.2 defines water disturbances as **events and regime shifts** — floods,
droughts, storms, changing rainfall variability, precipitation regime shifts — that are
biophysically driven. A withdrawal-to-availability ratio is a structural property of a
water economy, not a disturbance. Table 1's antecedent systemic column, by contrast,
explicitly includes *reliance on agriculture or hydropower* — structural water dependence.

**Recommend:** move water stress to stage 1 as structural water dependence, and let
stage 2 be what the framework says it is: **the live disturbance layer (GDACS) alone**.
This is clarifying rather than destructive — it makes the tool's architecture match
Figure 1, where the disturbance is the event entering from the left.

**Weight effect:** significant and beneficial. Stage 2 would hold no structural
indicator, so `susceptibility` becomes the mean of four stage means rather than five,
and the single-indicator 20% anomaly disappears. The disturbance continues to act
through `dist_boost`, which is where the framework puts it.

---

### 5. Stage 1 is heavily concentrated on instability history — MODERATE

Three of six current stage-1 indicators (UCDP fatalities, coups, regime type) measure
recent political instability. The paper does call this the strongest antecedent
(§3.1), so the concentration is defensible — but with equal weighting *within* a stage,
instability history currently supplies half of stage 1. If findings 1, 2 and 4 are
adopted, stage 1 grows to nine indicators and that share falls to a third, which is
probably closer to the intent.

No action needed beyond awareness; noted because the recategorisations change it.

---

## Gaps — conditions the paper names that the tool does not measure

### 6. Transboundary water cooperation — the most framework-specific gap

§3.1 is unambiguous: countries sharing water are more likely to withstand disturbances
peacefully where they have established institutionalised cooperation mechanisms such as
basin treaties and river-basin organisations; the opposite also holds (De Stefano et al.
2017; Schmeier 2024; Turgul et al. 2024; Wolf 2007).

This is arguably *the* distinguishing antecedent condition of a water–conflict framework,
and nothing in the tool measures it. Two of the paper's co-authors work directly on this
material.

**Fill:** Oregon State's Transboundary Freshwater Dispute Database (TFDD) — treaty and
RBO coverage per basin/country — or the SDG 6.5.2 indicator, *proportion of transboundary
basin area with an operational arrangement for water cooperation*, which is country-keyed,
UN-published and open.

**Placement:** stage 1.

---

### 7. Displacement / migration — a named secondary impact, absent

§3.4 places migration explicitly within secondary impacts, as an adaptation response
rather than instability per se, and says so deliberately to acknowledge its standing in
policy debate. The Syria application leans on it heavily (§4.4).

**Fill:** IDMC (Internal Displacement Monitoring Centre) publishes country-level
internal-displacement stocks and flows, disaggregated by conflict and disaster cause.
Its RSS feed is live and current (verified 2026-12-09, 67 items, newest 1 day old).

**Placement:** stage 4.

---

### 8. Hydropower reliance — named in Table 1, absent

Table 1's antecedent systemic column lists reliance on agriculture **or hydropower**
(Ahmed 2021; Moghaddasi et al. 2024), and §3.1 contrasts the two transmission routes:
drought hits livelihoods through crops where rainfed agriculture dominates, and through
electricity where hydropower does. The tool covers the agricultural route twice
(agriculture %GDP, agricultural employment) and the hydropower route not at all.

**Fill:** World Bank `EG.ELC.HYRO.ZS` — electricity production from hydroelectric
sources, % of total. Same API, same pipeline, no new plumbing.

**Placement:** stage 1.

---

### 9. Instability outcome captures only violent organised conflict — MINOR

§3.7 is deliberate that instability spans nonviolent tactics — demonstrations at the
subnational scale, diplomatic hostility at the international scale. UCDP records
organised *violence* only, so the stage-7 context panel under-represents the category
by construction.

Stage 7 is not scored, so this affects display rather than ranking, and the README
already notes it. Recorded for completeness; ACLED would fill it but is not open
without registration.

---

### 10. Sense of place — declared gap, keep it declared

§3.4's third secondary-impact type has no plausible open global quantitative proxy.
Current silence is the right call; recommend adding it to `DATA_GAPS` so the absence is
explicit rather than merely absent.

---

## Where food price shocks go

**Stage 4, Secondary impacts.** Three independent supports:

1. **Table 1** lists *Food scarcity* under Secondary impacts (Health) and *Low crop
   yields* under its Economic column.
2. **§3.4** describes economic secondary impacts as stemming from food, energy and water
   shortages, with hunger from food scarcity under health.
3. **Decisively, the paper's own worked example.** §4.4, "Secondary impacts" of the
   Syrian drought, records that prices of wheat, rice and livestock feed more than
   doubled (Feitelson & Tubi 2017). The authors themselves classify a food price rise as
   a secondary impact.

**Two caveats to carry in the rationale string, not to hide:**

- Like every other stage-3/4 indicator here, a national price level measured today is a
  *standing* measure, not an impact observed after a specific disturbance (see the
  structural note above).
- Page 9 warns that the framework can address quasi-exogenous drivers such as food
  shocks, but that given the feedbacks involved "our linear framework should be employed
  thoughtfully." A price shock is both consequence and antecedent: drought raises prices,
  and prices then condition the next disturbance. The placement is a simplification and
  should say so.

**Data (verified 2026-12-09):** FAOSTAT *Food price inflation*, Consumer Price Indices
bulk download — 204 countries with monthly series, 195 reporting at the most recent month
(2026-06), range −67.1% to +130.5%. 2.1 MB zip, free, no key. Joins on UN M49 area codes
rather than country names. Heavy-tailed, so use the existing `"norm": "log"` path.
Note the ~6-month lag: this is a structural indicator, not a live spike detector. WFP's
market-level data via HDX would be the acute counterpart if ever needed.

---

## Suggested resulting layout

| Stage | After changes |
|---|---|
| 1 Antecedent systemic | UCDP fatalities · coups · regime type · agriculture %GDP · youth % · rural % · **GDP per capita** · **internet penetration** · **water stress** · *+ transboundary cooperation* · *+ hydropower reliance* |
| 2 Water disturbance | **live GDACS only** — the event entering the framework |
| 3 Direct impacts | agricultural employment |
| 4 Secondary impacts | undernourishment · safe water access · **+ food price inflation** · *+ displacement* |
| 5 Antecedent social | Gini (relabelled; horizontal inequality declared as a gap) |
| 6 Actors | descriptive (UCDP + news); non-violent actors declared gap |
| 7 Instability outcome | context only; nonviolent instability under-represented |

Stage 5 holding a single indicator remains the weakest point of the equal-weight-by-stage
design. Options: accept it and say so; add an EPR/V-Dem exclusion measure to give it a
second; or weight by indicator count rather than by stage. That is a modelling decision,
not a categorisation one, and is left open here.

---

## Addendum (2026-12-09): two indicators selected to fill stage 5

Both verified against live endpoints on 2026-12-09.

### V-Dem: equality of political power across social groups

Fills the horizontal-inequality gap identified in finding 3, and does so with the
construct the framework's own citations use — between-group political inequality, not
interpersonal income inequality.

- **Source:** Our World in Data grapher
  `equality-of-political-power-across-social-groups-score.csv` (V-Dem). Same host, same
  CSV shape and same ISO3 `Code` column as the `political-regime.csv` already fetched,
  so it reuses the existing `regime` fetch path with no new plumbing.
- **Coverage:** 176 ISO3 countries, 174 current to 2025.
- **Scale:** roughly −2.74 to +3.28, higher = more equal. Therefore `dir: -1`.
  Approximately symmetric, so the standard percentile-rank path applies — no log needed.
- **Face validity:** most unequal are Afghanistan, Qatar, South Sudan, Azerbaijan, China.
- **Placement:** stage 5, Antecedent social conditions (grievance / horizontal inequality).

A sibling series, `equal-access-to-power-index` (0–1, same 176 countries), aggregates
social group, gender and socioeconomic position. It is the broader measure; the
social-groups series is the sharper match to §3.5's "inequalities between groups in a
society" and is preferred here.

Note 176 < 211 countries, so ~35 will carry no value. The existing completeness logic and
`min_indicators` gate handle this; no special casing needed.

### World Bank: inflation, consumer prices (annual %)

Captures broad social-financial stress — the macroeconomic pressure that generates
grievance against government, which §3.5 frames as unmet expectations of government
response.

- **Source:** World Bank `FP.CPI.TOTL.ZG`, the existing indicator pipeline.
- **Coverage:** 237 ISO3 countries, 212 current to 2025 — the best coverage of any
  indicator discussed here.
- **Range:** Venezuela 255%, Argentina 220%, Sudan 139%, Zimbabwe 105%, South Sudan 91%,
  Iran 42%, Türkiye 35%, Burundi 34%.
- **Placement:** stage 5. An argument exists for stage 1 as economic structure; stage 5 is
  preferred because the mechanism of interest is grievance generation, not structural
  capacity, and because inflation is a current condition rather than a standing property.

**Two implementation subtleties, both real:**

1. **Negative values break plain log normalisation.** The series runs below zero
   (Afghanistan −6.6%, Sri Lanka −4.8%, Niger −4.5%), so the existing `"norm": "log"`
   path cannot be applied unchanged. Either use a signed/shifted log, or floor at zero
   before logging.
2. **Deflation is not low stress.** Floor-at-zero is not merely a numerical convenience:
   treating Afghanistan's −6.6% as the *least* stressed economy would be plainly wrong.
   Deflation usually signals demand collapse. Recommend flooring negative values at zero
   stress and declaring that choice, rather than letting the normaliser rank deflation as
   protective.

**Relationship to food price inflation.** Food prices are a component of CPI, so the two
series are related — but they are not redundant here. They measure different periods
(FAOSTAT monthly to 2026-06; World Bank annual to 2025) and diverge sharply in practice:
Iran shows 130.5% food inflation against 42% general, while Argentina shows 34.4% food
against 220% general. More importantly they sit in different categories for different
reasons: food price inflation is the water-linked transmission into secondary impacts,
general inflation is the ambient financial stress that conditions grievance. Keeping both
is defensible; the rationale strings should say why so the overlap is visible rather than
hidden.

### Resulting stage 5

| Indicator | Construct | Direction |
|---|---|---|
| V-Dem equality of political power across social groups | horizontal (between-group) inequality | −1 |
| Gini index | vertical (interpersonal) inequality — relabelled | +1 |
| Inflation, consumer prices | social-financial stress | +1 |

Three indicators measuring three distinct constructs, which resolves both the
single-indicator weighting anomaly and the construct mismatch in finding 3.

---

## Sequence suggested

1. Declare the stage-3/4 reinterpretation and the Gini construct mismatch — wording only,
   no scoring change, removes two claims the paper does not support.
2. Move GDP per capita, internet penetration and water stress (findings 1, 2, 4). One
   commit, since together they change the stage structure and weights.
3. Add food price inflation (FAOSTAT) and hydropower reliance (World Bank) — both drop
   into the existing fetch-and-cache pipeline.
4. Add transboundary cooperation (SDG 6.5.2) and displacement (IDMC) — new sources, more
   work, highest framework value.
