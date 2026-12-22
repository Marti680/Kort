{
'use strict';
const CFG = Object.assign({supabaseUrl:'',supabaseKey:'',dfToken:'',wmsLayers:[]}, window.NK_CONFIG||{});

/* ---------- små hjælpere ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clean = v => (v == null ? '' : String(v).trim());
const safeUrl = u => { u = clean(u); return /^https?:\/\//i.test(u) ? u : ''; };
const LS = {
  get(k, d){ try { const v = localStorage.getItem('nk_'+k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v){ try { localStorage.setItem('nk_'+k, JSON.stringify(v)); } catch {} }
};
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random()*16|0; return (c=='x'?r:(r&3|8)).toString(16); }));
const now = () => new Date().toISOString();
let toastT;
function toast(msg){ const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }
const busy = new Map();
function status(key, msg){ if (msg) busy.set(key, msg); else busy.delete(key); const s = $('#status'); const v = [...busy.values()]; s.hidden = !v.length; s.textContent = v[v.length-1] || ''; }
async function copy(text){ try { await navigator.clipboard.writeText(text); toast('Kopieret: '+text); } catch { toast(text); } }

/* IndexedDB til store data (dronezoner) */
const idb = {
  db: null,
  open(){ return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open('naturkort', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async get(k){ try { const db = await this.open(); return await new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); } catch { return undefined; } },
  async set(k, v){ try { const db = await this.open(); await new Promise(res => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = res; }); } catch {} }
};

/* ---------- kort ---------- */
if (innerWidth < 700 || /iPhone|iPad|iPod/.test(navigator.userAgent)) L.GridLayer.mergeOptions({updateWhenZooming:false, updateWhenIdle:true, keepBuffer:1});
Object.assign(L.Popup.prototype.options, {autoPanPaddingTopLeft:[10,70], autoPanPaddingBottomRight:[66,30]});
const view = LS.get('view', {c:[56.17, 9.55], z:11});
const map = L.map('map', {zoomControl:true, preferCanvas:false, tap:true, maxZoom:20}).setView(view.c, view.z);
map.zoomControl.setPosition('bottomleft');
L.control.scale({imperial:false, position:'bottomleft'}).addTo(map);
map.on('moveend', () => { const c = map.getCenter(); LS.set('view', {c:[+c.lat.toFixed(5), +c.lng.toFixed(5)], z:map.getZoom()}); });
map.createPane('areas').style.zIndex = 380;
map.createPane('zones').style.zIndex = 390;
map.createPane('lines').style.zIndex = 410;
map.createPane('pts').style.zIndex = 420;
map.createPane('labels').style.zIndex = 450; map.getPane('labels').style.pointerEvents = 'none';
// få og små tegneflader: iPhone/iPad har en hård grænse for canvas-hukommelse
const cvZones = L.canvas({pane:'zones', padding:0.1});
const cvAreas = cvZones;
const cvLines = L.canvas({pane:'lines', padding:0.1, tolerance:10});
const cvPts = L.canvas({pane:'pts', padding:0.1, tolerance:6});

/* baggrundskort */
const esriAttr = 'Tiles © Esri — Esri, Maxar, Earthstar Geographics';
const BASES = [
  {id:'osm', name:'Basiskort (OpenStreetMap)', make:() => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom:20, maxNativeZoom:19, attribution:'© OpenStreetMap'})},
  {id:'topo', name:'Terrænkort (OpenTopoMap)', make:() => L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {maxZoom:20, maxNativeZoom:17, attribution:'© OpenStreetMap, SRTM | © OpenTopoMap'})},
  {id:'sat', name:'Satellit (Esri)', sat:true, make:() => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {maxZoom:20, maxNativeZoom:19, attribution:esriAttr})}
];
/* Dataforsyningen-nøgle: gemmes i appen (og synkroniseres), da nøglerne kun gælder 14 dage */
const TOK_DAYS = 14;
let dfTok = LS.get('dfTok', null) || (CFG.dfToken ? {t:CFG.dfToken, at:CFG.dfTokenAt || null} : null);
const tok = () => dfTok && dfTok.t ? dfTok.t : '';
const tokExpired = () => dfTok && dfTok.at && Date.now() - new Date(dfTok.at) > TOK_DAYS*864e5;
const dfUrl = svc => 'https://api.dataforsyningen.dk/wms/'+svc+'?token='+encodeURIComponent(tok());
const dkWms = (svc, layers, extra={}) => watchTiles(L.tileLayer.wms(dfUrl(svc), Object.assign({layers, format:'image/png', maxZoom:20, attribution:'© Klimadatastyrelsen', tileSize:512, zoomOffset:-1}, extra)));
let tileErr = 0;
function watchTiles(l){ l.on('tileerror', () => { if (++tileErr === 4) { toast('Dataforsyningen afviser nøglen – den er nok udløbet. Indsæt en ny under Lag.'); renderTok(); } }); l.on('tileload', () => { tileErr = 0; }); return l; }
BASES.unshift({id:'dknf', dk:true, name:'Natur- og friluftskort (som udinaturen.dk)', make:() => dkWms('natur_friluftskort', 'Natur_Friluft_basis')});
BASES.splice(1, 0, {id:'dkbasis', dk:true, name:'Basiskort Danmark (Klimadatastyrelsen)', make:() => dkWms('forvaltning2', 'Basis_kort')});
const labelLayer = L.layerGroup([
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {pane:'labels', maxZoom:20, maxNativeZoom:19, opacity:0.9}),
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {pane:'labels', maxZoom:20, maxNativeZoom:19})
]);
const baseOk = b => b && (!b.dk || tok());
let baseId = LS.get('base', tok() ? 'dknf' : 'osm'); if (!baseOk(BASES.find(b => b.id === baseId))) baseId = 'osm';
let baseLayer = null;
function setBase(id){
  let b = BASES.find(x => x.id === id); if (!baseOk(b)) b = BASES.find(x => x.id === 'osm');
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = b.make().addTo(map); baseLayer.bringToBack();
  baseId = b.id; LS.set('base', b.id);
  syncLabels();
}
function syncLabels(){
  const b = BASES.find(x => x.id === baseId);
  const on = $('#labels').checked && b && b.sat;
  if (on && !map.hasLayer(labelLayer)) labelLayer.addTo(map);
  if (!on && map.hasLayer(labelLayer)) map.removeLayer(labelLayer);
}
function renderBases(){ $('#bases').innerHTML = BASES.map(b => `<label class="row"><input type="radio" name="base" value="${b.id}"${b.id===baseId?' checked':''}${baseOk(b)?'':' disabled'}> ${esc(b.name)}${baseOk(b)?'':' <small class="fine">(kræver nøgle)</small>'}</label>`).join(''); }
renderBases();
$('#bases').addEventListener('change', e => setBase(e.target.value));
$('#labels').checked = LS.get('labels', true);
$('#labels').addEventListener('change', () => { LS.set('labels', $('#labels').checked); syncLabels(); });
setBase(baseId);

/* ---------- lagtræ ---------- */
const ZC = {z1:'#d7263d', z5:'#f18f01', z4:'#2e86de', zn:'#2a9d55'};
const RT = [
  [5,'Vandrerute','#c2185b'],[3,'Cykelrute','#1565c0'],[4,'Mountainbikerute','#6a1b9a'],[8,'Riderute','#8d6e63'],
  [2,'Løberute','#ef6c00'],[6,'Motionsrute','#00897b'],[1,'Skirute','#455a64'],[9,'Sejlrute (kano/kajak)','#0288d1'],
  [11,'Rekreativ sti','#7cb342']
];
const FG = [
  {id:'park', name:'Parkering', color:'#1d4ed8', on:true, kids:[[1351,'Parkeringsplads'],[1291,'Holdeplads (P i skov/natur)'],[1162,'Cykelparkering']]},
  {id:'stay', name:'Overnatning', color:'#7b3f00', kids:[[3012,'Shelter',1],[3031,'Teltplads'],[3091,'Bålhytte'],[3081,'Hængekøjelund'],[3022,'Kano-/kajakovernatning'],[3041,'Campingplads'],[3051,'Hytter og lejrskoler'],[1082,'Spejderhytte']]},
  {id:'rest', name:'Bål, ophold og service', color:'#b45309', kids:[[1022,'Bålplads'],[1201,'Borde-bænke/picnic'],[1132,'Tørvejrsrum/madpakkehus'],[1012,'Toilet'],[1222,'Vandpost'],[1371,'Bænk'],[1152,'Infotavle'],[1182,'Turistinformation'],[1122,'Cykelpumpe/-service']]},
  {id:'sight', name:'Udsigt og seværdigheder', color:'#9333ea', kids:[[2022,'Udsigtspunkt',1],[2012,'Fugletårn/udsigtstårn',1],[2211,'Seværdighed – geologi'],[2201,'Seværdighed – flora'],[2191,'Seværdighed – fauna'],[5122,'Kulturhistorisk seværdighed'],[5072,'Fortidsminder'],[5082,'Historiske steder'],[5102,'Kunst'],[2161,'Oplevelsespunkt'],[2183,'Geopark']]},
  {id:'water', name:'Ved vandet', color:'#0e7490', kids:[[1051,'Badestrand/-sted'],[1061,'Blå flag badested'],[1331,'Badebro'],[6062,'Ophaler-/isætningsplads'],[6052,'Kano-/kajakrasteplads'],[2171,'Fiskeri tilladt'],[4411,'Fiskeplatform'],[4422,'Lystfiskespot'],[1102,'Slæbested']]},
  {id:'act', name:'Aktivitet og leg', color:'#4d7c0f', kids:[[1031,'Legeplads'],[1041,'Naturlegeplads'],[4222,'Udendørs fitness'],[4322,'Orienteringsløb – start'],[2132,'Kælkebakke'],[4101,'Discgolf'],[1191,'Hundeskov/-fritløb'],[2242,'SPOR – fortællinger'],[2252,'SPOR – startsted'],[2082,'Naturskole'],[2062,'Naturcenter']]},
  {id:'misc', name:'Øvrige faciliteter', color:'#57534e', kids:[[1311,'Spang/gangbræt'],['fother','Alt andet']]}
];
const AREAS = [[2041,'Rekreativt naturområde','#16a34a',1],[3071,'Fri teltning','#a16207',1],[1191,'Hundeskov/fritløbsareal','#65a30d'],[2111,'Naturpark','#15803d'],[2121,'Nationalpark','#166534'],[1291,'Holdeplads (areal)','#1d4ed8'],[1351,'Parkeringsplads (areal)','#1d4ed8'],['aother','Øvrige friluftsarealer','#78716c']];

const TREE = [
  {id:'drone', name:'Dronezoner', kids:[
    {id:'z1', name:'Rød – flyvesikringskritisk', sw:ZC.z1, on:1},
    {id:'z5', name:'Orange – opmærksomhed', sw:ZC.z5, on:1},
    {id:'z4', name:'Blå – sikringskritisk', sw:ZC.z4, on:1},
    {id:'zn', name:'Grøn – naturområder', sw:ZC.zn, on:1}]},
  {id:'routes', name:'Ruter', kids:[...RT.map(([k,n,c]) => ({id:'r'+k, name:n, sw:c, ln:1, on:k===5})), {id:'rother', name:'Andre ruter', sw:'#78716c', ln:1}]},
  ...FG.map(g => ({id:g.id, name:g.name, kids:g.kids.map(([k,n,on]) => ({id:typeof k==='number'?'f'+k:k, name:n, sw:g.color, on:g.on||on}))})),
  {id:'areas', name:'Offentlige arealer', kids:[
    ...CFG.wmsLayers.map(w => ({id:'w_'+w.id, name:w.name, sw:w.color||'#0f766e', on:w.on ?? !!w.probe})),
    ...AREAS.map(([k,n,c,on]) => ({id:typeof k==='number'?'a'+k:k, name:n, sw:c, on}))]}
];
const DKW = [
  {id:'dkmatr', dk:true, name:'Matrikelskel (ejendomsgrænser)', svc:'forvaltning2', layers:'Matrikel', color:'#c2410c', opacity:0.9},
  {id:'dkkurv', dk:true, name:'Højdekurver', svc:'natur_friluftskort', layers:'Hoejdekurver', color:'#92400e', opacity:0.8},
  {id:'dknavn', dk:true, name:'Sted- og vejnavne (dansk)', svc:'forvaltning2', layers:'Stednavne_basiskort,Vejnavne_ortofoto', color:'#334155', opacity:1}
];
const allWms = () => [...CFG.wmsLayers, ...DKW];
TREE.push({id:'dk', name:'Danske kortlag (kræver nøgle)', kids:DKW.map(w => ({id:'w_'+w.id, name:w.name, sw:w.color}))});
const defaults = {}; TREE.forEach(g => g.kids.forEach(k => defaults[k.id] = !!k.on));
const enabled = Object.assign(defaults, LS.get('layers', {}));
const openGroups = new Set(LS.get('openGroups', []));
const layers = {}; // id -> L.LayerGroup
const lg = id => layers[id] || (layers[id] = L.layerGroup());

