/* HEADWATERS — A Global Water–Conflict Susceptibility Watch (frontend)
   Operationalises the Beames et al. (2025) "Pathways to Instability" framework.
   Renders the payload from /api/hotspots. Each displayed value links to its source. */

// Tier colour lives in PAL (per theme), not here; tcol() reads the live theme.
const TIERS = {
  critical:   {label:'Critical', rank:4},
  high:       {label:'High',     rank:3},
  elevated:   {label:'Elevated', rank:2},
  watch:      {label:'Watch',    rank:1},
  insufficient_data:{label:'Insufficient data', rank:0},
  unknown:    {label:'Unknown',  rank:-1},
};
// Disturbance type is NOMINAL -- drought, flood and cyclone have no order --
// so it is encoded by SHAPE, not colour. Colour on this map is reserved for the
// ordered things: tier (the dots' ramp) and the forecast anomaly field. Every
// active disturbance shares one reserved hue (PAL[theme].distFill / --dist).
const DTYPE = {
  DR:{label:'Drought',          shape:'triangle'},
  FL:{label:'Flood',            shape:'square'},
  TC:{label:'Tropical cyclone', shape:'diamond'},
};

/* ---------------- themes ----------------
   Every colour the JS paints, per theme. These mirror the CSS tokens in
   styles.css and were chosen and checked against each theme's own surface;
   light is NOT dark inverted. Light rules:
   - Tiers are ordered by lightness (watch L.69 -> critical L.43), so order
     survives without hue; adjacent tiers >= 8.2 dE under simulated protan and
     deutan, >= 9.8 tritan (Machado 2009, OKLab x100).
   - Forecast fields are kept LIGHTER than every mark (field L >= .77, marks
     <= .69): on a light map the field recedes and the dots read on top, the
     mirror image of the dark theme, where the field sits between dark land and
     light dots. Same hues as dark (dry brown / wet blue, cool blue / warm rust),
     so mirror steps stay >= 7.2 dE apart under CVD.
   - Dot rings are the SURFACE colour (white), separating overlapping dots; the
     hover ring is ink.
   "Active disturbance" keeps one reserved hue, outside the tier ramp and the
   fields, in both themes. */
const PAL = {
  dark: {
    tiers: {critical:'#e23b56', high:'#f0742a', elevated:'#e0b341', watch:'#3b82a0',
            insufficient_data:'#5a637a', unknown:'#5a637a'},
    dotRing:'rgba(226,236,255,.78)', dotHover:'#ffffff',
    distFill:'#d95ff0', distStroke:'#0a0e16',
    stage: {systemic:'#7c9cff', disturbance:'#3fa7e0', direct:'#43c6b8',
            secondary:'#e0b341', social:'#f0742a', actors:'#b06cf0', instability:'#e23b56'},
    actor: {state_government:'#7c9cff', non_state_armed:'#e23b56', communal:'#f0742a', armed_other:'#b06cf0'},
    // Wet arm is BLUE, not green. Brown/green is a red-green pair: with both
    // arms at equal lightness (by design), deuteranopes saw dry and wet steps
    // of the same magnitude only 3.3-4.6 dE apart -- "75%" and "133%" looked
    // alike. Blue survives protan/deutan/tritan at >= 12.9 dE.
    prec: ['#974700','#773e00','#583412','#2b2e32','#273d62','#2a4d87','#2c5dae'],
    tref: ['#4657af','#3b4988','#313b62','#2b2e32','#5c3020','#7d371d','#9f3d15'],
  },
  light: {
    tiers: {critical:'#901344', high:'#b24600', elevated:'#a28200', watch:'#55a4d8',
            insufficient_data:'#9aa1ad', unknown:'#9aa1ad'},
    dotRing:'rgba(255,255,255,.92)', dotHover:'#1b2230',
    distFill:'#773ac1', distStroke:'#ffffff',
    stage: {systemic:'#4e6fd8', disturbance:'#1f87c4', direct:'#138f84',
            secondary:'#a27900', social:'#c25a17', actors:'#8a4bd0', instability:'#c22a48'},
    actor: {state_government:'#4e6fd8', non_state_armed:'#c22a48', communal:'#c25a17', armed_other:'#8a4bd0'},
    prec: ['#e8a164','#edba91','#f0d3bc','#e7eaee','#c6dbf7','#a3c9f9','#80b6fb'],
    tref: ['#8fb1fc','#acc6fb','#cbd9f8','#e7eaee','#f5d0c3','#f4b59f','#f1997a'],
  },
};
const THEME_KEY = 'headwaters-theme';
let THEME = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
const themePal = () => PAL[THEME];
const stageTint = k => themePal().stage[k];
// Text on a coloured fill (tier pills): dark ink on light fills, white on dark,
// whichever has the higher contrast, so one rule serves both themes' ramps.
function inkOn(hex){
  const c = hex.replace('#','').match(/../g).map(h=>{ const v=parseInt(h,16)/255;
    return v<=0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); });
  const Y = 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];
  return (Y+0.05)/0.05 >= 1.05/(Y+0.05) ? '#0a0e16' : '#ffffff';
}

// Shape generators, drawn around (x,y) at half-size s.
function distPath(type, x, y, s){
  const sh = (DTYPE[type]||{}).shape || 'diamond';
  if(sh === 'triangle')  return `M${x-s},${y-s*0.72} L${x+s},${y-s*0.72} L${x},${y+s} Z`;
  if(sh === 'square'){ const q = s*0.82;
                         return `M${x-q},${y-q} H${x+q} V${y+q} H${x-q} Z`; }
  return `M${x},${y-s} L${x+s},${y} L${x},${y+s} L${x-s},${y} Z`;   // diamond
}

let DATA = null;
const state = { view:'map', minTier:'watch', region:'', activeOnly:false, dtypes:new Set(['DR','FL','TC']),
  enabled:null, useDisturbance:true, useNews:true, useElection:true };

const $ = s => document.querySelector(s);
const el = (t,c,h)=>{const e=document.createElement(t);if(c)e.className=c;if(h!=null)e.innerHTML=h;return e;};
const fmt = (v,d=1)=> v==null?'—':(+v).toLocaleString(undefined,{maximumFractionDigits:d});
const tcol = t => themePal().tiers[t] || themePal().tiers.unknown;

async function boot(){
  // Wire tab navigation FIRST so the UI is never dead, even if data/map fail.
  wireTabs();

  let err = null;
  try{
    const r = await fetch('api/hotspots');
    if(!r.ok) throw new Error(`HTTP ${r.status} from the backend`);
    const ct = (r.headers.get('content-type')||'');
    if(!ct.includes('json')) throw new Error('the backend did not return JSON (are you opening the file directly instead of through server.py?)');
    DATA = await r.json();
  }catch(e){ err = e; }

  if(err || !DATA){ showFatal(err); return; }
  if(typeof d3 === 'undefined' || typeof topojson === 'undefined'){
    showFatal(new Error('the D3 map libraries failed to load (no internet for the CDN?)')); return; }

  try{
    // every indicator enabled by default
    state.enabled = new Set(DATA.indicator_defs.map(d=>d.code));
    initLayers();
    applyScoring();                 // compute live scores before first paint
    initHeader(); initLegend(); initFilters();
    await initMap();                // async: fetches country geometry
    renderAll(); buildMethod();
    const ld=$('#mapLoading'); if(ld) ld.classList.add('done');
    initTour();                     // wire the ? Guide button; auto-run on first visit
  }catch(e){
    console.error(e);
    showFatal(e);
  }
}

/* ---------- live scoring engine (recomputes as layers toggle) ---------- */
const mean = a => a.reduce((s,x)=>s+x,0)/a.length;
function electionBoost(e){
  if(!e || !e.anticipation) return 0;
  const sc = DATA.scoring || {election_boost_cap:8, anticipation_days:90};
  const frac = Math.max(0, 1 - (e.days_until||sc.anticipation_days)/sc.anticipation_days);
  return Math.round(sc.election_boost_cap*frac*10)/10;
}
function tierForLive(alert, maxAlert, completeness, nEnabled){
  if(alert==null) return 'unknown';
  const sc = DATA.scoring || {min_indicators:7};
  const have = Math.round(completeness/100*nEnabled);
  if(have < Math.min(sc.min_indicators, nEnabled)) return 'insufficient_data';
  if(maxAlert>=3 && alert>=60) return 'critical';
  if(alert>=70 || (maxAlert>=2 && alert>=55)) return 'high';
  if(alert>=50 || maxAlert>=1) return 'elevated';
  return 'watch';
}
function recomputeCountry(c){
  const sc = DATA.scoring || {dist_boost:{0:0,1:6,2:16,3:28}, media_boost_per:4, media_boost_cap:8};
  const defs = DATA.indicator_defs.filter(d=>state.enabled.has(d.code));
  const stages = {};
  DATA.framework_stages.forEach(([k])=>{
    const vals = defs.filter(d=>d.stage===k)
      .map(d=>c.indicators[d.code] && c.indicators[d.code].stress)
      .filter(v=>v!=null);
    stages[k] = vals.length ? Math.round(mean(vals)*10)/10 : null;
  });
  const sv = Object.values(stages).filter(v=>v!=null);
  const susceptibility = sv.length ? Math.round(mean(sv)*10)/10 : null;
  const have = defs.filter(d=>c.indicators[d.code] && c.indicators[d.code].raw!=null).length;
  const completeness = defs.length ? Math.round(100*have/defs.length) : 0;
  const maxAlert = state.useDisturbance ? (c.max_alert_rank||0) : 0;
  const distBoost = state.useDisturbance ? (sc.dist_boost[String(c.max_alert_rank||0)]||0) : 0;
  const mediaBoost = state.useNews ? Math.min(sc.media_boost_cap, ((c.media&&c.media.nexus_articles)||0)*sc.media_boost_per) : 0;
  const elecBoost = state.useElection ? electionBoost(c.election) : 0;
  const alert = susceptibility==null ? null : Math.round(Math.min(100, susceptibility+distBoost+mediaBoost+elecBoost)*10)/10;
  c.stages = stages; c.susceptibility = susceptibility; c.completeness = completeness;
  c.alert_score = alert; c.tier = tierForLive(alert, maxAlert, completeness, defs.length);
}
function applyScoring(){ DATA.countries.forEach(recomputeCountry); }
function refresh(){
  applyScoring();
  DATA.countries.sort((a,b)=>(b.alert_score||0)-(a.alert_score||0));
  initLegend(); initHeader();
  renderAll();
  updateLayersCount();
}

/* ---------- data-layer toggle panel ---------- */
const SHORT_SOURCE = {worldbank:'WB', ucdp:'UCDP', coups:'P&T', regime:'V-Dem',
                      exclusion:'V-Dem', foodprice:'FAO', news:'RSS'};
function initLayers(){
  const wrap = $('#layerToggles'); wrap.innerHTML='';
  // indicators grouped by framework stage
  DATA.framework_stages.forEach(([k,label])=>{
    const defs = DATA.indicator_defs.filter(d=>d.stage===k);
    if(!defs.length) return;
    const g = el('div','layer-group');
    g.innerHTML = `<div class="layer-group-h">${label.replace(/^\d+\.\s/,'')}</div>`;
    defs.forEach(d=>{
      const row = el('label','layer-row');
      const short = (d.label||d.code).replace(/\s*\(.*?\)\s*/g,'').slice(0,30);
      row.innerHTML = `<input type="checkbox" ${state.enabled.has(d.code)?'checked':''}>
        <span class="lt" title="${d.label}">${short}</span>
        <span class="ls">${SHORT_SOURCE[d.source||'worldbank']||'WB'}</span>`;
      const cb = row.querySelector('input');
      cb.onchange = ()=>{ cb.checked ? state.enabled.add(d.code) : state.enabled.delete(d.code);
        row.classList.toggle('off',!cb.checked); refresh(); };
      row.classList.toggle('off',!state.enabled.has(d.code));
      g.appendChild(row);
    });
    wrap.appendChild(g);
  });
  // live-signal boosts (not part of structural susceptibility, but elevate the alert)
  const bg = el('div','layer-group');
  bg.innerHTML = `<div class="layer-group-h">Live alert boosts</div>`;
  [['useDisturbance','Active water-disturbance boost','GDACS'],
   ['useNews','Emerging news nudge','RSS'],
   ['useElection','Election-window flashpoint','Wikidata']].forEach(([key,lab,src])=>{
    const row = el('label','layer-row boost');
    row.innerHTML = `<input type="checkbox" ${state[key]?'checked':''}>
      <span class="lt">${lab}</span><span class="ls">${src}</span>`;
    const cb = row.querySelector('input');
    cb.onchange = ()=>{ state[key]=cb.checked; row.classList.toggle('off',!cb.checked); refresh(); };
    bg.appendChild(row);
  });
  wrap.appendChild(bg);

  $('#layersReset').onclick = (e)=>{
    e.preventDefault(); e.stopPropagation();
    state.enabled = new Set(DATA.indicator_defs.map(d=>d.code));
    state.useDisturbance = true; state.useNews = true; state.useElection = true;
    initLayers(); refresh();
  };
  updateLayersCount();
}
function updateLayersCount(){
  const n = state.enabled.size, tot = DATA.indicator_defs.length;
  const boosts = (state.useDisturbance?1:0)+(state.useNews?1:0)+(state.useElection?1:0);
  const lc = $('#layersCount');
  if(lc) lc.textContent = `(${n}/${tot} indicators${boosts<3?', '+boosts+'/3 boosts':''})`;
}

/* Failure state with setup instructions when the backend is unreachable. */
function showFatal(e){
  const msg = e ? (e.message||String(e)) : 'no data';
  const ld=$('#mapLoading'); if(ld) ld.classList.add('done');
  $('#headerStats').innerHTML =
    `<span class="loading">Could not load data — ${msg}.</span>`;
  const mapEl = document.querySelector('#map');
  if(mapEl){
    mapEl.innerHTML = `<div style="max-width:560px;margin:8vh auto;padding:26px 30px;
      background:var(--panel);border:1px solid var(--line);border-radius:14px;color:var(--ink)">
      <h2 style="font-size:18px;margin-bottom:10px">Cannot reach the data backend</h2>
      <p style="color:var(--muted)">This dashboard is served by its backend, <code>server.py</code>, which
      fetches the live World Bank &amp; GDACS data. It will <b>not</b> work if you open
      <code>web/index.html</code> directly as a file.</p>
      <p style="color:var(--muted);margin-top:12px">Start it from the project folder and open the served URL:</p>
      <pre style="background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:12px;margin-top:8px;
        font-family:var(--mono);font-size:12.5px;color:var(--accent)">python3 server.py
# then open  http://localhost:8765</pre>
      <p style="color:var(--dim);font-size:12px;margin-top:14px">Reported error: ${msg}</p>
    </div>`;
  }
}

