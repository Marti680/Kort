// Naturkort – opsætning
window.NK_CONFIG = {
  // Supabase (synk af markeringer mellem enheder). Project Settings → API Keys i Supabase.
  supabaseUrl: 'https://naidmgaejremplaqbeau.supabase.co',
  supabaseKey: 'sb_publishable_IXy4771Faj5_lHOdcjbtnQ_EE-foJNt',   // anon / publishable key – må gerne være offentlig

  // Dataforsyningen-nøgle (gælder 14 dage). Nye nøgler indsættes i appen under Lag – ikke her.
  dfToken: 'sNgPwhEdzhOGTKfzNqWzuLBShvnSPltBoMzATHccMPRaFqDoTcXUNjgnYUACxtBe',
  dfTokenAt: '2026-12-12T12:33:00+01:00',

  // Offentlige arealer fra MiljøGIS (Naturstyrelsen, profilen "skovdrift"). probe:true = vises som ja/nej i popuppen.
  wmsLayers: [
    {id:'stat',    name:'Statsejede arealer',          layers:'theme-pg-statsejedearealer', color:'#0f766e', probe:true, opacity:0.8},
    {id:'anv',     name:'Arealanvendelse/beplantning', layers:'theme-saba_arealanvendelse', color:'#4d7c0f', opacity:0.55},
    {id:'anvtxt',  name:'Arealanvendelse – tekst',     layers:'theme-saba_arealanvendelse_tekst', color:'#365314', opacity:1},
    {id:'naturt',  name:'Naturtyper',                  layers:'theme-saba_naturtyper', color:'#a16207', opacity:0.55},
    {id:'urort',   name:'Urørt skov',                  layers:'theme-skovdrift_urortskov', color:'#166534', opacity:0.6},
    {id:'reservat',name:'Natur- og vildtreservater',   layers:'natur_vildt_reservat', color:'#b91c1c', probe:true, opacity:0.6},
    {id:'np',      name:'Nationalparker',              layers:'theme-pg-np-ydre-afgr', color:'#15803d', opacity:0.6}
  ].map(w => Object.assign({url:'https://miljoegis.mim.dk/wms?servicename=miljoegis-skovdrift_wms'}, w))
};