function renderTree(){
  $('#tree').innerHTML = TREE.map(g => {
    const on = g.kids.filter(k => enabled[k.id]).length;
    return `<div class="grp${openGroups.has(g.id)?' open':''}" data-g="${g.id}">
      <div class="head"><label class="row"><input type="checkbox" data-group="${g.id}"${on===g.kids.length?' checked':''}> ${esc(g.name)}</label><button type="button" aria-label="Vis underlag">›</button></div>
      <div class="kids">${g.kids.map(k => `<label class="row"><input type="checkbox" data-layer="${k.id}"${enabled[k.id]?' checked':''}><span class="sw${k.ln?' ln':''}" style="background:${k.sw}"></span>${esc(k.name)}</label>`).join('')}</div></div>`;
  }).join('');
  TREE.forEach(g => { const on = g.kids.filter(k => enabled[k.id]).length; const cb = $(`[data-group="${g.id}"]`); cb.indeterminate = on > 0 && on < g.kids.length; });
}
$('#tree').addEventListener('click', e => {
  const b = e.target.closest('.head button'); if (!b) return;
  const g = b.closest('.grp'); g.classList.toggle('open');
  g.classList.contains('open') ? openGroups.add(g.dataset.g) : openGroups.delete(g.dataset.g);
  LS.set('openGroups', [...openGroups]);
});
$('#tree').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.group) { const g = TREE.find(x => x.id === t.dataset.group); g.kids.forEach(k => enabled[k.id] = t.checked); }
  if (t.dataset.layer) enabled[t.dataset.layer] = t.checked;
  LS.set('layers', enabled); renderTree(); applyLayers();
});
function applyLayers(){
  for (const id in enabled) {
    if (id.startsWith('w_')) continue;
    const l = lg(id);
    if (enabled[id] && !map.hasLayer(l)) l.addTo(map);
    if (!enabled[id] && map.hasLayer(l)) map.removeLayer(l);
  }
  wmsApply();
  if (['z1','z5','z4','zn'].some(z => enabled[z])) loadZones();
  geofaLoad();
}

/* ---------- WMS (offentlige arealer, fx MiljøGIS) ---------- */
const wmsObjs = {};
// Lag fra samme WMS-tjeneste hentes som ÉN billedserie (layers=a,b,c) – sparer meget hukommelse på mobil
function wmsApply(){
  const groups = {};
  allWms().forEach(w => {
    if (w.dk && !tok()) return;
    const url = w.dk ? dfUrl(w.svc) : w.url;
    const g = groups[url] = groups[url] || {url, dk:!!w.dk, names:[], opacity:0};
    if (enabled['w_'+w.id]) { g.names.push([w.order ?? 0, w.layers]); g.opacity = Math.max(g.opacity, w.opacity ?? 0.55); }
  });
  Object.entries(wmsObjs).forEach(([url, l]) => { if (!groups[url] || !groups[url].names.length) { if (map.hasLayer(l)) map.removeLayer(l); } });
  Object.values(groups).forEach(g => {
    if (!g.names.length) return;
    const layers = g.names.sort((x, y) => x[0] - y[0]).map(x => x[1]).join(','); // laveste order tegnes nederst
    let l = wmsObjs[g.url];
    if (!l) {
      l = wmsObjs[g.url] = L.tileLayer.wms(g.url, {layers, format:'image/png', transparent:true, opacity:g.dk ? 0.9 : Math.min(0.7, g.opacity), maxZoom:20, tileSize:512, zoomOffset:-1, pane:g.dk ? 'labels' : 'areas'});
      l._dk = g.dk; if (g.dk) watchTiles(l);
    } else if (l.wmsParams.layers !== layers) l.setParams({layers});
    if (!map.hasLayer(l)) l.addTo(map);
  });
}
async function wmsInfo(lat, lng){
  // Lagene kan ikke forespørges direkte, så vi henter et lille kortudsnit (ca. 20 × 40 m) ved punktet og tæller farvede pixels.
  const out = [];
  await Promise.all(CFG.wmsLayers.filter(w => w.probe).map(async w => {
    try {
      const d = 0.0002, u = new URL(w.url);
      Object.entries({service:'WMS', version:'1.1.1', request:'GetMap', layers:w.layers, styles:'', srs:'EPSG:4326', bbox:[lng-d, lat-d, lng+d, lat+d].join(','), width:32, height:32, format:'image/png', transparent:'true'}).forEach(([k, v]) => u.searchParams.set(k, v));
      const bm = await createImageBitmap(await (await fetch(u)).blob());
      const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'); x.drawImage(bm, 0, 0);
      const px = x.getImageData(0, 0, 32, 32).data; let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 0) n++;
      out.push({name:w.name, hit:n > 25, color:w.color||'#0f766e', order:CFG.wmsLayers.indexOf(w)});
    } catch { out.push({name:w.name, hit:null, order:CFG.wmsLayers.indexOf(w)}); }
  }));
  return out.sort((a, b) => a.order - b.order);
}

/* ---------- nøgle-indstilling ---------- */
function setToken(t, at, fromSync){
  dfTok = t ? {t, at:at || now()} : null; LS.set('dfTok', dfTok); tileErr = 0;
  Object.keys(wmsObjs).forEach(id => { if (wmsObjs[id]._dk) { if (map.hasLayer(wmsObjs[id])) map.removeLayer(wmsObjs[id]); delete wmsObjs[id]; } });
  renderBases(); setBase(LS.get('base', baseId)); wmsApply(); renderTok();
  if (!fromSync) { tokDirty = true; queueSync(); }
}
let tokDirty = false;
function renderTok(){
  const box = $('#tok'); if (!box) return;
  const exp = dfTok && dfTok.at ? new Date(new Date(dfTok.at).getTime() + TOK_DAYS*864e5) : null;
  const st = !tok() ? 'Ingen nøgle – danske kort er slået fra.' : tokExpired() || tileErr >= 4 ? '<b style="color:#b3261e">Nøglen er udløbet eller afvist.</b> Opret en ny og indsæt den her.' : exp ? 'Gælder til ca. '+exp.toLocaleDateString('da-DK')+'.' : 'Nøgle indsat.';
  box.innerHTML = `<h3>Dataforsyningen-nøgle</h3><p class="fine">${st} Nøglen oprettes gratis på <a href="https://dataforsyningen.dk" target="_blank" rel="noopener">dataforsyningen.dk</a> under API-nøgler og gælder højst ${TOK_DAYS} dage.${sb?' Den synkroniseres til dine andre enheder.':''}</p>
    <form id="tokForm" class="r" style="display:flex;gap:6px"><input id="tokIn" style="flex:1;border:1px solid var(--line);border-radius:8px;padding:8px" placeholder="Indsæt ny nøgle" autocomplete="off"><button class="btn sm">Gem</button></form>
    ${tok()?'<button type="button" id="tokDel" class="link fine">Fjern nøgle</button>':''}`;
  $('#tokForm').addEventListener('submit', e => { e.preventDefault(); const v = clean($('#tokIn').value); if (v.length < 20) return toast('Det ligner ikke en nøgle'); setToken(v); toast('Nøgle gemt'); });
  const d = $('#tokDel'); if (d) d.addEventListener('click', () => setToken(null));
}

/* ---------- dronezoner ---------- */
const ZONE_URL = 'https://trafikstyrelsen.maps.arcgis.com/sharing/rest/content/items/';
const ZONE_IDS = {zones:'980697acd04d4a9bb1fd34bbefab924a', natur:'ff657943724944faaf19807380f5e24a'};
let zoneData = null, zonePromise = null;
const ZNAME = {1:'Rød', 5:'Orange', 4:'Blå'};
function loadZones(force){
  if (zonePromise && !force) return zonePromise;
  zonePromise = (async () => {
    let cached = await idb.get('zones');
    const stale = !cached || Date.now() - cached.t > 7*864e5;
    if (cached && !force) drawZones(cached);
    if (stale || force) {
      status('zones', 'Henter dronezoner fra Trafikstyrelsen …');
      try {
        const [a, b] = await Promise.all(Object.values(ZONE_IDS).map(id => fetch(ZONE_URL+id+'/data').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })));
        cached = {t:Date.now(), zones:a, natur:b}; await idb.set('zones', cached); drawZones(cached);
        if (force) toast('Dronezoner opdateret');
      } catch (e) { toast('Kunne ikke hente dronezoner'+(cached?' – bruger gemt kopi':'')); }
      status('zones');
    }
    return zoneData;
  })();
  return zonePromise;
}
const kmRadius = p => { const m = /(\d+(?:[.,]\d+)?)\s*km/i.exec(p.typeId||''); return m ? parseFloat(m[1].replace(',','.'))*1000 : 0; };
// Douglas–Peucker på ringe (tolerance i meter) – dronezonerne har >250.000 punkter
function simplifyRing(r, tol){
  if (r.length <= 8) return r;
  const k = Math.cos(r[0][1]*Math.PI/180), toM = 111320;
  const d2 = (p, a, b) => { const ax = (a[0]-p[0])*k, ay = a[1]-p[1], bx = (b[0]-p[0])*k, by = b[1]-p[1], dx = bx-ax, dy = by-ay, l = dx*dx+dy*dy; let t = l ? -(ax*dx+ay*dy)/l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(ax+t*dx, ay+t*dy)*toM; };
  const keep = new Uint8Array(r.length); keep[0] = keep[r.length-1] = 1; const st = [[0, r.length-1]];
  while (st.length) { const [i, j] = st.pop(); let m = 0, mi = -1; for (let q = i+1; q < j; q++) { const d = d2(r[q], r[i], r[j]); if (d > m) { m = d; mi = q; } } if (m > tol) { keep[mi] = 1; st.push([i, mi], [mi, j]); } }
  const out = r.filter((_, i) => keep[i]);
  return out.length >= 4 ? out : r;
}
function simplifyGeom(g, tol){
  if (!g) return g;
  if (g.type === 'Polygon') return {type:'Polygon', coordinates:g.coordinates.map(r => simplifyRing(r, tol))};
  if (g.type === 'MultiPolygon') return {type:'MultiPolygon', coordinates:g.coordinates.map(p => p.map(r => simplifyRing(r, tol)))};
  return g;
}
function drawZones(c){
  c = {t:c.t, zones:{features:(c.zones.features||[]).map(f => f.geometry ? {...f, geometry:simplifyGeom(f.geometry, 3)} : f)}, natur:{features:(c.natur.features||[]).map(f => f.geometry ? {...f, geometry:simplifyGeom(f.geometry, 3)} : f)}};
  ['z1','z5','z4','zn'].forEach(id => lg(id).clearLayers());
  const list = [];
  for (const f of c.zones.features || []) {
    if (!f.geometry) continue;
    const p = f.properties || {}, key = 'z'+p.Farve, col = ZC[key]; if (!col) continue;
    const gt = f.geometry.type;
    if (gt === 'Point') {
      const [lng, lat] = f.geometry.coordinates, r = p.Farve == 5 ? kmRadius(p) : 0;
      if (r) { L.circle([lat, lng], {radius:r, renderer:cvZones, interactive:false, color:col, weight:1.5, fillOpacity:0.12}).addTo(lg(key)); list.push({kind:'circle', lat, lng, r, p, key}); }
      L.circleMarker([lat, lng], {radius:4, renderer:cvZones, interactive:false, color:'#fff', weight:1, fillColor:col, fillOpacity:1}).addTo(lg(key));
    } else {
      L.geoJSON(f, {renderer:cvZones, interactive:false, style:{color:col, weight:1.5, fillOpacity:0.15}}).addTo(lg(key));
      list.push({kind:'poly', g:f.geometry, bb:bbox(f.geometry), p, key});
    }
  }
  for (const f of c.natur.features || []) {
    if (!f.geometry) continue;
    const p = f.properties || {}, active = clean(p.Aktiv).toUpperCase() === 'JA';
    L.geoJSON(f, {renderer:cvZones, interactive:false, style:{color:ZC.zn, weight:1.5, dashArray:active?null:'5 5', fillOpacity:active?0.18:0.06}}).addTo(lg('zn'));
    list.push({kind:'poly', g:f.geometry, bb:bbox(f.geometry), p, key:'zn', active});
  }
  // ringzoner (fx 0–2, 2–3, 3–4 km): find indre radius pr. lokalitet
  const bufM = p => { const b = parseFloat(p.Bufferzone); if (!isFinite(b)) return null; return String(p.Enhed) === '1000' ? b : b*1000; };
  const groups = {};
  list.forEach(z => { if (z.kind !== 'poly' || z.key === 'zn') return; const k = (z.p.ICAO || z.p.title || '')+'|'+z.p.Farve+'|'+z.p.Paragraf; (groups[k] = groups[k] || []).push(z); z.outer = bufM(z.p); });
  Object.values(groups).forEach(g => g.forEach(z => { const inner = g.map(o => o.outer).filter(o => o != null && z.outer != null && o < z.outer); z.inner = inner.length ? Math.max(...inner) : 0; }));
  zoneData = {t:c.t, list};
  $('#zoneRefresh').textContent = 'Opdater dronezoner nu (hentet '+new Date(c.t).toLocaleDateString('da-DK')+')';
}
$('#zoneRefresh').addEventListener('click', () => loadZones(true));