/* ---------------- header ---------------- */
function initHeader(){
  const c = DATA.counts;
  const dt = new Date(DATA.generated_at*1000);
  const crit = DATA.countries.filter(x=>x.tier==='critical').length;
  const high = DATA.countries.filter(x=>x.tier==='high').length;
  $('#headerStats').innerHTML = '';
  const add=(b,s,cls='')=>{const d=el('div','stat '+cls);d.innerHTML=`<b>${b}</b><span>${s}</span>`;$('#headerStats').appendChild(d);};
  add(c.countries_scored,'countries scored');
  add(c.active_disturbances,'active water disturbances','warn');
  add(crit+high, 'high / critical watch', (crit?'crit':'warn'));
  add(c.countries_with_disturbance,'countries with a live spark');
  if(c.emerging_signals!=null) add(c.emerging_signals,'emerging news signals','warn');
  const ew = DATA.countries.filter(x=>state.useElection && x.election && x.election.anticipation).length;
  if(ew) add(ew,'election windows');
  const elecOk = DATA.provenance&&DATA.provenance.elections&&DATA.provenance.elections.ok;
  $('#lastUpdated').textContent = `Live streams refreshed ${dt.toLocaleString()} · World Bank · GDACS · UCDP · RSS${elecOk?' · elections':''}`;
}

/* ---------------- legend ---------------- */
function initLegend(){
  const ul = $('#legend'); ul.innerHTML='';
  ['critical','high','elevated','watch','insufficient_data'].forEach(t=>{
    const n = DATA.countries.filter(x=>x.tier===t).length;
    const li = el('li');
    const active = state.minTier===t;
    li.dataset.tier = t;
    li.className = (t!=='insufficient_data'?'clickable':'') + (active?' sel':'');
    li.innerHTML = `<span class="dot" style="background:${tcol(t)}"></span>${TIERS[t].label}<span class="lc">${n}</span>`;
    if(t!=='insufficient_data'){
      li.title = `Filter to ${TIERS[t].label} & above`;
      li.onclick = ()=>{ state.minTier = (state.minTier===t && t!=='watch') ? 'watch' : t;
        $('#filterTier').value = state.minTier; renderAll(); };
    }
    ul.appendChild(li);
  });
}

/* Keep the legend's selected-tier highlight in step with state.minTier.
   initLegend() only runs on a data refresh, so without this the highlight
   stayed wherever it was at load time while the filter itself moved on. */
function syncLegendSelection(){
  const ul = $('#legend');
  if(!ul) return;
  ul.querySelectorAll('li[data-tier]').forEach(li=>{
    li.classList.toggle('sel', li.dataset.tier === state.minTier);
  });
}

/* ---------------- filters ---------------- */
function initFilters(){
  const regions = [...new Set(DATA.countries.map(c=>c.region))].filter(Boolean).sort();
  const sel = $('#filterRegion');
  regions.forEach(r=>{const o=el('option');o.value=r;o.textContent=r;sel.appendChild(o);});
  sel.onchange = e=>{state.region=e.target.value;renderAll();};
  $('#filterTier').onchange = e=>{state.minTier=e.target.value;renderAll();};
  $('#filterActive').onchange = e=>{state.activeOnly=e.target.checked;renderAll();};

  const df = $('#dtypeFilters'); df.innerHTML='';
  const CHIP = {DR:'Drought', FL:'Flood', TC:'Cyclone'};
  Object.entries(DTYPE).forEach(([k,v])=>{
    const c = el('div','dchip on'); c.dataset.t=k;
    const g = {triangle:'&#9660;', square:'&#9632;', diamond:'&#9670;'}[v.shape] || '';
    c.innerHTML = `<span class="dglyph">${g}</span>${CHIP[k]||v.label}`;
    c.title = v.label + (k==='TC'?' (hurricane / typhoon)':'');   // full label on hover
    c.onclick=()=>{ c.classList.toggle('on'); if(state.dtypes.has(k))state.dtypes.delete(k);else state.dtypes.add(k); renderMap(); };
    df.appendChild(c);
  });
  $('#clearFilters').onclick = ()=>{
    state.minTier='watch'; state.region=''; state.activeOnly=false; state.dtypes=new Set(['DR','FL','TC']);
    $('#filterTier').value='watch'; $('#filterRegion').value=''; $('#filterActive').checked=false;
    df.querySelectorAll('.dchip').forEach(c=>c.classList.add('on'));
    renderAll();
  };
  initSearch();
}

/* ---------------- country search ---------------- */
function initSearch(){
  const inp=$('#countrySearch'), box=$('#searchResults');
  const all=DATA.countries.slice().sort((a,b)=>a.name.localeCompare(b.name));
  const render=(q)=>{
    box.innerHTML='';
    if(!q){ box.classList.remove('on'); return; }
    const ql=q.toLowerCase();
    const hits=all.filter(c=>c.name.toLowerCase().includes(ql)||c.iso3.toLowerCase()===ql).slice(0,8);
    if(!hits.length){ box.innerHTML='<div class="sr-empty">no match</div>'; box.classList.add('on'); return; }
    hits.forEach(c=>{
      const d=el('div','sr-row');
      d.innerHTML=`<span class="tierdot" style="background:${tcol(c.tier)}"></span>
        <span class="sr-nm">${c.name}</span><span class="sr-sc">${fmt(c.alert_score)}</span>`;
      d.onmousedown=()=>{ openCountry(c.iso3); inp.value=''; render(''); };
      d.onmouseenter=()=>highlightDot(c.iso3,true);
      d.onmouseleave=()=>highlightDot(c.iso3,false);
      box.appendChild(d);
    });
    box.classList.add('on');
  };
  inp.oninput=()=>render(inp.value.trim());
  inp.onkeydown=(e)=>{ if(e.key==='Enter'){ const first=box.querySelector('.sr-row'); if(first) first.onmousedown(); }
    if(e.key==='Escape'){ inp.value=''; render(''); inp.blur(); } };
  inp.onblur=()=>setTimeout(()=>box.classList.remove('on'),150);
  inp.onfocus=()=>{ if(inp.value.trim()) render(inp.value.trim()); };
  $('#searchClear').onclick=()=>{ inp.value=''; render(''); inp.focus(); };
}

function passTier(c){
  return (TIERS[c.tier]?.rank||0) >= (TIERS[state.minTier]?.rank||0) && c.tier!=='insufficient_data';
}
function filteredCountries(){
  return DATA.countries.filter(c=>{
    if(c.tier==='insufficient_data'||c.tier==='unknown') return false;
    if(!passTier(c)) return false;
    if(state.region && c.region!==state.region) return false;
    if(state.activeOnly && !c.active_disturbances.length) return false;
    return true;
  });
}

/* ---------------- map (D3 geographic projections) ---------------- */
let WORLD=null, LAND=null, BORDERS=null, RIVERS=null, RIVER_LABELS=[], projection, geoPath, svg, gZoom;
let gSphere, gGrat, gLand, gProg, gRivers, gBorders, gLabels, gDots, gDist, gCountryLabels;
let landClipPath = null;
let zoomBehavior, mapW=0, mapH=0, zoomK=1;
let rotate=[-10,-12,0], baseScale=1;

function makeProjection(name){
  if(name==='equalEarth') return d3.geoEqualEarth();
  // 89.9, not 90: at exactly 90 d3's circle clip hits a degenerate case when
  // polygon geometry meets the horizon, and fills a band with its complement.
  // Measured on the forecast field: up to 8% of land wrong in some rotations at
  // 90, 0% in every tested rotation at 89.9. A tenth of a degree is invisible.
  if(name==='globe') return d3.geoOrthographic().rotate(rotate).clipAngle(89.9);
  return d3.geoRobinson();           // from d3-geo-projection
}

async function initMap(){
  const res = await fetch('api/world');
  WORLD = await res.json();
  LAND    = topojson.feature(WORLD, WORLD.objects.land);
  BORDERS = topojson.mesh(WORLD, WORLD.objects.countries, (a,b)=>a!==b);  // interior borders only
  // rivers (optional overlay) — fetched separately, may be larger; don't block the map.
  fetch('api/rivers').then(r=>r.ok?r.json():null).then(j=>{ RIVERS=j; buildRiverLabels(); if(gRivers) drawBase(); }).catch(()=>{});
  svg = d3.select('#map').append('svg').attr('id','mapsvg');
  gZoom   = svg.append('g').attr('class','gzoom');
  gSphere = gZoom.append('path').attr('class','sphere');
  gGrat   = gZoom.append('path').attr('class','graticule');
  gLand   = gZoom.append('path').attr('class','land');
  // Forecast field sits directly on the land and under everything the framework
  // draws, so borders, disturbances and hotspot dots overlay it by construction.
  const defs = svg.append('defs');
  landClipPath = defs.append('clipPath').attr('id','landClip').append('path');
  // Opaque: land-coloured ground under the stripes, so nothing beneath it
  // (the field's bands run under withheld cells) shows through the gaps.
  const hatch = defs.append('pattern').attr('id','progHatch').attr('patternUnits','userSpaceOnUse')
      .attr('width',4).attr('height',4).attr('patternTransform','rotate(45)');
  hatch.append('rect').attr('width',4).attr('height',4).attr('class','hatch-bg');
  hatch.append('rect').attr('width',1).attr('height',4).attr('class','hatch-fg');
  gProg   = gZoom.append('g').attr('class','proglayer');
  gRivers = gZoom.append('path').attr('class','rivers');
  gBorders= gZoom.append('path').attr('class','borders');
  gLabels = gZoom.append('g').attr('class','riverlabels');
  gDist   = gZoom.append('g').attr('class','distlayer');
  gDots   = gZoom.append('g').attr('class','dotlayer');
  gCountryLabels = gZoom.append('g').attr('class','countrylabels');
  setProjection(state.proj||'robinson');
  new ResizeObserver(()=>sizeMap()).observe(document.querySelector('#mapWrap'));
  wireMapControls();
  initProg();
}

function sizeMap(){
  const wrap = document.querySelector('#mapWrap'); if(!wrap||!svg) return;
  mapW = wrap.clientWidth; mapH = wrap.clientHeight;
  svg.attr('width',mapW).attr('height',mapH).attr('viewBox',`0 0 ${mapW} ${mapH}`);
  fitProjection(); drawBase(); renderMap();
}

function fitProjection(){
  const pad = state.proj==='globe' ? 18 : 6;
  projection.fitExtent([[pad,pad],[mapW-pad,mapH-pad]], {type:'Sphere'});
  if(state.proj==='globe'){ baseScale = projection.scale(); projection.rotate(rotate); }
  geoPath = d3.geoPath(projection);
}

function setProjection(name){
  state.proj = name;
  projection = makeProjection(name);
  zoomK = 1;
  document.querySelectorAll('#projSwitch button').forEach(b=>
    b.classList.toggle('active', b.dataset.proj===name));
  // reset any zoom transform
  if(gZoom) gZoom.attr('transform',null);
  // detach old handlers
  if(typeof stopSpin==='function') stopSpin();
  svg.on('.zoom',null).on('.drag',null).on('wheel.globe',null);
  sizeMap();
  if(name==='globe') attachGlobeInteraction(); else attachFlatZoom();
}

// Build one label anchor per named river, placed at the midpoint of its longest
// segment. We keep ALL named rivers (~335) and tag each with its Natural Earth
// scalerank (smaller = more important); drawRiverLabels() then reveals them
// progressively by zoom, so the world view shows only the majors and zooming in
// uncovers the rest — "label them all", without smothering the map.
function buildRiverLabels(){
  if(!RIVERS) return;
  const byName={};
  RIVERS.features.forEach(f=>{
    if(!f.geometry) return;                                  // some features have null geometry
    const nm=(f.properties.name_en||f.properties.name||'').trim(); if(!nm) return;
    const sr=(f.properties.scalerank==null?6:f.properties.scalerank);
    let lines = f.geometry.type==='LineString' ? [f.geometry.coordinates] : (f.geometry.coordinates||[]);
    let longest=null; lines.forEach(l=>{ if(!longest||l.length>longest.length) longest=l; });
    if(!longest||longest.length<2) return;
    const mid=longest[Math.floor(longest.length/2)];
    // keep the longest segment for this name, and remember its smallest scalerank
    if(!byName[nm] || longest.length>byName[nm].len){
      byName[nm]={name:nm, coord:mid, len:longest.length, sr:Math.min(sr, byName[nm]?byName[nm].sr:sr)};
    } else {
      byName[nm].sr = Math.min(byName[nm].sr, sr);
    }
  });
  RIVER_LABELS=Object.values(byName);
}

// How small a scalerank a river needs to be labelled at the current zoom factor.
// Small rivers (scalerank 5-6, ~200 of them) are held back to deeper zoom so the
// map doesn't fill with minor tributaries. k=1 (world) -> majors only (<=2);
// the smallest tier (6) only appears past ~5x. Globe view (k stays 1) shows majors.
function riverLabelCutoff(k){
  if(k<1.8) return 2;
  if(k<3)   return 3;
  if(k<4.5) return 4;
  if(k<6)   return 5;
  return 6;            // everything
}

function drawBase(){
  if(!geoPath) return;
  gSphere.attr('d', geoPath({type:'Sphere'}));
  gGrat.attr('d', geoPath(d3.geoGraticule10()));
  gLand.attr('d', geoPath(LAND));
  if(landClipPath) landClipPath.attr('d', geoPath(LAND));
  drawProg();
  gBorders.attr('d', BORDERS ? geoPath(BORDERS) : null);
  const showR = state.showRivers!==false;
  gRivers.attr('display', showR ? null : 'none')
    .attr('d', (RIVERS && showR) ? geoPath(RIVERS) : null);
  drawRiverLabels(showR);
}

function drawRiverLabels(showR){
  if(!gLabels) return;
  const fs = 15/labelDiv();
  // Reveal more labels as you zoom in (flat map). Globe stays at the major tier.
  const cutoff = state.proj==='globe' ? 2 : riverLabelCutoff(zoomK);
  const data = (showR && RIVER_LABELS.length) ? RIVER_LABELS.filter(d=>d.sr<=cutoff) : [];
  const sel = gLabels.attr('display', showR?null:'none').selectAll('text').data(data, d=>d.name);
  sel.exit().remove();
  const sw = 2.2/labelDiv();
  sel.enter().append('text').attr('class','river-label').text(d=>d.name)
    .merge(sel).each(function(d){
      const p=projection(d.coord);
      const vis = p && visiblePoint(d.coord[0], d.coord[1]);
      d3.select(this).attr('display', vis?null:'none')
        .attr('x', p?p[0]:0).attr('y', p?p[1]:0).attr('font-size', fs).attr('stroke-width', sw);
    });
}

function dotR(alert){ return 1.8 + (Math.max(0,alert)/100)*5.0; }   // small dots

