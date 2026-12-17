/* OMEGA SHARED JSON ASSET LOADER v1.1.0
 * Coalesces requests and retains immutable session datasets, including read-only country API records.
 */
(function(g){
'use strict';
const VERSION='1.1.0';
if(g.OmegaSharedJsonAssetLoader?.VERSION===VERSION)return;
const state=g.__OMEGA_SHARED_JSON_ASSET_STATE__||
  (g.__OMEGA_SHARED_JSON_ASSET_STATE__={inflight:new Map(),values:new Map(),epochs:new Map()});
state.inflight=state.inflight||new Map();
state.values=state.values||new Map();
state.epochs=state.epochs||new Map();
const CANONICAL_SESSION_ASSET=/\/(?:countries|cities|population|economy|society|omega_home_ministry_country_police_baseline_v1|resources|resources_2|resource_site_reserve_simulation_v1|economy_global_profiles_v1|minister_country_roster_manifest_v1|country_general_data_registry_v1|country_sector_profiles_v1|country_factory_starting_baseline_v1|country_private_factory_starting_baseline_v1|resource_industrial_catalog_v1|resource_country_resource_context_index|country_sector_profile_schema_v1|omega_ui_photo_asset_catalog_v1)\.json$/i;
const COUNTRY_API_SESSION_ASSET=/\/api\/omega\/(?:country-domain\/[a-z0-9_-]+\/[^/]+|country-general-data\/[^/]+)$/i;
function resolveUrl(path){
  try{return new URL(String(path),g.location?.href||'https://omega.local/');}
  catch(_){return null;}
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
    if(!response||!response.ok)throw new Error(String(path)+': HTTP '+String(response?.status??'FETCH_FAILED'));
    return response.json();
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
function diagnostics(){return{version:VERSION,cachedEntries:state.values.size,inFlightRequests:state.inflight.size};}
g.OmegaSharedJsonAssetLoader=Object.freeze({VERSION,load,loadWith,clear,clearAll,diagnostics});
})(typeof window!=='undefined'?window:globalThis);
