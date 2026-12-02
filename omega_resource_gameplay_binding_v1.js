/* OMEGA INDIVIDUAL RESOURCE SITE GAMEPLAY BINDING
 * This UI is intentionally site-ID keyed. It never substitutes country averages for a selected site.
 */
(function(g){
'use strict';
const VERSION='1.0.0';
const CATALOG_URL='resource_site_canonical_catalog_v1.json';
const MASTER_URL='resource_site_master_registry_v1.json';
const EXPANSION_URL='resource_site_country_expansion_v1.json';
const MINEPLAY_BATCH_URL='resource_site_country_mineplay_batch_20261020_v1.json';
const MINEPLAY_EXTRA_BATCH_URL='resource_site_country_mineplay_batch_20261024_v1.json';
const MINEPLAY_CRITICAL_BATCH_URL='resource_site_country_mineplay_critical_batch_20261024_v1.json';
const LEGACY_GAMEPLAY_URLS=['resource_site_legacy_gameplay_expansion_part_1_v1.json','resource_site_legacy_gameplay_expansion_part_2_v1.json','resource_site_legacy_gameplay_expansion_part_3_v1.json','resource_site_legacy_gameplay_expansion_part_4_v1.json','resource_site_legacy_gameplay_expansion_part_5_v1.json','resource_site_legacy_gameplay_expansion_part_6_v1.json'];
const LEGACY_CANONICAL_ALIAS_IDS={SITE_AUS_olympic_dam_uranium_copper:'SITE_AUS_olympic_dam_mine',SITE_BRA_carajas_iron_ore_mine_legacy2:'SITE_BRA_carajas_iron_ore_mine',SITE_CHL_escondida_copper_mine_legacy2:'SITE_CHL_escondida_copper_mine',SITE_IDN_grasberg_copper_gold_mine:'SITE_IDN_grasberg_mine',SITE_COD_tenke_fungurume_copper_cobalt_complex:'SITE_COD_tenke_fungurume_mine',SITE_COD_kibali_gold_mine_complex:'SITE_COD_kibali_gold_mine',SITE_CAN_voiseys_bay_nickel_mine:'SITE_CAN_voisey_s_bay_nickel_mine',SITE_GBR_boulby_mine:'SITE_GBR_boulby_potash_mine',SITE_SWE_kiruna_iron_ore_mine:'SITE_SWE_kiruna_iron_mine',SITE_PRK_musan_iron_ore_mine:'SITE_PRK_musan_iron_mine'};
let sites=[], selected=null, selectedFactoryId='', markers=[], markerLayer=null, panel=null, statusNode=null, detailNode=null, selectNode=null, factorySelectNode=null;
const sitesById=new Map(), sitesByCountry=new Map(), sitesByGrid=new Map();
const MAX_MAP_RESOURCE_MARKERS=350, MAX_RESOURCE_SELECTOR_OPTIONS=150, RESOURCE_GRID_DEGREES=10;
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const state=()=>g.Game?.state||g.gameState||{};
const api=()=>g.Omega?.ResourceIndustrialNetwork||g.OmegaResourceIndustrialNetwork;
const endowment=()=>g.Omega?.ResourceEndowmentRuntime||g.OmegaResourceEndowmentRuntime;
const cid=v=>String(v||'').trim().toUpperCase();
const normalizeCountryKey=value=>String(value==null?'':value).normalize('NFKD')
 .replace(/[\u0300-\u036f]/g,'').replace(/&/g,' AND ')
 .replace(/[_’'-]+/g,' ').replace(/[^A-Z0-9]+/gi,' ').trim().toUpperCase().replace(/\s+/g,' ');
function yieldResourceWorkToUi(){return new Promise(resolve=>setTimeout(resolve,0));}
function addProfileCountryKeys(keys,profile){
 if(!profile||typeof profile!=='object')return;
 [profile.countryCode,profile.iso3,profile.numericCode,profile.name,profile.officialName,profile.shortName,profile.economyKey,profile.populationKey].forEach(value=>{
  const key=normalizeCountryKey(value);if(key)keys.add(key);
 });
}
function countryKeysFor(value){
 const keys=new Set(),add=value=>{const key=normalizeCountryKey(value);if(key)keys.add(key);};
 add(value);
 try{if(g.Game&&typeof g.Game.getCountryId==='function')add(g.Game.getCountryId(value));}catch(_){}
 try{
  const runtime=g.OmegaCountryRuntimeData;
  if(runtime&&typeof runtime.resolveCountry==='function')addProfileCountryKeys(keys,runtime.resolveCountry(value));
 }catch(_){}
 try{
  const lookup=g.Game&&g.Game.countryLookup;
  const lookupKey=g.Game&&typeof g.Game.normalizeName==='function'?g.Game.normalizeName(value):String(value||'').toLowerCase();
  const row=lookup&&(lookup[lookupKey]||lookup[normalizeCountryKey(value)]);
  if(row&&typeof row==='object'){
   [row.countryCode,row.iso2,row.iso3,row.alpha2,row.alpha3,row.cca2,row.cca3,row.numericCode,row.countryId,row.name,row.ADMIN,row.NAME].forEach(add);
  }
 }catch(_){}
 return keys;
}
function siteCountryKeys(site){
 const source=site&&site.sourceSiteRecord||{},identity=site&&site.identity||{},location=site&&site.location||{};
 const values=[site&&site.countryId,site&&site.countryCode,site&&site.countryName,identity.countryIso3,identity.countryId,
  location.countryIso3,location.countryName,source.country,source.countryCode,source.countryId,source.countryName,
  source.iso3,source.iso2,source.identity&&source.identity.countryIso3,source.identity&&source.identity.countryId].filter(Boolean);
 const keys=new Set();
 values.forEach(value=>{const key=normalizeCountryKey(value);if(key)keys.add(key);});
 const runtime=g.OmegaCountryRuntimeData;
 if(runtime&&typeof runtime.resolveCountry==='function'){
  let profile=null;
  for(const value of [site&&site.countryId,site&&site.countryCode,identity.countryIso3,source.countryCode,source.countryId,site&&site.countryName,source.countryName]){
   if(!value)continue;
   try{profile=runtime.resolveCountry(value);}catch(_){profile=null;}
   if(profile)break;
  }
  addProfileCountryKeys(keys,profile);
 }
 return keys;
}
function gridCellFor(site){
 const coordinates=site&&(site.coordinates||site.location&&site.location.coordinates)||{};
 const lat=Number(coordinates.lat??coordinates.latitude),lng=Number(coordinates.lng??coordinates.lon??coordinates.longitude);
 if(!Number.isFinite(lat)||!Number.isFinite(lng)||lat < -90||lat > 90||lng < -180||lng > 180)return null;
 const latCell=Math.max(-9,Math.min(8,Math.floor(lat/RESOURCE_GRID_DEGREES)));
 const lngCell=Math.max(-18,Math.min(17,Math.floor(lng/RESOURCE_GRID_DEGREES)));
 return {lat,lng,key:latCell+':'+lngCell};
}
async function rebuildSiteIndexes(){
 sitesById.clear();sitesByCountry.clear();sitesByGrid.clear();
 for(let index=0;index<sites.length;index++){
  if(index>0&&index%400===0)await yieldResourceWorkToUi();
  const site=sites[index],siteId=String(site&&site.siteId||'').trim();
  if(!siteId)continue;
  sitesById.set(siteId,site);
  siteCountryKeys(site).forEach(key=>{
   if(!sitesByCountry.has(key))sitesByCountry.set(key,[]);
   sitesByCountry.get(key).push(site);
  });
  const grid=gridCellFor(site);
  if(grid){
   if(!sitesByGrid.has(grid.key))sitesByGrid.set(grid.key,[]);
   sitesByGrid.get(grid.key).push(site);
  }
 }
 for(const rows of sitesByCountry.values())rows.sort((a,b)=>String(a.siteName||a.name||a.siteId).localeCompare(String(b.siteName||b.name||b.siteId)));
}
function sitesForCountry(value){
 const keys=countryKeysFor(value),found=new Map();
 keys.forEach(key=>{
  const rows=sitesByCountry.get(key);
  if(Array.isArray(rows))rows.forEach(site=>found.set(String(site.siteId),site));
 });
 return Array.from(found.values());
}
function siteCoordinates(site){
 const coordinates=site&&(site.coordinates||site.location&&site.location.coordinates)||{};
 const lat=Number(coordinates.lat??coordinates.latitude),lng=Number(coordinates.lng??coordinates.lon??coordinates.longitude);
 return Number.isFinite(lat)&&Number.isFinite(lng)&&lat>=-90&&lat<=90&&lng>=-180&&lng<=180?{lat,lng}:null;
}
function insideMapBounds(site,bounds){
 if(!bounds||typeof bounds.contains!=='function')return true;
 const coordinates=siteCoordinates(site);
 return !!coordinates&&bounds.contains([coordinates.lat,coordinates.lng]);
}
function collectVisibleSites(rows,bounds,matchesResource,limit){
 const visible=[];
 for(const site of rows){
  if(!site||!matchesResource(site)||!insideMapBounds(site,bounds))continue;
  if(!siteCoordinates(site))continue;
  visible.push(site);
  if(visible.length>=limit)break;
 }
 return visible;
}
function sitesInCurrentViewport(map,bounds,matchesResource,limit){
 if(!bounds||typeof bounds.contains!=='function'||!sitesByGrid.size)return collectVisibleSites(sites,bounds,matchesResource,limit);
 const south=Math.max(-90,Number(typeof bounds.getSouth==='function'?bounds.getSouth():-90));
 const north=Math.min(90,Number(typeof bounds.getNorth==='function'?bounds.getNorth():90));
 const west=Number(typeof bounds.getWest==='function'?bounds.getWest():-180);
 const east=Number(typeof bounds.getEast==='function'?bounds.getEast():180);
 const minLat=Math.max(-9,Math.floor(south/RESOURCE_GRID_DEGREES)-1);
 const maxLat=Math.min(8,Math.floor(north/RESOURCE_GRID_DEGREES)+1);
 const longitudeSegments=west<=east?[[Math.max(-180,west),Math.min(180,east)]]:[[Math.max(-180,west),180],[-180,Math.min(180,east)]];
 const visible=[],seen=new Set();
 for(const segment of longitudeSegments){
  const minLng=Math.max(-18,Math.floor(segment[0]/RESOURCE_GRID_DEGREES)-1);
  const maxLng=Math.min(17,Math.floor(segment[1]/RESOURCE_GRID_DEGREES)+1);
  for(let latCell=minLat;latCell<=maxLat;latCell++){
   for(let lngCell=minLng;lngCell<=maxLng;lngCell++){
    const rows=sitesByGrid.get(latCell+':'+lngCell)||[];
    for(const site of rows){
     const id=String(site&&site.siteId||'');
     if(!id||seen.has(id))continue;seen.add(id);
     if(!matchesResource(site)||!insideMapBounds(site,bounds))continue;
     if(!siteCoordinates(site))continue;
     visible.push(site);
     if(visible.length>=limit)return visible;
    }
   }
  }
 }
 return visible;
}
function refreshSiteSelectorForCountry(value){
 if(!selectNode)return;
 const countryName=String(value||g.Game&&g.Game.currentActiveCountry||g.CountryIOS&&g.CountryIOS.activeCountry||'').trim();
 if(!countryName){
  selected=null;
  selectNode.innerHTML='<option value="">Select a country on the map first</option>';
  selectNode.value='';
  detail(null);
  return;
 }
 const allCountrySites=sitesForCountry(countryName).sort((a,b)=>String(a.siteName||a.name||a.siteId).localeCompare(String(b.siteName||b.name||b.siteId)));
 const visibleCountrySites=allCountrySites.slice(0,MAX_RESOURCE_SELECTOR_OPTIONS);
 if(!visibleCountrySites.length){
  selected=null;
  selectNode.innerHTML='<option value="">No map-ready resource sites for this country</option>';
  selectNode.value='';
  detail(null);
  setStatus('No map-ready resource sites are recorded for '+countryName+'.');
  return;
 }
 const previousVisible=visibleCountrySites.some(site=>String(site.siteId)===String(selected));
 selectNode.innerHTML='<option value="">Choose a resource site</option>'+visibleCountrySites.map(site=>{
  const label=(site.siteName||site.name||'Resource site')+' · '+(site.location&&site.location.countryName||site.countryName||site.countryId)+' · '+(site.real&&site.real.resourceId||site.sourceSiteRecord&&(site.sourceSiteRecord.resourceId||site.sourceSiteRecord.resourceTypeId)||site.identity&&site.identity.resourceTypeId||'Resource');
  return '<option value="'+esc(site.siteId)+'">'+esc(label)+'</option>';
 }).join('')+(allCountrySites.length>visibleCountrySites.length?'<option value="" disabled>Showing first '+MAX_RESOURCE_SELECTOR_OPTIONS+' of '+allCountrySites.length+' sites; use map markers for others</option>':'');
 if(!previousVisible)selected=visibleCountrySites[0].siteId;
 selectNode.value=selected||'';
 detail(chosenSite());
 setStatus('Showing '+visibleCountrySites.length+' of '+allCountrySites.length+' map-ready resource sites for '+countryName+'.');
}
function setStatus(s){if(statusNode)statusNode.textContent=String(s||'');}
function chosenSite(){return selected?sitesById.get(String(selected))||sites.find(s=>String(s.siteId)===String(selected))||null:null;}
const PLACEHOLDER_VALUES=new Set(['','unknown','unspecified','not specified','not supplied','not recorded','not available','n/a','na','n.a.','none','null','undefined','source_status_not_set','source_status_unspecified','source status unspecified','coordinate status not supplied','unobserved','simulation data']);
function isPlaceholder(value){
 if(value===null||value===undefined)return true;
 if(typeof value!=='string')return false;
 const text=value.trim().toLowerCase();
 return PLACEHOLDER_VALUES.has(text)||PLACEHOLDER_VALUES.has(text.replace(/[_-]+/g,' '));
}
function hasValue(value){
 if(value===null||value===undefined)return false;
 if(typeof value==='string')return !isPlaceholder(value);
 if(typeof value==='number')return Number.isFinite(value);
 if(typeof value==='boolean')return true;
 if(Array.isArray(value))return value.some(hasValue);
 if(typeof value==='object'){
  return ['value','quantity','amount','rate','annual','estimate','name','label','displayName','type','method','routeName','routeId','id','mode','transportMode','origin','destination','from','to','distance','distanceKm','transitDays','durationDays','etaDays'].some(key=>hasValue(value[key]));
 }
 return false;
}
function humanize(value){
 if(!hasValue(value))return '';
 if(Array.isArray(value))return value.map(humanize).filter(Boolean).join(', ');
 if(typeof value==='object'){
  const preferred=value.label??value.name??value.displayName??value.value??value.quantity??value.amount??value.type??value.method??value.routeName??value.routeId??value.id;
  return hasValue(preferred)?humanize(preferred):'';
 }
 const raw=String(value).trim().replace(/[_-]+/g,' ').replace(/\s+/g,' ');
 if(/^https?:\/\//i.test(raw))return raw;
 const label=/^[A-Z0-9]{2,3}$/.test(raw)?raw:raw.toLowerCase();
 return label.replace(/\b[a-z]/g,c=>c.toUpperCase());
}
function formatScalar(value){
 const root=typeof window!=='undefined'?window:globalThis,formatter=root.OmegaNumberFormat;
 if(typeof value==='number'&&Number.isFinite(value))return formatter&&typeof formatter.compact==='function'?formatter.compact(value):new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(value);
 if(typeof value==='string'){
  const trimmed=value.trim();
  if(/^-?\d[\d,]*(\.\d+)?$/.test(trimmed)){
   const numeric=Number(trimmed.replace(/,/g,''));
   return formatter&&typeof formatter.compact==='function'?formatter.compact(numeric):new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(numeric);
  }
  return trimmed;
 }
 return humanize(value);
}
function formatUnit(unit){
 if(!hasValue(unit))return '';
 const raw=String(unit).trim(),key=raw.toUpperCase().replace(/[\s-]+/g,'_');
 const known={PERCENT:'%',PCT:'%',PERCENTAGE:'%',TONNES_PER_DAY:'t/day',TONS_PER_DAY:'t/day',METRIC_TONS_PER_DAY:'t/day',TONNES_PER_YEAR:'t/year',TONS_PER_YEAR:'t/year',METRIC_TONS_PER_YEAR:'t/year',KILOGRAMS:'kg',KILOGRAM:'kg',KG:'kg',KILOTONNES:'kt',MEGATONNES:'Mt',MILLION_TONNES:'million tonnes',MILLION_TONS:'million tons'};
 return known[key]||raw.replace(/_/g,' ').replace(/\s+/g,' ').trim();
}
function authorityOf(record,fallback){
 const raw=record&&typeof record==='object'?
  (record.authority||record.valueAuthority||record.provenance?.quantityAuthority||record.provenance?.authority||record.status||''): '';
 const token=String(raw||'').toUpperCase();
 if(/OBSERVED|MEASURED|REPORTED|VERIFIED_SOURCE/.test(token))return 'OBSERVED';
 if(/SIMULAT|GAMEPLAY|MODELLED|MODELED|ESTIMAT|INFERRED/.test(token))return 'SIMULATED';
 if(/UNOBSERVED|UNVERIFIED|NOT_SET|NOT_SPECIFIED/.test(token))return fallback||'';
 return fallback||'';
}
function authorityLabel(authority){
 if(authority==='OBSERVED')return 'Observed';
 if(authority==='SIMULATED')return 'Gameplay estimate';
 if(authority==='RECORDED')return 'Site record';
 return '';
}
function makeMeasure(value,unit,fallbackAuthority,authorityRecord){
 let raw=value,measureUnit=unit||'',record=authorityRecord||value;
 if(value&&typeof value==='object'&&!Array.isArray(value)){
  record=value;
  raw=value.value??value.quantity??value.amount??value.rate??value.annual??value.estimate??value.nominal;
  measureUnit=measureUnit||value.unit||value.units||value.measurementUnit||'';
 }
 if(!hasValue(raw))return null;
 const unitText=formatUnit(measureUnit),rawText=formatScalar(raw);
 const embeddedUnit=typeof raw==='string'&&/[a-z%µ\/³]/i.test(raw.trim());
 if(!unitText&&!embeddedUnit)return null;
 const alreadyHasUnit=unitText&&String(rawText).toLowerCase().includes(unitText.toLowerCase());
 return {text:rawText+(unitText&&!alreadyHasUnit?(unitText==='%'?'':' ')+unitText:''),authority:authorityOf(record,fallbackAuthority)};
}
function detailRow(label,value,unit,fallbackAuthority){
 let text='',authority='';
 if(value&&typeof value==='object'&&!Array.isArray(value)){
  const measured=makeMeasure(value,unit,fallbackAuthority);
  text=measured?.text||humanize(value);authority=measured?.authority||authorityOf(value,fallbackAuthority);
 }else if(typeof value==='number'||(typeof value==='string'&&/^-?\d[\d,]*(\.\d+)?$/.test(value.trim()))){
  if(!hasValue(unit))return '';
  const unitText=formatUnit(unit);text=formatScalar(value)+(unitText==='%'?'':' ')+unitText;authority=fallbackAuthority||'';
 }else{
  text=humanize(value);authority=fallbackAuthority||'';
  if(text&&hasValue(unit)){const unitText=formatUnit(unit);text+=(unitText==='%'?'':' ')+unitText;}
 }
 if(!text)return '';
 const auth=authorityLabel(authority);
 return '<div class="omega-site-row"><span class="omega-site-row-label">'+esc(label)+'</span><span class="omega-site-row-value">'+esc(text)+(auth?'<small class="omega-site-authority">'+esc(auth)+'</small>':'')+'</span></div>';
}
function section(title,body){
 return body?'<section class="omega-site-section"><h4>'+esc(title)+'</h4>'+body+'</section>':'';
}
function renderRows(rows){
 return rows.filter(Boolean).length?'<div class="omega-site-rows">'+rows.filter(Boolean).join('')+'</div>':'';
}
function badge(label,kind){
 if(!hasValue(label))return '';
 return '<span class="omega-site-badge '+(kind?'omega-site-badge--'+esc(kind):'')+'">'+esc(label)+'</span>';
}
function renderChips(values){
 let items=[];
 if(Array.isArray(values))items=values.map(humanize).filter(Boolean);
 else if(values&&typeof values==='object'){
  const preferred=values.items||values.outputs||values.sectors||values.values;
  if(Array.isArray(preferred))items=preferred.map(humanize).filter(Boolean);
  else {const label=humanize(values);if(label)items=[label];}
 }else{const label=humanize(values);if(label)items=[label];}
 return items.length?'<div class="omega-site-chip-list">'+items.slice(0,8).map(x=>'<span class="omega-site-chip">'+esc(x)+'</span>').join('')+'</div>':'';
}
function routeCard(route,index){
 const row=route&&typeof route==='object'?route:{name:route};
 const title=row.routeName||row.name||row.label||('Route '+(index+1));
 const rows=[
  detailRow('Mode',row.mode||row.transportMode||row.method),
  detailRow('From',row.origin||row.from||row.source||row.startLocation),
  detailRow('To',row.destination||row.to||row.target||row.endLocation),
  detailRow('Distance',row.distanceKm??row.distance??row.lengthKm,row.distanceKm!==undefined?'km':row.distanceUnit||''),
  detailRow('Transit time',row.transitDays??row.durationDays??row.etaDays,Number(row.transitDays??row.durationDays??row.etaDays)===1?'day':'days'),
  detailRow('Status',row.status||row.operationalStatus)
 ].filter(Boolean).join('');
 const extras=rows.length?'<div class="omega-site-rows">'+rows+'</div>':'';
 if(!humanize(title)&&!extras)return '';
 return '<article class="omega-site-route"><h5>'+esc(humanize(title)||('Route '+(index+1)))+'</h5>'+extras+'</article>';
}
function detailDatum(value,unit){
 if(value&&typeof value==='object'){
  const measured=makeMeasure(value,unit,'RECORDED');
  return measured?.text||humanize(value);
 }
 if(typeof value==='number'||(typeof value==='string'&&/^-?\d[\d,]*(\.\d+)?$/.test(value.trim()))){
  if(!hasValue(unit))return '';const unitText=formatUnit(unit);return formatScalar(value)+(unitText==='%'?'':' ')+unitText;
 }
 const text=humanize(value);
 return text&&hasValue(unit)?text+' '+formatUnit(unit):text;
}
// Resolve display values from the live canonical authority after runtime site hydration.
// Site-specific source evidence remains attached, but it cannot override the normalized simulation profile.
function canonicalPresentationSite(site){
 const siteId=String(site?.siteId||site?.siteReferenceKey||'').trim();
 if(!siteId)return site;
 const data=g.OmegaResourceSiteCanonicalCatalogData||g.Omega?.ResourceSiteCanonicalCatalogData||null;
 const rows=Array.isArray(data?.sites)?data.sites:[];
 const authority=rows.find(row=>String(row?.siteId||'').trim()===siteId);
 if(!authority)return site;
 return {
  ...site,...authority,siteId,
  identity:{...(site.identity||{}),...(authority.identity||{})},
  real:{...(site.real||{}),...(authority.real||{})},
  location:{...(site.location||{}),...(authority.location||{})},
  operation:{...(site.operation||{}),...(authority.operation||{})},
  ownership:{...(site.ownership||{}),...(authority.ownership||{})},
  quantitative:authority.quantitative||site.quantitative||{},
  simulation:{...(site.simulation||{}),...(authority.simulation||{})},
  processing:{...(site.processing||{}),...(authority.processing||{})},
  logistics:{...(site.logistics||{}),...(authority.logistics||{})},
  sourceSiteRecord:authority.sourceSiteRecord||site.sourceSiteRecord||{},
  sourceReference:authority.sourceReference||site.sourceReference||{}
 };
}
// No country-average substitution: the panel renders values attached to the selected site identity only.
// Individual transport route & delivery is kept in a collapsed section and only uses this site's own route fields.
function renderSiteDetail(s){
 if(!s)return '<p class="omega-site-empty">Select a mine, field or deposit on the map.</p>';
 s=canonicalPresentationSite(s);
 const sim=s.simulation||{},real=s.real||{},loc=s.location||{},coords=s.coordinates||loc.coordinates||{};
 const source=s.sourceSiteRecord||{},identity=s.identity||{};
 const operation=s.operation||s.operationProfile||source.operation||{},ownership=s.ownership||source.ownership||{};
 const processing=s.processing||source.processing||{},quantitative=s.quantitative||source.quantitative||{};
 const production=quantitative.production||{},grade=quantitative.grade||{},purity=quantitative.purity||{};
 const recovery=quantitative.recovery||{},throughput=quantitative.throughput||{},capacity=quantitative.capacity||{};
 const commodity=real.resourceId||source.resourceId||source.resourceTypeId||source.resId||identity.resourceTypeId;
 const country=loc.countryName||s.countryName||source.countryName||s.countryId||source.countryCode;
 const region=[loc.locality,loc.adminRegion,loc.region,source.region].filter((x,i,a)=>hasValue(x)&&a.indexOf(x)===i).map(humanize);
 const locationText=region.join(', ');
 const siteStatus=real.operationStatus||operation.operationalStatus||operation.status||source.status;
 const statusText=humanize(siteStatus);
 const method=real.extractionMethod||operation.extractionMethod||operation.method||source.extractionMethod;
 const header='<header class="omega-site-hero"><h3>'+esc(s.siteName||s.name||'Resource deposit')+'</h3><div class="omega-site-badges">'+badge(humanize(commodity)||'Resource deposit','resource')+badge(humanize(country),'country')+(statusText?badge(statusText,'status'):'')+'</div>'+(locationText?'<p class="omega-site-location">'+esc(locationText)+'</p>':'')+'</header>';
 const metrics=[];
 const reserve=sim.reserve??sim.recoverableReserve??quantitative.reserve??source.reserve;
 const reserveFallback=(sim.reserve!==undefined||sim.recoverableReserve!==undefined)?'SIMULATED':'RECORDED';
 const reserveMetric=makeMeasure(reserve,sim.reserveUnit||sim.recoverableReserveUnit||quantitative.reserve?.unit||source.reserve?.unit||'',reserveFallback);
 if(reserveMetric)metrics.push({label:'Resource reserve',...reserveMetric});
 const daily=production.rate??sim.productionRate;
 const dailyUnit=production.unit||sim.productionRateUnit||'';
 const dailyFallback=production.rate!==undefined?'RECORDED':'SIMULATED';
 const dailyMetric=makeMeasure(daily,dailyUnit,dailyFallback,production);
 if(dailyMetric)metrics.push({label:'Daily output',...dailyMetric});
 const annual=production.annual??sim.annualProduction;
 const annualUnit=production.annualUnit||sim.annualProductionUnit||'';
 const annualMetric=makeMeasure(annual,annualUnit,production.annual!==undefined?'RECORDED':'SIMULATED',production);
 if(annualMetric)metrics.push({label:'Annual output',...annualMetric});
 const gradeRaw=grade.value??sim.grade?.value;
 const gradeUnit=grade.unit||sim.grade?.unit||'';
 const gradeMetric=makeMeasure(gradeRaw,gradeUnit,grade.value!==undefined?'RECORDED':'SIMULATED',grade);
 if(gradeMetric)metrics.push({label:'Grade',...gradeMetric});
 const purityRaw=purity.value??sim.purity?.value;
 const purityMetric=makeMeasure(purityRaw,purity.unit||sim.purity?.unit||'%',purity.value!==undefined?'RECORDED':'SIMULATED',purity);
 if(purityMetric)metrics.push({label:'Purity',...purityMetric});
 let recoveryRaw=recovery.value;
 let recoveryFallback=recovery.value!==undefined?'RECORDED':'SIMULATED';
 if(recoveryRaw===undefined&&sim.recovery!==undefined){
  const numeric=Number(sim.recovery);
  recoveryRaw=Number.isFinite(numeric)?numeric*100:sim.recovery;
 }
 const recoveryMetric=makeMeasure(recoveryRaw,recovery.unit||'%',recoveryFallback,recovery);
 if(recoveryMetric)metrics.push({label:'Recovery',...recoveryMetric});
 const throughputMetric=makeMeasure(throughput.value??sim.dailyThroughput,throughput.unit||sim.dailyThroughputUnit||'',throughput.value!==undefined?'RECORDED':'SIMULATED',throughput);
 if(throughputMetric)metrics.push({label:'Daily throughput',...throughputMetric});
 const utilization=sim.utilization;
 const utilizationMetric=utilization===undefined?null:makeMeasure(Number(utilization)*100,'%','SIMULATED');
 if(utilizationMetric)metrics.push({label:'Utilization',...utilizationMetric});
 const metricHtml=metrics.length?'<section class="omega-site-section"><h4>Resource & production</h4><div class="omega-site-metrics">'+metrics.map(metric=>'<article class="omega-site-metric"><span>'+esc(metric.label)+'</span><strong>'+esc(metric.text)+'</strong>'+(authorityLabel(metric.authority)?'<small>'+esc(authorityLabel(metric.authority))+'</small>':'')+'</article>').join('')+'</div></section>':'<p class="omega-site-data-note">No reserve or output figures are recorded for this site yet. Missing values are hidden rather than presented as zero.</p>';
 const operatingRows=renderRows([
  detailRow('Operational status',siteStatus),
  detailRow('Extraction method',method),
  detailRow('Owner',ownership.owner||real.owner||source.owner),
  detailRow('Operator',ownership.operator||real.operator||source.operator)
 ]);
 const capacityValues=[
  detailRow('Minimum daily capacity',capacity.minimum??sim.minimumDailyCapacity,capacity.unit||sim.productionRateUnit||''),
  detailRow('Nominal daily capacity',capacity.nominal??sim.nominalDailyCapacity,capacity.unit||sim.productionRateUnit||''),
  detailRow('Maximum daily capacity',capacity.maximum??sim.maximumDailyCapacity,capacity.unit||sim.productionRateUnit||'')
 ].filter(Boolean).join('');
 const operationHtml=section('Operations',operatingRows+renderRows([capacityValues]));
 const routesValue=sim.transportRoute||sim.transportRoutes||s.transportRoute||s.logistics?.routes||source.logistics?.routes||s.routes;
 const routeList=Array.isArray(routesValue)?routesValue:(hasValue(routesValue)?[routesValue]:[]);
 const routeHtml=routeList.map(routeCard).filter(Boolean).slice(0,4).join('');
 const upstream=processing.upstreamProcess||sim.upstreamProcess||source.upstreamProcess;
 const midstream=processing.midstreamProcess||sim.midstreamProcess||source.midstreamProcess;
 const outputs=processing.refinedOutputs||processing.factoryOutputs||sim.factoryOutputs||source.factoryOutputs;
 const downstream=processing.downstreamSectors||source.downstreamSectors;
 const processingHtml=renderRows([
  detailRow('Upstream process',upstream),
  detailRow('Midstream process',midstream),
  detailRow('Downstream sectors',downstream)
 ])+(renderChips(outputs)?'<div class="omega-site-output"><span class="omega-site-row-label">Potential outputs</span>'+renderChips(outputs)+'</div>':'');
 const detailSections=[];
 if(operationHtml)detailSections.push('<details class="omega-site-details"><summary>Operating details</summary>'+operationHtml+'</details>');
 if(routeHtml)detailSections.push('<details class="omega-site-details"><summary>Transport & routes</summary><div class="omega-site-route-list">'+routeHtml+'</div><p class="omega-site-muted">Only routes attached to this individual site are shown.</p></details>');
 if(processingHtml)detailSections.push('<details class="omega-site-details"><summary>Processing & factory outputs</summary>'+processingHtml+'</details>');
 const facts=Array.isArray(s.observedFacts)?s.observedFacts:(Array.isArray(source.observedFacts)?source.observedFacts:[]);
 const factRows=facts.map(f=>{
  if(!f||typeof f!=='object'||!hasValue(f.metric)||!hasValue(f.value))return '';
  const val=detailDatum(f.value,f.unit);
  return val?detailRow(humanize(f.metric),val,'',authorityOf(f,'')):'';
 }).filter(Boolean);
 if(factRows.length)detailSections.push('<details class="omega-site-details"><summary>Reported site facts</summary>'+renderRows(factRows)+'</details>');
 const coordinateStatus=coordinateStatusOf(s);
 const sourceRef=s.sourcePath||s.sourceReference?.source||s.sourceReference?.path||s.sourceReference?.url?.uri||s.sourceReference?.url||source.sourcePath||source.source||source.provenance?.source;
 const provenanceRows=[
  '<div class="omega-site-row"><span class="omega-site-row-label">Site ID</span><span class="omega-site-row-value"><code>'+esc(s.siteId||'')+'</code></span></div>',
  detailRow('Data source',sourceRef||'Resource site registry'),
  detailRow('Coordinate confidence',coordinateStatus),
  Number.isFinite(Number(coords.lat))&&Number.isFinite(Number(coords.lng))?detailRow('Coordinates',Number(coords.lat).toFixed(4)+', '+Number(coords.lng).toFixed(4)):''
 ].filter(Boolean).join('');
 detailSections.push('<details class="omega-site-details"><summary>Data quality & source</summary>'+renderRows([provenanceRows])+'<p class="omega-site-muted">Observed facts and gameplay estimates are labelled separately. Unavailable figures are not treated as zero.</p></details>');
 return header+metricHtml+'<div class="omega-site-detail-sections">'+detailSections.join('')+'</div>';
}
function detail(s){
 if(!detailNode)return;
 detailNode.innerHTML=renderSiteDetail(s);
}
g.Omega=g.Omega||{};
g.Omega.IndividualResourceSitePresentation={render:renderSiteDetail};
function factoryAssetId(asset){
 return String(asset?.id||asset?.assetId||asset?.projectId||'').trim();
}
async function renderFactorySelector(site){
 const node=factorySelectNode,targetSiteId=String(site?.siteId||'');
 if(!node||!targetSiteId)return;
 node.disabled=true;
 node.innerHTML='<option value="">Loading compatible factories…</option>';
 const net=api();
 try{
  const loaded=await net?.loadCatalog?.();
  if(loaded?.status==='FAILED')throw new Error('FACTORY_CATALOG_UNAVAILABLE');
  if(selected!==targetSiteId||factorySelectNode!==node)return;
  const resourceId=site.real?.resourceId||site.sourceSiteRecord?.resourceId||
   site.sourceSiteRecord?.resourceTypeId||site.identity?.resourceTypeId||'';
  const rows=typeof net?.candidateFactories==='function'
   ?net.candidateFactories(site.countryId,resourceId,targetSiteId):[];
  const candidates=(Array.isArray(rows)?rows:[]).map(row=>row?.asset).filter(Boolean)
   .map(asset=>({asset,id:factoryAssetId(asset)})).filter(row=>row.id);
  if(!candidates.length){
   selectedFactoryId='';
   node.innerHTML='<option value="">No compatible operational factory</option>';
   node.disabled=true;
   return;
  }
  const retained=candidates.find(row=>row.id===selectedFactoryId);
  selectedFactoryId=(retained||candidates[0]).id;
  node.innerHTML=candidates.map(({asset,id})=>{
   const type=humanize(asset.factoryType||asset.type||asset.facilityType||'Factory');
   const company=asset.operatorCompanyName||asset.operatorCompanyId||asset.ownerCompanyName||
    asset.ownerCompanyId||asset.companyId||'';
   const owner=company?' · '+humanize(company):'';
   const status=humanize(asset.status||'OPERATIONAL');
   return '<option value="'+esc(id)+'">'+esc(type+owner+' · '+status+' ('+id+')')+'</option>';
  }).join('');
  node.value=selectedFactoryId;
  node.disabled=false;
  node.setAttribute('data-site-id',targetSiteId);
 }catch(error){
  if(selected!==targetSiteId||factorySelectNode!==node)return;
  selectedFactoryId='';
  node.innerHTML='<option value="">Factory catalog unavailable</option>';
  node.disabled=true;
  setStatus('Factory destination unavailable · '+humanize(error?.message||'factory catalog failed')+'.');
 }
}
function setSelected(id){
 const s=sitesById.get(String(id))||sites.find(x=>String(x.siteId)===String(id));if(!s)return;
 selected=s.siteId;
 if(selectNode){
  const exists=Array.from(selectNode.options||[]).some(option=>String(option.value)===String(id));
  if(!exists){
   const option=document.createElement('option');option.value=String(id);
   option.textContent=String(s.siteName||s.name||s.siteId)+' · '+String(s.countryName||s.countryId);
   selectNode.appendChild(option);
  }
  selectNode.value=String(id);
 }
 detail(s);if(panel)panel.style.display='block';
 void renderFactorySelector(s);
 const c=s.coordinates||s.location?.coordinates||{};
 const map=g.Game?.Map?.map||g.map;
 if(map&&Number.isFinite(Number(c.lat))&&Number.isFinite(Number(c.lng))&&typeof map.setView==='function')map.setView([Number(c.lat),Number(c.lng)],Math.max(7,Number(map.getZoom?.()||4)));
 g.dispatchEvent?.(new CustomEvent('OMEGA_RESOURCE_SITE_SELECTED',{detail:{siteId:s.siteId,countryId:s.countryId,resourceId:s.real?.resourceId||s.sourceSiteRecord?.resourceId}}));
}

// Discover individual resource assets directly from the user's authoritative JSON files.
// A record is eligible only when it has its own identity, commodity, country and coordinates.
const SITE_COLLECTION_KEY=/^(mineSites|resourceSites|extractionSites|miningSites|mineralSites|oilFields|gasFields|quarries|mines|wells|resourceAssets|runtime_deposits)$/i;
const asText=v=>String(v??'').trim();
function coordsOf(s){
 const c=s?.coordinates||s?.location?.coordinates||s?.locationIdentity?.coordinates||s?.siteDataPackage?.location?.coordinates||s?.sourceSiteRecord?.coordinates||{};
 const lat=Number(c.lat??c.latitude??s?.lat??s?.latitude??s?.sourceSiteRecord?.lat);
 const lng=Number(c.lng??c.lon??c.longitude??s?.lng??s?.lon??s?.longitude??s?.sourceSiteRecord?.lng);
 return Number.isFinite(lat)&&Number.isFinite(lng)&&lat>=-90&&lat<=90&&lng>=-180&&lng<=180?{lat,lng}:null;
}
function coordinateStatusOf(site){
 const s=site||{},source=s.sourceSiteRecord||{},real=s.real||{},loc=s.location||{};
 return String(
  loc.coordinateStatus||real.location?.coordinateStatus||
  source.locationIdentity?.coordinateStatus||source.dataStatus?.location||
  source.provenance?.coordinateStatus||'SOURCE_STATUS_UNSPECIFIED'
 ).trim().toUpperCase();
}
function normalizeSourceSite(raw,countryHint){
 if(!raw||typeof raw!=='object')return null;
 const p=raw.siteDataPackage||raw;
 const identity=raw.identity||p.identity||raw.siteIdentity||{};
 const loc=raw.location||p.location||raw.locationIdentity||{};
 const coords=coordsOf(raw)||coordsOf(p)||coordsOf(loc);
 const countryId=cid(raw.countryId||raw.countryCode||raw.country||identity.countryIso3||identity.countryId||loc.countryIso3||countryHint);
 const siteId=asText(raw.siteId||raw.id||raw.assetId||raw.occurrenceKey||p.siteId||identity.siteId);
 const siteName=asText(raw.siteName||raw.name||raw.title||p.siteName||identity.siteName);
 const resourceId=asText(raw.resourceId||raw.resourceTypeId||raw.resourceTypeKey||raw.resId||raw.resource||raw.commodity||identity.resourceTypeId||identity.resourceId||p.resourceId||p.resourceTypeId);
 if(!coords||!countryId||!resourceId||(!siteId&&!siteName))return null;
 // Source discovery returns a normalized candidate. Preserve its original JSON object
 // instead of nesting the candidate as though it were a raw deposit/site record.
 const nestedSource=raw.sourceSiteRecord&&typeof raw.sourceSiteRecord==='object'?raw.sourceSiteRecord:null;
 const sourceRecord=nestedSource&&nestedSource.sourceSiteRecord&&typeof nestedSource.sourceSiteRecord==='object'
  ?nestedSource.sourceSiteRecord:(nestedSource||raw);
 const stableId=siteId||('SITE_'+countryId+'_'+siteName.toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,''));
 return {siteId:stableId,countryId,siteName:siteName||stableId,real:{...(raw.real||{}),resourceId},sourceSiteRecord:sourceRecord,coordinates:coords,
  location:{
   ...loc,
   countryName:loc.countryName||raw.countryName||sourceRecord.countryName||(sourceRecord.country&&sourceRecord.country.length>3?sourceRecord.country:''),
   coordinateStatus:loc.coordinateStatus||raw.real?.location?.coordinateStatus||sourceRecord.locationIdentity?.coordinateStatus||sourceRecord.dataStatus?.location||sourceRecord.provenance?.coordinateStatus||'SOURCE_STATUS_UNSPECIFIED',
   coordinates:coords,
   locality:loc.locality||raw.region||raw.adminRegion||sourceRecord.region||''
  },
  identity:{...identity,countryIso3:countryId,resourceTypeId:resourceId,siteType:identity.siteType||raw.siteType||raw.type||'RESOURCE_SITE'},
  operation:raw.operation||p.operation||raw.extractionProfile||null,processing:raw.processing||p.processing||raw.extractionProfile?.processing||null};
}
async function discoverSourceSites(root){
 const found=[],seenObjects=new Set(),stack=[{node:root,path:'',countryHint:'',insideSiteCollection:false}];
 let visited=0;
 while(stack.length){
  const frame=stack.pop(),node=frame&&frame.node;
  if(!node||typeof node!=='object'||seenObjects.has(node))continue;
  seenObjects.add(node);visited++;
  if(visited%400===0)await yieldResourceWorkToUi();
  if(Array.isArray(node)){
   for(let i=node.length-1;i>=0;i--)stack.push({node:node[i],path:frame.path,countryHint:frame.countryHint,insideSiteCollection:frame.insideSiteCollection});
   continue;
  }
  const country=cid(node.countryId||node.countryCode||node.identity?.countryIso3||node.identity?.countryId||node.identity?.countryCode||node.siteDataPackage?.identity?.countryIso3||frame.countryHint);
  if(frame.insideSiteCollection){
   const normalized=normalizeSourceSite(node,country);
   if(normalized)found.push(normalized);
  }
  const entries=Object.entries(node);
  for(let i=entries.length-1;i>=0;i--){
   const key=entries[i][0],value=entries[i][1];
   if(value&&typeof value==='object'){
    stack.push({node:value,path:frame.path+'.'+key,countryHint:country,insideSiteCollection:frame.insideSiteCollection||SITE_COLLECTION_KEY.test(key)});
   }
  }
 }
 return found;
}
function scheduleMarkerRender(attempt=0){
 if(g.Game?.Map?.__omegaMapUiActive===false)return;
 const map=g.Game?.Map?.map||g.map;
 if(map&&g.L){addMapMarkers();map.whenReady?.(()=>addMapMarkers());return;}
 if(attempt<12)setTimeout(()=>scheduleMarkerRender(attempt+1),500);
}

function addMapMarkers(){
 if(g.Game?.Map?.__omegaMapUiActive===false)return;
 const map=g.Game?.Map?.map||g.map,L=g.L;
 if(!map||!L||typeof L.marker!=='function'||typeof L.divIcon!=='function')return;
 if(!map.__omegaIndividualCollisionRefreshBound&&typeof map.on==='function'){
  map.on('zoomend',addMapMarkers);map.on('moveend',addMapMarkers);
  map.__omegaIndividualCollisionRefreshBound=true;
 }
 if(markerLayer&&map.hasLayer?.(markerLayer))map.removeLayer(markerLayer);
 markerLayer=L.layerGroup();
 const mapApi=g.Game?.Map||{},resourceState=mapApi.resourceState||{};
 if(resourceState.enabled&&mapApi.resourceDepositsLayer?.clearLayers)mapApi.resourceDepositsLayer.clearLayers();
 if(!resourceState.enabled)return;
 const scope=String(resourceState.scope||'NATION').toUpperCase();
 const activeCountry=String(g.Game?.currentActiveCountry||g.CountryIOS?.activeCountry||'').trim();
 if(scope!=='WORLD'&&!activeCountry)return;
 const aliases={oil:'crude_oil',crudeoil:'crude_oil',gas:'natural_gas',naturalgas:'natural_gas',iron:'iron_ore',ironore:'iron_ore',rareearth:'rare_earth'};
 const canonical=id=>{const raw=String(id||'').trim().toLowerCase();const compact=raw.replace(/[\s_-]+/g,'');return aliases[compact]||raw.replace(/[\s-]+/g,'_');};
 const selected=resourceState.selectedResources instanceof Set?resourceState.selectedResources:new Set();
 const selectedKeys=new Set(Array.from(selected,canonical));
 const selectedAll=selectedKeys.has('all');
 const resourceCatalog=mapApi.resourceCatalog||g.Game?.resourceCatalog||[];
 const matchesResource=site=>{
  if(selected.size===0||selectedAll)return true;
  const raw=String(site.real?.resourceId||site.sourceSiteRecord?.resourceId||site.sourceSiteRecord?.resourceTypeId||site.sourceSiteRecord?.resId||site.identity?.resourceTypeId||'').toLowerCase();
  return selectedKeys.has(canonical(raw));
 };
 const bounds=typeof map.getBounds==='function'?map.getBounds():null;
 const visibleSites=scope==='WORLD'
  ?sitesInCurrentViewport(map,bounds,matchesResource,MAX_MAP_RESOURCE_MARKERS)
  :collectVisibleSites(sitesForCountry(activeCountry),bounds,matchesResource,MAX_MAP_RESOURCE_MARKERS);
 const collisionGroups=[],collisionGroupBySite=new Map();
 for(const site of visibleSites){
  const c=site.coordinates||site.location?.coordinates||{},lat=Number(c.lat??c.latitude),lng=Number(c.lng??c.lon??c.longitude);
  const point=typeof map.latLngToLayerPoint==='function'?map.latLngToLayerPoint([lat,lng]):{x:lng,y:lat};
  let group=collisionGroups.find(items=>items.some(item=>Math.hypot(item.point.x-point.x,item.point.y-point.y)<30));
  if(!group){group=[];collisionGroups.push(group);}
  group.push({site,point});collisionGroupBySite.set(site.siteId,group);
 }
 let rendered=0,offsetMarkerCount=0;
 const renderedCoordinateKeys=new Set();
 for(const site of visibleSites){
  const c=site.coordinates||site.location?.coordinates||{},lat=Number(c.lat??c.latitude),lng=Number(c.lng??c.lon??c.longitude);
  const rawResource=String(site.real?.resourceId||site.sourceSiteRecord?.resourceId||site.sourceSiteRecord?.resourceTypeId||site.sourceSiteRecord?.resId||site.identity?.resourceTypeId||'').toLowerCase();
  const resourceId=canonical(rawResource);
  const resource=resourceCatalog.find(row=>canonical(row.id)===resourceId||String(row.id||'').toLowerCase()===rawResource);
  const glyph=String(resource?.icon||resourceId.slice(0,2).toUpperCase()||'RS').replace(/[<>&"]/g,'');
  const color=/^#[0-9a-f]{6}$/i.test(resource?.color||'')?resource.color:'#76b7d8';
  const group=collisionGroupBySite.get(site.siteId)||[{site}],position=group.findIndex(item=>item.site.siteId===site.siteId);
  let dx=0,dy=0;
  if(group.length>1){
   renderedCoordinateKeys.add(group.map(item=>item.site.siteId).sort().join('|'));
   const radius=Math.max(20,14/Math.sin(Math.PI/group.length)+2);
   const angle=(Math.max(0,position)*(2*Math.PI/group.length))-(Math.PI/2);
   dx=Math.round(Math.cos(angle)*radius);dy=Math.round(Math.sin(angle)*radius);offsetMarkerCount++;
  }
  const icon=L.divIcon({className:'omega-individual-site-marker',html:'<span data-omega-site-id="'+esc(site.siteId)+'" style="--site-color:'+color+'">'+esc(glyph)+'</span>',iconSize:[26,26],iconAnchor:[13-dx,13-dy],tooltipAnchor:[-dx,-12-dy]});
  const marker=L.marker([lat,lng],{icon,title:String(site.siteName||site.siteId),keyboard:true,alt:String(site.siteName||site.siteId)});
  marker.bindTooltip?.(String(site.siteName||site.siteId)+' · '+site.countryId+' · '+rawResource,{direction:'top',sticky:true});
  marker.on('click',()=>setSelected(site.siteId));marker.addTo(markerLayer);rendered++;
 }
 markerLayer.addTo(map);
 g.__OMEGA_INDIVIDUAL_RESOURCE_MARKER_DIAGNOSTICS__={loadedSiteCount:sites.length,renderedMarkerCount:rendered,scope,activeCountry:activeCountry||null,resourceFilterCount:selected.size,overlapGroupCount:renderedCoordinateKeys.size,offsetMarkerCount,markerLimit:MAX_MAP_RESOURCE_MARKERS};
}
function attachMapRefreshHooks(){
 const targets=[
  {object:g.Game?.Map,names:['renderResourceDeposits','setResourceScope','applyResourceMapFilter','applyMultiResourceFilter','handleResourceCheckboxChange','toggleResourceMode','toggleResourceOverlay','toggleResourceChip','selectResourcePreset','applyResourceFilterAndClose','clearAndResetResourceMode','toggleResourceType','toggleResourceCheckbox','selectAllResourceTypes','deselectAllResourceTypes','renderResourceCheckboxesInPanel']},
  {object:g.Game,names:['selectCountryByName']},
  {object:g.CountryIOS,names:['open']}
 ];
 for(const target of targets){
  const object=target.object;if(!object)continue;
  for(const name of target.names){
   const original=object[name];
   if(typeof original!=='function'||original.__omegaSiteRefreshWrapped)continue;
   const wrapped=function(...args){
    const result=original.apply(this,args);
    setTimeout(()=>{
     if(g.Game?.Map?.__omegaMapUiActive===false)return;
     refreshSiteSelectorForCountry(g.Game?.currentActiveCountry||g.CountryIOS?.activeCountry);
     addMapMarkers();
    },0);
    return result;
   };
   wrapped.__omegaSiteRefreshWrapped=true;
   object[name]=wrapped;
  }
 }
}
function findOccurrence(s,refs){
 const ids=new Set([s.siteId,s.sourceSiteRecord?.id,s.sourceSiteRecord?.linkedDepositId,s.sourceSiteRecord?.depositKey,s.sourceSiteRecord?.occurrenceKey].filter(Boolean).map(String));
 return refs.find(r=>[r.siteId,r.siteReferenceKey,r.id,r.occurrenceKey,r.depositKey,r.linkedDepositId,r.canonicalOccurrenceId].some(x=>x!=null&&ids.has(String(x))))||null;
}
async function plan(){
 const s=chosenSite();if(!s)return setStatus('Select a resource site first.');
 const net=api();if(!net)return setStatus('Extraction planning is unavailable right now.');
 const r=await net.loadCatalog?.();if(r?.status==='FAILED')return setStatus('Resource data is not ready for an extraction plan.');
 const out=net.planExtraction({countryId:s.countryId,siteId:s.siteId,resourceId:s.real?.resourceId||s.sourceSiteRecord?.resourceId});
 setStatus(out.status==='PLANNED'?'Extraction plan ready'+(hasValue(out.approvedQuantity)&&hasValue(out.unit)?' · '+formatScalar(out.approvedQuantity)+' '+formatUnit(out.unit):'')+(hasValue(out.totalDurationDays)?' · '+formatScalar(out.totalDurationDays)+' days':'')+'.':'Plan unavailable · '+(humanize(out.reason)||humanize(out.status)||'The engine could not confirm a valid plan.')+'.');
 g.__OMEGA_LAST_INDIVIDUAL_SITE_PLAN__=out;
}
async function execute(){
 const s=chosenSite();if(!s)return setStatus('BLOCKED: select a site first');
 const net=api();if(!net?.executeSitePipeline)return setStatus('The extraction pipeline is unavailable. Nothing was executed.');
 setStatus('Running extraction and checking the commissioned factory route…');
 try{
  // Normal gameplay must not auto-create a simulation-only factory. Explicit scenario
  // fixtures may request that capability directly from the industrial runtime.
  const factoryId=String(factorySelectNode?.value||selectedFactoryId||'').trim();
  const result=await net.executeSitePipeline({countryId:s.countryId,siteId:s.siteId,
   resourceId:s.real?.resourceId||s.sourceSiteRecord?.resourceId||s.sourceSiteRecord?.resourceTypeId||s.identity?.resourceTypeId,
   ...(factoryId?{factoryId}:{})});
  g.__OMEGA_LAST_INDIVIDUAL_SITE_EXTRACTION__={siteId:s.siteId,result};
  if(result?.status==='IN_TRANSIT'){
   setStatus('Extraction committed · shipment dispatched'+(result.shipment?.etaTurn!==undefined?' · estimated arrival turn '+formatScalar(result.shipment.etaTurn):'')+'.');
   return;
  }
  if(result?.status==='EXTRACTED_AWAITING_FACTORY'){
   setStatus('Extraction committed · batch '+formatScalar(result.batchId||'')+' remains in '+formatScalar(result.warehouseId||'the country raw warehouse')+'. No compatible commissioned factory was found; no factory was fabricated.');
   return;
  }
  if(result?.status==='EXTRACTED_AWAITING_ROUTE'){
   setStatus('Extraction committed · shipment is waiting for a valid route. '+(humanize(result?.reason||result?.blockReason)||'No dispatch was confirmed')+'.');
   return;
  }
  setStatus('Site pipeline '+(humanize(result?.status)||'blocked')+' · '+(humanize(result?.reason||result?.blockReason)||'The engine did not confirm the next state transition')+'.');
 }catch(e){
  const reason=String(e?.message||e);g.__OMEGA_LAST_INDIVIDUAL_SITE_EXTRACTION__={siteId:s.siteId,status:'FAILED',reason};
  setStatus('Site pipeline failed · '+(humanize(reason)||'The run stopped before completion')+'.');
 }
}
function mount(){
 if(document.getElementById('omega-individual-resource-panel'))return;
 panel=document.createElement('section');panel.id='omega-individual-resource-panel';panel.className='omega-resource-site-panel';
 panel.innerHTML='<div class="omega-site-panel-header"><div><p class="omega-site-eyebrow">RESOURCE MAP</p><h2>Deposit details</h2></div><button id="omega-individual-close" class="omega-site-close" type="button" aria-label="Close resource details">Close</button></div>'+
  '<p id="omega-individual-status" class="omega-site-status" role="status" aria-live="polite">Loading resource site data…</p>'+
  '<label class="omega-site-select-label" for="omega-individual-select">Selected site</label>'+
  '<select id="omega-individual-select" class="omega-site-select"></select>'+
  '<label class="omega-site-select-label" for="omega-individual-factory-select">Destination factory</label>'+
  '<select id="omega-individual-factory-select" class="omega-site-select" aria-label="Destination factory" disabled><option value="">Select a site first</option></select>'+
  '<div id="omega-individual-detail" class="omega-site-detail"></div>'+
  '<div class="omega-site-actions"><button id="omega-individual-plan" class="omega-site-action omega-site-action--plan" type="button">Plan extraction</button><button id="omega-individual-execute" class="omega-site-action omega-site-action--execute" type="button">Run site pipeline</button></div>';
 document.body.appendChild(panel);
 statusNode=panel.querySelector('#omega-individual-status');detailNode=panel.querySelector('#omega-individual-detail');
 selectNode=panel.querySelector('#omega-individual-select');factorySelectNode=panel.querySelector('#omega-individual-factory-select');
 panel.querySelector('#omega-individual-close').addEventListener('click',()=>panel.style.display='none');
 selectNode.addEventListener('change',()=>setSelected(selectNode.value));
 factorySelectNode.addEventListener('change',()=>{selectedFactoryId=String(factorySelectNode.value||'').trim();});
 panel.querySelector('#omega-individual-plan').addEventListener('click',()=>void plan());
 panel.querySelector('#omega-individual-execute').addEventListener('click',()=>void execute());
}
async function init(){
 if(g.__OMEGA_RESOURCE_SITE_BINDING_INIT__)return;
 g.__OMEGA_RESOURCE_SITE_BINDING_INIT__=true;
 mount();
 try{
  const urls=['resources.json','resources_2.json','resource_type_extensions_v1.json',CATALOG_URL,MASTER_URL,EXPANSION_URL,MINEPLAY_BATCH_URL,MINEPLAY_EXTRA_BATCH_URL,MINEPLAY_CRITICAL_BATCH_URL,...LEGACY_GAMEPLAY_URLS];
  const sharedJsonLoader=g.OmegaSharedJsonAssetLoader;
  const fetched=await Promise.all(urls.map(async url=>{
   try{
    const sharedCanonicalResourceUrl=/^(?:\.\/)?(?:resources|resources_2)\.json$/i.test(String(url));
    if(sharedCanonicalResourceUrl&&sharedJsonLoader&&typeof sharedJsonLoader.load==='function')
     return {url,data:await sharedJsonLoader.load(url)};
    // Keep the remaining large catalog/site shards as Response objects. Their
    // JSON parsing stays sequential below, with an explicit UI yield per file.
    const response=await fetch(url,{cache:'no-store'});
    return response.ok?{url,response}:null;
   }catch(_){return null;}
  }));
  // Reuse parsed canonical datasets from the country identity bridge. Other
  // site shards are still parsed one at a time with a UI yield between files.
  const sources=[];
  for(let index=0;index<fetched.length;index++){
   const entry=fetched[index];
   if(entry){
    if(Object.prototype.hasOwnProperty.call(entry,'data'))sources.push({url:entry.url,data:entry.data});
    else{try{sources.push({url:entry.url,data:await entry.response.json()});}catch(_){}}
   }
   await yieldResourceWorkToUi();
  }
  const getData=url=>sources.find(x=>x.url===url)?.data||null;
  const catalog=getData(CATALOG_URL),master=getData(MASTER_URL),expansion=getData(EXPANSION_URL),mineplay=getData(MINEPLAY_BATCH_URL),mineplayExtra=getData(MINEPLAY_EXTRA_BATCH_URL),mineplayCritical=getData(MINEPLAY_CRITICAL_BATCH_URL),typeExtensions=getData('resource_type_extensions_v1.json');
  const mineplayRows=[...(mineplay?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&Array.isArray(mineplay.records)?mineplay.records:[]),...(mineplayExtra?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&Array.isArray(mineplayExtra.records)?mineplayExtra.records:[]),...(mineplayCritical?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&Array.isArray(mineplayCritical.records)?mineplayCritical.records:[])];
  const uniqueMineplayRows=Array.from(new Map(mineplayRows.filter(row=>row?.siteId).map(row=>[String(row.siteId),row])).values());
  const combinedMineplay=uniqueMineplayRows.length?{...(mineplay||mineplayExtra),batchId:'COUNTRY_MINEPLAY_COMBINED_20261024',recordCount:uniqueMineplayRows.length,countryCount:new Set(uniqueMineplayRows.map(row=>String(row?.countryId||row?.identity?.countryIso3||'').toUpperCase()).filter(Boolean)).size,records:uniqueMineplayRows}:null;
  if(combinedMineplay){g.OmegaResourceCountryMineplaySupplementData=combinedMineplay;g.Omega=g.Omega||{};g.Omega.ResourceCountryMineplaySupplementData=combinedMineplay;}
  if(expansion?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_EXPANSION_V1'){
   g.OmegaResourceSiteCountryExpansionData=expansion;g.Omega=g.Omega||{};g.Omega.ResourceSiteCountryExpansionData=expansion;
  }
  const baseCatalogSites=Array.isArray(catalog?.sites)?catalog.sites:[];
  const expansionSites=expansion?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_EXPANSION_V1'&&Array.isArray(expansion.records)?expansion.records:[];
  const masterSites=Array.isArray(master?.sites)?master.sites:[];
  const knownSiteIds=new Set([...baseCatalogSites,...expansionSites,...masterSites].map(row=>String(row?.siteId||'')));
  const acceptedMineplaySites=mineplayRows.filter(row=>{
   const siteId=String(row?.siteId||'').trim(),country=String(row?.countryId||row?.identity?.countryIso3||'').trim().toUpperCase();
   const coords=coordsOf(row);
   if(!siteId||!/^[A-Z]{3}$/.test(country)||!coords||row?.runtime?.aliasOfSiteId||row?.map?.markerEligible===false||knownSiteIds.has(siteId))return false;
   knownSiteIds.add(siteId);return true;
  }).map(row=>{
   const aliasTarget=LEGACY_CANONICAL_ALIAS_IDS[String(row?.siteId||'')];
   if(!aliasTarget)return row;
   return {...row,
    operation:{...(row.operation||{}),commercialExtraction:false},
    map:{...(row.map||{}),markerEligible:false,aliasOfSiteId:aliasTarget},
    runtime:{...(row.runtime||{}),aliasOfSiteId:aliasTarget}
   };
  });
  const legacySiteRows=sources.filter(x=>LEGACY_GAMEPLAY_URLS.includes(x.url)).filter(x=>x.data?.datasetId?.startsWith('OMEGA_RESOURCE_SITE_LEGACY_GAMEPLAY_EXPANSION_PART_')).flatMap(x=>Array.isArray(x.data?.records)?x.data.records:[]);
   const canonicalLegacySites=Number(catalog?.legacyGameplayExpansion?.candidateRecordCount)===65?baseCatalogSites.slice(-65):baseCatalogSites.filter(row=>row?.runtime?.identityAuthority==='LEGACY_SITE_GAMEPLAY_EXPANSION_WITH_SOURCE_LINEAGE');
   const activeLegacySites=legacySiteRows.filter(row=>row?.siteId&&!row.runtime?.aliasOfSiteId&&row.map?.markerEligible!==false&&!LEGACY_CANONICAL_ALIAS_IDS[String(row.siteId)]&&!knownSiteIds.has(String(row.siteId)));
  const catalogSites=[...baseCatalogSites,...expansionSites,...acceptedMineplaySites,...activeLegacySites];
   const activeLegacyIds=new Set([...canonicalLegacySites,...activeLegacySites].filter(row=>row?.siteId&&row.map?.markerEligible!==false&&!row.runtime?.aliasOfSiteId&&!LEGACY_CANONICAL_ALIAS_IDS[String(row.siteId)]).map(row=>String(row.siteId)));
   const candidateReady=legacySiteRows.length===115&&activeLegacyIds.size===105;
   g.OmegaResourceLegacyGameplayExpansion={status:candidateReady?'READY':'PARTIAL',count:Math.max(legacySiteRows.length,canonicalLegacySites.length),candidateRecordCount:115,activeCandidateCount:activeLegacyIds.size,aliasCount:legacySiteRows.filter(row=>row.runtime?.aliasOfSiteId||row.map?.markerEligible===false).length,canonicalCandidateCount:canonicalLegacySites.length,loadedParts:sources.filter(x=>LEGACY_GAMEPLAY_URLS.includes(x.url)&&x.data?.records).length};
  g.Omega=g.Omega||{};g.Omega.ResourceLegacyGameplayExpansion=g.OmegaResourceLegacyGameplayExpansion;
  const masterById=new Map(masterSites.map(s=>[String(s.siteId),s]));
  const catalogById=new Map(catalogSites.map(s=>[String(s.siteId),s]));
  const discoveredGroups=[];
  for(const source of sources){
   if(source.url!=='resources.json'&&source.url!=='resources_2.json')continue;
   discoveredGroups.push(await discoverSourceSites(source.data));
  }
  const candidateGroups=[{rows:catalogSites,normalize:true},{rows:masterSites,normalize:true},...discoveredGroups.map(rows=>({rows,normalize:false}))];
  const byId=new Map(),physicalIndex=new Map();
  let mergedDepositAliases=0,candidateIndex=0;
  for(const group of candidateGroups){
   for(const sourceCandidate of group.rows){
    candidateIndex++;
    if(candidateIndex%300===0)await yieldResourceWorkToUi();
    const candidate=group.normalize?(normalizeSourceSite(sourceCandidate,sourceCandidate.countryId)||sourceCandidate):sourceCandidate;
    const normalized=normalizeSourceSite(candidate,candidate.countryId)||candidate;
   const id=String(normalized.siteId||'').trim(),coords=coordsOf(normalized);
   if(!id||!coords||!normalized.countryId)continue;
    if(normalized.runtime?.aliasOfSiteId||LEGACY_CANONICAL_ALIAS_IDS[id]||normalized.map?.markerEligible===false)continue;
   const masterRow=masterById.get(id)||{},catalogRow=catalogById.get(id)||{};
   const source=normalized.sourceSiteRecord||normalized;
   const resourceId=normalized.real?.resourceId||source.resourceId||source.resourceTypeId||source.resourceTypeKey||source.resId||catalogRow.identity?.resourceTypeId||'unknown';
   const countryId=cid(normalized.countryId||masterRow.countryId||catalogRow.countryId);
   const physicalKey=[countryId,String(resourceId).toLowerCase(),coords.lat.toFixed(4),coords.lng.toFixed(4)].join('|');
   const isDeposit=/^dep[-_]/i.test(String(source.id||id));
   const samePhysicalSite=isDeposit?physicalIndex.get(physicalKey):null;
   if(samePhysicalSite&&byId.has(samePhysicalSite)){
    const existing=byId.get(samePhysicalSite);
    existing.sourceDepositRecords=[...(existing.sourceDepositRecords||[]),source];
    existing.depositAliases=[...(existing.depositAliases||[]),id];
    mergedDepositAliases++;
    continue;
   }
   byId.set(id,{
    ...catalogRow,...masterRow,...normalized,
    siteId:id,countryId,
    siteName:normalized.siteName||masterRow.siteName||catalogRow.siteName||id,
    real:{...(catalogRow.real||{}),...(masterRow.real||{}),...(normalized.real||{}),resourceId},
    sourceSiteRecord:source,
    coordinates:coords,
    location:{...(catalogRow.location||{}),...(masterRow.location||{}),...(normalized.location||{}),coordinates:coords},
    identity:{...(catalogRow.identity||{}),...(masterRow.identity||{}),...(normalized.identity||{}),countryIso3:countryId,resourceTypeId:resourceId},
    operation:normalized.operation||source.operation||masterRow.operation||catalogRow.operation||{},
    ownership:normalized.ownership||source.ownership||masterRow.ownership||catalogRow.ownership||{},
    quantitative:normalized.quantitative||source.quantitative||masterRow.quantitative||catalogRow.quantitative||{},
    simulation:normalized.simulation||source.simulation||masterRow.simulation||catalogRow.simulation||{},
    logistics:normalized.logistics||source.logistics||masterRow.logistics||catalogRow.logistics||{},
    processing:normalized.processing||source.processing||masterRow.processing||catalogRow.processing||{},
    map:normalized.map||source.map||catalogRow.map||{},
    runtime:normalized.runtime||source.runtime||catalogRow.runtime||{},
    observedFacts:normalized.observedFacts||source.observedFacts||catalogRow.observedFacts||[],
    sources:normalized.sources||source.sources||catalogRow.sources||[]
   });
   if(!isDeposit)physicalIndex.set(physicalKey,id);
   }
  }
  sites=Array.from(byId.values());
  await rebuildSiteIndexes();
  const mapApi=g.Game?.Map,resourceState=mapApi?.resourceState,resourceCatalog=mapApi?.resourceCatalog;
  if(Array.isArray(resourceCatalog)){
   const known=new Set(resourceCatalog.map(r=>String(r.id||'').toLowerCase()));
   const extendedTypes={...(typeExtensions?.resource_types||{}),...(typeExtensions?.GSRSK_Master_Resource_Data_v14?.resource_types||{})};
   const knownSiteResourceIds=new Set();
   for(let index=0;index<sites.length;index++){
    if(index>0&&index%500===0)await yieldResourceWorkToUi();
    const site=sites[index];
    const resourceId=String(site.real?.resourceId||site.sourceSiteRecord?.resourceId||site.sourceSiteRecord?.resourceTypeId||site.sourceSiteRecord?.resId||site.identity?.resourceTypeId||'').trim().toLowerCase();
    if(!resourceId||knownSiteResourceIds.has(resourceId))continue;
    knownSiteResourceIds.add(resourceId);
    if(known.has(resourceId))continue;
    const meta=extendedTypes[resourceId]||{};
    resourceCatalog.push({id:resourceId,name:meta.name||resourceId.replace(/[_-]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase()),icon:meta.icon||resourceId.split(/[_-]+/).map(part=>part.slice(0,1)).join('').toUpperCase().slice(0,3)||'RS',color:meta.color||'#76b7d8'});
    known.add(resourceId);
   }
  }
  if(resourceState?.__omegaDefaultSelection&&resourceState.selectedResources instanceof Set){
   for(let index=0;index<sites.length;index++){
    if(index>0&&index%500===0)await yieldResourceWorkToUi();
    const site=sites[index],id=String(site.real?.resourceId||site.sourceSiteRecord?.resourceId||site.sourceSiteRecord?.resourceTypeId||site.sourceSiteRecord?.resId||site.identity?.resourceTypeId||'').trim().toLowerCase();
    if(id)resourceState.selectedResources.add(id);
   }
  }
  if(!sites.length)throw new Error('NO_INDIVIDUAL_RESOURCE_SITES_WITH_VALID_COORDINATES');
  if(sitesById.size!==sites.length)throw new Error('INDIVIDUAL_SITE_IDENTITY_NOT_UNIQUE');
  refreshSiteSelectorForCountry(g.Game?.currentActiveCountry||g.CountryIOS?.activeCountry);
  if(!String(g.Game?.currentActiveCountry||g.CountryIOS?.activeCountry||'').trim())setStatus('Resource site catalog ready. Select a country to view its sites.');
  g.Omega=g.Omega||{};
  g.Omega.IndividualResourceSiteBinding={version:VERSION,sites,select:setSelected,refresh:addMapMarkers,diagnostics:()=>{
   const coordinateStatusCounts={};
   for(const site of sites){const status=coordinateStatusOf(site);coordinateStatusCounts[status]=(coordinateStatusCounts[status]||0)+1;}
   const sourceRecordCounts=sources.reduce((counts,source)=>{
    if(source.url==='resources.json'||source.url==='resources_2.json'){
     const profiles=source.data?.GSRSK_Master_CountryProfiles_v14?.countryProfiles||{};
     counts.mineSites+=Object.values(profiles).reduce((sum,profile)=>sum+(Array.isArray(profile?.resource_infrastructure_context?.mineSites)?profile.resource_infrastructure_context.mineSites.length:0),0);
     counts.runtimeDeposits+=Array.isArray(source.data?.runtime_deposits)?source.data.runtime_deposits.length:0;
    }
    return counts;
   },{mineSites:0,runtimeDeposits:0});
   return {status:'READY',siteCount:sites.length,uniqueSiteIds:new Set(sites.map(s=>s.siteId)).size,countryCount:new Set(sites.map(s=>s.countryId)).size,sourceFiles:sources.map(x=>x.url),sourceRecordCounts,coordinateStatusCounts,mergedDepositAliases,
    mineplaySupplement:{datasetId:mineplay?.datasetId||null,sourceRecordCount:mineplayRows.length,acceptedSiteCount:acceptedMineplaySites.length,countryCount:new Set(acceptedMineplaySites.map(x=>cid(x.countryId||x.identity?.countryIso3))).size},
    individualMapping:true};
  }};
  attachMapRefreshHooks();scheduleMarkerRender();setTimeout(()=>scheduleMarkerRender(),1000);setTimeout(()=>scheduleMarkerRender(),3000);
  setStatus('Resource site data loaded.');
  try{if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')g.dispatchEvent(new g.CustomEvent('OMEGA_RESOURCE_SITE_BINDING_READY',{detail:{version:VERSION,siteCount:sites.length,countryCount:new Set(sites.map(s=>s.countryId)).size,sourceFiles:sources.map(x=>x.url)}}));}catch(_){}
 }catch(e){setStatus('Resource site data could not be loaded · '+(humanize(e?.message)||'an unexpected loading error')+'.');g.OmegaIndividualResourceSiteBindingError=String(e?.message||e);g.__OMEGA_RESOURCE_SITE_BINDING_INIT__=false;}
}
let resourceBindingInitScheduled=false;
function scheduleResourceBindingInitialization(){
 if(resourceBindingInitScheduled||g.__OMEGA_RESOURCE_SITE_BINDING_INIT__)return;
 resourceBindingInitScheduled=true;
 const start=()=>{resourceBindingInitScheduled=false;if(!g.__OMEGA_RESOURCE_SITE_BINDING_INIT__)void init();};
 // Resource-site JSON is not needed to paint the initial world UI. Begin its
 // large downloads and parsing during idle time, with a bounded fallback.
 if(typeof g.requestIdleCallback==='function')g.requestIdleCallback(start,{timeout:600});
 else setTimeout(start,0);
}
g.addEventListener?.('OMEGA_READY',scheduleResourceBindingInitialization);
g.addEventListener?.('load',()=>setTimeout(()=>{if(!g.__OMEGA_RESOURCE_SITE_BINDING_INIT__)scheduleResourceBindingInitialization();else scheduleMarkerRender();},500));
})(typeof window!=='undefined'?window:globalThis);