// Zoom-compensation divisors. Elements live inside the zoom-transformed group
// (scaled by zoomK), so dividing by a function of k controls their on-screen size:
//   - divide by k exactly        -> constant on-screen size
//   - divide by k^>1 (labelDiv)  -> shrinks as you zoom in  (fonts: less clutter deep in)
//   - divide by k^<1 (markDiv)   -> grows as you zoom in     (dots/markers: stay visible)
function labelDiv(){ return state.proj==='globe' ? 1 : Math.pow(zoomK, 1.12); }
function markDiv(){  return state.proj==='globe' ? 1 : Math.pow(zoomK, 0.55); }
function visiblePoint(lon,lat){
  if(state.proj!=='globe') return true;
  const c = projection.invert ? null : null;
  const r = projection.rotate();
  return d3.geoDistance([lon,lat], [-r[0], -r[1]]) < Math.PI/2;     // front hemisphere
}

function renderMap(){
  if(!projection) return;
  const k = state.proj==='globe' ? 1 : zoomK;
  // Z-ORDER: draw low tiers first so Critical/High dots sit on top (never hidden).
  const cs = filteredCountries().filter(c=>c.alert_score!=null)
    .sort((a,b)=>(TIERS[a.tier].rank||0)-(TIERS[b.tier].rank||0));
  const sel = gDots.selectAll('circle').data(cs, c=>c.iso3);
  sel.exit().remove();
  sel.enter().append('circle')
      // A light ring, not the old near-black one. The dark stroke vanished
      // against the dark basemap and would vanish again under a forecast
      // wash; separating by LIGHTNESS holds over any hue underneath.
      .style('cursor','pointer')
      .on('mouseover',(e,c)=>{ pauseSpin(); highlightDot(c.iso3,true); showTip(e, `<b>${c.name}</b><br>${TIERS[c.tier].label} · alert ${fmt(c.alert_score)}`); })
      .on('mousemove',(e,c)=>moveTip(e))
      .on('mouseout',(e,c)=>{ highlightDot(c.iso3,false); hideTip(); resumeSpinLater(); })
      .on('click',(e,c)=>openCountry(c.iso3))
    .merge(sel)
      .attr('data-iso',c=>c.iso3)
      .order()                       // apply the sorted z-order to the DOM
      .each(function(c){
        const p = projection([c.lon,c.lat]);
        const vis = p && visiblePoint(c.lon,c.lat);
        const node = d3.select(this);
        node.attr('display', vis?null:'none')
          .attr('cx', p?p[0]:0).attr('cy', p?p[1]:0)
          .attr('r', dotR(c.alert_score)/markDiv())
          // Ring width PROPORTIONAL to the dot, not flat. dotR spans 1.8-6.8px,
          // so a fixed 1.1px ring was ~38% of the smallest dots' diameter and
          // squeezed the tier colour out of the many low-alert marks, turning
          // them into white blobs. Scaling it keeps the ring a constant
          // fraction of the mark, and because dotR already tracks alert score
          // the highest-alert dots get the strongest ring for free.
          .attr('stroke-width', Math.max(0.42, dotR(c.alert_score)*0.21)/markDiv())
          .attr('fill-opacity', 0.95).attr('stroke', themePal().dotRing);
        node.transition().duration(280).attr('fill', tcol(c.tier));  // smooth tier change
      });
  renderDisturbancesD3(k);
  drawCountryLabels();
}

// How many country names to show, by zoom. World view stays sparse (only the
// highest-alert places, so names don't smother the dots); zooming in reveals more,
// and past ~4x every country with a score is named. Globe view stays sparse.
function countryLabelCount(k){
  if(state.proj==='globe') return 14;
  if(k<1.3) return 16;
  if(k<2)   return 36;
  if(k<3)   return 70;
  if(k<4)   return 130;
  return 1e9;            // all of them
}

function drawCountryLabels(){
  if(!gCountryLabels) return;
  const k = state.proj==='globe' ? 1 : zoomK;
  const fs = 14/labelDiv();
  const md = markDiv();   // dots scale by markDiv, so labels sit above their actual radius
  // rank by alert so the most important names appear first as zoom increases
  const ranked = filteredCountries().filter(c=>c.alert_score!=null)
    .sort((a,b)=> (b.alert_score||0)-(a.alert_score||0));
  const n = countryLabelCount(k);
  const data = ranked.slice(0, Math.min(n, ranked.length));
  const sel = gCountryLabels.selectAll('text').data(data, c=>c.iso3);
  sel.exit().remove();
  sel.enter().append('text').attr('class','country-label')
      .attr('text-anchor','middle')
    .merge(sel)
      .text(c=>c.name)
      .each(function(c){
        const p = projection([c.lon,c.lat]);
        const vis = p && visiblePoint(c.lon,c.lat);
        d3.select(this).attr('display', vis?null:'none')
          .attr('x', p?p[0]:0)
          .attr('y', p?(p[1] - (dotR(c.alert_score)/md) - 2.5/labelDiv()):0)   // sit just above the dot
          .attr('font-size', fs).attr('stroke-width', 2.2/labelDiv());
      });
}

/* highlight a country's dot (from map hover or hotlist hover) */
function highlightDot(iso, on){
  const node = gDots.select(`circle[data-iso="${iso}"]`);
  if(node.empty()) return;
  const c = DATA.countries.find(x=>x.iso3===iso); if(!c) return;
  const md = markDiv();
  node.raise()
    .transition().duration(120)
    .attr('r', (on?dotR(c.alert_score)*1.7:dotR(c.alert_score))/md)
    .attr('stroke', on?themePal().dotHover:themePal().dotRing)
    .attr('stroke-width', (on?1.6:0.8)/md);
}

function renderDisturbancesD3(k){
  const ds = DATA.disturbances.filter(d=>d.lat!=null&&d.lon!=null&&state.dtypes.has(d.type));
  const sel = gDist.selectAll('path').data(ds, d=>d.id);
  sel.exit().remove();
  sel.enter().append('path')
      .style('cursor','pointer')
      .on('mouseover',(e,d)=>showTip(e,`<span class="badge ${d.type}">${DTYPE[d.type].label}</span> <b>${d.alert}</b><br>${d.name}<br><span class="muted small">${d.severity||''}</span>`))
      .on('mousemove',(e)=>moveTip(e))
      .on('mouseout',hideTip)
      .on('click',(e,d)=>{ const c=distCountries(d)[0]; c?openCountry(c.iso3):(d.url&&window.open(d.url,'_blank')); })
    .merge(sel)
      .each(function(d){
        const p = projection([d.lon,d.lat]);
        const vis = p && visiblePoint(d.lon,d.lat);
        const s = (d.alert_rank>=3?5.5:4.2)/markDiv();
        d3.select(this)
          .attr('display', vis?null:'none')
          .attr('d', p?distPath(d.type, p[0], p[1], s):null)
          .attr('fill', themePal().distFill).attr('fill-opacity',.95).attr('stroke', themePal().distStroke)
          .attr('stroke-width',1.0/markDiv())
          .attr('class', d.alert_rank>=3?'pulse-dot':null);
      });
}

/* ---- interaction: flat zoom/pan ---- */
function attachFlatZoom(){
  // translateExtent is given in *world* (pre-transform) coords. Using the bare
  // viewport box [[0,0],[mapW,mapH]] makes d3 keep that whole rectangle on-screen,
  // which pins panning once zoomed in (the "locks to a domain" glitch). Allow a
  // generous margin around the map so you can drag freely to any zoomed-in region
  // while still preventing the map from being flung entirely off-screen.
  const mx = mapW, my = mapH;   // one full screen of slack on every side
  zoomBehavior = d3.zoom().scaleExtent([1,9])
    .translateExtent([[-mx,-my],[mapW+mx,mapH+my]])
    .on('zoom',(e)=>{ zoomK=e.transform.k; gZoom.attr('transform',e.transform); restyleForZoom(); });
  svg.call(zoomBehavior);
}
function restyleForZoom(){
  const k=zoomK;
  gLand.attr('stroke-width',0.5/k); gGrat.attr('stroke-width',0.4/k); gSphere.attr('stroke-width',0.6/k);
  gBorders.attr('stroke-width',0.5/k); gRivers.attr('stroke-width',0.6/k);
  drawRiverLabels(state.showRivers!==false);   // re-evaluate which river labels show at this zoom (sets its own font)
  const md=markDiv();
  gDots.selectAll('circle').attr('r',c=>dotR(c.alert_score)/md)
    .attr('stroke-width',c=>Math.max(0.42, dotR(c.alert_score)*0.21)/md);
  drawCountryLabels();                          // re-evaluate which country names show at this zoom (sets its own font)
  // Must use distPath, the same generator renderMap uses. This line used to
  // hard-code a diamond and a flat ring, so the first zoom tick erased the
  // drought/flood/cyclone shape encoding.
  gDist.selectAll('path').each(function(d){ const s=(d.alert_rank>=3?5.5:4.2)/md; const p=projection([d.lon,d.lat]); if(p) d3.select(this).attr('d',distPath(d.type,p[0],p[1],s)).attr('stroke-width',1.0/md); });
  if(gProg) gProg.selectAll('path.progband').attr('stroke-width',0.35/k);
}
/* ---- interaction: globe rotate + wheel scale + gentle auto-spin ---- */
let spinTimer=null, lastSpin=0, interacting=false, resumeTimer=null;
function startSpin(){
  stopSpin();
  lastSpin=0;
  spinTimer = d3.timer((elapsed)=>{
    if(state.proj!=='globe'){ stopSpin(); return; }
    if(interacting) { lastSpin=elapsed; return; }
    const dt = elapsed-lastSpin; lastSpin=elapsed;
    rotate=[rotate[0]+dt*0.006, rotate[1], 0];   // ~slow drift
    projection.rotate(rotate); drawBase(); renderMap();
  });
}
function stopSpin(){ if(spinTimer){ spinTimer.stop(); spinTimer=null; } }
function pauseSpin(){ interacting=true; if(resumeTimer) clearTimeout(resumeTimer); }
function resumeSpinLater(){ if(resumeTimer) clearTimeout(resumeTimer); resumeTimer=setTimeout(()=>{interacting=false;}, 2500); }

function attachGlobeInteraction(){
  const drag = d3.drag()
    .on('start',pauseSpin)
    .on('drag',(e)=>{
      const kk = 0.25*(baseScale/projection.scale());
      rotate = [rotate[0]+e.dx*kk, Math.max(-90,Math.min(90,rotate[1]-e.dy*kk)), 0];
      projection.rotate(rotate); drawBase(); renderMap();
    })
    .on('end',resumeSpinLater);
  svg.call(drag);
  svg.on('wheel.globe',(e)=>{
    e.preventDefault(); pauseSpin();
    const s = projection.scale()*(e.deltaY<0?1.08:0.92);
    projection.scale(Math.max(baseScale*0.6, Math.min(baseScale*6, s)));
    drawBase(); renderMap(); resumeSpinLater();
  });
  if(state.autoSpin!==false) startSpin();
}

/* ---- map controls (projection switch + zoom buttons) ---- */
function wireMapControls(){
  document.querySelectorAll('#projSwitch button').forEach(b=>
    b.onclick=()=>setProjection(b.dataset.proj));
  $('#riversToggle').onclick = (e)=>{
    state.showRivers = state.showRivers===false;   // toggle (default on)
    e.currentTarget.classList.toggle('active', state.showRivers!==false);
    drawBase();
  };
  $('#zoomIn').onclick = ()=>mapZoomBy(1.5);
  $('#zoomOut').onclick = ()=>mapZoomBy(1/1.5);
  $('#zoomReset').onclick = ()=>{ if(state.proj==='globe'){ rotate=[-10,-12,0]; fitProjection(); drawBase(); renderMap(); } else { svg.transition().duration(300).call(zoomBehavior.transform, d3.zoomIdentity); } };
}
function mapZoomBy(f){
  if(state.proj==='globe'){
    projection.scale(Math.max(baseScale*0.6, Math.min(baseScale*6, projection.scale()*f)));
    drawBase(); renderMap();
  } else { svg.transition().duration(200).call(zoomBehavior.scaleBy, f); }
}

/* ---------------- seasonal forecast layer (PROTOTYPE) ----------------
   NMME multi-model seasonal forecast, painted UNDER the framework. Nothing here
   touches scoring. Two renderings of the same values, same breaks and palette,
   so they can be compared fairly:
     choro -- each country filled from its area-weighted average (the queryable
              table, /api/prognostic)
     field -- the 1-degree grid contoured into bands (/api/prognostic/grid)
   Palettes were designed and validated against this basemap: every step sits
   between the land (L 0.26) and the darkest tier dot (L 0.57) so the ringed
   marks stay on top; arms are single-hue with >=0.06 lightness steps; dry/wet
   and cool/warm steps of equal magnitude stay >= 11 dE apart under simulated
   protan, deutan and tritan vision; the closest field colour to any mark is
   11.7 dE. Neighbouring bands are close (dE ~7), which is why bands carry thin
   edges and the readout gives numbers. */
const PROG = {
  prec: {
    label: 'Precipitation', unit: '% of normal',
    // breaks in log2(ratio): half and double are equal and opposite
    breaks: [0.5, 0.75, 0.9, 1.1, 4/3, 2].map(r=>Math.log2(r)),
    ticks: ['50','75','90','110','133','200'],
    ends: ['Drier', 'Wetter'],
    get pal(){ return themePal().prec; },   // per theme; see PAL
    fmt: v => `${Math.round(100*Math.pow(2,v))}% of normal`,
  },
  tref: {
    label: 'Temperature', unit: 'K departure',
    breaks: [-1.5, -0.75, -0.25, 0.25, 0.75, 1.5],
    ticks: ['−1.5','−.75','−.25','+.25','+.75','+1.5'],
    ends: ['Cooler', 'Warmer'],
    get pal(){ return themePal().tref; },
    fmt: v => `${v>=0?'+':'−'}${Math.abs(v).toFixed(2)} K vs 1991–2020`,
  },
};
const PROG_SOUTH_LIMIT = -60;     // Antarctica left unpainted: no country, and its
                                  // polygons would run through the pole
let PROG_TABLE = null, PROG_GRIDS = {}, PROG_COUNTRIES = null;
function progBand(cfg, v){ let i=0; while(i<cfg.breaks.length && v>=cfg.breaks[i]) i++; return i; }

function initProg(){
  state.prog = state.prog || {mode:'off', v:'prec', win:null};
  document.querySelectorAll('#progMode button').forEach(b=>b.onclick=()=>setProg({mode:b.dataset.mode}));
  document.querySelectorAll('#progVar button').forEach(b=>b.onclick=()=>setProg({v:b.dataset.v}));
  $('#progWin').onchange = e => setProg({win:e.target.value});
  svg.on('mousemove.prog', progHover).on('mouseleave.prog', ()=>progReadout(null));
}

