/* OMEGA SHARED JSON ASSET LOADER v1
 * Starts before map/runtime scripts so every consumer can share one in-flight
 * request and one parsed immutable copy for canonical browser datasets.
 */
(function(g){
'use strict';
const VERSION='1.0.0';
if(g.OmegaSharedJsonAssetLoader?.VERSION===VERSION)return;
const state=g.__OMEGA_SHARED_JSON_ASSET_STATE__||
  (g.__OMEGA_SHARED_JSON_ASSET_STATE__={inflight:new Map(),values:new Map(),epochs:new Map()});
state.inflight=state.inflight||new Map();
state.values=state.values||new Map();
state.epochs=state.epochs||new Map();
const CANONICAL_SESSION_ASSET=/\/(?:countries|cities|population|economy|omega_home_ministry_country_police_baseline_v1|resources|resources_2|resource_site_reserve_simulation_v1)\.json$/i;
function resolveUrl(path){
  try{return new URL(String(path),g.location?.href||'https://omega.local/');}
  catch(_){return null;}
}
function sharedKey(path){
  const url=resolveUrl(path);
  if(!url)return String(path).replace(/^\.\//,'');
  if(CANONICAL_SESSION_ASSET.test(url.pathname)){
    // These checked-in datasets are immutable for one browser session. Ignore
    // cache-busting query strings so versioned and unversioned callers coalesce.
    url.search='';url.hash='';
  }
  return url.href;
}
async function load(path){
  const key=sharedKey(path);
  if(state.values.has(key))return state.values.get(key);
  const active=state.inflight.get(key);
  if(active)return active;
  if(typeof g.fetch!=='function')throw new Error('OMEGA_SHARED_JSON_FETCH_UNAVAILABLE:'+path);
  const epoch=state.epochs.get(key)||0;
  const operation=(async()=>{
    const response=await g.fetch(path,{cache:'no-store'});
    if(!response||!response.ok)throw new Error(String(path)+': HTTP '+String(response?.status??'FETCH_FAILED'));
    return response.json();
  })();
  state.inflight.set(key,operation);
  try{
    const value=await operation;
    if(CANONICAL_SESSION_ASSET.test((resolveUrl(key)||{pathname:key}).pathname)&&
       epoch===(state.epochs.get(key)||0))state.values.set(key,value);
    return value;
  }finally{
    if(state.inflight.get(key)===operation)state.inflight.delete(key);
  }
}
function clear(path){
  const key=sharedKey(path);
  const hadValue=state.values.delete(key),hadRequest=state.inflight.has(key);
  state.epochs.set(key,(state.epochs.get(key)||0)+1);
  state.inflight.delete(key);
  return hadValue||hadRequest;
}
g.OmegaSharedJsonAssetLoader=Object.freeze({VERSION,load,clear});
})(typeof window!=='undefined'?window:globalThis);