/* geometri */
function bbox(g){ let a=[180,90,-180,-90]; const walk = c => typeof c[0] === 'number' ? (a=[Math.min(a[0],c[0]),Math.min(a[1],c[1]),Math.max(a[2],c[0]),Math.max(a[3],c[1])]) : c.forEach(walk); walk(g.coordinates); return a; }
function inRing(x, y, r){ let ins = false; for (let i = 0, j = r.length-1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj-xi)*(y-yi)/(yj-yi)+xi) ins = !ins; } return ins; }
function inPoly(x, y, g){
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some(p => inRing(x, y, p[0]) && !p.slice(1).some(h => inRing(x, y, h)));
}
function zonesAt(lat, lng){
  if (!zoneData) return null;
  const hits = [];
  for (const z of zoneData.list) {
    if (z.kind === 'circle') { if (map.distance([lat, lng], [z.lat, z.lng]) <= z.r) hits.push(z); }
    else if (lng >= z.bb[0] && lng <= z.bb[2] && lat >= z.bb[1] && lat <= z.bb[3] && inPoly(lng, lat, z.g)) hits.push(z);
  }
  return hits;
}
const fmtR = m => m >= 1000 ? (m/1000).toLocaleString('da-DK')+' km' : Math.round(m)+' m';
const a2Allow = p => { const m = /højst\s*(\d+)\s*m\s*over\s*banekot/i.exec(p.undtagelsesText || ''); return m ? +m[1] : null; };
function zoneText(z){
  const p = z.p;
  if (z.kind === 'poly' && z.key !== 'zn' && p.Farve != null) {
    const band = z.outer ? (z.inner ? fmtR(z.inner).replace(' km','')+'–'+fmtR(z.outer) : '0–'+fmtR(z.outer)) : '';
    const name = clean(p.title) || clean(p.typeId), type = clean(p.typeId);
    const allow = a2Allow(p), elev = isFinite(p.Elevation_meter) && p.Elevation_meter != null ? +p.Elevation_meter : null;
    const ex = clean(p.undtagelsesText), info = clean(p.InfoTekst);
    const notam = safeUrl(p.NOTAMS_url) && /lat=5[4-8]\./.test(p.NOTAMS_url) ? safeUrl(p.NOTAMS_url) : '';
    const rows = [
      ['Type', type], ['Zone', band ? band+' fra '+(clean(p.ICAO) || 'objektet') : ''], ['Paragraf', p.Paragraf ? '§ '+p.Paragraf : ''],
      ['Banehøjde', elev != null ? elev.toFixed(1).replace('.', ',')+' m' : '']
    ].filter(r => r[1]);
    return `<b>${ZNAME[p.Farve]}</b>: ${esc(name)}${band?' · <b>'+esc(band)+'-zone</b>':''}
      <div class="zwarn">${p.Farve == 5 ? 'Opmærksomhed – flyvning tilladt med forsigtighed' : 'Droneflyvning ikke tilladt uden tilladelse'}</div>
      <details class="zdet"${allow!=null?' data-allow="'+allow+'" data-elev="'+(elev ?? '')+'"':''}><summary>${allow!=null?'A2-undtagelse – vis detaljer':'Vis detaljer'}</summary>
        ${ex?`<p>${esc(ex)}</p>`:''}${info?`<p>${esc(info)}</p>`:''}
        <table>${rows.map(r => `<tr><td>${r[0]}</td><td>${esc(r[1])}</td></tr>`).join('')}
        ${allow!=null && elev!=null?`<tr><td>Terræn her</td><td class="zground">henter …</td></tr><tr><td>Maks. højde (A2, vejledende)</td><td class="zmax">–</td></tr>`:''}</table>
        ${allow!=null && elev!=null?`<p class="fine zcalc"></p>`:''}
        <p>${[safeUrl(p.AnsoegningsLink)?`<a href="${esc(safeUrl(p.AnsoegningsLink))}" target="_blank" rel="noopener">Ansøg om tilladelse</a>`:'', notam?`<a href="${esc(notam)}" target="_blank" rel="noopener">NOTAM (Naviair)</a>`:''].filter(Boolean).join(' · ')}</p>
      </details>`;
  }
  if (z.key === 'zn') return `<b>Grøn – ${esc(clean(p.Temanavn))}</b>: ${esc(clean(p['Fuglebeskyttelsesområder_og_Hab']))}${p.Restriktionsperiode_?' · '+esc(clean(p.Restriktionsperiode_)):''} · ${z.active?'<b>aktiv nu</b>':'ikke aktiv nu'}${safeUrl(p.URL)?` · <a href="${esc(safeUrl(p.URL))}" target="_blank" rel="noopener">læs mere</a>`:''}`;
  const extra = [clean(p.ICAO), p.Kommentar ? clean(p.Kommentar) : ''].filter(Boolean).join(' · ');
  return `<b>${ZNAME[p.Farve]}</b>: ${esc(clean(p.title) || clean(p.typeId))}${clean(p.title)&&clean(p.typeId)&&!/^\d+$/.test(clean(p.typeId))?' ('+esc(clean(p.typeId))+')':''}${extra?' · '+esc(extra):''}`;
}