async function setProg(patch){
  Object.assign(state.prog, patch);
  const P = state.prog;
  document.querySelectorAll('#progMode button').forEach(b=>b.classList.toggle('active', b.dataset.mode===P.mode));
  document.querySelectorAll('#progVar button').forEach(b=>b.classList.toggle('active', b.dataset.v===P.v));
  $('#progBody').hidden = P.mode==='off';
  if(P.mode!=='off' && !PROG_TABLE){
    try{
      const r = await fetch('api/prognostic'); if(!r.ok) throw new Error(`HTTP ${r.status}`);
      PROG_TABLE = await r.json();
    }catch(e){ $('#progReadout').textContent = `Forecast table unavailable (${e.message})`; return; }
    const any = Object.values(PROG_TABLE.data)[0];
    const wins = Object.entries(any.windows).sort((a,b)=>a[1].lead-b[1].lead);
    $('#progWin').innerHTML = wins.map(([code,w])=>
      `<option value="${code}">${code} · lead ${w.lead}${PROG_TABLE._meta.tercile_windows.includes(code)?'':' (no tercile)'}</option>`).join('');
    if(!P.win) P.win = wins.find(([c])=>c==='MAM') ? 'MAM' : wins[0][0];
    $('#progWin').value = P.win;
    const im = PROG_TABLE._meta.init;
    $('#progFoot').innerHTML = `NMME multi-model mean, initialised ${im.slice(4)}/${im.slice(0,4)}; anomaly vs 1991–2020. `+
      `Skill varies by region and season — see the <a href="https://weather.ou.edu/~kpegion/nmme/skill/plots/" target="_blank" rel="noopener">NMME skill maps</a>. `+
      `Prototype: compare <b>Countries</b> (area averages, what the query uses) with <b>Field</b> (per-cell).`;
  }
  if(P.mode==='field' && P.win && !PROG_GRIDS[P.v+P.win]){
    $('#progReadout').textContent = 'Loading field…';
    try{
      const r = await fetch(`api/prognostic/grid?var=${P.v}&win=${P.win}`); if(!r.ok) throw new Error(`HTTP ${r.status}`);
      PROG_GRIDS[P.v+P.win] = decodeProgGrid(await r.json());
    }catch(e){ $('#progReadout').textContent = `Forecast field unavailable (${e.message})`; return; }
  }
  renderProgLegend(); progReadout(null); drawProg();
}

function decodeProgGrid(g){
  const m = g._meta, bin = atob(g.b64), n = bin.length, k = g.var==='prec' ? 40 : 20;
  const vals = new Float64Array(n), withheld = new Float64Array(n), state_ = new Int8Array(n);
  for(let i=0;i<n;i++){
    let b = bin.charCodeAt(i); if(b>127) b -= 256;
    const lat = m.lat_top - Math.floor(i/m.nlon)*m.dlat;
    if(b===m.offland || lat < PROG_SOUTH_LIMIT){ vals[i] = -1e12; state_[i] = 0; }
    else if(b===m.missing){ vals[i] = -1e12; withheld[i] = 1; state_[i] = 2; }
    else { vals[i] = b/k; state_[i] = 1; }       // prec: log2 ratio, tref: K
  }
  // Contour input: withheld cells take their neighbours' values so bands run
  // UNDER the hatch. Left at -1e12, every band edge next to a withheld cell
  // snapped to the valid cell's centre and left a half-cell unpainted strip
  // between band and hatch (~5% of the cells bordering the Sahara, Arabia and
  // interior Australia). These filled values are never shown: the opaque hatch
  // covers them and the readout reads the true state.
  const cvals = Float64Array.from(vals), nl = m.nlon;
  let todo = []; for(let i=0;i<n;i++) if(state_[i]===2) todo.push(i);
  const filled = new Uint8Array(n); for(let i=0;i<n;i++) if(state_[i]===1) filled[i]=1;
  for(let pass=0; pass<200 && todo.length; pass++){
    const next=[], got=[];
    for(const i of todo){
      const r=Math.floor(i/nl), c=i%nl; let sum=0, cnt=0;
      for(const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]]){
        const rr=r+dr; if(rr<0||rr>=m.nlat) continue;
        const j = rr*nl + ((c+dc+nl)%nl);
        if(filled[j]){ sum+=cvals[j]; cnt++; }
      }
      if(cnt){ got.push([i, sum/cnt]); } else next.push(i);
    }
    for(const [i,v] of got){ cvals[i]=v; filled[i]=1; }
    if(!got.length) break;
    todo = next;
  }
  return {m, v:g.var, vals, cvals, withheld, state:state_};
}

// d3.contours works in grid space; map to lon/lat, then fix winding. Cell (i,j)
// spans [i,i+1] in contour space, so its centre is at i+0.5.
function progToGeo(mp, m){
  for(const poly of mp.coordinates)
    for(const ring of poly){
      for(const pt of ring){
        pt[0] = Math.max(-180, Math.min(180, m.lon_left + (pt[0]-0.5)*m.dlon));
        pt[1] = Math.max(-90,  Math.min(90,  m.lat_top  - (pt[1]-0.5)*m.dlat));
      }
      // d3.contours always winds rings opposite to d3-geo's convention
      // (measured: unreversed output paints the complement on 95% of land), so
      // reversing every ring is exact. An area heuristic is not needed and a
      // per-ring one is wrong: rings that encircle the pole cannot be oriented
      // by area.
      ring.reverse();
    }
  return mp;
}

function progFieldGeo(G){
  if(G.geo) return G.geo;                 // contour once per grid; reproject freely
  const cfg = PROG[G.v], m = G.m;
  const thr = [-1e11, ...cfg.breaks];
  const gen = d3.contours().size([m.nlon, m.nlat]).thresholds(thr);
  const bands = gen(Array.from(G.cvals)).map((mp,i)=>({i, geo: progToGeo(mp, m)}));
  const held = progToGeo(d3.contours().size([m.nlon, m.nlat]).thresholds([0.5])(Array.from(G.withheld))[0], m);
  return (G.geo = {bands, held});
}

function progCountryValue(iso){
  const P = state.prog, rec = PROG_TABLE && PROG_TABLE.data[iso];
  const w = rec && rec.windows[P.win] && rec.windows[P.win][P.v];
  if(!w) return {kind:'none'};
  if(P.v==='prec'){
    if(w.pct_of_normal==null) return {kind: w.pct_suppressed ? 'held' : 'none', why: w.pct_suppressed, w};
    return {kind:'val', v: Math.log2(w.pct_of_normal/100), w};
  }
  return {kind:'val', v: w.departure_k, w};
}

function drawProg(){
  if(!gProg) return;
  const P = state.prog || {mode:'off'};
  if(P.mode==='off' || !PROG_TABLE || !geoPath){ gProg.selectAll('*').remove(); return; }
  const cfg = PROG[P.v];
  if(P.mode==='choro'){
    gProg.attr('clip-path', null).selectAll('path.progband,path.proghatch').remove();
    if(!PROG_COUNTRIES) PROG_COUNTRIES = topojson.feature(WORLD, WORLD.objects.countries).features;
    const m49 = PROG_TABLE.m49_iso3;
    gProg.selectAll('path.progctry').data(PROG_COUNTRIES)
      .join('path').attr('class','progctry')
      .attr('d', geoPath)
      .each(function(f){
        const iso = m49[String(f.id).padStart(3,'0')];
        const cv = iso ? progCountryValue(iso) : {kind:'none'};
        f.properties._iso = iso;
        d3.select(this).attr('fill', cv.kind==='val' ? cfg.pal[progBand(cfg, cv.v)]
                                    : cv.kind==='held' ? 'url(#progHatch)' : 'none');
      });
    return;
  }
  // field
  gProg.selectAll('path.progctry').remove();
  const G = PROG_GRIDS[P.v+P.win]; if(!G){ gProg.selectAll('*').remove(); return; }
  const {bands, held} = progFieldGeo(G);
  gProg.attr('clip-path','url(#landClip)');
  gProg.selectAll('path.progband').data(bands, d=>d.i)
    .join('path').attr('class','progband')
    .attr('fill', d=>cfg.pal[d.i]).attr('stroke-width', 0.35/zoomK)
    .attr('d', d=>geoPath(d.geo));
  gProg.selectAll('path.proghatch').data(P.v==='prec' ? [held] : [])
    .join('path').attr('class','proghatch').attr('fill','url(#progHatch)')
    .attr('d', d=>geoPath(d));
}

function renderProgLegend(){
  const P = state.prog, cfg = PROG[P.v];
  $('#progLegend').innerHTML =
    `<div class="bar">${cfg.pal.map(c=>`<span class="sw" style="background:${c}"></span>`).join('')}</div>`+
    `<div class="ticks"><span></span>${cfg.ticks.map(t=>`<span>${t}</span>`).join('')}<span></span></div>`+
    `<div class="ends"><span>${cfg.ends[0]}</span><span class="muted">${cfg.unit}</span><span>${cfg.ends[1]}</span></div>`+
    (P.v==='prec' ? `<div class="withheld"><i></i>Dry season — % of normal withheld</div>` : '');
}

function progReadout(html){
  const el = $('#progReadout'); if(!el) return;
  el.innerHTML = html || '<span class="sub">Hover the map for a value</span>';
}

function progHover(e){
  const P = state.prog; if(!P || P.mode==='off' || !PROG_TABLE) return;
  const xy = d3.pointer(e, gZoom.node()), ll = projection.invert(xy);
  // Robinson and Equal Earth invert to finite nonsense outside the map outline
  // (latitudes past 1000 deg), which the grid lookup would wrap into a real
  // cell and report as a forecast. Require an exact round trip.
  const back = ll && projection(ll);
  if(!ll || !isFinite(ll[0]) || !isFinite(ll[1]) || Math.abs(ll[0])>180 || Math.abs(ll[1])>90
     || !back || Math.hypot(back[0]-xy[0], back[1]-xy[1]) > 0.5
     || (state.proj==='globe' && d3.geoDistance(ll, [-rotate[0], -rotate[1]]) > Math.PI/2)){ progReadout(null); return; }
  const cfg = PROG[P.v];
  if(P.mode==='choro'){
    const f = PROG_COUNTRIES && PROG_COUNTRIES.find(f=>d3.geoContains(f, ll));
    if(!f){ progReadout(null); return; }
    const iso = f.properties._iso, cv = iso ? progCountryValue(iso) : {kind:'none'};
    const nm = (iso && PROG_TABLE.data[iso] && PROG_TABLE.data[iso].name) || f.properties.name || '—';
    const w = cv.w || {};
    const terc = w.tercile ? ` · tercile <b>${w.tercile}</b>${w.models_scored?` (${w['n_'+w.tercile]??''}/${w.models_scored})`:''}` : '';
    progReadout(cv.kind==='val' ? `<b>${nm}</b>: ${cfg.fmt(cv.v)}<div class="sub">country average · ${w.model_agree}/${w.models_total} models agree on sign${terc}</div>`
              : cv.kind==='held' ? `<b>${nm}</b>: withheld<div class="sub">${cv.why}</div>`
              : `<b>${nm}</b>: no forecast value`);
    return;
  }
  const G = PROG_GRIDS[P.v+P.win]; if(!G) return;
  const m = G.m, col = Math.round(ll[0]-m.lon_left), row = Math.round(m.lat_top-ll[1]);
  const i = row*m.nlon + ((col%(m.nlon-1))+(m.nlon-1))%(m.nlon-1);
  const pos = `${Math.abs(ll[1]).toFixed(1)}°${ll[1]>=0?'N':'S'} ${Math.abs(ll[0]).toFixed(1)}°${ll[0]>=0?'E':'W'}`;
  const st = G.state[i];
  progReadout(st===1 ? `${cfg.fmt(G.vals[i])}<div class="sub">1° cell at ${pos}</div>`
            : st===2 ? `Dry season — withheld<div class="sub">1° cell at ${pos}</div>`
            : `<span class="sub">No value at ${pos}</span>`);
}

/* ---- tooltip ---- */
function showTip(e,html){ const t=$('#mapTip'); t.innerHTML=html; t.style.display='block'; moveTip(e); }
function moveTip(e){
  const t=$('#mapTip'); if(t.style.display==='none') return;
  const wrap=document.querySelector('#mapWrap').getBoundingClientRect();
  let x=e.clientX-wrap.left+14, y=e.clientY-wrap.top+14;
  if(x+t.offsetWidth>wrap.width) x=e.clientX-wrap.left-t.offsetWidth-12;
  t.style.left=x+'px'; t.style.top=y+'px';
}
function hideTip(){ const t=$('#mapTip'); if(t) t.style.display='none'; }

/* ---------------- hotlist + feeds ---------------- */
function renderHotlist(){
  const list = filteredCountries().slice(0,40);
  $('#watchCount').textContent = `(${filteredCountries().length})`;
  const ol = $('#hotlist'); ol.innerHTML='';
  list.forEach((c,i)=>{
    const li = el('li');
    const sparks = c.active_disturbances.map(d=>`<span class="sp" title="${DTYPE[d.type].label}">${{DR:'☀',FL:'🌊',TC:'🌀'}[d.type]}</span>`).join('');
    const emrg = c.emerging?`<span class="sp" title="emerging water-linked news signal" style="color:var(--high)">⚑</span>`:'';
    li.innerHTML = `<span class="rank">${i+1}</span>
      <span class="tierdot" style="background:${tcol(c.tier)}"></span>
      <span class="nm">${c.name}</span>${sparks}${emrg}
      <span class="sc">${fmt(c.alert_score)}</span>`;
    li.onclick=()=>openCountry(c.iso3);
    li.onmouseenter=()=>highlightDot(c.iso3,true);
    li.onmouseleave=()=>highlightDot(c.iso3,false);
    ol.appendChild(li);
  });
}

function renderFeeds(){
  // disturbances
  renderDisturbanceFeed();
  // countries
  const cf = $('#countryFeed'); cf.innerHTML='';
  filteredCountries().slice(0,60).forEach(c=>{
    const card = el('div','ccard');
    const stages = DATA.framework_stages.filter(([k])=>stageShown(c,k).v!=null);
    const bars = stages.map(([k,lab])=>{
      const {v, state:st} = stageShown(c,k);
      return `<div class="mb${st?' mb-state':''}" title="${lab}: ${fmt(v)}${st?' (disturbance state, not in score)':''}"><i style="height:${v}%;background:${stageTint(k)}"></i><span>${k.slice(0,4)}</span></div>`;
    }).join('');
    const sparks = c.active_disturbances.map(d=>`<span class="badge ${d.type}" style="margin-left:4px">${d.alert} ${DTYPE[d.type].label}</span>`).join('');
    card.innerHTML = `<div class="ccard-top">
        <span class="tierpill" style="background:${tcol(c.tier)};color:${inkOn(tcol(c.tier))}">${TIERS[c.tier].label}</span>
        <span class="cname">${c.name}</span><span class="creg">${c.region}</span></div>
      <div class="muted small" style="margin-top:4px">Alert <b style="color:var(--ink)">${fmt(c.alert_score)}</b>
        · susceptibility ${fmt(c.susceptibility)} · data ${c.completeness}% ${sparks}</div>
      <div class="minibars">${bars}</div>`;
    card.onclick=()=>openCountry(c.iso3);
    cf.appendChild(card);
  });
}

