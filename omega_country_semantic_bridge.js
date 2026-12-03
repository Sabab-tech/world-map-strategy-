/* OMEGA CANONICAL IDENTITY BRIDGE v5.2.0-PRODUCTION
 * Single runtime identity spine for countries, cities and generic data discovery.
 * countries.json is the sole creator of canonical country identities.
 * Other datasets may enrich existing identities but may never create new country IDs.
 */
(function(g){
'use strict';
const VERSION='5.2.0-PRODUCTION';
const DFS_VERSION=VERSION;
const S=v=>String(v==null?'':v).trim();
const N=v=>S(v).normalize('NFKC').replace(/[?!,.:;'\"“”‘’(){}[\]<>—–]/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
const O=v=>v&&typeof v==='object'&&!Array.isArray(v);
const A=v=>Array.isArray(v)?v:[];
const isNode=typeof process!=='undefined'&&!!process?.versions?.node&&typeof window==='undefined';
const state={ready:false,error:null,loadedAt:null,promise:null,countries:new Map(),countryAliases:new Map(),countryAliasFirstTokenIndex:new Map(),cities:new Map(),cityAliases:new Map(),cityAliasFirstTokenIndex:new Map(),datasets:new Map(),sourceCounts:{}};
const dfsState={ready:false,error:null,knowledge:null,meta:[],registry:new Map(),capabilities:new Map(),entityIndex:new Map(),fieldIndex:new Map(),promise:null,context:{}};
function rows(r){if(Array.isArray(r))return r;if(Array.isArray(r?.countries))return r.countries;if(Array.isArray(r?.data))return r.data;if(O(r))return Object.entries(r).map(([k,v])=>O(v)?({...v,__sourceKey:k}):({id:k,name:v,__sourceKey:k}));return[];}
function idOf(x,key=''){const i=O(x?.identity)?x.identity:(x||{});return S(i.iso2||i.countryCode||i.country_code||i.code||i.id||i.canonicalId||key).toUpperCase();}
function nameOf(x,key=''){const i=O(x?.identity)?x.identity:(x||{});return S(i.name||i.countryName||i.country_name||i.shortName||i.displayName||i.officialName||x?.name||key);}
function indexAliasByFirstToken(index,normalized){const first=normalized.split(' ')[0];if(!first)return;const bucket=index.get(first)||new Set();bucket.add(normalized);index.set(first,bucket);}
function addCountryAlias(id,v){const n=N(v),canonical=S(id).toUpperCase();if(!n||!canonical)return;const set=state.countryAliases.get(n)||new Set();set.add(canonical);state.countryAliases.set(n,set);indexAliasByFirstToken(state.countryAliasFirstTokenIndex,n);}
function registerCountry(x,key='',source='countries.json',allowCreate=true){if(!O(x))return null;const id=idOf(x,key),name=nameOf(x,key);if(!id||!name)return null;if(!allowCreate&&!state.countries.has(id))return null;const old=state.countries.get(id)||{id,names:[],officialName:'',sources:[],cities:[],raw:null,datasets:Object.create(null)};const aliases=[...A(x.aliases),...A(x.alias_names),...A(x.altNames),...A(x.alternateNames)];old.names=[...new Set([...old.names,name,S(x.officialName),S(x.shortName),S(x.displayName),S(x.nativeName),...aliases].filter(Boolean))];if(S(x.officialName))old.officialName=S(x.officialName);old.sources=[...new Set([...old.sources,source].filter(Boolean))];old.raw=old.raw||x;if(source)old.datasets[source]=x;state.countries.set(id,old);for(const n of old.names)addCountryAlias(id,n);for(const k of ['iso2','iso3','isoCode','countryCode','country_code','code','id','canonicalId'])if(S(x?.[k]))addCountryAlias(id,x[k]);return old;}
function ingestCountries(r){const a=rows(r);state.sourceCounts.countries=a.length;for(const x of a){const row=registerCountry(x,x?.__sourceKey||'','countries.json',true);if(row){try{const u=g.OmegaUniversalEntityIdentityEngine||g.OmegaUnifiedIdentity;u?.registerCanonical?.('COUNTRY',row.id,row.raw,row.names);}catch(_){}}}}
function cityObject(v,role=''){if(!O(v)||!S(v.name))return null;const city={...v,name:S(v.name),role:S(v.role||role||v.type||'').toUpperCase()};city.countryId=S(v.countryId||v.countryCode||v.iso2||v.iso3||'').toUpperCase();return city;}
function canonicalCityId(countryId,name){return`${S(countryId).toUpperCase()}:${N(name).replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'')}`;}
function addCityAlias(id,v){const n=N(v);if(!n||!id)return;const set=state.cityAliases.get(n)||new Set();set.add(id);state.cityAliases.set(n,set);indexAliasByFirstToken(state.cityAliasFirstTokenIndex,n);}
function ingestCities(r){const a=rows(r);state.sourceCounts.cities=a.length;for(const x of a){const countryName=nameOf(x,x?.__sourceKey||'');let countryId=S(x?.countryId||x?.countryCode||x?.iso2||x?.iso3||'').toUpperCase();if(!countryId){const ids=state.countryAliases.get(N(countryName));countryId=ids instanceof Set&&ids.size===1?[...ids][0]:'';}const country=countryId?state.countries.get(countryId):null;if(!country)continue;const collected=[];const pushOne=(v,role='')=>{const c=cityObject(v,role);if(c)collected.push(c);};const push=(v,role='')=>{for(const z of A(v))pushOne(z,role);};pushOne(x.capital,'CAPITAL');push(x.economic,'ECONOMIC');push(x.military,'MILITARY');push(x.secret,'SECRET');push(x.cities,'CITY');const merged=state.cities.get(countryId)||new Map();for(const city of collected){const cityId=S(city.id||city.cityId||city.canonicalId)||canonicalCityId(countryId,city.name);const record={...city,id:cityId,canonicalId:cityId,countryId};const prior=merged.get(cityId);merged.set(cityId,prior?{...prior,...record,name:prior.name||record.name}:record);addCityAlias(cityId,city.name);addCityAlias(cityId,cityId);}state.cities.set(countryId,merged);country.cities=[...merged.values()].map(x=>({...x}));try{const u=g.OmegaUniversalEntityIdentityEngine||g.OmegaUnifiedIdentity;for(const city of merged.values())u?.registerCanonical?.('CITY',city.id,city,[city.name,city.id]);}catch(_){}}}
function ingestRelations(r){const root=r?.RELATION_GENERATION_ENGINE?.srie_v2_asymmetrical_salience||r?.srie_v2_asymmetrical_salience||{};let count=0;for(const[k,v]of Object.entries(root)){if(!O(v))continue;const id=S(v.country_code||k).toUpperCase(),country=state.countries.get(id);if(country){country.sources=[...new Set([...(country.sources||[]),'relation_generation_engine.json'])];country.datasets['relation_generation_engine.json']=v;for(const alias of [v.country_name,k])if(S(alias))addCountryAlias(id,alias);count++;}}state.sourceCounts.relations=count;}
function ingestRawDataset(r,source){if(r===undefined||r===null)return;state.datasets.set(source,r);state.sourceCounts[source]=1;}
const sharedJsonState=g.__OMEGA_SHARED_JSON_ASSET_STATE__||(g.__OMEGA_SHARED_JSON_ASSET_STATE__={inflight:new Map(),values:new Map(),epochs:new Map()});
sharedJsonState.inflight=sharedJsonState.inflight||new Map();
sharedJsonState.values=sharedJsonState.values||new Map();
sharedJsonState.epochs=sharedJsonState.epochs||new Map();
function sharedJsonKey(path){try{const url=new URL(String(path),g.location?.href||'https://omega.local/');if(/\/(?:countries|cities|resources|resources_2|resource_site_reserve_simulation_v1)\.json$/i.test(url.pathname)){url.search='';url.hash='';}return url.href;}catch(_){return String(path).replace(/^\.\//,'');}}
async function loadSharedJsonAsset(path){
 const key=sharedJsonKey(path);
 if(sharedJsonState.values.has(key))return sharedJsonState.values.get(key);
 const active=sharedJsonState.inflight.get(key);
 if(active)return active;
 const epoch=sharedJsonState.epochs.get(key)||0;
 const operation=(async()=>{const response=await fetch(path,{cache:'no-store'});if(!response.ok)throw Error(`${path}: HTTP ${response.status}`);return response.json();})();
 sharedJsonState.inflight.set(key,operation);
 try{
  const value=await operation;
  let cacheable=false;
  try{cacheable=/\/(?:countries|cities|resources|resources_2|resource_site_reserve_simulation_v1)\.json$/i.test(new URL(key).pathname);}catch(_){}
  // These canonical datasets are immutable during a browser session and are
  // consumed by both the identity bridge and resource gameplay loader. Keep
  // one parsed object, not multiple 4+ MiB network/JSON copies. A service-worker
  // update bumps the epoch so an older in-flight response cannot repopulate it.
  if(cacheable&&epoch===(sharedJsonState.epochs.get(key)||0))sharedJsonState.values.set(key,value);
  return value;
 }finally{if(sharedJsonState.inflight.get(key)===operation)sharedJsonState.inflight.delete(key);}
}
function clearSharedJsonAsset(path){
 const key=sharedJsonKey(path),hadValue=sharedJsonState.values.delete(key),hadRequest=sharedJsonState.inflight.has(key);
 sharedJsonState.epochs.set(key,(sharedJsonState.epochs.get(key)||0)+1);
 sharedJsonState.inflight.delete(key);
 return hadValue||hadRequest;
}
g.OmegaSharedJsonAssetLoader=g.OmegaSharedJsonAssetLoader||Object.freeze({load:loadSharedJsonAsset,clear:clearSharedJsonAsset});
async function loadJson(p,optional=false){try{if(isNode){const fs=await import('node:fs/promises');const base=S(process.env.OMEGA_ROOT||process.cwd());const text=await fs.readFile(`${base}/${p}`,'utf8');return JSON.parse(text);}const loader=g.OmegaSharedJsonAssetLoader;if(loader&&typeof loader.load==='function')return await loader.load(p);const r=await fetch(p,{cache:'no-store'});if(!r.ok){if(optional)return null;throw Error(`${p}: HTTP ${r.status}`);}return await r.json();}catch(e){if(optional)return null;throw e;}}
async function init(){if(state.promise)return state.promise;state.promise=(async()=>{state.ready=false;state.error=null;try{const files=[['countries.json',false],['cities.json',false],['resources.json',false],['resources_2.json',true],['resource_ontology.json',true],['relation_generation_engine.json',true],['economy.json',true],['population.json',true]];const loaded=await Promise.all(files.map(([p,o])=>loadJson(p,o)));state.datasets.clear();state.countries.clear();state.countryAliases.clear();state.countryAliasFirstTokenIndex.clear();state.cities.clear();state.cityAliases.clear();state.cityAliasFirstTokenIndex.clear();state.sourceCounts={};for(let i=0;i<files.length;i++)if(loaded[i]!==null&&loaded[i]!==undefined)state.datasets.set(files[i][0],loaded[i]);ingestCountries(loaded[0]);if(loaded[5])ingestRelations(loaded[5]);ingestCities(loaded[1]);for(let i=2;i<files.length;i++)if(i!==5)ingestRawDataset(loaded[i],files[i][0]);state.loadedAt=Date.now();state.ready=true;installRuntimeBridges();return true;}catch(e){state.error=String(e);state.ready=false;console.error('[OMEGA Canonical Identity]',e);return false;}})();return state.promise;}
function rankMatches(text,map,contextCountryId=null,firstTokenIndex=null){
 const q=N(text);if(!q)return[];
 const hits=[];
 const exactIds=map.get(q);
 if(exactIds){
  for(const id of exactIds instanceof Set?exactIds:[exactIds])hits.push({id,alias:q,score:1});
  hits.sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  return hits;
 }
 // A query only needs aliases whose first token occurs in it. Avoid walking
 // every country/city alias and sorting the full roster on every resolution.
 const candidates=new Set();
 if(firstTokenIndex)for(const token of q.split(' ')){
  const aliases=firstTokenIndex.get(token);
  if(aliases)for(const alias of aliases)candidates.add(alias);
 }
 for(const alias of candidates){
  if(!alias||alias.length<2)continue;
  const boundary=(` ${q} `).includes(` ${alias} `)||q.startsWith(alias+' ')||q.endsWith(' '+alias);
  if(!boundary)continue;
  const ids=map.get(alias);
  for(const id of ids instanceof Set?ids:[ids]){
   const sameContext=contextCountryId&&S(id).split(':')[0]===S(contextCountryId).toUpperCase();
   const base=Math.min(.995,.76+alias.length/Math.max(100,q.length*2));
   hits.push({id,alias,score:Math.min(1,base+(sameContext?.004:0))});
  }
 }
 hits.sort((a,b)=>b.score-a.score||b.alias.length-a.alias.length||String(a.id).localeCompare(String(b.id)));
 return hits;
}
function resolveCountry(q){const hits=rankMatches(q,state.countryAliases,null,state.countryAliasFirstTokenIndex);if(!hits.length)return null;const best=hits[0],sameAlias=hits.filter(x=>x.alias===best.alias),uniqueIds=[...new Set(sameAlias.map(x=>x.id))];if(uniqueIds.length>1)return{id:null,type:'COUNTRY',confidence:best.score,surface:best.alias,source:'AMBIGUOUS_COUNTRY_IDENTITY',candidates:sameAlias.map(x=>({id:x.id,surface:x.alias,confidence:x.score})),raw:null};const id=S(best.id).toUpperCase();return{id,type:'COUNTRY',confidence:best.score,surface:best.alias,source:'OMEGA_CANONICAL_COUNTRY_REGISTRY',raw:state.countries.get(id)||null};}
function resolveCity(q,contextCountryId=null){const hits=rankMatches(q,state.cityAliases,contextCountryId,state.cityAliasFirstTokenIndex);if(!hits.length)return null;const best=hits[0],second=hits[1];if(second&&best.alias===second.alias&&best.id!==second.id&&best.score===second.score)return{id:null,type:'CITY',confidence:best.score,surface:best.alias,source:'AMBIGUOUS_CITY_IDENTITY',candidates:hits.filter(x=>x.alias===best.alias).map(x=>({id:x.id,confidence:x.score})),raw:null};const[countryId]=S(best.id).split(':');return{id:best.id,type:'CITY',confidence:best.score,surface:best.alias,countryId,source:'OMEGA_CANONICAL_CITY_REGISTRY',raw:state.cities.get(countryId)?.get(best.id)||null};}
function resolve(q){const country=resolveCountry(q),city=resolveCity(q,country?.id||null);if(city?.id&&(!country?.id||city.confidence>country.confidence))return city;return country;}
function allCities(countryId){return[...(state.cities.get(S(countryId).toUpperCase())?.values()||[])].map(x=>({...x}));}
function exportData(){return{countries:[...state.countries.values()].map(c=>({...c,cities:allCities(c.id)})),cities:[...state.cities.values()].flatMap(m=>[...m.values()].map(x=>({...x}))),datasets:[...state.datasets.keys()],sourceCounts:{...state.sourceCounts},authority:'OMEGA_CANONICAL_COUNTRY_REGISTRY'};}
function countryBrief(q){const h=resolveCountry(q);if(!h?.id)return null;const c=state.countries.get(h.id),cities=allCities(h.id);return{countryId:h.id,countryName:c?.names?.[0]||h.surface,realCountryName:c?.officialName||c?.names?.[0]||h.surface,cities,cityCount:cities.length,sources:c?.sources||[],datasets:Object.keys(c?.datasets||{})};}
function getDatasetRecord(source,countryId,surface=''){const root=state.datasets.get(source);if(root==null)return null;const canonical=S(countryId).toUpperCase(),candidateNames=[N(surface),S(surface).toUpperCase(),N(String(surface).replace(/_/g,' '))].filter(Boolean);if(O(root)){for(const key of [canonical,...candidateNames])if(root[key]!==undefined)return root[key];}let found=null;const walk=v=>{if(found||!O(v))return;if(Array.isArray(v)){for(const x of v)walk(x);return;}const id=S(v.countryCode||v.country_code||v.iso2||v.iso3||v.code||v.id||'').toUpperCase();const name=N(v.countryName||v.country_name||v.name||v.officialName||'');if((id&&canonical&&id===canonical)||(name&&candidateNames.includes(name))){found=v;return;}for(const x of Object.values(v))if(O(x)||Array.isArray(x))walk(x);};walk(root);return found;}
function parseCountry(question,context={}){
  const hit=resolveCountry(question);
  if(!hit?.id)return{entities:{country:hit||null},countryId:null,countryBrief:null,responseTemplate:{type:'COUNTRY_UNRESOLVED'}};
  const brief=countryBrief(hit.surface||question);
  return{
    entities:{country:hit},
    countryId:hit.id,
    countryBrief:brief,
    responseTemplate:{type:context?.initialTurn===true?'COUNTRY_FIRST_TURN':'COUNTRY_CONTEXT'}
  };
}
function canonicalizePlan(question,plan){if(!plan||typeof plan!=='object')return plan;const semantic=plan.semantic&&typeof plan.semantic==='object'?{...plan.semantic}:{};const country=resolveCountry(question),city=resolveCity(question,country?.id||null);let entityCountry=country?.id?country:null;if(city?.id&&!entityCountry){const cityCountry=state.countries.get(city.countryId);entityCountry={id:city.countryId,type:'COUNTRY',confidence:city.confidence,source:'CITY_PARENT_COUNTRY',surface:cityCountry?.names?.[0]||city.countryId,raw:cityCountry||null};}if(entityCountry){semantic.entities={...(semantic.entities||{}),country:entityCountry};semantic.unresolved=A(semantic.unresolved).filter(x=>x!=='COUNTRY');semantic.confidence=Math.max(Number(semantic.confidence||0),entityCountry.confidence);}if(city?.id){semantic.entities={...(semantic.entities||{}),city};semantic.unresolved=A(semantic.unresolved).filter(x=>x!=='CITY');}if(entityCountry||city?.id){semantic.executable=semantic.operation!=='UNKNOWN'&&semantic.unresolved.length===0;semantic.identityAuthority='OMEGA_CANONICAL_IDENTITY_BRIDGE';const out={...plan,semantic,entities:semantic.entities};if(entityCountry)out.countryId=entityCountry.id;if(city?.id)out.cityId=city.id;if(entityCountry)out.countryBrief=countryBrief(entityCountry.surface);return out;}return plan;}
function pathRead(root,path){let cur=root;const parts=S(path).replace(/^\$\.?/,'').replace(/\[\]/g,'').split('.').filter(Boolean);for(const part of parts){if(cur==null)return undefined;const m=part.match(/^(.+)\[(\d+)\]$/);if(m){cur=cur[m[1]]?.[Number(m[2])];}else cur=cur[part];}return cur;}
function loadMeta(k){const list=A(k?.data_finding?.dataset_capabilities);return list.filter(O).map(x=>({...x,capabilities:A(x.capabilities),identityFields:A(x.identityFields),fieldMappings:O(x.fieldMappings)?x.fieldMappings:{}}));}
function capAdd(cap,item){const c=S(cap).toUpperCase();if(!c)return;const list=dfsState.capabilities.get(c)||[];list.push(item);dfsState.capabilities.set(c,list);}
function registerMeta(meta,raw,authority='EXPLICIT_METADATA'){const name=S(meta.dataset||meta.name);if(!name)return;const entry={...meta,dataset:name,raw,authority};dfsState.registry.set(name,entry);for(const cap of A(meta.capabilities))capAdd(cap,{dataset:name,metadata:entry});for(const [cap,mapping]of Object.entries(meta.fieldMappings||{})){const c=S(cap).toUpperCase(),e={dataset:name,capability:c,mapping,authority};const list=dfsState.fieldIndex.get(c)||[];list.push(e);dfsState.fieldIndex.set(c,list);capAdd(c,{dataset:name,metadata:entry});}}
function inferRegister(name,raw){if(dfsState.registry.has(name))return;registerMeta({dataset:name,capabilities:[],identityFields:['countryId','countryCode','country_code','iso2','iso3','code','id','name','countryName','country_name'],fieldMappings:{}},raw,'HEURISTIC_SCHEMA_DISCOVERY');}
function recordSurfaces(record,meta,keyHint=''){const values=[];for(const k of A(meta.identityFields)){const v=pathRead(record,k);if(v!=null)values.push(v);}for(const k of ['countryId','countryCode','country_code','iso2','iso3','code','id','name','countryName','country_name'])if(record?.[k]!=null)values.push(record[k]);if(keyHint)values.push(keyHint);return values.map(S).filter(Boolean);}
function indexRecord(dataset,locator,record,meta,keyHint=''){if(!O(record))return;for(const surface of recordSurfaces(record,meta,keyHint)){const hit=resolveCountry(surface);if(hit?.id){const byDataset=dfsState.entityIndex.get(hit.id)||new Map();const list=byDataset.get(dataset)||[];list.push({locator,record,keyHint,identity:hit});byDataset.set(dataset,list);dfsState.entityIndex.set(hit.id,byDataset);return;}}}
function indexDataset(name,meta){const raw=meta.raw;if(raw==null)return;if(meta.recordKeyIsIdentity&&O(raw)){for(const[k,v]of Object.entries(raw))indexRecord(name,`[${JSON.stringify(k)}]`,v,meta,k);return;}if(Array.isArray(raw)){raw.forEach((v,i)=>indexRecord(name,`root[${i}]`,v,meta));return;}if(O(raw)){const locator=S(meta.recordLocator||'root');if(locator&&locator!=='root'){const arr=pathRead(raw,locator);if(Array.isArray(arr)){arr.forEach((v,i)=>indexRecord(name,`${locator}[${i}]`,v,meta));return;}}indexRecord(name,'root',raw,meta);for(const[k,v]of Object.entries(raw))if(O(v))indexRecord(name,k,v,meta,k);}}
async function dfsInit(){if(dfsState.promise)return dfsState.promise;dfsState.promise=(async()=>{try{const knowledgePath='offline_semantic_knowledge.json';const fs=await import('node:fs/promises');const base=S(process.env.OMEGA_ROOT||process.cwd());const knowledge=JSON.parse(await fs.readFile(`${base}/${knowledgePath}`,'utf8'));dfsState.knowledge=knowledge;dfsState.meta=loadMeta(knowledge);dfsState.registry.clear();dfsState.capabilities.clear();dfsState.entityIndex.clear();dfsState.fieldIndex.clear();const loaded=await Promise.all(dfsState.meta.map(async meta=>{try{return [meta,await loadJson(meta.dataset,!!meta.optional)];}catch(_){return [meta,null];}}));for(const [meta,raw] of loaded)if(raw!=null){registerMeta(meta,raw,'EXPLICIT_METADATA');indexDataset(meta.dataset,dfsState.registry.get(meta.dataset));}dfsState.ready=true;return true;}catch(e){dfsState.error=String(e);dfsState.ready=false;return false;}})();return dfsState.promise;}
function dfsPlan(request={}){return{engine:'OMEGA_DATA_FINDING_SYSTEM',version:DFS_VERSION,ready:dfsState.ready,query:request?.query||request?.question||null,datasets:dfsState.meta.map(x=>x.dataset),registrySize:dfsState.registry.size,capabilityCount:dfsState.capabilities.size,entityCount:dfsState.entityIndex.size,authority:'CANONICAL_IDENTITY_AND_METADATA'}}
function dfsExecute(request={}){const q=S(request?.query||request?.question||''),country=request?.countryId||request?.countryCode||resolveCountry(q)?.id||null,metadataCap=S(request?.capability||request?.operation||'').toUpperCase();const results=[];if(country){const indexed=dfsState.entityIndex.get(U(country));if(indexed)for(const [dataset,rows]of indexed.entries())for(const row of rows)results.push({dataset,locator:row.locator,record:row.record,identity:row.identity,authority:'CANONICAL_COUNTRY_IDENTITY'});}if(metadataCap){for(const row of dfsState.capabilities.get(metadataCap)||[])results.push({dataset:row.dataset,metadata:row.metadata,authority:row.authority||'EXPLICIT_METADATA'});}return{ok:results.length>0,status:results.length?'RESOLVED':'NOT_FOUND',query:q,countryId:country,results:[...new Map(results.map(x=>[x.dataset+'::'+x.locator+ '::'+x.authority, x])).values()].slice(0,2000)};}
function dfsDiagnostics(){return{engine:'OMEGA_DATA_FINDING_SYSTEM',version:DFS_VERSION,ready:dfsState.ready,error:dfsState.error||null,metadataDatasets:dfsState.meta.map(x=>x.dataset),registrySize:dfsState.registry.size,capabilityCount:dfsState.capabilities.size,entityCount:dfsState.entityIndex.size,authority:'CANONICAL_IDENTITY_AND_METADATA'};}
function dfsSelfTest(){return{ok:dfsState.ready===true&&dfsState.meta.length>0,status:dfsState.ready===true?'RESOLVED':'NOT_READY',version:DFS_VERSION,metadataDatasets:dfsState.meta.map(x=>x.dataset),registrySize:dfsState.registry.size,entityCount:dfsState.entityIndex.size};}
function contextSet(context={}){dfsState.context=O(context)?{...context}:{};return{ok:true,keys:Object.keys(dfsState.context)};}
function installRuntimeBridges(){g.OmegaCanonicalIdentityRegistry=g.OmegaCanonicalIdentityRegistry||{VERSION,init,resolveCountry,resolveCity,resolve,countryBrief,canonicalizePlan,diagnostics:()=>({VERSION,ready:state.ready,countryCount:state.countries.size,cityCount:[...state.cities.values()].reduce((n,m)=>n+m.size,0),datasets:[...state.datasets.keys()]})};g.OmegaCountrySemanticBridge=g.OmegaCountrySemanticBridge||g.OmegaCanonicalIdentityRegistry;g.OmegaDataFindingSystem={VERSION:DFS_VERSION,init:dfsInit,plan:dfsPlan,execute:dfsExecute,diagnostics:dfsDiagnostics,selfTest:dfsSelfTest,contextSet};}
async function initRuntime(){return init();}
function diagnostics(){const cityCount=[...state.cities.values()].reduce((n,m)=>n+m.size,0),canonicalRosterCount=Number(state.sourceCounts.countries||0),complete=state.ready&&canonicalRosterCount>0&&state.countries.size===canonicalRosterCount;return{VERSION,ready:state.ready,error:state.error||null,loadedAt:state.loadedAt,countryCount:state.countries.size,canonicalRosterCount,complete,cityCount,totalCityRecords:cityCount,datasets:[...state.datasets.keys()],sourceCounts:{...state.sourceCounts},dataFinding:dfsDiagnostics(),authority:'countries.json'}}
function getDataset(path){const key=S(path).replace(/^\.\//,'');return state.datasets.has(key)?state.datasets.get(key):undefined;}
g.OmegaCanonicalIdentityRegistry=g.OmegaCanonicalIdentityRegistry||{VERSION,init,resolveCountry,resolveCity,resolve,countryBrief,exportData,parseCountry,canonicalizePlan,diagnostics,getDataset};
g.OmegaCountrySemanticBridge=g.OmegaCountrySemanticBridge||g.OmegaCanonicalIdentityRegistry;
g.OmegaDataFindingSystem=g.OmegaDataFindingSystem||{VERSION:DFS_VERSION,init:dfsInit,plan:dfsPlan,execute:dfsExecute,diagnostics:dfsDiagnostics,selfTest:dfsSelfTest,contextSet};
if(typeof module!=='undefined'&&module.exports)module.exports=g.OmegaCountrySemanticBridge;
})(typeof globalThis!=='undefined'?globalThis:window);