/* ---------- GeoFA (friluftsdata, samme kilde som udinaturen.dk) ---------- */
const GEOFA = 'https://geofa.geodanmark.dk/api/v2/sql/fkg';
const MINZ = 11, CW = 0.25, CH = 0.14, MAXPAR = 4;
const cells = new Map(); // key -> 'loading'|'done'
const seen = {p:new Set(), a:new Set(), l:new Set()};
const fKid = {}; FG.forEach(g => g.kids.forEach(([k]) => { if (typeof k === 'number') fKid[k] = {id:'f'+k, color:g.color, group:g.name}; }));
const aKid = {}; AREAS.forEach(([k,,c]) => { if (typeof k === 'number') aKid[k] = {id:'a'+k, color:c}; });
const rKid = {}; RT.forEach(([k,n,c]) => rKid[k] = {id:'r'+k, color:c});
const loadedAreas = [];
const anyGeofa = () => Object.keys(enabled).some(k => enabled[k] && /^(f|r|a)/.test(k) && !k.startsWith('w_'));
async function q(sql){ const r = await fetch(GEOFA+'?srs=4326&q='+encodeURIComponent(sql)); if (!r.ok) throw new Error(r.status); const j = await r.json(); if (j.success === false) throw new Error(j.message); return j.features || []; }
let geofaQueue = 0;
function geofaLoad(){
  if (!anyGeofa()) return;
  if (map.getZoom() < MINZ) { status('geofa', 'Zoom ind for at se ruter, P-pladser m.m.'); return; }
  status('geofa');
  const b = map.getBounds().pad(0.1), c = map.getCenter(), want = [];
  for (let x = Math.floor(b.getWest()/CW); x <= Math.floor(b.getEast()/CW); x++)
    for (let y = Math.floor(b.getSouth()/CH); y <= Math.floor(b.getNorth()/CH); y++) {
      const key = x+':'+y; if (cells.has(key)) continue;
      want.push({key, x, y, d:Math.hypot((x+0.5)*CW - c.lng, ((y+0.5)*CH - c.lat)*1.8)});
    }
  // nærmeste felter først; felter uden for skærmen droppes fra køen, når kortet flyttes
  pendingCells = want.sort((a, b) => a.d - b.d);
  pumpCells();
}
let pendingCells = []; const retries = new Map();
function pumpCells(){
  while (geofaQueue < MAXPAR && pendingCells.length) {
    const {key, x, y} = pendingCells.shift(); if (cells.has(key)) continue;
    cells.set(key, 'loading'); loadCell(key, x*CW, y*CH, (x+1)*CW, (y+1)*CH);
  }
}
async function loadCell(key, w, s, e, n){
  geofaQueue++; status('gl', 'Henter friluftsdata …');
  const env = `ST_Transform(ST_MakeEnvelope(${w.toFixed(4)},${s.toFixed(4)},${e.toFixed(4)},${n.toFixed(4)},4326),25832)`;
  try {
    const [pts, areas, lines] = await Promise.all([
      q(`SELECT objekt_id id, facil_ty_k k, facil_ty t, navn, beskrivels b, lang_beskr lb, link, ansvar_org o, foto_link1 foto, geometri FROM fkg.t_5800_fac_pkt WHERE off_kode=1 AND geometri && ${env}`),
      q(`SELECT objekt_id id, facil_ty_k k, facil_ty t, navn, beskrivels b, lang_beskr lb, link, ansvar_org o, ST_Simplify(geometri,3) geometri FROM fkg.t_5801_fac_fl WHERE off_kode=1 AND geometri && ${env}`),
      q(`SELECT objekt_id id, rute_ty_k k, rute_ty t, rute_uty u, navn, laengde len, svaerhed sv, beskrivels b, lang_beskr lb, link, gpx_link gpx, folde_link folder, ansvar_org o, ST_Simplify(geometri,8) geometri FROM fkg.t_5802_fac_li WHERE off_kode=1 AND geometri && ${env}`)
    ]);
    pts.forEach(addPoint); areas.forEach(addArea); lines.forEach(addLine);
    cells.set(key, 'done');
  } catch (err) {
    // GeoFA afviser ved spidsbelastning – prøv feltet igen senere (max 3 gange)
    const n = (retries.get(key) || 0) + 1; retries.set(key, n); cells.delete(key);
    if (n <= 3) setTimeout(geofaLoad, 2000*n); else if (n === 4) toast('Nogle friluftsdata kunne ikke hentes – flyt kortet for at prøve igen');
  }
  if (--geofaQueue === 0 && !pendingCells.length) status('gl');
  pumpCells();
}
function addPoint(f){
  const p = f.properties; if (seen.p.has(p.id) || !f.geometry) return; seen.p.add(p.id);
  const kid = fKid[p.k] || {id:'fother', color:'#57534e', group:'Øvrige'};
  const c = f.geometry.type === 'MultiPoint' ? f.geometry.coordinates[0] : f.geometry.coordinates;
  const m = L.circleMarker([c[1], c[0]], {renderer:cvPts, bubblingMouseEvents:false, radius:7, color:'#fff', weight:2, fillColor:kid.color, fillOpacity:1});
  m.bindPopup(() => featurePopup(p, 'Facilitet', [c[1], c[0]]), {maxWidth:320});
  m.addTo(lg(kid.id));
}
function addArea(f){
  const p = f.properties; if (seen.a.has(p.id) || !f.geometry) return; seen.a.add(p.id);
  const kid = aKid[p.k] || {id:'aother', color:'#78716c'};
  L.geoJSON(f, {renderer:cvAreas, interactive:false, style:{color:kid.color, weight:1.5, fillOpacity:0.12}}).addTo(lg(kid.id));
  loadedAreas.push({g:f.geometry, bb:bbox(f.geometry), p, id:kid.id});
}
let halo = null;
function addLine(f){
  const p = f.properties; if (seen.l.has(p.id) || !f.geometry) return; seen.l.add(p.id);
  const kid = rKid[p.k] || {id:'rother', color:'#78716c'};
  const l = L.geoJSON(f, {renderer:cvLines, bubblingMouseEvents:false, style:{color:kid.color, weight:3.5, opacity:0.85}});
  l.bindPopup(() => featurePopup(p, 'Rute', null), {maxWidth:320});
  l.on('popupopen', () => {
    l.setStyle({weight:6, opacity:1}); l.bringToFront();
    if (halo) map.removeLayer(halo); halo = L.geoJSON(f, {pane:'areas', interactive:false, style:{color:'#facc15', weight:16, opacity:0.95, lineCap:'round'}}).addTo(map);
    setTimeout(() => { const b = l.getBounds(); if (!map.getBounds().contains(b)) map.fitBounds(b, {paddingTopLeft:[20, 70], paddingBottomRight:[20, (isMobile() && !$('#sheet').hidden ? $('#sheet').offsetHeight : 0) + 20], maxZoom:15}); }, 60);
  });
  l.on('popupclose', () => { l.setStyle({weight:3.5, opacity:0.85}); if (halo) { map.removeLayer(halo); halo = null; } });
  l.addTo(lg(kid.id));
  // længde-mærkat midt på ruten (vises fra zoom 13)
  const lab = routeLabelPoint(f.geometry);
  if (lab && (p.len || lab.len) >= 200) {
    const len = p.len || lab.len;
    p.len = len;
    const m = L.marker(lab.ll, {icon:L.divIcon({className:'rlab', html:`<span style="border-color:${kid.color}">${esc(fmtLen(len))}</span>`, iconSize:null}), keyboard:false, title:clean(p.navn)});
    m.on('click', () => l.openPopup(lab.ll));
    m.addTo(lg(kid.id));
  }
}
const fmtLen = m => m >= 1000 ? (m/1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ',')+' km' : Math.round(m)+' m';
const hav = (a, b) => { const r = Math.PI/180, dLa = (b[1]-a[1])*r, dLo = (b[0]-a[0])*r; const x = Math.sin(dLa/2)**2 + Math.cos(a[1]*r)*Math.cos(b[1]*r)*Math.sin(dLo/2)**2; return 12742000*Math.asin(Math.sqrt(x)); };
function routeLabelPoint(g){
  const parts = g.type === 'MultiLineString' ? g.coordinates : g.type === 'LineString' ? [g.coordinates] : [];
  let total = 0, best = null, bestLen = -1;
  for (const ln of parts) { let l = 0; for (let i = 1; i < ln.length; i++) l += hav(ln[i-1], ln[i]); total += l; if (l > bestLen) { bestLen = l; best = ln; } }
  if (!best || best.length < 2) return null;
  let acc = 0; const half = bestLen/2;
  for (let i = 1; i < best.length; i++) { const d = hav(best[i-1], best[i]); if (acc + d >= half) { const t = d ? (half-acc)/d : 0; return {ll:[best[i-1][1] + t*(best[i][1]-best[i-1][1]), best[i-1][0] + t*(best[i][0]-best[i-1][0])], len:total}; } acc += d; }
  return {ll:[best[0][1], best[0][0]], len:total};
}
map.on('zoomend', () => map.getContainer().classList.toggle('show-rlab', map.getZoom() >= 13));
map.getContainer().classList.toggle('show-rlab', map.getZoom() >= 13);
// beskrivelser i GeoFA kan være HTML (<p>, <br>, &amp; …) – lav dem om til ren tekst med afsnit
function htmlToText(v){
  if (!v || !/[<&]/.test(v)) return v;
  try {
    const doc = new DOMParser().parseFromString('<div>'+v+'</div>', 'text/html');
    doc.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
    doc.querySelectorAll('p,div,li,h1,h2,h3,h4,tr').forEach(b => b.append('\n'));
    doc.querySelectorAll('li').forEach(b => b.prepend('• '));
    return doc.body.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  } catch { return v.replace(/<[^>]*>/g, ' '); }
}
function featurePopup(p, kind, ll){
  const d = document.createElement('div'); d.className = 'pp';
  const name = clean(p.navn) || clean(p.t);
  const len = p.len ? fmtLen(p.len) : '';
  const desc = htmlToText(clean(p.lb) || clean(p.b));
  // direkte link til samme sted/rute på udinaturen.dk (samme id som i GeoFA)
  const slug = encodeURIComponent((clean(p.t) || 'sted').toLowerCase().replace(/\s+/g, '-'));
  const udn = p.id ? (kind === 'Rute' ? `https://udinaturen.dk/rute/${slug}/?routeid=${encodeURIComponent(p.id)}` : `https://udinaturen.dk/facilitet/${slug}/?id=${encodeURIComponent(p.id)}`) : '';
  const own = safeUrl(p.link) && !/^https?:\/\/(www\.)?udinaturen\.dk\/?$/i.test(safeUrl(p.link)) ? safeUrl(p.link) : '';
  const links = [[udn,'Se på udinaturen.dk'],[own,'Ejers hjemmeside'],[p.gpx,'GPX'],[p.folder,'Folder']].filter(([u]) => safeUrl(u));
  d.innerHTML = `<h4>${esc(name)}</h4>
    ${kind==='Rute'&&len?`<div class="rlen">${esc(len)}</div>`:''}
    <div class="meta">${esc([clean(p.t), clean(p.u), kind==='Rute'?'':len, clean(p.sv)].filter(Boolean).join(' · '))}${p.o?'<br>'+esc(clean(p.o)):''}</div>
    ${safeUrl(p.foto)?`<img src="${esc(safeUrl(p.foto))}" alt="" loading="lazy" onerror="this.remove()">`:''}
    ${desc?`<div class="desc">${esc(desc)}</div>`:''}
    ${links.length?`<div>${links.map(([u,t]) => `<a href="${esc(safeUrl(u))}" target="_blank" rel="noopener">${t}</a>`).join(' · ')}</div>`:''}
    <div class="acts"></div>`;
  const acts = d.querySelector('.acts');
  const at = () => ll || (map._popup && map._popup.getLatLng());
  if (kind !== 'Rute') { const a = at(); if (a) acts.append(tourBtn(a.lat ?? a[0], a.lng ?? a[1], name)); }
  acts.append(btn('Markér her', 'btn ghost', () => { const a = at(); map.closePopup(); setTemp(a.lat, a.lng, name); }));
  { const a = ll ? {lat:ll[0] ?? ll.lat, lng:ll[1] ?? ll.lng} : at(); if (a) acts.append(navLink(a.lat, a.lng, name)); }
  return d;
}
function btn(text, cls, fn){ const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = text; b.addEventListener('click', fn); return b; }
function link(text, href, cls='btn ghost', newTab=true){ const a = document.createElement('a'); a.className = cls; a.textContent = text; a.href = href; if (newTab) { a.target = '_blank'; a.rel = 'noopener'; } return a; }
// rutevejledning: iPhone/iPad → Kort-appen direkte, Android → Google Maps, PC → Apple Maps i browseren
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(navigator.userAgent);
function navLink(lat, lng, name){
  const c = lat.toFixed(6)+','+lng.toFixed(6);
  if (isIOS) return link('Rute i Kort', `maps://?daddr=${c}&dirflg=d`, 'btn ghost', false);
  if (isAndroid) return link('Rute i Google Maps', `https://www.google.com/maps/dir/?api=1&destination=${c}`, 'btn ghost', false);
  return link('Apple Maps', `https://maps.apple.com/?daddr=${c}&dirflg=d${name?'&q='+encodeURIComponent(name):''}`);
}
map.on('moveend', geofaLoad);