// Countries an event lands on, highest alert first. GDACS events can span many
// countries (iso3s); older payloads carry only the single iso3.
function distCountries(d){
  const ids = (d.iso3s && d.iso3s.length) ? d.iso3s : (d.iso3 ? [d.iso3] : []);
  return ids.map(i=>DATA.countries.find(c=>c.iso3===i)).filter(Boolean)
    .sort((a,b)=>(b.alert_score||0)-(a.alert_score||0));
}

function renderDisturbanceFeed(){
  const df = $('#disturbanceFeed'); df.innerHTML='';
  const ds = DATA.disturbances.filter(d=>state.dtypes.has(d.type));
  if(!ds.length){ df.innerHTML='<p class="muted">No active water disturbances match the current filter.</p>'; }
  ds.forEach(d=>{
    const card = el('div','dcard');
    const hit = distCountries(d), ctry = hit[0];
    const landing = !hit.length ? '' : hit.length===1
      ? `On <b>${ctry.name}</b> — standing susceptibility <b>${fmt(ctry.susceptibility)}</b> → <b style="color:${tcol(ctry.tier)}">${TIERS[ctry.tier].label}</b> alert. `
      : `Lands on <b>${hit.length} countries</b>: ${hit.slice(0,4).map(c=>`<b>${c.name}</b> (<span style="color:${tcol(c.tier)}">${TIERS[c.tier].label}</span>)`).join(', ')}${hit.length>4?`, +${hit.length-4} more`:''}. `;
    card.innerHTML = `<div class="dcard-top">
        <span class="badge ${d.type}">${DTYPE[d.type].label}</span>
        <span style="font-weight:600">${d.name}</span>
        <span class="alvl ${d.alert}">${d.alert}</span></div>
      <div class="muted small">${d.country||'—'} · ${(d.from||'').slice(0,10)} → ${(d.to||'').slice(0,10)}</div>
      ${d.severity?`<div class="small" style="margin-top:6px;color:var(--ink-soft)">${d.severity}</div>`:''}
      <div class="small" style="margin-top:7px">
        ${landing}
        ${d.url?`<a href="${d.url}" target="_blank" rel="noopener">GDACS ↗</a>`:''}</div>`;
    card.onclick=()=> ctry ? openCountry(ctry.iso3) : (d.url&&window.open(d.url,'_blank'));
    df.appendChild(card);
  });
}

function renderAll(){ syncLegendSelection(); renderMap(); renderHotlist(); renderFeeds(); }

/* ---------------- drill-down drawer ---------------- */
const TIER_NOTE = {
  critical:"High standing susceptibility together with an active water disturbance — a priority for close monitoring.",
  high:"High standing susceptibility; an acute water disturbance here would land on already-strained conditions.",
  elevated:"Above-median susceptibility on the current indicators — worth monitoring, especially if a disturbance develops.",
  watch:"Lower standing susceptibility on the current indicators. Routine monitoring.",
};
const ACTOR_CAT = {
  state_government:{label:'State governments'},
  non_state_armed:{label:'Non-state armed groups'},
  communal:{label:'Communal / identity militias'},
  armed_other:{label:'Other armed groups'},
};
function actorsBlock(c){
  const a = c.actors || {};
  const roster = a.ucdp_roster || [];
  let html = '';
  if(roster.length){
    // group roster by framework category
    const groups = {};
    roster.forEach(x=>{(groups[x.category]=groups[x.category]||[]).push(x);});
    html += `<div class="actors-note">Named armed actors recorded by <b>UCDP</b> in lethal events
      (${a.window}), classified into the framework's actor types. ${a.ucdp_actor_count} distinct actors in total.</div>`;
    Object.keys(ACTOR_CAT).filter(k=>groups[k]).forEach(k=>{
      const cat = ACTOR_CAT[k];
      html += `<div class="actor-cat"><span class="actor-cat-h" style="color:${themePal().actor[k]}">${cat.label}</span>`;
      groups[k].forEach(x=>{
        html += `<div class="actor-row"><span class="actor-nm">${x.name}</span>
          <span class="actor-st">${x.events.toLocaleString()} events · ${x.deaths.toLocaleString()} deaths</span></div>`;
      });
      html += `</div>`;
    });
    html += `<div class="src" style="margin-top:6px">source: <a href="${a.source_url}" target="_blank" rel="noopener">${a.source} ↗</a></div>`;
  } else {
    html += `<div class="actors-note">No actors recorded by UCDP for this country in ${a.window||'the recent window'} —
      i.e. no lethal organised-violence events. Any mobilisation here would be non-violent (see below).</div>`;
  }
  // light news enrichment
  const ng = a.news_groups || [];
  if(ng.length){
    html += `<div class="actor-cat"><span class="actor-cat-h" style="color:var(--accent)">Named in current reporting <span class="tag">news · soft</span></span>`;
    ng.forEach(g=>{ html += `<div class="actor-row"><span class="actor-nm">${g.label}</span><span class="actor-st">${g.mentions} mention${g.mentions>1?'s':''} (7d)</span></div>`; });
    html += `</div>`;
  }
  // analyst scaffold for the non-violent actors UCDP cannot see
  if(a.analyst_categories){
    html += `<div class="actors-scaffold"><b>Analyst-populated (not in lethal-event data):</b><ul>`;
    a.analyst_categories.forEach(t=>{ html += `<li>${t}</li>`; });
    html += `</ul></div>`;
  }
  return html;
}
/* Value shown for a stage. Stage 2 has no scored indicators; it shows the
   DISTURBANCE STATE instead (share of land severely dry or wet, SPEI), which
   sits beside the susceptibility score and is never averaged into it. */
function stageShown(c, k){
  if(k==='disturbance' && c.stages[k]==null){
    const s = speiState(c);
    if(s && s.extent!=null) return {v:s.extent, state:true};
  }
  return {v:c.stages[k], state:false};
}
/* SPEI accumulation window (months) used for the disturbance state, chosen in
   the drawer and remembered. 3 by default: the seasonal window, closest to the
   framework's "event" sense of a disturbance and to rainfed livelihoods. */
const SPEI_WINDOWS = [3,6,9,12];
const SPEI_WIN_KEY = 'headwaters-spei-window';
let SPEI_WIN = (()=>{ try{ const v=+localStorage.getItem(SPEI_WIN_KEY); return SPEI_WINDOWS.includes(v)?v:3; }catch(e){ return 3; } })();
const SPEI_WIN_NOTE = {3:'seasonal: agricultural drought or wet spells', 6:'half a year: a growing season and its run-up',
  9:'three seasons: toward hydrological drought', 12:'a year: hydrological drought (rivers, reservoirs, groundwater)'};
function speiState(c){
  const d = c.disturbance_state; if(!d || !d.w) return null;
  const r = d.w[String(SPEI_WIN)]; if(!r) return null;
  const extent = (r.dry==null||r.wet==null) ? null : Math.round((r.dry+r.wet)*10)/10;
  return {...r, extent, win:SPEI_WIN, cells:d.cells, month:d.month, baseline:d.baseline,
          source:d.source, source_url:d.source_url};
}
function setSpeiWin(w){
  w = +w; if(!SPEI_WINDOWS.includes(w)) return;
  SPEI_WIN = w; try{ localStorage.setItem(SPEI_WIN_KEY, String(w)); }catch(e){}
  const inner = $('#drawerInner'), top = inner ? inner.scrollTop : 0;
  renderAll();
  if(state.openIso && $('#drawer').classList.contains('on')){ openCountry(state.openIso); if(inner) inner.scrollTop = top; }
}
/* compact 7-stage bar chart shown at the top of a drill-down */
function stageSparkline(c){
  const bars = DATA.framework_stages.map(([k,label])=>{
    const {v, state:st} = stageShown(c,k);
    const tint = stageTint(k)||'#888';
    const h = v==null ? 0 : v;
    const lab = label.replace(/^\d+\.\s/,'');
    const ob = k==='instability' ? c.observed_instability : null;
    const tip = ob ? `${lab}: observed outcome, not scored: ${outcomeLine(ob)}`
      : `${lab}: ${v==null?'no data':fmt(v)}${st?' (disturbance state: % of land severely dry or wet; not in the score)':''}`;
    return `<div class="spark${st?' spark-state':''}${ob?' spark-outcome':''}" title="${tip}">
      <div class="spark-bar"><i style="height:${h}%;background:${tint}"></i></div>
      <span class="spark-k">${k.slice(0,4)}</span></div>`;
  }).join('');
  return `<div class="dd-spark"><div class="dd-spark-h">Stage scores</div><div class="dd-spark-row">${bars}</div></div>`;
}
function openCountry(iso3){
  const c = DATA.countries.find(x=>x.iso3===iso3); if(!c) return;
  state.openIso = iso3;
  const dr=$('#drawer'), inner=$('#drawerInner');
  const vh = TIER_NOTE[c.tier] || "Insufficient open data to place this country on the watch tiers.";
  let html = `<div class="dd-head">
    <button class="close" onclick="closeDrawer()">×</button>
    <div class="dd-title"><span class="cn">${c.name}</span>
      <span class="dd-tier" style="background:${tcol(c.tier)};color:${inkOn(tcol(c.tier))}">${TIERS[c.tier].label}</span></div>
    <div class="dd-meta">${c.region} · ${c.income} · ISO ${c.iso3}
      <span class="completeness">· data coverage ${c.completeness}%
        <i style="width:${c.completeness/2}px"></i></span></div>
    <div class="dd-scores">
      <div class="dd-score"><b style="color:${tcol(c.tier)}">${fmt(c.alert_score)}</b><span>Hotspot alert</span></div>
      <div class="dd-score"><b>${fmt(c.susceptibility)}</b><span>Susceptibility</span></div>
      <div class="dd-score"><b>${c.active_disturbances.length}</b><span>Active sparks</span></div>
    </div>
    ${stageSparkline(c)}</div>
    <div class="tier-note">${vh}</div>`;

  // active disturbances
  if(c.active_disturbances.length){
    html += `<div class="dd-body" style="padding-bottom:0"><h3 style="color:var(--accent);font-size:13px;margin:6px 0 2px">Active water disturbance${c.active_disturbances.length>1?'s':''}</h3>`;
    c.active_disturbances.forEach(d=>{
      html += `<div class="dist-item"><span class="badge ${d.type}">${DTYPE[d.type].label}</span>
        <span class="nm">${d.name}</span><span class="alvl ${d.alert}">${d.alert}</span></div>`;
    });
    html += `</div>`;
  }

  // election flashpoint window
  const ev = c.election;
  if(ev){
    const inWin = ev.anticipation && state.useElection;
    const boost = state.useElection ? electionBoost(ev) : 0;
    html += `<div class="dd-body" style="padding-bottom:0">
      <h3 style="color:var(--accent);font-size:13px;margin:6px 0 2px">Upcoming election
        ${ev.anticipation?`<span class="emerg-badge" style="background:var(--accent2);color:var(--on-accent2)">ELECTION WINDOW</span>`:''}</h3>
      <div class="dist-item"><span class="badge" style="background:var(--accent2);color:var(--on-accent2)">VOTE</span>
        <span class="nm">${ev.label||ev.type} — ${ev.next_date} (${ev.days_until} days)</span>
        ${inWin?`<span class="alvl Orange">+${boost} alert</span>`:'<span class="alvl Green">beyond window</span>'}</div>
      <div class="muted small" style="margin:2px 0 4px">Flashpoint flag: a national election within
        ${(DATA.scoring&&DATA.scoring.anticipation_days)||90} days nudges the live alert; it is not part of the
        structural score. source: <a href="${(DATA.provenance&&DATA.provenance.elections&&DATA.provenance.elections.url)||'https://query.wikidata.org/'}" target="_blank" rel="noopener">${((DATA.provenance&&DATA.provenance.elections&&DATA.provenance.elections.source)||'Wikidata').replace(/ \(.*/,'')} ↗</a></div>
    </div>`;
  }

  // emerging news signal (live, water→instability media chatter)
  const md = c.media;
  if(md && md.water_articles>0){
    html += `<div class="dd-body" style="padding-bottom:0">
      <h3 style="color:var(--accent);font-size:13px;margin:6px 0 2px">
        Emerging signal — recent water-linked reporting
        ${c.emerging?'<span class="emerg-badge">EMERGING</span>':''}</h3>
      <p class="muted small" style="margin:2px 0 8px">${md.water_articles} water-related article${md.water_articles>1?'s':''}${md.nexus_articles?`, ${md.nexus_articles} touching instability/grievance`:''} in the last ${md.window_days} days. A live skim that complements UCDP's recorded record — it nudges the alert, not the structural score.</p>`;
    md.samples.forEach(s=>{
      html += `<div class="news-item">
        ${s.nexus?'<span class="news-nexus" title="water + instability">⚑</span>':'<span class="news-water" title="water">≈</span>'}
        <div class="news-meta">
          <a href="${s.url}" target="_blank" rel="noopener">${s.headline}</a>
          <div class="news-src">${s.source}${s.published?` · ${s.published}`:''}</div>
        </div></div>`;
    });
    html += `</div>`;
  }

  // the seven-stage chain
  html += `<div class="dd-body"><div class="chain">`;
  DATA.framework_stages.forEach(([key,label],i)=>{
    const {v:score, state:isState} = stageShown(c,key);
    const gap = DATA.data_gaps.find(g=>g.stage===key);
    const inds = Object.entries(c.indicators).filter(([,v])=>v.stage===key);
    const hasData = inds.some(([,v])=>v.raw!=null) || (key==='disturbance' && !!c.disturbance_state)
      || (key==='instability' && !!c.observed_instability);
    const tint = stageTint(key);
    html += `<div class="stage ${(!hasData||(score==null && key!=='instability'))?'gap':''}">
      <div class="stage-head" onclick="this.parentNode.classList.toggle('collapsed')">
        <span class="stage-caret">▾</span>
        <span class="stage-num" style="color:${tint}">${i+1}</span>
        <span class="stage-title">${label.replace(/^\d+\.\s/,'')}</span>
        ${key==='disturbance' ? distHeaderBoost(c) : ''}
        ${score!=null?`<span class="stage-score" style="color:${tint}">${isState?`<span class="tag" style="margin-right:6px;font-weight:500">observed · shown only</span>${fmt(score,0)}%`:fmt(score)}</span>`
          : (key==='instability' && c.observed_instability) ? outcomeHeader(c.observed_instability, tint)
          : '<span class="stage-score" style="color:var(--dim);font-size:11px">no quantitative stream</span>'}</div>
      <div class="stage-body">`;
    if(score!=null) html += `<div class="sbar"><i style="width:${score}%;background:${tint}"></i></div>`;
    inds.forEach(([code,v])=>{
      const src = v.source_url || `https://api.worldbank.org/v2/country/${c.iso3}/indicator/${code}`;
      const srcName = v.source || `World Bank · ${code}`;
      const unitFmt = v.unit.includes('US$')||v.unit==='deaths' ? 0 : 1;
      const valStr = v.raw==null ? '<span style="color:var(--dim)">no data</span>'
        : ((v.raw_label ? v.raw_label : fmt(v.raw, unitFmt)+(v.unit?' '+v.unit:'')) + (v.year?` · ${v.year}`:''));
      const on = !state.enabled || state.enabled.has(code);
      html += `<div class="ind${on?'':' ind-off'}">
        <div class="ibar"><i style="height:${on?(v.stress??0):0}%;background:${tint};opacity:.7"></i><b>${(!on)?'off':(v.stress==null?'—':fmt(v.stress,0))}</b></div>
        <div class="imeta">
          <div class="ilabel">${v.label}${on?'':' <span class="tag">excluded</span>'}</div>
          <div class="ival">${valStr} ${v.dir<0?'<span class="tag">protective</span>':''}</div>
          <div class="irat">${v.rationale}</div>
          <div class="src">source: <a href="${src}" target="_blank" rel="noopener">${srcName} ↗</a></div>
        </div></div>`;
    });
    if(key==='disturbance'){
      html += speiBlock(c, tint);
      if(c.active_disturbances.length){
        html += `<div class="ind"><div class="ibar"><b style="color:var(--crit-ink)">LIVE</b></div><div class="imeta">
          <div class="ilabel">Live disturbance (GDACS) <span class="tag">raises the alert</span></div>
          <div class="ival">${c.active_disturbances.map(d=>`${d.alert} ${DTYPE[d.type].label}`).join(', ')}</div>
          <div class="irat">${GDACS_ROLE}</div>
          <div class="src">source: <a href="https://www.gdacs.org" target="_blank" rel="noopener">GDACS ↗</a></div></div></div>`;
      }else{
        html += `<div class="ind"><div class="ibar"><b style="color:var(--dim)">—</b></div><div class="imeta">
          <div class="ilabel">Live disturbance (GDACS) <span class="tag">raises the alert</span></div>
          <div class="ival" style="color:var(--dim)">No active GDACS drought / flood / cyclone on this country right now.</div>
          <div class="irat">${GDACS_ROLE}</div>
          <div class="src">source: <a href="https://www.gdacs.org" target="_blank" rel="noopener">GDACS ↗</a></div></div></div>`;
      }
    }
    if(key==='instability'){
      const ob = c.observed_instability;
      if(ob){
        const cur = ob.current, pr = ob.protest, n = v => (v||0).toLocaleString();
        const pl = (v, w) => `${n(v)} ${w}${(v||0)===1?'':'s'}`;
        if(cur){
          html += `<div class="ind"><div class="ibar"><b style="color:var(--dim)">${cur.through.slice(0,4)}</b></div><div class="imeta">
            <div class="ilabel">Organised violence this year · ${monthLabel(cur.from)} to ${monthLabel(cur.through)} <span class="tag">preliminary</span> <span class="tag">outcome · not in score</span></div>
            <div class="ival">${pl(cur.deaths,'death')} in ${pl(cur.events,'event')}${cur.flagged?`; ${pl(cur.flagged,'event')} flagged by UCDP for checking`:''}.</div>
            <div class="irat">UCDP's monthly Candidate events, released about a month behind. They are revised before the annual release, so read them as provisional.</div>
            <div class="src">source: <a href="${cur.source_url}" target="_blank" rel="noopener">${cur.source} ↗</a></div>
          </div></div>`;
        }
        html += `<div class="ind"><div class="ibar"><b style="color:var(--dim)">${ob.latest_year}</b></div><div class="imeta">
          <div class="ilabel">Organised violence, last full year · ${ob.latest_year} <span class="tag">outcome · not in score</span></div>
          <div class="ival">${pl(ob.latest_deaths,'death')} in ${pl(ob.latest_events,'event')} (${ob.latest_year}); ${pl(ob.window_deaths,'death')} over ${ob.window}.</div>
          <div class="src">source: <a href="${ob.source_url}" target="_blank" rel="noopener">${ob.source} ↗</a></div>
        </div></div>`;
        if(pr){
          html += `<div class="ind"><div class="ibar"><b style="color:var(--dim)">${pr.latest_year}</b></div><div class="imeta">
            <div class="ilabel">Deadly protest and riots · ${pr.latest_year} <span class="tag">outcome · not in score</span></div>
            <div class="ival">${pr.latest_events?`${pl(pr.latest_events,'event')}, ${pl(pr.latest_deaths,'death')} (${pr.latest_year})`:`None recorded in ${pr.latest_year}`}; ${pl(pr.window_events,'event')} over ${pr.window}.</div>
            <div class="irat">Unrest that battle-death counts miss. UCDP records only protest in which people were killed, so non-violent mobilisation does not appear here.</div>
            <div class="src">source: <a href="${pr.source_url}" target="_blank" rel="noopener">${pr.source} ↗</a></div>
          </div></div>`;
        }
        html += `<p class="muted small" style="margin:6px 0 0">The end of the pathway, shown to check the read-out against what happened. It is never an input: scoring the outcome would let the tool partly predict itself. With the monthly figures it now overlaps in time with stage 2, but co-occurrence is not evidence that a disturbance caused the violence.</p>`;
      }
    }
    if(key==='actors'){ html += actorsBlock(c); }
    if(gap){
      html += `<div class="gap-note"><b>Declared data gap${hasData?' (within this stage)':''}.</b> ${gap.what} — ${gap.note}
        <span class="plug">Plug-in source: ${gap.plug_in}</span></div>`;
    }
    html += `</div></div>`;   // close stage-body, stage
  });
  html += `</div>
    <p class="muted small" style="margin-top:14px">This is a <b>susceptibility</b> read-out: the standing
    conditions that, per Beames et al. (2025), make a place more liable to instability <i>if</i> a water
    disturbance occurs. It is not a forecast of conflict. Each figure links to its source above.</p>
    </div>`;
  inner.innerHTML = html;
  fillSpeiSpark(c.iso3);
  dr.classList.add('on'); $('#scrim').classList.add('on');
}
/* Stage 2 has two streams with different jobs: GDACS events raise the alert,
   SPEI is observed and shown only. The header names the live boost. */
