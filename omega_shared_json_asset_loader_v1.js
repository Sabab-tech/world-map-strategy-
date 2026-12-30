/* OMEGA SHARED JSON ASSET LOADER v1.2.0
 * Coalesces session requests and parses larger JSON responses in a dedicated worker.
 * The worker is lazy-created; small assets and unsupported browsers keep the direct path.
 */
(function(g){
'use strict';
const VERSION='1.2.0';
if(g.OmegaSharedJsonAssetLoader?.VERSION===VERSION)return;
const SCRIPT_URL=g.document&&g.document.currentScript&&g.document.currentScript.src||null;
const MIN_WORKER_PARSE_BYTES=96*1024;
const state=g.__OMEGA_SHARED_JSON_ASSET_STATE__||
  (g.__OMEGA_SHARED_JSON_ASSET_STATE__={inflight:new Map(),values:new Map(),epochs:new Map()});
state.inflight=state.inflight||new Map();
state.values=state.values||new Map();
state.epochs=state.epochs||new Map();
state.parserWorker=state.parserWorker||null;
state.parserSequence=state.parserSequence||0;
state.parserPending=state.parserPending||new Map();
const CANONICAL_SESSION_ASSET=/\/(?:countries|cities|population|economy|society|omega_home_ministry_country_police_baseline_v1|resources|resources_2|resource_site_reserve_simulation_v1|economy_global_profiles_v1|minister_country_roster_manifest_v1|country_general_data_registry_v1|country_sector_profiles_v1|country_factory_starting_baseline_v1|country_private_factory_starting_baseline_v1|resource_industrial_catalog_v1|resource_country_resource_context_index|country_sector_profile_schema_v1|omega_ui_photo_asset_catalog_v1)\.json$/i;
const COUNTRY_API_SESSION_ASSET=/\/api\/omega\/(?:country-domain\/[a-z0-9_-]+\/[^/]+|country-general-data\/[^/]+)$/i;
function resolveUrl(path){
  try{return new URL(String(path),g.location?.href||'https://omega.local/');}
  catch(_){return null;}
}
function workerUrl(){
  try{return new URL('./omega_json_parse_worker_v1.js',SCRIPT_URL||g.location?.href||'https://omega.local/').href;}
  catch(_){return 'omega_json_parse_worker_v1.js';}
}
function ensureParserWorker(){
  if(state.parserWorker)return state.parserWorker;
  if(typeof g.Worker!=='function')return null;
  let worker;
  try{worker=new g.Worker(workerUrl(),{name:'omega-json-parser'});}
  catch(_){return null;}
  worker.onmessage=function(event){
    const data=event&&event.data||{},pending=state.parserPending.get(data.id);
    if(!pending)return;
    state.parserPending.delete(data.id);
    if(data.error)pending.reject(new Error(String(data.error)));
    else pending.resolve(data.value);
  };
  worker.onerror=function(event){
    const error=new Error(String(event&&event.message||'OMEGA_JSON_WORKER_FAILED'));
    try{worker.terminate();}catch(_){}
    if(state.parserWorker===worker)state.parserWorker=null;
    for(const pending of state.parserPending.values())pending.reject(error);
    state.parserPending.clear();
  };
  state.parserWorker=worker;
  return worker;
}
function parseInWorker(message,transfer,fallback){
  const worker=ensureParserWorker();
  if(!worker)return Promise.resolve().then(fallback);
  const id=++state.parserSequence;
  return new Promise((resolve,reject)=>{
    state.parserPending.set(id,{resolve,reject});
    try{worker.postMessage(Object.assign({id:id},message),transfer||[]);}
    catch(error){state.parserPending.delete(id);reject(error);}
  }).catch(()=>fallback());
}
function parseJsonText(text,source){
  const raw=String(text==null?'':text);
  if(raw.length<MIN_WORKER_PARSE_BYTES)return JSON.parse(raw);
  return parseInWorker({text:raw},[],()=>JSON.parse(raw));
}
function parseJsonBuffer(buffer,source){
  if(!(buffer instanceof ArrayBuffer))return Promise.reject(new Error('OMEGA_JSON_BUFFER_REQUIRED'));
  if(buffer.byteLength<MIN_WORKER_PARSE_BYTES){
    const decoder=new TextDecoder('utf-8');
    return JSON.parse(decoder.decode(buffer));
  }
  const fallback=()=>JSON.parse(new TextDecoder('utf-8').decode(buffer));
  // Transfer a copy so the original buffer remains available for safe fallback.
  const transferable=buffer.slice(0);
  return parseInWorker({bytes:transferable},[transferable],fallback);
}
async function parseResponse(response,path){
  if(!response||response.ok===false)throw new Error(String(path||'JSON')+': HTTP '+String(response?.status??'FETCH_FAILED'));
  if(typeof g.Worker==='function'&&typeof response.arrayBuffer==='function'){
    const buffer=await response.arrayBuffer();
    return parseJsonBuffer(buffer,path);
  }
  if(typeof response.text==='function')return parseJsonText(await response.text(),path);
  if(typeof response.json==='function')return response.json();
  throw new Error('OMEGA_JSON_RESPONSE_UNSUPPORTED:'+String(path||''));
}
function isSessionAsset(path){
  const url=resolveUrl(path),pathname=url?.pathname||String(path||'');
  return CANONICAL_SESSION_ASSET.test(pathname)||COUNTRY_API_SESSION_ASSET.test(pathname);
}
function sharedKey(path){
  const url=resolveUrl(path);
  if(!url)return String(path).replace(/^\.\//,'');
  if(isSessionAsset(url.pathname)){url.search='';url.hash='';}
  return url.href;
}
function loadWith(path,loader){
  const key=sharedKey(path);
  if(state.values.has(key))return Promise.resolve(state.values.get(key));
  const active=state.inflight.get(key);
  if(active)return active;
  if(typeof loader!=='function')return Promise.reject(new Error('OMEGA_SHARED_JSON_LOADER_REQUIRED:'+path));
  const epoch=state.epochs.get(key)||0;
  const operation=Promise.resolve().then(loader);
  state.inflight.set(key,operation);
  return operation.then(value=>{
    if(value!==null&&value!==undefined&&isSessionAsset(key)&&epoch===(state.epochs.get(key)||0))
      state.values.set(key,value);
    return value;
  }).finally(()=>{
    if(state.inflight.get(key)===operation)state.inflight.delete(key);
  });
}
function load(path){
  return loadWith(path,async()=>{
    if(typeof g.fetch!=='function')throw new Error('OMEGA_SHARED_JSON_FETCH_UNAVAILABLE:'+path);
    const response=await g.fetch(path,{cache:'no-store'});
    return parseResponse(response,path);
  });
}
function clear(path){
  const key=sharedKey(path);
  const hadValue=state.values.delete(key),hadRequest=state.inflight.has(key);
  state.epochs.set(key,(state.epochs.get(key)||0)+1);
  state.inflight.delete(key);
  return hadValue||hadRequest;
}
function clearAll(){
  const count=state.values.size;
  state.values.clear();
  for(const key of state.inflight.keys())state.epochs.set(key,(state.epochs.get(key)||0)+1);
  state.inflight.clear();
  return count;
}
function diagnostics(){return{version:VERSION,cachedEntries:state.values.size,inFlightRequests:state.inflight.size,workerAvailable:typeof g.Worker==='function',workerReady:!!state.parserWorker,pendingParses:state.parserPending.size};}
g.OmegaSharedJsonAssetLoader=Object.freeze({VERSION,load,loadWith,clear,clearAll,parseJsonText,parseJsonBuffer,parseResponse,diagnostics});
})(typeof window!=='undefined'?window:globalThis);