/* ---------- punktinfo (midlertidig markering / position / gemt sted) ---------- */
const appleUrl = (lat, lng, name) => `https://maps.apple.com/?daddr=${lat.toFixed(6)},${lng.toFixed(6)}&dirflg=d${name?'&q='+encodeURIComponent(name):''}`;
const zoneMapUrl = (lat, lng) => `https://www.arcgis.com/apps/mapviewer/index.html?webmap=4d73b79535104a509575e50cd7b30244&center=${lng.toFixed(6)},${lat.toFixed(6)}&level=15&marker=${lng.toFixed(6)},${lat.toFixed(6)}`;
const fmt = (lat, lng) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
const addrCache = new Map();
async function reverse(lat, lng){
  const k = lat.toFixed(5)+','+lng.toFixed(5); if (addrCache.has(k)) return addrCache.get(k);
  let s = '';
  try {
    if (!s) {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=jsonv2&accept-language=da&zoom=17`);
      const j = await r.json(); const a = j.address || {};
      const road = [a.road || a.path || a.footway || a.track, a.house_number].filter(Boolean).join(' ');
      const town = [a.postcode, a.village || a.town || a.city || a.hamlet || a.municipality].filter(Boolean).join(' ');
      s = [road, town].filter(Boolean).join(', ') || j.display_name || '';
    }
  } catch {}
  addrCache.set(k, s); return s;
}
function pointPopup({lat, lng, title, sub, place, onSave, onRemove}){
  const d = document.createElement('div'); d.className = 'pp';
  d.innerHTML = `<h4>${esc(title)}</h4>${sub?`<div class="meta">${sub}</div>`:''}
    ${place&&place.note?`<div class="note">${esc(place.note)}</div>`:''}
    <div class="addr">${place&&place.addr?esc(place.addr):'<span class="fine">Finder adresse …</span>'}</div>
    <div class="co"><span>${fmt(lat, lng)}</span></div>
    <div class="fine elev">Terrænhøjde: henter …</div>
    <div class="zones"><span class="fine">Tjekker dronezoner …</span></div>
    <div class="acts"></div>`;
  d.querySelector('.co').append(btn('Kopiér', 'btn ghost sm', () => copy(fmt(lat, lng))));
  const acts = d.querySelector('.acts');
  acts.append(link('Dronezonekort', zoneMapUrl(lat, lng)));
  acts.append(navLink(lat, lng, place && place.name));
  if (onSave) acts.append(btn(place ? 'Rediger' : 'Gem', 'btn', onSave));
  if (!/^Stop \d+:/.test(title)) acts.append(tourBtn(lat, lng, place ? place.name : (title === 'Midlertidig markering' || title === 'Din position' ? '' : title)));
  if (onRemove) acts.append(btn(place ? 'Slet' : 'Fjern', place ? 'btn danger' : 'btn ghost', onRemove));
  if (!(place && place.addr)) reverse(lat, lng).then(a => { d.querySelector('.addr').textContent = a || 'Ingen adresse fundet'; if (place && a && !place.addr) { place.addr = a; } });
  fillZones(d, lat, lng);
  groundElev(lat, lng).then(g => {
    d.querySelector('.elev').textContent = g == null ? 'Terrænhøjde: ukendt' : 'Terrænhøjde: ca. '+g.toFixed(0)+' m over havet (vejledende)';
  });
  return d;
}
async function fillZones(d, lat, lng){
  const box = d.querySelector('.zones');
  if (!zoneData) await loadZones();
  const hits = zonesAt(lat, lng) || [];
  const areas = loadedAreas.filter(a => lng >= a.bb[0] && lng <= a.bb[2] && lat >= a.bb[1] && lat <= a.bb[3] && inPoly(lng, lat, a.g));
  let html = hits.length
    ? hits.map(z => `<div><i style="background:${ZC[z.key]}"></i><span>${zoneText(z)}</span></div>`).join('')
    : `<div><i style="background:#9ca3af"></i><span>Ingen dronezone her ifølge Trafikstyrelsens data${zoneData?' ('+new Date(zoneData.t).toLocaleDateString('da-DK')+')':''}. Tjek altid NOTAM før flyvning.</span></div>`;
  html += '';
  html += areas.map(a => `<div><i style="background:${(aKid[a.p.k]||{}).color||'#78716c'}"></i><span><b>${esc(clean(a.p.t))}</b>${clean(a.p.navn)?': '+esc(clean(a.p.navn)):''}</span></div>`).join('');
  box.innerHTML = html;
  const calc = [...box.querySelectorAll('.zdet[data-allow][data-elev]')].filter(d => d.dataset.elev !== '');
  calc.forEach(d => { d.dataset.lat = lat; d.dataset.lng = lng; });
  if (calc.length) groundElev(lat, lng).then(g => calc.forEach(d => {
    const allow = +d.dataset.allow, elev = +d.dataset.elev, top = elev + allow;
    const gEl = d.querySelector('.zground'), mEl = d.querySelector('.zmax'), cEl = d.querySelector('.zcalc');
    if (g == null) { gEl.textContent = 'ukendt'; mEl.textContent = 'kan ikke beregnes'; return; }
    const max = Math.min(120, top - g);
    gEl.textContent = 'ca. '+g.toFixed(0)+' m';
    mEl.innerHTML = max <= 0 ? '<b class="no">0 m – terrænet er over grænsen</b>' : '<b>ca. '+Math.floor(max)+' m over terræn</b>';
    cEl.innerHTML = `${elev.toFixed(1).replace('.', ',')} m (banehøjde) + ${allow} m − ${g.toFixed(0)} m (terræn) = ${(top-g).toFixed(0)} m${top-g > 120 ? ', begrænset af 120 m-reglen' : ''}. <b>Vejledende beregning.</b> Terrænhøjden er et gennemsnit for det stiplede felt på kortet (ca. 90 × 90 m) og kan afvige nogle meter i bakket terræn. Vurder selv højden på stedet.`;
  }));
  if (CFG.wmsLayers.some(w => w.probe)) {
    const info = await wmsInfo(lat, lng);
    box.insertAdjacentHTML('beforeend', info.map(i => `<div><i style="background:${i.hit?i.color:'#d1d5db'}"></i><span>${esc(i.name)}: ${i.hit===null?'kunne ikke tjekkes':i.hit?'<b>ja</b>':'nej'}</span></div>`).join(''));
  }
}

// når detaljer foldes ud/ind i en popup, så tilpas placering
document.addEventListener('toggle', e => {
  const t = e.target; if (!t.closest) return;
  // det stiplede højdefelt vises kun, mens A2-detaljerne er foldet ud
  if (t.matches('.zdet[data-lat]')) { if (t.open) showElevCell(+t.dataset.lat, +t.dataset.lng); else if (elevCell) { map.removeLayer(elevCell); elevCell = null; } }
  if (t.closest('.leaflet-popup') && map._popup) map._popup.update();
}, true);

/* terrænhøjde (Copernicus DEM via Open-Meteo, ca. 90 m opløsning) */
const elevCache = new Map();
// Copernicus GLO-90: 3" i nord-syd, 4,5" i øst-vest mellem 50° og 60° N
let elevCell = null;
function showElevCell(lat, lng){
  const dy = 3/3600, dx = (Math.abs(lat) >= 50 && Math.abs(lat) < 60 ? 4.5 : 3)/3600;
  const cy = Math.round(lat/dy)*dy, cx = Math.round(lng/dx)*dx;
  if (elevCell) map.removeLayer(elevCell);
  elevCell = L.rectangle([[cy-dy/2, cx-dx/2], [cy+dy/2, cx+dx/2]], {pane:'pts', interactive:false, color:'#e4572e', weight:2, dashArray:'5 4', fill:true, fillOpacity:0.08}).addTo(map);
}
map.on('popupclose', () => { if (elevCell) { map.removeLayer(elevCell); elevCell = null; } });
async function groundElev(lat, lng){
  const k = lat.toFixed(4)+','+lng.toFixed(4); if (elevCache.has(k)) return elevCache.get(k);
  let v = null;
  try { const j = await (await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(5)}&longitude=${lng.toFixed(5)}`)).json(); v = Array.isArray(j.elevation) && isFinite(j.elevation[0]) ? +j.elevation[0] : null; } catch {}
  elevCache.set(k, v); return v;
}

/* midlertidig markering */
const pinSvg = (cols, big) => { const w = big?34:30, h = big?46:40; const id = 'g'+Math.random().toString(36).slice(2,8); const stops = cols.map((c,i) => `<stop offset="${i/cols.length}" stop-color="${c}"/><stop offset="${(i+1)/cols.length}" stop-color="${c}"/>`).join('');
  return `<svg width="${w}" height="${h}" viewBox="0 0 30 40"><defs><linearGradient id="${id}" x1="0" x2="1">${stops}</linearGradient></defs><path d="M15 39s12-13.4 12-23A12 12 0 0 0 3 16c0 9.6 12 23 12 23Z" fill="url(#${id})" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15.5" r="4.5" fill="#fff"/></svg>`; };
let temp = null;
function setTemp(lat, lng, title){
  clearTemp();
  temp = L.marker([lat, lng], {draggable:true, zIndexOffset:1000, icon:L.divIcon({className:'tmp-pin', html:pinSvg(['#e4572e'], true), iconSize:[34,46], iconAnchor:[17,45], popupAnchor:[0,-40]})}).addTo(map);
  const open = () => { const ll = temp.getLatLng(); temp.bindPopup(pointPopup({lat:ll.lat, lng:ll.lng, title:title||'Midlertidig markering', sub:'Træk for at flytte · gemmes ikke før du trykker Gem',
    onSave:() => openSave({lat:ll.lat, lng:ll.lng, name:title||''}), onRemove:clearTemp}), {maxWidth:330}).openPopup(); };
  temp.on('dragend', open); open();
}
function clearTemp(){ if (temp) { map.removeLayer(temp); temp = null; } }
let skipClick = false;
map.on('preclick', () => { skipClick = !!(map._popup && map.hasLayer(map._popup)); });
map.on('click', e => { if (skipClick) { skipClick = false; return; } setTemp(e.latlng.lat, e.latlng.lng); });

/* GPS */
let me = null, meAcc = null, watching = false, firstFix = false;
$('#bLocate').addEventListener('click', () => {
  if (!watching) { watching = true; firstFix = true; $('#bLocate').classList.add('on'); map.locate({watch:true, enableHighAccuracy:true, maximumAge:5000}); status('gps', 'Finder din position …'); }
  else if (me) map.setView(me.getLatLng(), Math.max(map.getZoom(), 15));
});
map.on('locationfound', e => {
  status('gps');
  if (!me) {
    meAcc = L.circle(e.latlng, {radius:e.accuracy, interactive:false, color:'#1a73e8', weight:1, fillOpacity:0.1}).addTo(map);
    me = L.marker(e.latlng, {zIndexOffset:900, icon:L.divIcon({className:'', html:'<div class="me-dot"></div>', iconSize:[18,18], iconAnchor:[9,9]})}).addTo(map);
    me.on('click', () => { const ll = me.getLatLng(); me.bindPopup(pointPopup({lat:ll.lat, lng:ll.lng, title:'Din position', sub:'Nøjagtighed ±'+Math.round(meAcc.getRadius())+' m', onSave:() => openSave({lat:ll.lat, lng:ll.lng, name:''})}), {maxWidth:330}).openPopup(); });
  } else { me.setLatLng(e.latlng); meAcc.setLatLng(e.latlng).setRadius(e.accuracy); }
  if (firstFix) { firstFix = false; map.setView(e.latlng, Math.max(map.getZoom(), 15)); }
});
map.on('locationerror', e => { status('gps'); watching = false; $('#bLocate').classList.remove('on'); toast('Position ikke tilgængelig: '+e.message); });

/* ---------- mine steder ---------- */
let data = LS.get('data', {cats:[], places:[]});
const saveLocal = () => LS.set('data', data);
const liveCats = () => data.cats.filter(c => !c.deleted).sort((a, b) => a.name.localeCompare(b.name, 'da'));
const livePlaces = () => data.places.filter(p => !p.deleted);
const catById = id => data.cats.find(c => c.id === id && !c.deleted);
let showCats = LS.get('showCats', null); // null = alle
let showPlaces = LS.get('showPlaces', true);
const placeLayer = L.layerGroup().addTo(map);
function catVisible(id){ return showCats == null || showCats.includes(id); }
function placeVisible(p){ const cs = (p.cats||[]).filter(catById); return showPlaces && (cs.length ? cs.some(catVisible) : catVisible('_none')); }
function drawPlaces(){
  placeLayer.clearLayers();
  livePlaces().filter(placeVisible).forEach(p => {
    const cols = (p.cats||[]).map(catById).filter(Boolean).map(c => c.color);
    const m = L.marker([p.lat, p.lng], {icon:L.divIcon({className:'pl-pin', html:pinSvg(cols.length?cols.slice(0,4):['#173d2b']), iconSize:[30,40], iconAnchor:[15,39], popupAnchor:[0,-34]})});
    m.bindPopup(() => pointPopup({lat:p.lat, lng:p.lng, title:p.name, place:p,
      sub:(p.cats||[]).map(catById).filter(Boolean).map(c => `<span class="chip"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>`).join(''),
      onSave:() => openSave(p), onRemove:() => delPlace(p)}), {maxWidth:330});
    m._pid = p.id; m.addTo(placeLayer);
  });
  renderPlacesTab();
}
function renderPlacesTab(){
  const cats = liveCats();
  const cnt = id => livePlaces().filter(p => id === '_none' ? !(p.cats||[]).some(catById) : (p.cats||[]).includes(id)).length;
  $('#catFilter').innerHTML = `<label class="row"><input type="checkbox" id="showAll"${showPlaces?' checked':''}> <b>Vis mine steder på kortet</b></label>` +
    cats.map(c => `<div class="catrow"><label class="row"><input type="checkbox" data-cat="${c.id}"${catVisible(c.id)?' checked':''}><span class="sw" style="background:${esc(c.color)}"></span>${esc(c.name)} <small class="fine">(${cnt(c.id)})</small></label><button type="button" data-edit="${c.id}" aria-label="Rediger kategori">✎</button></div>`).join('') +
    `<label class="row"><input type="checkbox" data-cat="_none"${catVisible('_none')?' checked':''}><span class="sw" style="background:#173d2b"></span>Uden kategori <small class="fine">(${cnt('_none')})</small></label>`;
  const list = livePlaces().slice().sort((a, b) => a.name.localeCompare(b.name, 'da'));
  $('#placeCount').textContent = '('+list.length+')';
  $('#placeList').innerHTML = list.length ? list.map(p => `<div class="place" data-id="${p.id}"><div class="dots">${((p.cats||[]).map(catById).filter(Boolean).map(c => `<span class="dot" style="background:${esc(c.color)}"></span>`).join('')) || '<span class="dot" style="background:#173d2b"></span>'}</div><div><b>${esc(p.name)}</b><small>${esc(p.addr || fmt(p.lat, p.lng))}</small></div></div>`).join('')
    : '<p class="fine">Ingen gemte steder endnu. Tryk på kortet eller på din position for at sætte en markering.</p>';
}
$('#catFilter').addEventListener('change', e => {
  if (e.target.id === 'showAll') { showPlaces = e.target.checked; LS.set('showPlaces', showPlaces); }
  else if (e.target.dataset.cat) {
    const all = [...liveCats().map(c => c.id), '_none'];
    if (showCats == null) showCats = all.slice();
    showCats = e.target.checked ? [...new Set([...showCats, e.target.dataset.cat])] : showCats.filter(x => x !== e.target.dataset.cat);
    if (all.every(id => showCats.includes(id))) showCats = null;
    LS.set('showCats', showCats);
  }
  drawPlaces();
});
$('#catFilter').addEventListener('click', e => { const b = e.target.closest('[data-edit]'); if (b) editCat(b.dataset.edit); });
$('#placeList').addEventListener('click', e => {
  const r = e.target.closest('.place'); if (!r) return;
  const p = data.places.find(x => x.id === r.dataset.id); if (!p) return;
  if (!placeVisible(p)) { showPlaces = true; if (showCats) { showCats = null; LS.set('showCats', null); } LS.set('showPlaces', true); drawPlaces(); }
  if (innerWidth < 700) hidePanel();
  map.setView([p.lat, p.lng], Math.max(map.getZoom(), 15));
  placeLayer.eachLayer(m => { if (m._pid === p.id) m.openPopup(); });
});