const GDACS_ROLE = 'The only stage-2 input to the alert. A country takes the boost of its strongest active event: Green +6, Orange +16, Red +28 alert points. Not part of the susceptibility score.';
function distHeaderBoost(c){
  const r = c.max_alert_rank||0;
  if(!r || !c.active_disturbances.length) return '';
  const sc = DATA.scoring || {dist_boost:{0:0,1:6,2:16,3:28}};
  const b = sc.dist_boost[String(r)]||0, lvl = ['','Green','Orange','Red'][r];
  const off = !state.useDisturbance;
  return `<span class="alvl ${lvl}" style="margin:0 8px 0 auto${off?';opacity:.5':''}" title="Active ${lvl} GDACS event${off?' (boost switched off in Data layers)':''}">GDACS ${off?'boost off':'+'+b+' alert'}</span>`;
}
/* Stage 7 header: the observed outcome (UCDP deaths, latest year), tagged as
   context. It is the pathway's END, never an input: scoring it would let the
   tool partly predict its own outcome. */
function outcomeHeader(ob, tint){
  const cur = ob.current, d = cur ? (cur.deaths||0) : (ob.latest_deaths||0);
  const when = cur ? `${cur.through.slice(0,4)} so far` : `${ob.latest_year}`;
  return `<span class="stage-score" style="color:${d?tint:'var(--muted)'}"><span class="tag" style="margin-right:6px;font-weight:500">outcome · not in score</span>${d.toLocaleString()} death${d===1?'':'s'} · ${when}</span>`;
}
/* one-line summary of the stage-7 outcome, for tooltips */
function outcomeLine(ob){
  const n = v => (v||0).toLocaleString();
  const parts = [];
  const pl = (v, w) => `${n(v)} ${w}${(v||0)===1?'':'s'}`;
  if(ob.current) parts.push(`${pl(ob.current.deaths,'death')} ${monthLabel(ob.current.from)}–${monthLabel(ob.current.through)} (preliminary)`);
  parts.push(`${n(ob.latest_deaths)} in ${ob.latest_year}`);
  if(ob.protest && ob.protest.latest_events) parts.push(`${pl(ob.protest.latest_events,'deadly protest event')} in ${ob.protest.latest_year}`);
  return parts.join('; ');
}

/* ---------- stage 2: observed water-balance anomaly (SPEI) ---------- */
let SPEI_HIST = null;            // /api/spei, fetched once on first drawer open
const monthLabel = ym => { if(!ym) return '—'; const [y,m]=ym.split('-').map(Number);
  return new Date(Date.UTC(y,m-1,1)).toLocaleDateString(undefined,{month:'short',year:'numeric',timeZone:'UTC'}); };
const speiFmt = v => v==null ? '—' : (v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(2);
function speiWord(v){
  if(v==null) return '';
  const a=Math.abs(v), side = v<0?'dry':'wet';
  return a>=2?`extremely ${side}`:a>=1.5?`severely ${side}`:a>=1?`moderately ${side}`:'near normal';
}
function speiBlock(c, tint){
  const s = speiState(c);
  if(!s){
    return `<div class="ind"><div class="ibar"><b style="color:var(--dim)">—</b></div><div class="imeta">
      <div class="ilabel">Observed water-balance anomaly (SPEI)</div>
      <div class="ival" style="color:var(--dim)">No SPEI value: the country is smaller than the 1° grid's land cells.</div></div></div>`;
  }
  const coarse = s.cells!=null && s.cells<=3
    ? ` <span class="tag" title="Covered by ${s.cells} one-degree grid cell${s.cells>1?'s':''}: the shares jump in steps of ${Math.round(100/s.cells)}%.">coarse · ${s.cells} cell${s.cells>1?'s':''}</span>` : '';
  const sel = `<label class="spei-win">Window
      <select onchange="setSpeiWin(this.value)" aria-label="SPEI accumulation window">
        ${SPEI_WINDOWS.map(w=>`<option value="${w}"${w===s.win?' selected':''}>${w} months${w===3?' (default)':''}</option>`).join('')}
      </select></label>`;
  return `<div class="ind"><div class="ibar"><i style="height:${s.extent??0}%;background:${tint};opacity:.7"></i><b>${fmt(s.extent,0)}%</b></div>
    <div class="imeta">
      <div class="ilabel">Observed water-balance anomaly (SPEI-${s.win}) · ${monthLabel(s.month)} <span class="tag">shown only</span>${coarse}</div>
      <div class="spei-ctl">${sel}<span class="muted small">${SPEI_WIN_NOTE[s.win]}</span></div>
      <div class="ival"><b>${fmt(s.dry,0)}%</b> of land severely dry, <b>${fmt(s.wet,0)}%</b> severely wet
        (|SPEI-${s.win}| ≥ 1.5).</div>
      <div class="ival">Country mean ${speiFmt(s.mean)} (${speiWord(s.mean)}), against ${s.baseline}.</div>
      <div class="spei-spark" data-iso="${c.iso3}"><span class="muted small">loading 24-month history…</span></div>
      <div class="irat">The climatic water balance (rain minus evaporative demand) summed over the past ${s.win} months, standardised against each place's own 1991–2020 record, so −1.5 means the same departure everywhere. A disturbance is a departure from what a system is adapted to (§3.2), which is why it is measured locally. Shorter windows catch seasonal shocks and swing month to month; longer ones show slow hydrological drought. Shown as the <b>disturbance state</b>: beside the susceptibility score, never added to it or to the alert.
        The monitor's own value (whole-record baseline) is ${speiFmt(s.raw)}; it reads drier because steady warming is counted as drought.</div>
      <div class="src">source: <a href="${s.source_url}" target="_blank" rel="noopener">${s.source} ↗</a> · public files lag the live monitor by months</div>
    </div></div>`;
}
async function fillSpeiSpark(iso){
  const host = document.querySelector(`.spei-spark[data-iso="${iso}"]`);
  if(!host) return;
  try{
    if(!SPEI_HIST){ const r = await fetch('api/spei'); if(!r.ok) throw new Error(r.status); SPEI_HIST = await r.json(); }
  }catch(e){ host.innerHTML = '<span class="muted small">History unavailable.</span>'; return; }
  const d = SPEI_HIST.data[iso], months = SPEI_HIST._meta.months;
  if(!d){ host.innerHTML=''; return; }
  host.innerHTML = speiSparkSVG(d.w, SPEI_WIN, months);
}
/* 24-month sparkline of the selected window (stage tint), on a fixed -3..+3
   scale so countries compare; the ±1.5 "severe" guides dashed. One axis.
   Hover a month for all four windows. */
function speiSparkSVG(byWin, win, months){
  const W=300, H=74, padL=22, padR=6, padT=6, padB=14, n=months.length;
  const x = i => padL + i*(W-padL-padR)/(n-1);
  const y = v => padT + (3-Math.max(-3,Math.min(3,v)))*(H-padT-padB)/6;
  const line = arr => { let dd='', pen=false; arr.forEach((v,i)=>{ if(v==null){pen=false;return;}
    dd += (pen?'L':'M')+x(i).toFixed(1)+','+y(v).toFixed(1); pen=true; }); return dd; };
  const tint = stageTint('disturbance');
  const h = (byWin[String(win)]||{}).hist || [];
  const guides = [1.5,0,-1.5].map(v=>`<line x1="${padL}" x2="${W-padR}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" ${v?'stroke-dasharray="3 3"':''} stroke-width="1"/>
      <text x="${padL-4}" y="${y(v)+3}" text-anchor="end" font-size="8.5" fill="var(--dim)">${v>0?'+':v<0?'−':''}${Math.abs(v)}</text>`).join('');
  const tip = i => SPEI_WINDOWS.filter(w=>byWin[String(w)]).map(w=>`${w}-month ${speiFmt(byWin[String(w)].hist[i])}`).join(' · ');
  const cells = months.map((m,i)=>`<rect x="${x(i)-(W-padL-padR)/(2*(n-1))}" y="${padT}" width="${(W-padL-padR)/(n-1)}" height="${H-padT-padB}" fill="transparent">
      <title>${monthLabel(m)} · ${tip(i)}</title></rect>`).join('');
  return `<svg class="spei-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="SPEI-${win} over the last 24 months">
      ${guides}
      <path d="${line(h)}" fill="none" stroke="${tint}" stroke-width="2" stroke-linejoin="round"/>
      <text x="${padL}" y="${H-3}" font-size="8.5" fill="var(--dim)">${monthLabel(months[0])}</text>
      <text x="${W-padR}" y="${H-3}" font-size="8.5" fill="var(--dim)" text-anchor="end">${monthLabel(months[n-1])}</text>
      ${cells}
    </svg>
    <div class="spei-key"><span><i style="background:${tint};height:2px"></i>${win}-month, country mean</span><span class="dim">dashed: ±1.5 severe · hover for all windows</span></div>`;
}

function closeDrawer(){ state.openIso = null; $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on'); }
$('#scrim').onclick = closeDrawer;
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDrawer();});