/* gem-dialog */
let editing = null, pendingCats = new Set();
function openSave(src){
  map.closePopup();
  const existing = src.id ? src : null;
  editing = existing ? existing : {lat:src.lat, lng:src.lng};
  $('#dlgTitle').textContent = existing ? 'Rediger sted' : 'Gem markering';
  $('#fName').value = existing ? existing.name : (src.name || '');
  $('#fNote').value = existing ? (existing.note || '') : '';
  pendingCats = new Set(existing ? (existing.cats || []).filter(catById) : (LS.get('lastCats', []).filter(catById)));
  $('#fCoord').textContent = fmt(editing.lat, editing.lng);
  renderCatChoices();
  $('#dlg').showModal();
  if (!existing && !$('#fName').value) reverse(editing.lat, editing.lng).then(a => { if (!$('#fName').value && a) $('#fName').placeholder = a; });
}
function renderCatChoices(){
  const cats = liveCats();
  $('#fCats').innerHTML = cats.length ? cats.map(c => `<label><input type="checkbox" value="${c.id}"${pendingCats.has(c.id)?' checked':''}><span class="sw" style="background:${esc(c.color)}"></span>${esc(c.name)}</label>`).join('') : '<span class="fine">Ingen kategorier endnu – opret en herunder.</span>';
}
$('#fCats').addEventListener('change', e => { e.target.checked ? pendingCats.add(e.target.value) : pendingCats.delete(e.target.value); });
const PALETTE = ['#e4572e','#2e86de','#2a9d55','#9333ea','#f18f01','#0e7490','#c2185b','#57534e'];
$('#ncColor').value = PALETTE[liveCats().length % PALETTE.length];
$('#ncAdd').addEventListener('click', () => {
  const name = clean($('#ncName').value); if (!name) return $('#ncName').focus();
  let c = liveCats().find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!c) { c = {id:uid(), name, color:$('#ncColor').value, updated_at:now(), _dirty:1}; data.cats.push(c); saveLocal(); queueSync(); }
  pendingCats.add(c.id); $('#ncName').value = ''; $('#ncColor').value = PALETTE[liveCats().length % PALETTE.length];
  renderCatChoices(); renderPlacesTab();
});
$('#ncName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#ncAdd').click(); } });
$('#fCancel').addEventListener('click', () => $('#dlg').close());
$('#saveForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = clean($('#fName').value) || clean($('#fName').placeholder) || 'Uden navn';
  const cats = [...pendingCats].filter(catById);
  if (editing.id) Object.assign(editing, {name, note:clean($('#fNote').value), cats, updated_at:now(), _dirty:1});
  else {
    const p = {id:uid(), name, note:clean($('#fNote').value), lat:+editing.lat.toFixed(6), lng:+editing.lng.toFixed(6), cats, addr:addrCache.get(editing.lat.toFixed(5)+','+editing.lng.toFixed(5)) || '', updated_at:now(), _dirty:1};
    data.places.push(p); clearTemp();
    if (!p.addr) reverse(p.lat, p.lng).then(a => { if (a) { p.addr = a; p.updated_at = now(); p._dirty = 1; saveLocal(); renderPlacesTab(); queueSync(); } });
  }
  LS.set('lastCats', cats);
  // sørg for at det nye sted er synligt
  if (showCats && cats.length && !cats.some(catVisible)) { showCats = [...showCats, ...cats]; LS.set('showCats', showCats); }
  saveLocal(); $('#dlg').close(); drawPlaces(); queueSync(); toast('Gemt');
});
function delPlace(p){
  map.closePopup();
  const undo = {...p};
  p.deleted = true; p.updated_at = now(); p._dirty = 1; saveLocal(); drawPlaces(); queueSync();
  const t = $('#toast'); t.innerHTML = ''; t.append('Sted slettet ', btn('Fortryd', 'link', () => { Object.assign(p, undo, {deleted:false, updated_at:now(), _dirty:1}); saveLocal(); drawPlaces(); queueSync(); t.hidden = true; }));
  t.querySelector('button').style.color = '#9fe3b9'; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 5000);
}
/* kategori-redigering */
let catEditing = null;
function editCat(id){ catEditing = catById(id); if (!catEditing) return; $('#ceName').value = catEditing.name; $('#ceColor').value = catEditing.color; $('#catDlg').showModal(); }
$('#ceCancel').addEventListener('click', () => $('#catDlg').close());
$('#catForm').addEventListener('submit', e => { e.preventDefault(); Object.assign(catEditing, {name:clean($('#ceName').value) || catEditing.name, color:$('#ceColor').value, updated_at:now(), _dirty:1}); saveLocal(); $('#catDlg').close(); drawPlaces(); queueSync(); });
$('#ceDel').addEventListener('click', () => {
  const n = livePlaces().filter(p => (p.cats||[]).includes(catEditing.id)).length;
  if ($('#ceDel').dataset.armed !== '1') { $('#ceDel').dataset.armed = '1'; $('#ceDel').textContent = n ? `Slet (fjernes fra ${n} steder)` : 'Bekræft sletning'; return; }
  $('#ceDel').dataset.armed = ''; $('#ceDel').textContent = 'Slet';
  catEditing.deleted = true; catEditing.updated_at = now(); catEditing._dirty = 1;
  livePlaces().forEach(p => { if ((p.cats||[]).includes(catEditing.id)) { p.cats = p.cats.filter(x => x !== catEditing.id); p.updated_at = now(); p._dirty = 1; } });
  saveLocal(); $('#catDlg').close(); drawPlaces(); queueSync();
});
$('#catDlg').addEventListener('close', () => { $('#ceDel').dataset.armed = ''; $('#ceDel').textContent = 'Slet'; });

/* eksport / import */
$('#bExport').addEventListener('click', () => {
  const out = {app:'naturkort', exported:now(), cats:data.cats.map(strip), places:data.places.map(strip)};
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], {type:'application/json'}));
  a.download = 'naturkort-'+new Date().toLocaleDateString('sv')+'.json'; document.body.append(a); a.click(); a.remove();
});
$('#fImport').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const j = JSON.parse(await f.text()); const n = merge(j.cats||[], j.places||[], true); saveLocal(); drawPlaces(); queueSync(); toast(n+' elementer importeret'); }
  catch { toast('Filen kunne ikke læses'); }
  e.target.value = '';
});
function strip(o){ const {_dirty, ...r} = o; return r; }
function merge(cats, places, markDirty){
  let n = 0;
  const one = (arr, item) => {
    const i = arr.findIndex(x => x.id === item.id);
    if (i < 0) { arr.push(markDirty ? {...item, _dirty:1} : item); n++; }
    else if (new Date(item.updated_at) > new Date(arr[i].updated_at)) { arr[i] = markDirty ? {...item, _dirty:1} : item; n++; }
  };
  cats.forEach(c => one(data.cats, c)); places.forEach(p => one(data.places, p));
  return n;
}

/* ---------- synk (Supabase) ---------- */
let sb = null, session = null, syncT = null, syncing = false, lastSync = LS.get('lastSync', null);
if (CFG.supabaseUrl && CFG.supabaseKey && window.supabase) {
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {auth:{persistSession:true, autoRefreshToken:true}});
  sb.auth.getSession().then(({data:d}) => { session = d.session; renderSync(); renderUser(); if (session) sync(); else maybeAskLogin(); });
  sb.auth.onAuthStateChange((_e, s) => { const was = !!session; session = s; renderSync(); renderUser(); if (s && !was) { sync(); if ($('#loginDlg').open) $('#loginDlg').close(); } });
}
/* login-boks ved start og initialer på brugerknappen */
function initialsOf(email){
  const local = (email || '').split('@')[0].replace(/\d+/g, ' ');
  const parts = local.split(/[._\-\s]+/).filter(Boolean);
  const ini = parts.length >= 2 ? parts[0][0] + parts[1][0] : (parts[0] || email || '?').slice(0, 2);
  return ini.toUpperCase();
}
function renderUser(){
  const on = !!session, el = $('#initials');
  el.hidden = !on; $('#userIcon').style.display = on ? 'none' : '';
  if (on) el.textContent = initialsOf(session.user.email);
  $('#bPlaces').title = on ? 'Mine steder · '+session.user.email : 'Mine steder (ikke logget ind)';
  $('#bPlaces').classList.toggle('user', on);
}
function maybeAskLogin(){
  const skipped = LS.get('loginSkipped', 0);
  if (Date.now() - skipped < 30*864e5) return;
  setTimeout(() => { if (!session && !$('#dlg').open) $('#loginDlg').showModal(); }, 600);
}
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#dMsg').textContent = 'Logger ind …';
  const {error} = await sb.auth.signInWithPassword({email:$('#dEmail').value, password:$('#dPw').value});
  $('#dMsg').textContent = error ? 'Login fejlede: '+(error.message === 'Invalid login credentials' ? 'forkert e-mail eller adgangskode' : error.message) : '';
});
$('#dNew').addEventListener('click', async () => {
  if (!$('#loginForm').reportValidity()) return;
  const {error, data:d} = await sb.auth.signUp({email:$('#dEmail').value, password:$('#dPw').value, options:{emailRedirectTo:location.origin+location.pathname}});
  $('#dMsg').textContent = error ? 'Fejl: '+error.message : d.session ? '' : 'Tjek din mail og klik på linket for at bekræfte kontoen. Log derefter ind her.';
});
$('#dSkip').addEventListener('click', () => { LS.set('loginSkipped', Date.now()); $('#loginDlg').close(); toast('Dine steder gemmes kun på denne enhed. Du kan logge ind under Mine steder.'); });

function renderSync(){
  const box = $('#sync');
  if (!sb) { box.innerHTML = '<b>Gemmes kun på denne enhed.</b><br><span class="fine">Synk mellem telefon og PC slås til, når Supabase er sat op i config.js.</span>'; return; }
  if (!session) {
    box.innerHTML = `<b>Log ind for at synkronisere</b><span class="fine"> – dine steder deles mellem dine enheder.</span>
      <form id="login"><input type="email" id="lEmail" placeholder="E-mail" autocomplete="username" required><input type="password" id="lPw" placeholder="Adgangskode" autocomplete="current-password" required minlength="6">
      <div class="r"><button class="btn sm">Log ind</button><button type="button" id="lNew" class="btn ghost sm">Opret konto</button></div></form>`;
    $('#login').addEventListener('submit', async e => { e.preventDefault(); const {error} = await sb.auth.signInWithPassword({email:$('#lEmail').value, password:$('#lPw').value}); if (error) toast('Login fejlede: '+error.message); });
    $('#lNew').addEventListener('click', async () => { if (!$('#login').reportValidity()) return; const {error, data:d} = await sb.auth.signUp({email:$('#lEmail').value, password:$('#lPw').value, options:{emailRedirectTo:location.origin+location.pathname}}); toast(error ? 'Fejl: '+error.message : d.session ? 'Konto oprettet' : 'Tjek din mail for at bekræfte kontoen'); });
    return;
  }
  box.innerHTML = `<b>Synk slået til</b> <span class="fine">· ${esc(session.user.email)}</span><br><span class="fine" id="syncState">${lastSync?'Sidst synkroniseret '+new Date(lastSync).toLocaleString('da-DK'):'Ikke synkroniseret endnu'}</span>
    <div class="r" style="margin-top:6px"><button type="button" id="sNow" class="btn ghost sm">Synkronisér nu</button><button type="button" id="sOut" class="btn ghost sm">Log ud</button></div>`;
  $('#sNow').addEventListener('click', () => sync(true));
  $('#sOut').addEventListener('click', () => sb.auth.signOut());
}
function queueSync(){ if (!sb || !session) return; clearTimeout(syncT); syncT = setTimeout(sync, 1200); }
const CAT_COLS = ['id','name','color','updated_at','deleted'];
const PL_COLS = ['id','name','note','lat','lng','cats','addr','updated_at','deleted'];
const pick = (o, cols) => Object.fromEntries(cols.map(c => [c, c === 'deleted' ? !!o[c] : o[c] ?? null]));
async function sync(manual){
  if (!sb || !session || syncing) return; syncing = true;
  const st = $('#syncState'); if (st) st.textContent = 'Synkroniserer …';
  try {
    const [rc, rp] = await Promise.all([sb.from('nk_categories').select(CAT_COLS.join(',')), sb.from('nk_places').select(PL_COLS.join(','))]);
    if (rc.error || rp.error) throw rc.error || rp.error;
    merge(rc.data || [], (rp.data || []).map(p => ({...p, cats:p.cats || []})), false);
    const dc = data.cats.filter(c => c._dirty), dp = data.places.filter(p => p._dirty);
    if (dc.length) { const {error} = await sb.from('nk_categories').upsert(dc.map(c => pick(c, CAT_COLS))); if (error) throw error; dc.forEach(c => delete c._dirty); }
    if (dp.length) { const {error} = await sb.from('nk_places').upsert(dp.map(p => pick(p, PL_COLS))); if (error) throw error; dp.forEach(p => delete p._dirty); }
    try {
      const rt = await sb.from('nk_settings').select('tour,tour_at').maybeSingle();
      if (!rt.error) {
        const r = rt.data, lt = tour.updated_at ? new Date(tour.updated_at) : new Date(0);
        if (r && r.tour && new Date(r.tour_at) > lt && !tourDirty) { tour = r.tour; LS.set('tour', tour); drawTour(); renderTour(); }
        else if (tourDirty) { const up = await sb.from('nk_settings').upsert({user_id:session.user.id, tour, tour_at:tour.updated_at || now()}); if (!up.error) tourDirty = false; }
      }
      const rs = await sb.from('nk_settings').select('df_token,df_token_at').maybeSingle();
      if (!rs.error) {
        const r = rs.data;
        const localAt = dfTok && dfTok.at ? new Date(dfTok.at) : new Date(0);
        if (r && r.df_token && new Date(r.df_token_at) > localAt && !tokDirty) { if (r.df_token !== tok()) setToken(r.df_token, r.df_token_at, true); }
        else if (tokDirty || (dfTok && (!r || new Date(r.df_token_at || 0) < localAt))) {
          const up = await sb.from('nk_settings').upsert({user_id:session.user.id, df_token:tok() || null, df_token_at:dfTok ? dfTok.at : now()});
          if (!up.error) tokDirty = false;
        }
      }
    } catch {}
    lastSync = now(); LS.set('lastSync', lastSync); saveLocal(); drawPlaces();
    if (manual) toast('Synkroniseret');
  } catch (e) { toast('Synk fejlede: '+(e.message || e)); }
  syncing = false; renderSync();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
addEventListener('online', () => sync());

/* ---------- mobil: popups som bundpanel ---------- */
const isMobile = () => innerWidth < 700;
const sheet = $('#sheet'), sheetBody = $('#sheetBody');
function syncMobile(){ document.body.classList.toggle('mobile', isMobile()); L.Popup.prototype.options.autoPan = !isMobile(); }
syncMobile(); addEventListener('resize', syncMobile);
map.on('popupopen', e => {
  if (!isMobile()) return;
  hidePanel();
  const src = e.popup._contentNode; sheetBody.replaceChildren(...src.childNodes);
  sheet.hidden = false; sheet.scrollTop = 0;
  // flyt kortet så punktet ligger synligt over panelet
  requestAnimationFrame(() => {
    const pt = map.latLngToContainerPoint(e.popup.getLatLng()), h = sheet.offsetHeight, H = map.getSize().y;
    const target = Math.max(90, (H - h) * 0.55);
    if (pt.y > H - h - 30 || pt.y < 80) map.panBy([0, pt.y - target], {animate:true});
  });
});
map.on('popupclose', () => { if (isMobile()) { sheet.hidden = true; sheetBody.replaceChildren(); } });
$('#sheetClose').addEventListener('click', () => map.closePopup());
L.DomEvent.disableClickPropagation(sheet); L.DomEvent.disableScrollPropagation(sheet);

/* ---------- tur: flere stop, bedste rækkefølge, ét stop ad gangen ---------- */
let tour = LS.get('tour', null) || {stops:[], next:0, fromMe:false, updated_at:null};
let tourDirty = false;
const tourLayer = L.layerGroup().addTo(map);
const dist2 = (a, b) => map.distance([a.lat, a.lng], [b.lat, b.lng]);
const fmtD = m => m >= 1000 ? (m/1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ',')+' km' : Math.round(m)+' m';
function saveTour(local){ tour.updated_at = now(); LS.set('tour', tour); if (!local) { tourDirty = true; queueSync(); } drawTour(); renderTour(); }
function inTour(lat, lng){ return tour.stops.findIndex(s => Math.abs(s.lat-lat) < 2e-5 && Math.abs(s.lng-lng) < 2e-5); }
function addToTour(lat, lng, name){
  if (inTour(lat, lng) >= 0) return toast('Stedet er allerede på turen');
  const stop = {id:uid(), name:clean(name) || addrCache.get(lat.toFixed(5)+','+lng.toFixed(5)) || fmt(lat, lng), lat:+lat.toFixed(6), lng:+lng.toFixed(6)};
  tour.stops.push(stop);
  if (temp) { const t = temp.getLatLng(); if (Math.abs(t.lat-lat) < 2e-5 && Math.abs(t.lng-lng) < 2e-5) clearTemp(); }
  map.closePopup(); saveTour(); toast(`Tilføjet som stop ${tour.stops.length} – se fanen Tur`);
  // ingen navn? brug adressen
  if (!clean(name) && stop.name === fmt(lat, lng)) reverse(lat, lng).then(a => { if (a) { stop.name = a; saveTour(); } });
}
function tourBtn(lat, lng, name){ const i = inTour(lat, lng); return btn(i >= 0 ? `Stop ${i+1} på turen` : '+ Tur', 'btn ghost', () => i >= 0 ? showPanel('tour') : addToTour(lat, lng, name)); }

/* bedste rækkefølge i fugleflugt: præcis for få stop, ellers nærmeste nabo + 2-opt. Start ligger fast. */
function bestOrder(stops, start){
  const pts = start ? [start, ...stops] : stops.slice(), n = pts.length;
  if (n < 3) return stops;
  const D = pts.map(a => pts.map(b => dist2(a, b)));
  const len = r => { let s = 0; for (let i = 1; i < r.length; i++) s += D[r[i-1]][r[i]]; return s; };
  let best;
  if (n <= 9) { // alle rækkefølger (højst 8! = 40.320)
    const rest = [...Array(n).keys()].slice(1); let bl = Infinity;
    const perm = (pre, left) => { if (!left.length) { const r = [0, ...pre], l = len(r); if (l < bl) { bl = l; best = r; } return; } for (let i = 0; i < left.length; i++) perm([...pre, left[i]], left.filter((_, j) => j !== i)); };
    perm([], rest);
  } else {
    best = [0]; const left = new Set([...Array(n).keys()].slice(1));
    while (left.size) { const last = best[best.length-1]; let bj = null, bd = Infinity; for (const j of left) if (D[last][j] < bd) { bd = D[last][j]; bj = j; } best.push(bj); left.delete(bj); }
    let imp = true;
    while (imp) { imp = false; for (let i = 1; i < n-1; i++) for (let k = i+1; k < n; k++) { const c = best.slice(0, i).concat(best.slice(i, k+1).reverse(), best.slice(k+1)); if (len(c) < len(best) - 0.5) { best = c; imp = true; } } }
  }
  const order = start ? best.slice(1).map(i => i-1) : best;
  return order.map(i => stops[i]);
}
const tourLen = (stops, start) => { let s = 0, prev = start; for (const p of stops) { if (prev) s += dist2(prev, p); prev = p; } return s; };
function optimizeTour(){
  const done = tour.stops.slice(0, tour.next), rest = tour.stops.slice(tour.next);
  if (rest.length < 2) return toast('Der skal være mindst 2 stop tilbage');
  const meLL = me && tour.fromMe ? me.getLatLng() : null;
  const start = meLL ? {lat:meLL.lat, lng:meLL.lng} : done.length ? done[done.length-1] : null;
  if (tour.fromMe && !meLL) toast('Din position kendes ikke endnu – tryk på positionsknappen. Bruger første stop som start.');
  const before = tourLen(rest, start), opt = bestOrder(rest, start), after = tourLen(opt, start);
  tour.stops = [...done, ...opt]; saveTour();
  toast(after < before - 1 ? `Ny rækkefølge: ${fmtD(after)} i fugleflugt (sparer ${fmtD(before-after)})` : 'Rækkefølgen er allerede den korteste');
}
function moveStop(i, d){ const j = i+d; if (j < 0 || j >= tour.stops.length) return; [tour.stops[i], tour.stops[j]] = [tour.stops[j], tour.stops[i]]; saveTour(); }
function removeStop(i){ tour.stops.splice(i, 1); if (tour.next > i) tour.next--; tour.next = Math.min(tour.next, tour.stops.length); saveTour(); }

/* hele turen i én kortapp */
function wholeTourLinks(){
  const rest = tour.stops.slice(tour.next), out = [];
  if (!rest.length) return out;
  const c = s => s.lat.toFixed(6)+','+s.lng.toFixed(6);
  const appleQ = rest.map(s => 'daddr='+c(s)).join('&')+'&dirflg=d';
  out.push(link(`Hele turen i Kort (${rest.length})`, isIOS ? 'maps://?'+appleQ : 'https://maps.apple.com/?'+appleQ, 'btn ghost', !isIOS));
  const maxW = isIOS || isAndroid ? 3 : 9;
  if (rest.length - 1 <= maxW) {
    const g = `https://www.google.com/maps/dir/?api=1&destination=${c(rest[rest.length-1])}${rest.length > 1 ? '&waypoints='+rest.slice(0, -1).map(c).join('%7C') : ''}`;
    out.push(link('Hele turen i Google Maps', g, 'btn ghost', !(isIOS || isAndroid)));
  }
  return out;
}

/* ruter i nærheden af et stop (GeoFA, inden for 1 km) */
const nearCache = new Map();
async function routesNear(s){
  if (nearCache.has(s.id)) return nearCache.get(s.id);
  const pt = `ST_Transform(ST_SetSRID(ST_MakePoint(${(+s.lng).toFixed(6)},${(+s.lat).toFixed(6)}),4326),25832)`;
  const rows = (await q(`SELECT objekt_id id, rute_ty t, navn, round(ST_Length(geometri)) len, round(ST_Distance(geometri, ${pt})) d FROM fkg.t_5802_fac_li WHERE off_kode=1 AND ST_DWithin(geometri, ${pt}, 1000) ORDER BY d LIMIT 15`)).map(f => f.properties);
  const seen = new Set(), out = [];
  for (const r of rows) { const k = clean(r.navn)+'|'+r.t; if (seen.has(k) || r.len < 200) continue; seen.add(k); out.push(r); if (out.length >= 6) break; }
  nearCache.set(s.id, out); return out;
}

/* kortvisning: nummererede stop og stiplet linje */
function drawTour(){
  tourLayer.clearLayers();
  const s = tour.stops; if (!s.length) return;
  L.polyline(s.map(p => [p.lat, p.lng]), {color:'#7c3aed', weight:3, dashArray:'6 8', opacity:0.85, interactive:false}).addTo(tourLayer);
  s.forEach((p, i) => {
    const st = i < tour.next ? 'done' : i === tour.next ? 'next' : '';
    const m = L.marker([p.lat, p.lng], {zIndexOffset:800, icon:L.divIcon({className:'tstop '+st, html:`<span>${i+1}</span>`, iconSize:[28,28], iconAnchor:[14,14]})});
    m.bindPopup(() => pointPopup({lat:p.lat, lng:p.lng, title:`Stop ${i+1}: ${p.name}`, sub:i < tour.next ? 'Besøgt' : i === tour.next ? 'Næste stop' : '', onSave:() => openSave({lat:p.lat, lng:p.lng, name:p.name})}), {maxWidth:330});
    m.addTo(tourLayer);
  });
}

/* fanen Tur */
function renderTour(){
  const box = $('#tab-tour'); if (!box) return;
  const s = tour.stops, rest = s.slice(tour.next), nx = s[tour.next];
  const meLL = me ? me.getLatLng() : null;
  $('#tourBadge').textContent = s.length ? `(${s.length})` : '';
  if (!s.length) { box.innerHTML = `<h3>Tur</h3><p class="fine">Ingen stop endnu. Tryk på et sted på kortet – en P-plads, shelter, et af dine steder eller en markering – og vælg <b>+ Tur</b>. Naturkort foreslår derefter den korteste rækkefølge i fugleflugt, og du kører ét stop ad gangen.</p>`; renderTourBar(); return; }
  const total = tourLen(s), left = tourLen(rest, tour.next > 0 ? s[tour.next-1] : null);
  box.innerHTML = `<h3>Tur · ${s.length} stop · ${fmtD(total)} i fugleflugt</h3>
    ${nx ? `<div class="tnext"><div><small>Næste stop (${tour.next+1} af ${s.length})</small><b>${esc(nx.name)}</b>${meLL?`<small>${fmtD(dist2(meLL, nx))} herfra i fugleflugt</small>`:''}</div><div class="tacts" id="tNextActs"></div></div>`
      : `<div class="tnext"><b>Turen er gennemført</b><div class="tacts"><button class="btn ghost" id="tRestart">Start forfra</button></div></div>`}
    <label class="row"><input type="checkbox" id="tFromMe"${tour.fromMe?' checked':''}> Start fra min position (ellers fra ${tour.next ? 'sidste besøgte stop' : 'stop 1'})</label>
    <div class="tacts"><button class="btn" id="tOpt">Foreslå bedste rækkefølge</button></div>
    <ol class="tlist">${s.map((p, i) => `<li class="${i < tour.next ? 'done' : i === tour.next ? 'next' : ''}" data-i="${i}">
      <span class="tnum">${i+1}</span>
      <div class="tbody"><b>${esc(p.name)}</b><small>${i ? fmtD(dist2(s[i-1], p))+' fra forrige' : 'Start'}${i < tour.next ? ' · besøgt' : ''}</small>
        <details class="tnear" data-i="${i}"><summary>Ruter i nærheden</summary><div class="fine">Henter …</div></details></div>
      <div class="tbtns"><button data-a="up" aria-label="Flyt op"${i?'':' disabled'}>▲</button><button data-a="down" aria-label="Flyt ned"${i < s.length-1 ? '' : ' disabled'}>▼</button><button data-a="del" aria-label="Fjern">✕</button></div></li>`).join('')}</ol>
    <div class="tacts" id="tWhole"></div>
    <p class="fine">Afstande er i fugleflugt. Den rigtige rute beregnes af kortappen. "Hele turen i Kort" bruger et udokumenteret Apple-format – virker det ikke, så kør ét stop ad gangen.</p>
    <div class="tacts"><button class="btn danger" id="tClear">Ryd turen</button></div>`;
  if (nx) {
    const a = $('#tNextActs');
    a.append(navLink(nx.lat, nx.lng, nx.name), btn('Ankommet ✓', 'btn', () => { tour.next++; saveTour(); }), btn('Vis', 'btn ghost', () => { if (innerWidth < 700) hidePanel(); map.setView([nx.lat, nx.lng], Math.max(map.getZoom(), 14)); }));
    a.firstChild.textContent = isIOS ? 'Kør hertil' : a.firstChild.textContent;
  }
  $('#tWhole').append(...wholeTourLinks());
  const on = (id, fn) => { const e = $('#'+id); if (e) e.onclick = fn; };
  on('tOpt', optimizeTour); on('tRestart', () => { tour.next = 0; saveTour(); });
  on('tClear', e => { const b = e.target; if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = 'Bekræft – ryd turen'; return; } tour = {stops:[], next:0, fromMe:tour.fromMe, updated_at:null}; saveTour(); });
  $('#tFromMe').onchange = e => { tour.fromMe = e.target.checked; if (tour.fromMe && !me) $('#bLocate').click(); saveTour(); };
  renderTourBar();
}
$('#tab-tour').addEventListener('click', e => {
  const b = e.target.closest('.tbtns button'); if (b) { const i = +b.closest('li').dataset.i; if (b.dataset.a === 'up') moveStop(i, -1); else if (b.dataset.a === 'down') moveStop(i, 1); else removeStop(i); return; }
  const li = e.target.closest('.tlist li'); if (li && !e.target.closest('details')) { const p = tour.stops[+li.dataset.i]; if (innerWidth < 700) hidePanel(); map.setView([p.lat, p.lng], Math.max(map.getZoom(), 14)); }
});
$('#tab-tour').addEventListener('toggle', async e => {
  const d = e.target; if (!d.matches || !d.matches('.tnear') || !d.open) return;
  const s = tour.stops[+d.dataset.i], body = d.querySelector('div');
  try {
    const r = await routesNear(s);
    body.innerHTML = r.length ? r.map(x => `<div class="tr"><span>${esc(clean(x.navn) || x.t)}</span><small>${esc(x.t)} · ${fmtD(x.len)} · ${x.d < 30 ? 'starter her' : fmtD(x.d)+' væk'}</small><a href="https://udinaturen.dk/rute/x/?routeid=${encodeURIComponent(x.id)}" target="_blank" rel="noopener">udinaturen</a></div>`).join('') : 'Ingen ruter inden for 1 km.';
  } catch { body.textContent = 'Kunne ikke hente ruter lige nu.'; }
}, true);