/* ---------------- tabs ---------------- */
/* Switch theme and repaint everything whose colour is set in JS (dots,
   disturbances, legend, lists, forecast layer, drawer, methodology). CSS-token
   colours follow the attribute on <html> by themselves. */
function applyTheme(t, save=true){
  THEME = t==='dark' ? 'dark' : 'light';
  if(THEME==='dark') document.documentElement.dataset.theme='dark';
  else delete document.documentElement.dataset.theme;
  if(save){ try{ localStorage.setItem(THEME_KEY, THEME); }catch(e){} }
  const b = $('#themeBtn');
  if(b){ const next = THEME==='dark' ? 'light' : 'dark';
    b.textContent = THEME==='dark' ? '☀' : '☾';
    b.title = `Switch to ${next} theme`; b.setAttribute('aria-label', b.title); }
  if(!DATA) return;
  initLegend(); renderAll(); buildMethod();
  if(state.prog){ renderProgLegend(); drawProg(); }
  if(state.openIso && $('#drawer').classList.contains('on')) openCountry(state.openIso);
}

function wireTabs(){
  applyTheme(THEME, false);
  const tb = $('#themeBtn'); if(tb) tb.onclick = ()=>applyTheme(THEME==='dark' ? 'light' : 'dark');
  document.querySelectorAll('.tab[data-view]').forEach(t=>{
    t.onclick=()=>{
      document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));
      document.querySelectorAll('.view').forEach(x=>x.classList.remove('active'));
      t.classList.add('active');
      $('#view-'+t.dataset.view).classList.add('active');
      state.view=t.dataset.view;
      if(t.dataset.view==='map' && svg) setTimeout(()=>sizeMap(),60);
    };
  });
}

/* ---------------- methodology ---------------- */
function buildMethod(){
  const stagesFlow = DATA.framework_stages.map(([k,l],i)=>
    `<span class="fb" style="border-left:3px solid ${stageTint(k)||'#888'}">${l}</span>`+
    (i<DATA.framework_stages.length-1?'<span class="ar">→</span>':'')).join('');
  const indRows = DATA.indicator_defs.map(d=>{
    const sl = DATA.framework_stages.find(([k])=>k===d.stage)[1];
    return `<tr><td><code>${d.code}</code></td><td>${d.label} <span class="muted">(${d.unit})</span></td>
      <td><span class="tag">${sl.replace(/^\d+\.\s/,'')}</span></td>
      <td>${d.dir>0?'higher = more stress':'higher = <b>protective</b>'}</td></tr>`;
  }).join('');
  const gapRows = DATA.data_gaps.map(g=>{
    const sl = DATA.framework_stages.find(([k])=>k===g.stage)[1];
    return `<tr><td><span class="tag">${sl.replace(/^\d+\.\s/,'')}</span></td><td><b>${g.what}</b><br><span class="muted small">${g.note}</span></td>
      <td class="small">${g.plug_in}</td></tr>`;
  }).join('');
  const srcRows = DATA.sources.map(s=>
    `<tr><td><a href="${s.url}" target="_blank" rel="noopener">${s.name} ↗</a></td>
      <td>${s.role}</td><td>${s.license}</td><td>${s.auth}</td></tr>`).join('');

  $('#methodWrap').innerHTML = `
    <p class="lede">This dashboard applies the <b>Pathways to Instability Framework</b>
    of Beames et&nbsp;al. (2025) to a live, global watch-list. It combines a <b>quantitative</b>
    structural profile of each country with a <b>qualitative</b>, real-time feed of water disturbances.
    Each value links to its source.</p>

    <div class="callout warn"><b>Scope — what this is not.</b> The framework is <i>not predictive</i>,
    as its authors state, and neither is this dashboard. It does not forecast conflict. It reports
    <b>susceptibility</b> — the standing conditions that make a place more liable to instability <i>if</i>
    a water disturbance occurs — alongside the disturbances currently active. Read each score as an
    indication of where to direct monitoring attention, not as a forecast.</div>

    <h2>The framework</h2>
    <p>Beames et&nbsp;al. parse the indirect, multi-step links from a water disturbance to instability into
    seven consecutive conceptual categories, spanning the international and subnational scales:</p>
    <div class="flow">${stagesFlow}</div>
    <p>Each category is populated with open, citable data where it exists. Categories without a suitable
    open quantitative dataset are marked as data gaps (see below) rather than estimated.</p>

    <h2>How the score is built</h2>
    <h3>1 · Standing susceptibility</h3>
    <p>For each country the indicators below are retrieved from the <b>World Bank Open Data API</b> (latest
    available year per country) and the <b>UCDP Georeferenced Event Dataset</b> (recent conflict fatalities).
    Each is converted to a 0–100 <b>stress</b> value across all countries: by <b>percentile rank</b> for the
    structural indicators (robust to outliers, interpretable as “in the Nth percentile of global water
    stress”), and by <b>log-scaled magnitude</b> for conflict fatalities, since percentile rank misleads on
    heavy-tailed, zero-inflated counts. Direction is applied: for protective indicators (income, safe water)
    a high value <i>lowers</i> stress. Stage scores are the mean of their indicators' stress; the
    <b>susceptibility index</b> is the mean of the available stage scores.</p>
    <p class="muted small">The <b>recent conflict fatalities</b> indicator (UCDP, last 5 years) fills what was
    previously this tool's largest gap — the framework's strongest-evidenced antecedent, the recent history
    of conflict and political instability. Note this is conflict <i>history</i> used as an antecedent
    condition, distinct from the observed <i>outcome</i> below.</p>
    <table class="indlist"><tbody>${indRows}</tbody></table>
    <p class="muted small" style="margin-top:8px"><b>Two systemic antecedents are treated specially.</b>
    <b>Coups</b> (Powell &amp; Thyne, 15-yr weighted: successful ×2, attempted ×1) are log-scaled like conflict
    counts. <b>Regime type</b> (V-Dem Regimes of the World) is mapped to stress as an <b>inverted-U</b>, not a
    straight line — faithful to the framework's claim that mixed/hybrid regimes (electoral autocracies,
    weak electoral democracies) are the unstable middle, while consolidated liberal democracies and closed
    autocracies are comparatively stable: closed autocracy 45, electoral autocracy 90, electoral democracy 62,
    liberal democracy 12.</p>
    <p class="muted small" style="margin-top:8px">A country must have at least <b>${7}</b> of the
    ${DATA.indicator_defs.length} indicators present to receive a tier; otherwise it is held back as
    <i>“insufficient data”</i> rather than ranked on a handful of extreme values.</p>

    <h3>2 · Active disturbance</h3>
    <p>Real-time droughts (DR), floods (FL) and tropical cyclones (TC) are retrieved from <b>GDACS</b>, the
    Global Disaster Alert and Coordination System, with their Green / Orange / Red alert levels. An active
    disturbance <b>raises</b> a country's alert (Green +6, Orange +16, Red +28), not its susceptibility score, and only a country that is
    both susceptible and currently disturbed can reach the top alert tiers — the framework's core
    relationship between standing conditions and a triggering event.</p>
    <p>An event spanning several countries counts on <b>every</b> country GDACS lists as affected, not only
    the first. A large drought can therefore raise twenty or more countries at once; GDACS's country list,
    not its footprint, decides which.</p>
    <p><b>Disturbance state (observed, not scored).</b> Stage 2 also shows the observed climatic water
    balance from the <b>SPEI Global Drought Monitor</b> (CSIC): rain minus evaporative demand summed over
    the past 3, 6, 9 or 12 months, standardised so that −1.5 is equally unusual everywhere. Its headline
    is the <b>share of a country's land that is severely dry or severely wet</b> (|SPEI| ≥ 1.5), a plain
    percentage. The window is chosen in each country's drill-down and applies everywhere. The default is
    <b>3 months</b>: the seasonal window is closest to the framework's sense of a disturbance as an event
    (§3.2) and to the rainfed livelihoods scored in stage 3. Longer windows show slower hydrological
    drought in rivers, reservoirs and groundwater, and swing less from month to month. The windows can
    disagree: in July 2026 Kenya was severely dry over 3 months on 79% of its land, but severely wet
    over 6 months on 21%. It is shown beside the susceptibility score and
    is <b>never added to it or to the alert</b>: whether an observed anomaly should count as a disturbance
    for the alert tiers is a framework judgement this prototype leaves open.</p>
    <p class="muted small">Two choices, stated. (1) The monitor standardises over its whole 1950–present
    record and estimates evaporative demand from temperature, so steady warming reads as ever-deeper
    drought (land area at ≤ −1.5 in July: about 3% in 1955, 32% in 2026). Each grid cell is therefore
    re-standardised against its own <b>1991–2020</b> record, the forecast layer's baseline: a disturbance is
    a departure from what a system is adapted to. Recent years remain drier than that normal, partly real
    and partly the temperature-only evaporation estimate. (2) The public files lag the live monitor: they
    are refreshed irregularly (the copy in use was last updated on 5 August 2026 and ends at July 2026),
    while the monitor's own map is current but offers newer data only to registered users. Every value
    carries its month. The 1° grid is coarse for small countries, which are flagged.</p>

    <h3>3 · Emerging news signal</h3>
    <p>A lightweight, standard-library RSS harvester skims ${(DATA.provenance&&DATA.provenance.news&&DATA.provenance.news.feeds_total)||16} open
    humanitarian, water and conflict feeds. An article counts only if it sits on the framework's pathway:
    it must mention a <b>water disturbance</b> (drought, flood, dam, water shortage… in any inflection) and
    a country. It counts as a water→instability <b>nexus</b>, weighted higher, only when an instability or
    grievance term (clash, protest, militia, dispute…) appears <b>within twelve words of the water term in
    the same sentence</b>; news digests and live blogs never count as nexus, because their items sit side by
    side without being linked. Displacement, famine and deaths are not instability terms: the framework
    places displacement among secondary impacts, and "floods killed twenty" describes a disaster.
    Countries are matched longest name first, so "South Sudan" is not also read as Sudan, nor "Papua New
    Guinea" as Guinea; an article naming more than four countries is a regional round-up and is not
    attributed. The feeds are English-language, which under-represents local reporting.
    Matches are counted over a <b>${(DATA.provenance&&DATA.provenance.news&&DATA.provenance.news.window_days)||14}-day window anchored to publication date</b>
    (a single snapshot is too sparse), each kept with its headline, source and link.</p>
    <p>This is the deliberate complement to UCDP: <b>UCDP is the deep, authoritative, lagged record</b>
    (annual, with preliminary monthly updates); the <b>news signal is the live skim</b> that can flag a water-linked tension <i>before</i> it
    becomes a recorded fatality. Because news is media-biased and noisy, it is <b>not</b> folded into the
    structural susceptibility score. Instead it gives a small, capped nudge to the live <b>alert</b> — tied
    to the nexus count (max +8, below a physical disturbance) — and flags a country as
    <b>“emerging”</b> when current water→instability reporting exists. The headlines themselves serve as
    traceable, qualitative evidence alongside the quantitative indicators.</p>

    <h3>4 · Election flashpoint window</h3>
    <p>Upcoming national elections come from <b>${(DATA.provenance&&DATA.provenance.elections&&DATA.provenance.elections.source)||'Wikidata / Wikipedia'}</b>.
    The tool tries <b>Wikidata</b> first (structured SPARQL: election entities with a point-in-time date, country
    and ISO-3 code); if the Wikidata query service is unavailable it falls back to parsing the
    <b>Wikipedia</b> “List of elections in &lt;year&gt;” pages, with the demonym→country map derived from
    Wikipedia's own demonym list (nothing hand-keyed). The framework treats elections as moments where actors
    mobilise grievance, so an election inside the
    <b>${(DATA.scoring&&DATA.scoring.anticipation_days)||90}-day anticipation window</b> gives a small, capped
    nudge to the live <b>alert</b> (closer vote → larger nudge, max +${(DATA.scoring&&DATA.scoring.election_boost_cap)||8}) and
    shows an <b>“election window”</b> flag. Like the disturbance and news boosts, it is a <i>temporal</i> signal —
    not part of the structural susceptibility score.${(DATA.provenance&&DATA.provenance.elections&&DATA.provenance.elections.primary)?' <span class="muted">(Currently serving the Wikipedia fallback — WDQS was unavailable.)</span>':''}</p>

    <h3>5 · Observed instability (context only)</h3>
    <p>Each country's drill-down shows three UCDP measures under the <b>Instability outcome</b> category,
    to let you check the susceptibility read-out against what has actually occurred: organised-violence
    deaths <b>this year so far</b> (the monthly Candidate events, about a month behind and
    <i>preliminary</i>: UCDP revises them before the annual release); the same for the <b>last full
    year</b> (the annual GED); and <b>deadly protest and riots</b> (the Violent Political Protest dataset),
    the unrest that battle-death counts miss. Protest that kills no one appears in none of them; the
    open sources that cover it either have no download or forbid display in a dashboard like this one. This figure is <b>not</b> fed into the susceptibility score — using the outcome to
    build the score would turn a descriptive frame into a self-fulfilling predictor, which the framework's
    authors caution against.</p>
    <p><b>Kept for checking.</b> Because the vetted annual record arrives a year or more late, the tool saves
    what it said about every country on the 1st of each month (tier, scores, indicators and live
    inputs) to a public archive in its repository. In time this allows a fair test: did countries
    rated High go on to see more instability than those rated Watch? The archive is never read
    back into the ratings.</p>
    <p><b>Stages 2 and 7 are both outside the score, for opposite reasons.</b> Stage 2 is the trigger: it
    is current (GDACS live, SPEI within months), and its GDACS events raise the alert while SPEI is shown
    only. Stage 7 is the outcome and feeds nothing. With UCDP's monthly figures the two now overlap in
    time, but their co-occurrence is not evidence that a disturbance caused the violence.</p>

    <h3>6 · Actors (descriptive, not scored)</h3>
    <p>The <b>Actors</b> category is populated from two complementary streams. UCDP names the
    <b>armed</b> actors on both sides of each recorded event (e.g. <i>Government of Sudan</i> vs <i>RSF</i>),
    which we classify into the framework's actor types — state governments, non-state armed groups, communal
    militias — using UCDP's violence-type coding. A light <b>news</b> layer surfaces named non-state groups
    appearing in current reporting, clearly marked as soft enrichment. Both are descriptive evidence in the
    drill-down, not inputs to the score. The framework's <b>non-violent</b> mobilisers — activists, dissidents,
    community/religious leaders, conflict entrepreneurs — leave no lethal-event trace and stay an
    analyst-populated scaffold.</p>

    <h3>7 · Toggle any layer (live recompute)</h3>
    <p>The <b>Data layers</b> panel (map sidebar) lets you switch any indicator or live boost on or off.
    The susceptibility score, stage scores, map, watch-list and tiers all recompute in the browser instantly —
    so you can ask "what does the picture look like <i>without</i> conflict history?", or isolate the purely
    structural water-exposure read, or stress-test how much any single stream drives a country's rank.
    Disabled streams are greyed in each drill-down and excluded from the average. This is a transparency tool:
    the composite is a modelling choice, and the panel lets you see exactly how each choice moves the result.</p>

    <h2>Seasonal forecast layer (prototype)</h2>
    <div class="callout"><b>Not part of the score.</b> The forecast is a map layer painted
    <i>beneath</i> the framework. It changes no susceptibility value, alert, tier or watch-list
    position, and turning it on or off changes nothing else on the page. It is context: a way to see
    whether the coming season looks drier, wetter, warmer or cooler than normal where susceptibility
    is already high.</div>
    <p><b>Why a layer, not a stage.</b> Beames et&nbsp;al. describe the pathway from a disturbance that
    has happened. A seasonal forecast is something else: an outlook on whether a stage-2 disturbance
    becomes more or less likely in the coming months. Adding it to the score would mean weighting
    forecasts whose skill varies by region and season, and would turn a susceptibility read-out into a
    forecast, which the framework's authors caution against. So it is shown alongside the score and
    never combined with it.</p>
    <p><b>Source.</b> The <b>North American Multi-Model Ensemble</b> (NMME; Kirtman et&nbsp;al. 2014)
    multi-model mean seasonal anomaly, from the latest monthly initialisation (stated in the panel).
    Each of the ten lead windows is a three-month season labelled by its months (MAM = March to May).
    Anomalies are relative to the models' own <b>1991–2020</b> hindcast climatology.</p>
    <p><b>What is shown.</b></p>
    <ul>
      <li><b>Precipitation as percent of normal</b>, since a raw anomaly cannot be compared across
        climates (−0.5&nbsp;mm/day is severe in the Sahel and noise in Indonesia). Bands break at
        50, 75, 90, 110, 133 and 200%, symmetric on a log scale so that half and double count as equal
        and opposite. Where normal rainfall for the season is below 0.25&nbsp;mm/day there is no rainy
        season to compare against and the ratio would explode (one desert cell reached 7,868%), so those
        places are <b>hatched as withheld</b>, not coloured.</li>
      <li><b>Temperature as departure in kelvin</b> (bands at ±0.25, 0.75 and 1.5&nbsp;K). Against a
        1991–2020 baseline nearly every land area currently forecasts warm; that reflects the forecast,
        not a palette artefact.</li>
      <li><b>Tercile category</b> (below / near / above normal) and <b>model agreement</b>, shown in the
        readout when hovering over a country. Each model is classified against its <i>own</i> hindcast
        tercile thresholds and the result is a vote. Thresholds exist for six of the windows (AMJ, ASO,
        JJA, MAM, MJJ, NDJ); other windows report no tercile rather than a guess. With four or five voters,
        ties are common and are reported as <b>mixed</b>, never broken arbitrarily.</li>
    </ul>
    <p><b>Two renderings.</b> <b>Countries</b> fills each country with its area-weighted average. These
    are the same values used in the readout and in any query, such as <i>“Elevated-or-above countries
    where MAM rainfall is forecast below normal with at least five of six models agreeing.”</i>
    <b>Field</b> paints the 1° forecast grid itself, so it shows where <i>within</i> a country the signal
    sits. The two can differ: a single cell and a whole-country average are different quantities, and the
    readout gives both.</p>
    <p><b>Reading the colours.</b> Brown is drier, blue is wetter or cooler, rust is warmer, and grey is
    near normal. The field is kept apart from the tier dots in lightness (lighter than every dot in
    the light theme, darker in the dark theme), so the framework always reads on top. Each theme's
    palettes were checked under simulated colour-vision deficiency: dry and wet steps of equal magnitude
    remain distinguishable under protanopia, deuteranopia and tritanopia. Neighbouring bands are
    deliberately close in colour, so use the readout for exact values.</p>
    <p><b>Skill.</b> Seasonal forecast skill is uneven. It is generally higher in the tropics and during
    strong El Niño or La Niña years, and lower in mid-latitude precipitation. Check the
    <a href="https://weather.ou.edu/~kpegion/nmme/skill/plots/" target="_blank" rel="noopener">NMME
    skill maps ↗</a> for the region and season before relying on a signal. Skill is shown for reference,
    not used to weight anything.</p>
    <p class="muted small"><b>Pipeline.</b> NMME files are netCDF, which the dependency-free server
    cannot read. An offline tool (<code>tools/prognostic_precompute.py</code>) downloads one
    initialisation each month, aligns the models (their grids, lead counts and calendars differ), builds
    country averages and the painted grid, and writes small JSON files that the server serves as they
    are.</p>

    <h2>Data gaps</h2>
    <p>Remaining framework categories without an open, no-key, global quantitative dataset are not estimated.
    They appear, explicitly flagged, in country drill-downs, with the source that could be connected to
    fill them:</p>
    <table class="srctable"><thead><tr><th>Category</th><th>What is missing &amp; why</th><th>Plug-in source</th></tr></thead>
      <tbody>${gapRows}</tbody></table>

    <h2>Data sources &amp; provenance</h2>
    <table class="srctable"><thead><tr><th>Source</th><th>Role</th><th>License</th><th>Auth</th></tr></thead>
      <tbody>${srcRows}</tbody></table>
    <p class="muted small">Every raw API response is cached server-side under <code>/cache</code>, and each
    indicator value in a drill-down links to its World Bank query URL. Disturbances link to their GDACS event
    report.</p>

    <h2>Limitations</h2>
    <ul class="muted">
      <li>Country resolution only. The framework also operates at subnational scales; this build does not
        resolve below the national border.</li>
      <li>The susceptibility index is an equal-weighted composite, not a calibrated risk model.</li>
      <li>World Bank indicators carry their own latency; the “year” shown is the latest non-empty value per country.</li>
      <li>The seasonal forecast layer is a prototype. It is updated by hand each month, it is a
        multi-model mean (individual model spread is reduced to an agreement count), and its 1° grid does
        not resolve small countries or islands. Antarctica is not painted.</li>
    </ul>

    <footer class="cite">
      <b>Framework source:</b> Beames PL, Brauman KA, Keys PW, McCracken M, Mitchell P, Rosengaertner S,
      Schmeier S, Wolf AT, Gremillion M (2025). <i>Pathways to instability: A synthetic framework to parse
      connections between water and conflict.</i> Environment and Security.
      <a href="https://doi.org/10.1177/27538796251340790" target="_blank" rel="noopener">doi:10.1177/27538796251340790 ↗</a><br><br>
      Built for the Global Water Security Center. Data: World Bank Open Data (CC BY 4.0) · GDACS (JRC) · NMME seasonal forecasts (NOAA; Kirtman et&nbsp;al. 2014, <i>BAMS</i> 95:585–601).
    </footer>`;
}

window.openCountry = openCountry;
window.closeDrawer = closeDrawer;
boot();

/* ===================== Guided tour (first-visit onboarding) ===================== */
const TOUR_KEY = 'headwaters_tour_seen_v1';
const TOUR_STEPS = [
  { sel:null, title:'Welcome to HEADWATERS',
    body:'A global watch-list for places where water stress meets standing fragility. It reports <b>susceptibility — not a forecast</b>. This 60-second tour shows you how to read and drive it.' },
  { sel:'#map', title:'The map',
    body:'Each dot is a country, sized and coloured by its <b>alert tier</b> (Watch → Critical). Hover a dot for a summary; click it to open the full pathway drill-down. Drag to pan, scroll to zoom — and zoom in to reveal more river labels.' },
  { sel:'#legend', title:'Alert tiers',
    body:'The four tiers run Watch → Elevated → High → Critical. Only a country that is <b>both</b> structurally susceptible and currently disturbed can reach the top tiers. Click a tier to filter the map to it.' },
  { sel:'.search-panel', title:'Find a country',
    body:'Jump straight to any country by name — useful when you have a specific place in mind.' },
  { sel:'#layersPanel', title:'Data layers — the heart of it',
    body:'Every indicator and the live-disturbance boost can be toggled on or off here. The score, map and watch-list recompute <b>instantly in your browser</b> — so you can isolate one data stream or stress-test how much any single source drives the result.' },
  { sel:'#filterTier', title:'Filters',
    body:'Narrow the view by tier, region, or to only countries with an active water disturbance — and filter by disturbance type (drought, flood, cyclone).' },
  { sel:'#hotlist', title:'Top watch-list',
    body:'The current highest-alert countries, ranked. Click any entry to open its detailed pathway breakdown across the framework’s seven categories.' },
  { sel:'#progPanel', title:'Seasonal forecast layer',
    body:'The one forecast on the page, kept <b>separate from the score</b>: NMME seasonal outlooks for rainfall (% of normal) and temperature, painted <i>under</i> the dots so the framework stays on top. Choose <b>Countries</b> (national averages) or <b>Field</b> (the 1° grid), a variable and a season, then hover for exact values, model agreement and the tercile vote. Hatching marks dry seasons where % of normal is not meaningful.' },
  { sel:'.tabs', title:'Feed, methods & sources',
    body:'The <b>Alert Feed</b> lists live disturbances and emerging signals. <b>Methodology &amp; Sources</b> documents every indicator, how the score is built, and traces each figure back to its open data origin. Re-open this tour anytime with <b>? Guide</b>.' },
];
let tourIdx = 0;

function initTour(){
  const btn = document.getElementById('helpBtn');
  if(btn) btn.onclick = ()=>startTour(0);
  // auto-run once, on first visit only
  let seen = false;
  try{ seen = localStorage.getItem(TOUR_KEY)==='1'; }catch(e){}
  if(!seen) setTimeout(()=>startTour(0), 700);
}

function markTourSeen(){ try{ localStorage.setItem(TOUR_KEY,'1'); }catch(e){} }

function startTour(i){
  // tour only makes sense on the map view — switch to it if needed
  const mapTab = document.querySelector('.tab[data-view="map"]');
  if(state.view!=='map' && mapTab) mapTab.click();
  tourIdx = i||0;
  const t = document.getElementById('tour');
  if(!t) return;
  t.hidden = false;
  buildTourDots();
  document.getElementById('tourNext').onclick = ()=>tourGo(1);
  document.getElementById('tourPrev').onclick = ()=>tourGo(-1);
  document.getElementById('tourSkip').onclick = endTour;
  document.addEventListener('keydown', tourKeys);
  window.addEventListener('resize', positionTour);
  showTourStep();
}

function tourKeys(e){
  if(e.key==='Escape') endTour();
  else if(e.key==='ArrowRight') tourGo(1);
  else if(e.key==='ArrowLeft') tourGo(-1);
}

function tourGo(d){
  const n = tourIdx + d;
  if(n<0) return;
  if(n>=TOUR_STEPS.length){ endTour(); return; }
  tourIdx = n;
  showTourStep();
}

function buildTourDots(){
  const dots = document.getElementById('tourDots');
  dots.innerHTML = TOUR_STEPS.map((_,i)=>`<span data-i="${i}"></span>`).join('');
  dots.querySelectorAll('span').forEach(s=> s.onclick=()=>{ tourIdx=+s.dataset.i; showTourStep(); });
}

function showTourStep(){
  const step = TOUR_STEPS[tourIdx];
  document.getElementById('tourStepNum').textContent = `Step ${tourIdx+1} of ${TOUR_STEPS.length}`;
  document.getElementById('tourTitle').innerHTML = step.title;
  document.getElementById('tourBody').innerHTML = step.body;
  document.getElementById('tourPrev').disabled = (tourIdx===0);
  document.getElementById('tourNext').textContent = (tourIdx===TOUR_STEPS.length-1) ? 'Done' : 'Next';
  document.querySelectorAll('#tourDots span').forEach((s,i)=> s.classList.toggle('on', i===tourIdx));
  positionTour();
}

// resolve a step's target element (first selector that matches and is visible)
function tourTarget(step){
  if(!step || !step.sel) return null;
  for(const sel of step.sel.split(',')){
    const el = document.querySelector(sel.trim());
    if(el && el.getClientRects().length) return el;
  }
  return null;
}

function positionTour(){
  const step = TOUR_STEPS[tourIdx];
  const spot = document.getElementById('tourSpot');
  const card = document.getElementById('tourCard');
  const el = tourTarget(step);
  const pad = 8, vw = innerWidth, vh = innerHeight, cw = card.offsetWidth||330, ch = card.offsetHeight||220, gap = 16;

  if(!el){
    // no target → centre the card, hide the spotlight (backdrop dims everything)
    spot.classList.add('hidden');
    card.style.top  = Math.max(16, (vh-ch)/2) + 'px';
    card.style.left = Math.max(16, (vw-cw)/2) + 'px';
    return;
  }
  const r = el.getBoundingClientRect();
  spot.classList.remove('hidden');
  spot.style.top    = (r.top-pad) + 'px';
  spot.style.left   = (r.left-pad) + 'px';
  spot.style.width  = (r.width+pad*2) + 'px';
  spot.style.height = (r.height+pad*2) + 'px';

  // place the card on whichever side has room: right → left → below → above
  let left, top;
  if(r.right + gap + cw < vw){ left = r.right + gap; top = r.top; }
  else if(r.left - gap - cw > 0){ left = r.left - gap - cw; top = r.top; }
  else if(r.bottom + gap + ch < vh){ left = Math.min(r.left, vw-cw-16); top = r.bottom + gap; }
  else { left = Math.min(r.left, vw-cw-16); top = Math.max(16, r.top - gap - ch); }
  card.style.left = Math.max(16, Math.min(left, vw-cw-16)) + 'px';
  card.style.top  = Math.max(16, Math.min(top,  vh-ch-16)) + 'px';
}

function endTour(){
  const t = document.getElementById('tour');
  if(t) t.hidden = true;
  document.removeEventListener('keydown', tourKeys);
  window.removeEventListener('resize', positionTour);
  markTourSeen();
}