/* lille bjælke nederst med næste stop, når panelet er lukket */
function renderTourBar(){
  const bar = $('#tourbar'), nx = tour.stops[tour.next];
  if (!nx) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = `<button class="tb-open" aria-label="Vis turen"><small>Næste stop ${tour.next+1}/${tour.stops.length}</small><b>${esc(nx.name)}</b></button>`;
  const nav = navLink(nx.lat, nx.lng, nx.name); nav.className = 'btn sm'; nav.textContent = 'Kør';
  bar.append(nav, btn('✓', 'btn ghost sm', () => { tour.next++; saveTour(); toast(tour.stops[tour.next] ? 'Næste: '+tour.stops[tour.next].name : 'Turen er gennemført'); }));
  bar.querySelector('.tb-open').onclick = () => showPanel('tour');
}
L.DomEvent.disableClickPropagation($('#tourbar'));
map.on('locationfound', () => { if (!$('#panel').hidden && !$('#tab-tour').hidden) { /* opdater afstand til næste stop sjældent */ const t = Date.now(); if (!renderTour._t || t - renderTour._t > 15000) { renderTour._t = t; renderTour(); } } });

/* ---------- panel ---------- */
function showPanel(tab){
  $('#panel').hidden = false;
  document.querySelectorAll('#panel nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('#tab-layers').hidden = tab !== 'layers'; $('#tab-places').hidden = tab !== 'places'; $('#tab-tour').hidden = tab !== 'tour'; if (tab === 'tour') renderTour();
  $('#bLayers').classList.toggle('on', tab === 'layers'); $('#bPlaces').classList.toggle('on', tab === 'places');
  LS.set('tab', tab);
}
function hidePanel(){ $('#panel').hidden = true; $('#bLayers').classList.remove('on'); $('#bPlaces').classList.remove('on'); }
$('#bLayers').addEventListener('click', () => $('#bLayers').classList.contains('on') ? hidePanel() : showPanel('layers'));
$('#bPlaces').addEventListener('click', () => $('#bPlaces').classList.contains('on') ? hidePanel() : showPanel('places'));
$('#close').addEventListener('click', hidePanel);
document.querySelectorAll('#panel nav button').forEach(b => b.addEventListener('click', () => showPanel(b.dataset.tab)));
L.DomEvent.disableClickPropagation($('#panel')); L.DomEvent.disableScrollPropagation($('#panel'));

/* ---------- søgning ---------- */
let sT;
$('#q').addEventListener('input', () => { clearTimeout(sT); sT = setTimeout(search, 450); });
$('#search').addEventListener('submit', e => { e.preventDefault(); clearTimeout(sT); search(); });
async function search(){
  const v = clean($('#q').value), box = $('#results');
  if (v.length < 2) { box.hidden = true; return; }
  const local = livePlaces().filter(p => p.name.toLowerCase().includes(v.toLowerCase())).slice(0, 4).map(p => ({lat:p.lat, lng:p.lng, name:p.name, sub:'Mit sted', place:p}));
  let remote = [];
  try { const r = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(v)}&format=jsonv2&countrycodes=dk&limit=6&accept-language=da`); remote = (await r.json()).map(x => ({lat:+x.lat, lng:+x.lon, name:x.name || x.display_name.split(',')[0], sub:x.display_name.split(',').slice(1, 3).join(',')})); } catch {}
  const all = [...local, ...remote];
  box.innerHTML = all.length ? all.map((r, i) => `<button type="button" data-i="${i}"><b>${esc(r.name)}</b><br><small>${esc(r.sub)}</small></button>`).join('') : '<button type="button" disabled>Ingen resultater</button>';
  box.hidden = false;
  box.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const r = all[+b.dataset.i]; box.hidden = true; $('#q').blur();
    map.setView([r.lat, r.lng], 15); if (r.place) placeLayer.eachLayer(m => { if (m._pid === r.place.id) m.openPopup(); }); else setTemp(r.lat, r.lng, r.name); };
}
map.on('movestart', () => { $('#results').hidden = true; });

/* ---------- automatisk opdatering: hent ny version, hvis siden ligger i browserens cache ---------- */
(async () => {
  try {
    const mine = (document.querySelector('script[src*="app.js"]').src.match(/v=(\d+)/) || [])[1];
    const html = await (await fetch(location.pathname + '?nocache=' + Date.now(), {cache:'no-store'})).text();
    const live = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    if (mine && live && +live > +mine && sessionStorage.getItem('nk_reloaded') !== live) { sessionStorage.setItem('nk_reloaded', live); location.replace(location.pathname + '?v=' + live); }
  } catch {}
})();

/* ---------- start ---------- */
renderTree(); applyLayers(); renderSync(); drawPlaces(); renderTok(); drawTour(); renderTour();
if (tokExpired()) setTimeout(() => toast('Dataforsyningen-nøglen er udløbet – indsæt en ny under Lag'), 1500);
if (!LS.get('seenIntro', false)) { LS.set('seenIntro', true); showPanel('layers'); }
}
